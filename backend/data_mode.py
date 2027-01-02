"""
Data provenance labels attached (additively) to API responses.

prices: "offline" when the server runs with USE_OFFLINE_CACHE=true (bundled CSV
        snapshot), otherwise "cached" (SQLite populated from the provider).
        Prices are always served from SQLite, never fetched per request.
news:   "demo"   every item is seeded demo data,
        "live"   items were fetched from a provider during this request,
        "cached" real items stored in SQLite by an earlier fetch,
        "mixed"  more than one of the above, "none" no items.
ai:     "live_llm" when a Gemini key is configured (with automatic deterministic
        fallback), otherwise "deterministic_fallback".
"""

import os
from typing import Dict, Iterable, Optional


def offline_cache_enabled() -> bool:
    return os.getenv("USE_OFFLINE_CACHE", "true").lower() == "true"


def prices_mode() -> str:
    return "offline" if offline_cache_enabled() else "cached"


def ai_mode() -> str:
    key = os.getenv("GEMINI_API_KEY", "").strip()
    live = bool(key) and key != "your_gemini_api_key_here"
    return "live_llm" if live else "deterministic_fallback"


def news_mode(items: Iterable[dict]) -> str:
    kinds = set()
    for n in items:
        if n.get("is_demo"):
            kinds.add("demo")
        elif n.get("fetched_live"):
            kinds.add("live")
        else:
            kinds.add("cached")
    if not kinds:
        return "none"
    return kinds.pop() if len(kinds) == 1 else "mixed"


def data_mode_block(items: Iterable[dict], ai: Optional[str] = None) -> Dict[str, str]:
    return {"prices": prices_mode(), "news": news_mode(items), "ai": ai or ai_mode()}
