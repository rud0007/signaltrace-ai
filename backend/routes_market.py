import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import pandas as pd
from fastapi import APIRouter, HTTPException

from database import get_db

router = APIRouter(prefix="/api", tags=["System & Market"])


@router.get("/system/health")
def system_health() -> Dict[str, Any]:
    with get_db() as conn:
        stocks_count = conn.execute("SELECT COUNT(*) FROM stocks").fetchone()[0]
        prices_count = conn.execute("SELECT COUNT(*) FROM historical_prices").fetchone()[0]
        anomalies_count = conn.execute("SELECT COUNT(*) FROM anomalies").fetchone()[0]
        news_count = conn.execute("SELECT COUNT(*) FROM news_articles").fetchone()[0]
        latest_date = conn.execute("SELECT MAX(date) FROM historical_prices").fetchone()[0]

    has_gemini_key = bool(os.getenv("GEMINI_API_KEY", "").strip())
    return {
        "status": "ok",
        "database": "sqlite_connected",
        "counts": {
            "stocks": stocks_count,
            "historical_prices": prices_count,
            "anomalies": anomalies_count,
            "news_articles": news_count,
        },
        "data_freshness": {
            "latest_market_date": latest_date,
            "checked_at": datetime.now(timezone.utc).isoformat(),
        },
        "dependencies": {
            "market_data_mode": "cached_sqlite",
            "ai_mode": "gemini_live_with_fallback" if has_gemini_key else "deterministic_fallback",
        },
    }


@router.get("/market/summary")
def market_summary() -> Dict[str, Any]:
    with get_db() as conn:
        total_stocks = conn.execute("SELECT COUNT(*) FROM stocks").fetchone()[0]
        total_anomalies = conn.execute("SELECT COUNT(*) FROM anomalies").fetchone()[0]
        latest_date = conn.execute("SELECT MAX(date) FROM historical_prices").fetchone()[0]

        tier_rows = conn.execute(
            """
            SELECT signal_tier, COUNT(*) as count
            FROM anomalies
            GROUP BY signal_tier
            """
        ).fetchall()

        anomalies_by_tier = {r["signal_tier"]: r["count"] for r in tier_rows}
        recent_anomalies = conn.execute(
            """
            SELECT COUNT(*) FROM anomalies
            WHERE date = (SELECT MAX(date) FROM anomalies)
            """
        ).fetchone()[0]

    return {
        "market_date": latest_date,
        "tracked_stocks": total_stocks,
        "total_anomalies": total_anomalies,
        "latest_day_anomalies": recent_anomalies,
        "anomalies_by_tier": anomalies_by_tier,
        "retrieved_at": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/market/sectors")
def market_sectors() -> List[Dict[str, Any]]:
    with get_db() as conn:
        sectors = conn.execute(
            """
            SELECT DISTINCT sector_name, sector_index_symbol
            FROM stocks
            ORDER BY sector_name
            """
        ).fetchall()

        results: List[Dict[str, Any]] = []
        for sec in sectors:
            sample_symbol = conn.execute(
                "SELECT symbol FROM stocks WHERE sector_name = ? LIMIT 1",
                (sec["sector_name"],),
            ).fetchone()["symbol"]

            rows = conn.execute(
                """
                SELECT date, sector_close
                FROM historical_prices
                WHERE symbol = ? AND sector_close IS NOT NULL
                ORDER BY date DESC
                LIMIT 2
                """,
                (sample_symbol,),
            ).fetchall()

            sector_return_pct: Optional[float] = None
            market_date: Optional[str] = None
            source_basis = "unavailable"

            if len(rows) == 2 and rows[0]["sector_close"] and rows[1]["sector_close"]:
                market_date = rows[0]["date"]
                sector_return_pct = round(
                    ((rows[0]["sector_close"] - rows[1]["sector_close"]) / rows[1]["sector_close"]) * 100,
                    2,
                )
                source_basis = "stored_sector_index"

            results.append(
                {
                    "sector_name": sec["sector_name"],
                    "sector_index_symbol": sec["sector_index_symbol"],
                    "market_date": market_date,
                    "sector_return_pct": sector_return_pct,
                    "source_basis": source_basis,
                }
            )

    return results


@router.get("/stocks/{symbol}/metrics")
def get_stock_metrics(symbol: str) -> Dict[str, Any]:
    sym = symbol.upper()
    with get_db() as conn:
        stock = conn.execute("SELECT * FROM stocks WHERE symbol = ?", (sym,)).fetchone()
        if not stock:
            raise HTTPException(status_code=404, detail=f"Stock {sym} not found")

        rows = conn.execute(
            """
            SELECT date, close, volume, sector_close
            FROM historical_prices
            WHERE symbol = ?
            ORDER BY date DESC
            LIMIT 30
            """,
            (sym,),
        ).fetchall()

    if len(rows) < 2:
        return {
            "symbol": sym,
            "market_date": rows[0]["date"] if rows else None,
            "return_pct": None,
            "return_zscore": None,
            "volume_ratio": None,
            "sector_return_pct": None,
            "relative_return_pct": None,
            "calculation_window": 20,
        }

    df = pd.DataFrame([dict(r) for r in reversed(rows)])
    df["ret"] = df["close"].pct_change() * 100.0
    latest_date = df["date"].iloc[-1]
    latest_ret = round(float(df["ret"].iloc[-1]), 2) if pd.notna(df["ret"].iloc[-1]) else None

    hist_rets = df["ret"].iloc[:-1].dropna()
    zscore = None
    if len(hist_rets) >= 5 and hist_rets.std() and hist_rets.std() > 0 and latest_ret is not None:
        zscore = round(float((latest_ret - hist_rets.mean()) / hist_rets.std()), 2)

    hist_vols = df["volume"].iloc[:-1]
    vol_ratio = None
    if len(hist_vols) >= 5 and hist_vols.mean() and hist_vols.mean() > 0:
        vol_ratio = round(float(df["volume"].iloc[-1] / hist_vols.mean()), 2)

    sec_ret = None
    if (
        pd.notna(df["sector_close"].iloc[-1])
        and pd.notna(df["sector_close"].iloc[-2])
        and df["sector_close"].iloc[-2] != 0
    ):
        sec_ret = round(
            float(((df["sector_close"].iloc[-1] - df["sector_close"].iloc[-2]) / df["sector_close"].iloc[-2]) * 100.0),
            2,
        )

    rel_ret = round(latest_ret - sec_ret, 2) if (latest_ret is not None and sec_ret is not None) else None

    return {
        "symbol": sym,
        "market_date": latest_date,
        "return_pct": latest_ret,
        "return_zscore": zscore,
        "volume_ratio": vol_ratio,
        "sector_return_pct": sec_ret,
        "relative_return_pct": rel_ret,
        "calculation_window": 20,
        "retrieved_at": datetime.now(timezone.utc).isoformat(),
    }