import os
import re
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import httpx
from dotenv import load_dotenv
from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer

load_dotenv()

analyzer = SentimentIntensityAnalyzer()
NEWS_API_KEY = os.getenv("NEWS_API_KEY", "")
USE_OFFLINE_CACHE = os.getenv("USE_OFFLINE_CACHE", "true").lower() == "true"

# Optional alias/ticker mapping for sharper matching beyond raw company name
COMPANY_ALIASES: Dict[str, List[str]] = {
    "infosys": ["infy", "infy.ns"],
    "tata consultancy services": ["tcs", "tcs.ns"],
    "wipro": ["wipro.ns"],
    "sun pharmaceutical": ["sun pharma", "sunpharma", "sunpharma.ns"],
    "mahindra & mahindra": ["m&m", "m&m.ns", "mahindra"],
    "reliance industries": ["reliance", "ril", "reliance.ns"],
    "hdfc bank": ["hdfcbank", "hdfcbank.ns"],
    "icici bank": ["icicibank", "icicibank.ns"],
    "state bank of india": ["sbi", "sbin", "sbin.ns"],
}

TRACKING_QUERY_PARAMS = {
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "ref",
    "source",
    "fbclid",
    "gclid",
}


def score_sentiment(text: str) -> str:
    """Simple VADER baseline sentiment tag (supporting context only, not a trading signal)."""
    compound = analyzer.polarity_scores(text)["compound"]
    if compound >= 0.05:
        return "Positive"
    if compound <= -0.05:
        return "Negative"
    return "Neutral"


def _canonicalize_url(raw_url: str) -> str:
    """Strip tracking query params and fragments for reliable deduplication."""
    if not raw_url:
        return ""
    try:
        parsed = urlparse(raw_url.strip())
        if not parsed.scheme or not parsed.netloc:
            return ""
        clean_params = [
            (k, v)
            for k, v in parse_qsl(parsed.query, keep_blank_values=False)
            if k.lower() not in TRACKING_QUERY_PARAMS
        ]
        cleaned = parsed._replace(
            scheme=parsed.scheme.lower(),
            netloc=parsed.netloc.lower(),
            query=urlencode(clean_params, doseq=True),
            fragment="",
        )
        return urlunparse(cleaned).rstrip("/")
    except Exception:
        return raw_url.strip().rstrip("/")


def _is_generic_homepage(url: str) -> bool:
    """Reject bare publisher homepages (e.g. https://example.com/) as article evidence."""
    if not url:
        return True
    try:
        parsed = urlparse(url)
        return parsed.path in ("", "/") and not parsed.query
    except Exception:
        return True


