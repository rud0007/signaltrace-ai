# ./venv/bin/python -m uvicorn main:app --reload
import json
import os
import re
from typing import Dict, List, Tuple

import httpx
from dotenv import load_dotenv

load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")

MODEL_FALLBACK_LIST = [
    "gemini-3.5-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-flash-latest",
]

REQUIRED_SECTIONS = [
    "What Happened",
    "Unusual Signals Detected",
    "Sector Comparison",
    "Relevant News Identified",
    "Supporting Evidence",
    "System Confidence",
    "Limitations",
]

BANNED_CAUSAL_PATTERNS = [
    r"\bcaused the\b",
    r"\bcaused by\b",
    r"\bdirectly caused\b",
    r"\bdrove the price\b",
    r"\btriggered the drop\b",
    r"\btriggered the surge\b",
]

SYSTEM_PROMPT = """You are a senior financial market forensics analyst for SignalTrace AI.
STRICT RULES:
1. Use ONLY the facts provided in the JSON payload below. Do NOT invent numbers, dates, URLs, or news.
2. NEVER claim that a news article CAUSED the price movement. Use phrases like "temporally related evidence", "coincided with", "occurred alongside", or "possible context".
3. Cite exact source names and timestamps for every news item mentioned. If an item has is_demo=true, mark it as [DEMO].
4. If news_items is empty, explicitly state: "No relevant financial news was found in the retrieval window."
5. If sector_change_pct is null, write "unavailable" instead of inventing a number.
6. Output exactly these 7 numbered sections:
  1. What Happened
  2. Unusual Signals Detected
  3. Sector Comparison
  4. Relevant News Identified
  5. Supporting Evidence
  6. System Confidence & Signal Strength
  7. Limitations (include alternative explanations and uncertainty)
7. End with: "Disclaimer: This report is automated market analysis, not financial advice."
"""


def _sanitize_payload(payload: Dict) -> Dict:
    """Send only bounded, structured metrics and evidence matching the UI timeline."""
    raw_news = payload.get("news_items", []) or []
    bounded_news: List[Dict] = []
    for n in raw_news[:5]:
        bounded_news.append(
            {
                "timestamp": n.get("timestamp") or n.get("published_at") or "",
                "headline": str(n.get("headline") or "").strip(),
                "source": str(n.get("source") or "Unknown").strip(),
                "url": str(n.get("url") or "").strip(),
                "sentiment": str(n.get("sentiment") or "Neutral").strip(),
                "is_demo": bool(n.get("is_demo", False)),
            }
        )

    return {
        "symbol": payload.get("symbol"),
        "company_name": payload.get("company_name"),
        "date": payload.get("date"),
        "price_change_pct": payload.get("price_change_pct"),
        "price_z_score": payload.get("price_z_score"),
        "volume_ratio": payload.get("volume_ratio"),
        "sector_name": payload.get("sector_name"),
        "sector_change_pct": payload.get("sector_change_pct"),
        "relative_return_pct": payload.get("relative_return_pct"),
        "classification": payload.get("classification"),
        "signal_tier": payload.get("signal_tier"),
        "news_items": bounded_news,
    }


def _validate_report(text: str) -> bool:
    """Reject empty, truncated, structurally incomplete, or causally overclaiming outputs."""
    if not text or len(text.strip()) < 150:
        return False

    lowered = text.lower()
    for section in REQUIRED_SECTIONS:
        if section.lower() not in lowered:
            return False

    for pattern in BANNED_CAUSAL_PATTERNS:
        if re.search(pattern, lowered):
            return False

    return True


def build_fallback_report(payload: Dict) -> str:
    clean = _sanitize_payload(payload)
    news_items = clean["news_items"]
    sector_str = (
        f"{clean['sector_change_pct']}%"
        if clean["sector_change_pct"] is not None
        else "unavailable"
    )

    if news_items:
        news_lines = "\n".join(
            f"- {'[DEMO] ' if n['is_demo'] else ''}\"{n['headline']}\" "
            f"({n['source']}, {n['timestamp']}, Sentiment: {n['sentiment']})"
            for n in news_items
        )
        evidence_note = (
            f"Observed quantitative divergence ({clean['relative_return_pct']}% relative return, "
            f"{clean['volume_ratio']}x volume) occurred alongside the temporally related news items listed above."
        )
    else:
        news_lines = "No relevant financial news was found in the retrieval window."
        evidence_note = (
            "No public news matched this window; the move is flagged purely on quantitative price, "
            "volume, and sector-relative signals."
        )

    return (
        f"1. What Happened: {clean['company_name']} ({clean['symbol']}) moved by "
        f"{clean['price_change_pct']}% on {clean['date']}.\n"
        f"2. Unusual Signals Detected: Price Z-score reached {clean['price_z_score']} "
        f"alongside a trading volume ratio of {clean['volume_ratio']}x the 20-day average.\n"
        f"3. Sector Comparison: {clean['sector_name']} changed by {sector_str}. "
        f"Relative return was {clean['relative_return_pct']}%, classifying this as {clean['classification']}.\n"
        f"4. Relevant News Identified:\n{news_lines}\n"
        f"5. Supporting Evidence: {evidence_note}\n"
        f"6. System Confidence & Signal Strength: {clean['signal_tier']} "
        f"(based on combined Z-score, volume ratio, and sector-relative thresholds).\n"
        f"7. Limitations: News retrieval covers public headlines only and cannot verify institutional block deals, "
        f"intraday order-book flows, or broader macro rebalancing. Alternative explanations cannot be ruled out, "
        f"and temporal co-occurrence does not prove direct causality. "
        f"(Generated via deterministic template fallback.)\n\n"
        f"Disclaimer: This report is automated market analysis, not financial advice."
    )


def generate_investigation_report(payload: Dict) -> Tuple[str, str]:
    clean_payload = _sanitize_payload(payload)

    if not GEMINI_API_KEY or GEMINI_API_KEY == "your_gemini_api_key_here":
        return build_fallback_report(clean_payload), "fallback"

    prompt_text = f"{SYSTEM_PROMPT}\n\nJSON PAYLOAD:\n{json.dumps(clean_payload, indent=2)}"
    body = {
        "contents": [{"parts": [{"text": prompt_text}]}],
        "generationConfig": {"temperature": 0.1, "maxOutputTokens": 900},
    }

    with httpx.Client(timeout=10.0) as client:
        for model_name in MODEL_FALLBACK_LIST:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={GEMINI_API_KEY}"
            try:
                resp = client.post(url, json=body)
                if resp.status_code == 200:
                    data = resp.json()
                    candidates = data.get("candidates") or []
                    if not candidates:
                        continue
                    parts = (candidates[0].get("content") or {}).get("parts") or []
                    text = (parts[0].get("text") or "").strip() if parts else ""
                    if _validate_report(text):
                        print(f"[AI Engine] Success with {model_name}")
                        return text, "llm"
                    else:
                        print(f"[AI Engine] {model_name} output failed validation, trying next...")
                else:
                    print(f"[AI Engine] {model_name} returned {resp.status_code}, trying next...")
            except Exception as e:
                print(f"[AI Engine] {model_name} failed ({type(e).__name__}: {e}), trying next...")

    print("[AI Engine] All models unavailable or failed validation, using deterministic fallback.")
    return build_fallback_report(clean_payload), "fallback"