import os
from datetime import datetime, timedelta
from typing import List, Dict
import httpx
from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer
from dotenv import load_dotenv

load_dotenv()

analyzer = SentimentIntensityAnalyzer()
NEWS_API_KEY = os.getenv("NEWS_API_KEY", "")
USE_OFFLINE_CACHE = os.getenv("USE_OFFLINE_CACHE", "true").lower() == "true"


def score_sentiment(text: str) -> str:
    compound = analyzer.polarity_scores(text)["compound"]
    if compound >= 0.05:
        return "Positive"
    if compound <= -0.05:
        return "Negative"
    return "Neutral"


def fetch_news_for_date(company_name: str, date_str: str, max_items: int = 5) -> List[Dict]:
    if USE_OFFLINE_CACHE:
        return []

    target_dt = datetime.strptime(date_str, "%Y-%m-%d")
    start_dt = target_dt - timedelta(days=2)
    end_dt = target_dt + timedelta(days=1)

    articles: List[Dict] = []

    # Try NewsAPI first if recent (within 28 days) and key is present
    days_ago = (datetime.utcnow() - target_dt).days
    if NEWS_API_KEY and NEWS_API_KEY != "your_newsapi_key_here" and days_ago <= 28:
        try:
            url = "https://newsapi.org/v2/everything"
            params = {
                "q": company_name,
                "from": start_dt.strftime("%Y-%m-%d"),
                "to": end_dt.strftime("%Y-%m-%d"),
                "language": "en",
                "sortBy": "publishedAt",
                "pageSize": max_items,
                "apiKey": NEWS_API_KEY,
            }
            resp = httpx.get(url, params=params, timeout=10.0)
            if resp.status_code == 200:
                for item in resp.json().get("articles", [])[:max_items]:
                    title = item.get("title") or ""
                    if not title:
                        continue
                    articles.append(
                        {
                            "published_at": item.get("publishedAt") or date_str,
                            "headline": title,
                            "source": (item.get("source") or {}).get("name", "NewsAPI"),
                            "url": item.get("url") or "",
                            "sentiment": score_sentiment(title),
                        }
                    )
        except Exception:
            pass

    # Fallback to GDELT DOC 2.0 (free, no key, works for older dates)
    if not articles:
        try:
            gdelt_url = "https://api.gdeltproject.org/api/v2/doc/doc"
            params = {
                "query": f'"{company_name}" sourcelang:english',
                "mode": "ArtList",
                "format": "json",
                "maxrecords": max_items,
                "startdatetime": start_dt.strftime("%Y%m%d000000"),
                "enddatetime": end_dt.strftime("%Y%m%d235959"),
            }
            resp = httpx.get(gdelt_url, params=params, timeout=12.0)
            if resp.status_code == 200:
                for item in resp.json().get("articles", [])[:max_items]:
                    title = item.get("title") or ""
                    if not title:
                        continue
                    articles.append(
                        {
                            "published_at": item.get("seendate") or date_str,
                            "headline": title,
                            "source": item.get("domain") or "GDELT",
                            "url": item.get("url") or "",
                            "sentiment": score_sentiment(title),
                        }
                    )
        except Exception:
            pass

    return articles