def _normalize_title(title: str) -> str:
    """Normalize headline text for syndicated/duplicate detection."""
    cleaned = re.sub(r"[^a-z0-9\s]", "", title.lower())
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _parse_published_at(raw_value: Optional[str], fallback_date: str) -> str:
    """Normalize NewsAPI ISO timestamps and GDELT seendate (YYYYMMDDTHHMMSSZ) to ISO UTC."""
    if not raw_value:
        return f"{fallback_date}T00:00:00+00:00"
    val = str(raw_value).strip()
    # GDELT format: e.g. 20251110T143000Z
    if re.match(r"^\d{8}T\d{6}Z$", val):
        try:
            dt = datetime.strptime(val, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
            return dt.isoformat()
        except ValueError:
            pass
    # Standard ISO date or timestamp
    try:
        dt = datetime.fromisoformat(val.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    except ValueError:
        return f"{fallback_date}T00:00:00+00:00"


def _match_relevance(title: str, company_name: str, symbol: Optional[str] = None) -> Tuple[bool, str]:
    """Check relevance using ticker, exact company name, and known aliases."""
    text = f" {title.lower()} "
    comp_low = company_name.lower().strip()

    if symbol:
        sym_base = symbol.lower().replace(".ns", "").replace(".bo", "").strip()
        if sym_base and re.search(rf"\b{re.escape(sym_base)}\b", text):
            return True, "ticker match"

    if comp_low and comp_low in text:
        return True, "company-name match"

    for key, aliases in COMPANY_ALIASES.items():
        if key in comp_low or comp_low in key:
            for alias in aliases:
                if re.search(rf"\b{re.escape(alias)}\b", text):
                    return True, f"alias match ({alias})"

    # Fallback: first distinctive token if multi-word company name
    first_token = comp_low.split()[0] if comp_low else ""
    if len(first_token) >= 4 and re.search(rf"\b{re.escape(first_token)}\b", text):
        return True, "company-name match"

    return False, "sector/context match"


def _deduplicate_and_filter(
    raw_articles: List[Dict],
    company_name: str,
    symbol: Optional[str],
    max_items: int,
) -> List[Dict]:
    seen_urls = set()
    seen_titles = set()
    result: List[Dict] = []

    for item in raw_articles:
        title = (item.get("headline") or "").strip()
        url = _canonicalize_url(item.get("url") or "")
        if not title or _is_generic_homepage(url):
            continue

        norm_title = _normalize_title(title)
        if url in seen_urls or norm_title in seen_titles:
            continue

        is_relevant, reason = _match_relevance(title, company_name, symbol)
        item["url"] = url
        item["relevance_reason"] = reason
        item["is_relevant"] = is_relevant

        seen_urls.add(url)
        seen_titles.add(norm_title)
        result.append(item)

    # Prioritize directly matched company/ticker articles first
    result.sort(key=lambda x: (not x.get("is_relevant", False), x.get("published_at", "")))
    return result[:max_items]


def fetch_news_for_date(
    company_name: str,
    date_str: str,
    max_items: int = 5,
    symbol: Optional[str] = None,
) -> List[Dict]:
    if USE_OFFLINE_CACHE:
        return []

    target_dt = datetime.strptime(date_str, "%Y-%m-%d")
    start_dt = target_dt - timedelta(days=2)
    end_dt = target_dt + timedelta(days=1)
    retrieved_at = datetime.now(timezone.utc).isoformat()

    raw_articles: List[Dict] = []

    # Try NewsAPI first if recent (within 28 days) and key is present
    days_ago = (datetime.now(timezone.utc).replace(tzinfo=None) - target_dt).days
    if NEWS_API_KEY and NEWS_API_KEY != "your_newsapi_key_here" and days_ago <= 28:
        try:
            url = "https://newsapi.org/v2/everything"
            params = {
                "q": company_name,
                "from": start_dt.strftime("%Y-%m-%d"),
                "to": end_dt.strftime("%Y-%m-%d"),
                "language": "en",
                "sortBy": "publishedAt",
                "pageSize": max_items * 2,
                "apiKey": NEWS_API_KEY,
            }
            resp = httpx.get(url, params=params, timeout=10.0)
            if resp.status_code == 200:
                for item in resp.json().get("articles", []):
                    title = item.get("title") or ""
                    if not title:
                        continue
                    raw_articles.append(
                        {
                            "published_at": _parse_published_at(item.get("publishedAt"), date_str),
                            "retrieved_at": retrieved_at,
                            "headline": title.strip(),
                            "source": (item.get("source") or {}).get("name", "NewsAPI"),
                            "source_type": "live_newsapi",
                            "url": item.get("url") or "",
                            "sentiment": score_sentiment(title),
                            "is_demo": False,
                        }
                    )
        except Exception:
            pass

    # Fallback to GDELT DOC 2.0 (free, no key, works for older dates)
    if not raw_articles:
        try:
            gdelt_url = "https://api.gdeltproject.org/api/v2/doc/doc"
            params = {
                "query": f'"{company_name}" sourcelang:english',
                "mode": "ArtList",
                "format": "json",
                "maxrecords": max_items * 2,
                "startdatetime": start_dt.strftime("%Y%m%d000000"),
                "enddatetime": end_dt.strftime("%Y%m%d235959"),
            }
            resp = httpx.get(gdelt_url, params=params, timeout=12.0)
            if resp.status_code == 200:
                for item in resp.json().get("articles", []):
                    title = item.get("title") or ""
                    if not title:
                        continue
                    raw_articles.append(
                        {
                            "published_at": _parse_published_at(item.get("seendate"), date_str),
                            "retrieved_at": retrieved_at,
                            "headline": title.strip(),
                            "source": item.get("domain") or "GDELT",
                            "source_type": "live_gdelt",
                            "url": item.get("url") or "",
                            "sentiment": score_sentiment(title),
                            "is_demo": False,
                        }
                    )
        except Exception:
            pass

    return _deduplicate_and_filter(raw_articles, company_name, symbol, max_items=max_items)


# ---------------------------------------------------------------------------
# Read-time relevance classification (no schema change; works on stored rows)
# ---------------------------------------------------------------------------

_LEGAL_SUFFIXES = {"limited", "ltd", "ltd."}
_CORPORATE_SUFFIXES = _LEGAL_SUFFIXES | {
    "india", "industries", "laboratories", "pharmaceutical", "pharmaceuticals", "bank", "services",
}

_MARKET_KEYWORDS = [
    "nifty", "sensex", "market", "markets", "index", "indices", "rbi", "fed", "treasury",
    "rupee", "fii", "dii", "inflation", "bond yield", "sebi", "gdp",
]

_SECTOR_KEYWORDS = {
    "it": ["it majors", "it stocks", "it sector", "it services", "tech", "software", "us enterprise"],
    "bank": ["bank", "banking", "psu", "nbfc", "liquidity", "lender", "nim"],
    "auto": ["auto", "automobile", "passenger vehicle", "pv makers", "wholesale", "ev "],
    "pharma": ["pharma", "drug", "usfda", "healthcare", "generic"],
}


def _company_terms(company_name: str, symbol: Optional[str]) -> List[str]:
    """Distinctive terms that identify the company itself (strict: no generic first-word match)."""
    name = company_name.lower().strip()
    terms = [name] if name else []
    tokens = [t for t in name.replace(",", " ").split() if t]
    legal_free = [t for t in tokens if t not in _LEGAL_SUFFIXES]
    if legal_free and " ".join(legal_free) != name:
        terms.append(" ".join(legal_free))
    if len(legal_free) == 1 and len(legal_free[0]) >= 4:
        terms.append(legal_free[0])  # e.g. "infosys", "wipro"
    core = [t for t in tokens if t not in _CORPORATE_SUFFIXES and t not in {"of", "the", "and"}]
    if len(core) >= 2:
        terms.append(" ".join(core))  # e.g. "tata motors passenger vehicles"
    if len(core) >= 3:
        terms.append(" ".join(core[:2]))  # e.g. "tata motors", "maruti suzuki"
    for key, aliases in COMPANY_ALIASES.items():
        if key in name or (name and name in key):
            terms.extend(aliases)
            terms.append(key)
    if symbol:
        terms.append(symbol.lower().replace(".ns", "").replace(".bo", "").strip())
    return [t for t in dict.fromkeys(terms) if t]


def classify_news_relevance(
    headline: str,
    company_name: str,
    symbol: Optional[str] = None,
    sector_name: Optional[str] = None,
) -> str:
    """Return 'direct' (names the company/ticker), 'market_context' (sector or
    broad-market story) or 'irrelevant'. Keyword heuristic, not a semantic model.
    """
    text = f" {re.sub(r'[^a-z0-9&. ]', ' ', headline.lower())} "
    text = re.sub(r"\s+", " ", text)
    for term in _company_terms(company_name, symbol):
        if re.search(rf"(?<![a-z0-9]){re.escape(term)}(?![a-z0-9])", text):
            return "direct"

    sector_low = (sector_name or "").lower()
    keywords = list(_MARKET_KEYWORDS)
    for key, words in _SECTOR_KEYWORDS.items():
        if re.search(rf"\b{key}\b", sector_low):
            keywords.extend(words)
    for kw in keywords:
        if re.search(rf"(?<![a-z0-9]){re.escape(kw.strip())}(?![a-z0-9])", text):
            return "market_context"
    return "irrelevant"
