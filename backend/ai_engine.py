import json
import os
from typing import Dict, Tuple
import httpx
from dotenv import load_dotenv

load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")

MODEL_FALLBACK_LIST = [
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
]

SYSTEM_PROMPT = """You are a senior financial market forensics analyst for SignalTrace AI.
STRICT RULES:
1. Use ONLY the facts provided in the JSON payload below. Do NOT invent numbers, dates, or news.
2. NEVER claim that a news article CAUSED the price movement. Use phrases like "coincided with", "occurred alongside", or "may be associated with".
3. Cite exact source names and timestamps for every news item mentioned.
4. If news_items is empty, explicitly state: "No relevant financial news was found in the retrieval window."
5. Output exactly these 7 numbered sections:
  1. What Happened
  2. Unusual Signals Detected
  3. Sector Comparison
  4. Relevant News Identified
  5. Supporting Evidence
  6. System Confidence & Signal Strength
  7. Limitations
6. End with: "Disclaimer: This report is automated market analysis, not financial advice."
"""


def build_fallback_report(payload: Dict) -> str:
    news_items = payload.get("news_items", [])
    if news_items:
        news_lines = "\n".join(
            f"- \"{n['headline']}\" ({n['source']}, {n['timestamp']}, Sentiment: {n['sentiment']})"
            for n in news_items
        )
        evidence_note = (
            f"Observed quantitative divergence ({payload['relative_return_pct']}% relative return, "
            f"{payload['volume_ratio']}x volume) occurred alongside the news items listed above."
        )
    else:
        news_lines = "No relevant financial news was found in the retrieval window."
        evidence_note = (
            "No public news matched this window; the move is flagged purely on quantitative price, "
            "volume, and sector-relative signals."
        )

    return (
        f"1. What Happened: {payload['company_name']} ({payload['symbol']}) moved by "
        f"{payload['price_change_pct']}% on {payload['date']}.\n"
        f"2. Unusual Signals Detected: Price Z-score reached {payload['price_z_score']} "
        f"alongside a trading volume ratio of {payload['volume_ratio']}x the 20-day average.\n"
        f"3. Sector Comparison: {payload['sector_name']} changed by {payload['sector_change_pct']}%. "
        f"Relative return was {payload['relative_return_pct']}%, classifying this as {payload['classification']}.\n"
        f"4. Relevant News Identified:\n{news_lines}\n"
        f"5. Supporting Evidence: {evidence_note}\n"
        f"6. System Confidence & Signal Strength: {payload['signal_tier']} "
        f"(based on combined Z-score, volume ratio, and sector-relative thresholds).\n"
        f"7. Limitations: News retrieval covers public headlines only and cannot verify institutional block deals "
        f"or intraday order-book flows. Co-occurrence does not prove direct causality. "
        f"(Generated via deterministic template fallback.)\n\n"
        f"Disclaimer: This report is automated market analysis, not financial advice."
    )


def generate_investigation_report(payload: Dict) -> Tuple[str, str]:
    if not GEMINI_API_KEY or GEMINI_API_KEY == "your_gemini_api_key_here":
        return build_fallback_report(payload), "fallback"

    prompt_text = f"{SYSTEM_PROMPT}\n\nJSON PAYLOAD:\n{json.dumps(payload, indent=2)}"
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
                    text = data["candidates"][0]["content"]["parts"][0]["text"].strip()
                    if text:
                        print(f"[AI Engine] Success with {model_name}")
                        return text, "llm"
                else:
                    print(f"[AI Engine] {model_name} returned {resp.status_code}, trying next...")
            except Exception as e:
                print(f"[AI Engine] {model_name} failed ({type(e).__name__}: {e}), trying next...")

    print("[AI Engine] All models unavailable, using deterministic fallback.")
    return build_fallback_report(payload), "fallback"