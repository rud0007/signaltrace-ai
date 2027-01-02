"""
============================================================================
SignalTrace AI - FastAPI Application & Forensic Endpoints
============================================================================
Exposes REST APIs for NSE stocks, anomaly screening, evidence timelines,
grounded AI investigation reports, similar historical signatures, and
anti-leakage point-in-time historical replay.
"""

import logging
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import List, Optional

import pandas as pd
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from ai_engine import build_fallback_report, generate_investigation_report
from anomaly_engine import (
    BASELINE_WINDOW,
    find_similar_historical_events,
    run_replay_detection,
)
from database import get_db_connection, init_db
from news_service import fetch_news_for_date
from routes_market import router as market_router
from schemas import (
    AnomalyDetail,
    EvidenceItem,
    EvidenceResponse,
    InvestigationRequest,
    InvestigationResponse,
    PricePoint,
    ReplayResponse,
    SimilarEventsResponse,
    StockSummary,
)


logger = logging.getLogger("signaltrace")

DEFAULT_DEV_ORIGINS = (
    "http://localhost:5173,http://127.0.0.1:5173,"
    "http://localhost:5174,http://127.0.0.1:5174"
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    conn = get_db_connection()
    price_count = conn.execute("SELECT COUNT(*) FROM historical_prices").fetchone()[0]
    news_count = conn.execute("SELECT COUNT(*) FROM news_articles").fetchone()[0]
    conn.close()

    if price_count == 0:
        try:
            from loader import load_data
            load_data(use_offline=True)
        except Exception as e:
            print(f"[Startup] Offline data load skipped/failed: {e}")

    if news_count == 0:
        try:
            from seed_demo_news import seed_news
            seed_news()
        except Exception as e:
            print(f"[Startup] Demo news seed skipped/failed: {e}")

    yield


app = FastAPI(
    title="SignalTrace AI API",
    description="Explainable Market Anomaly & Event Intelligence System (NSE)",
    version="1.0.0",
    lifespan=lifespan,
)

allowed_origins_raw = os.getenv("ALLOWED_ORIGINS", "").strip() or DEFAULT_DEV_ORIGINS
ALLOWED_ORIGINS = [
    origin.strip() for origin in allowed_origins_raw.split(",") if origin.strip()
]


# Registered before CORSMiddleware so it sits inside it: unexpected-error
# responses still carry CORS headers and the browser shows the JSON body
# instead of an opaque CORS failure. HTTPException (404 etc.) is untouched.
@app.middleware("http")
async def catch_unexpected_errors(request: Request, call_next):
    try:
        return await call_next(request)
    except Exception:
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content={
                "error": "internal_server_error",
                "detail": "An unexpected error occurred. Please try again.",
            },
        )


app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(market_router)


def _get_sector_change_pct(conn, symbol: str, date_str: str) -> Optional[float]:
    rows = conn.execute(
        """
        SELECT date, sector_close
        FROM historical_prices
        WHERE symbol = ? AND date <= ?
        ORDER BY date DESC
        LIMIT 2
        """,
        (symbol, date_str),
    ).fetchall()
    if len(rows) == 2 and rows[0]["sector_close"] and rows[1]["sector_close"]:
        prev_close = rows[1]["sector_close"]
        curr_close = rows[0]["sector_close"]
        return round(((curr_close - prev_close) / prev_close) * 100, 2)
    return None


def _get_market_change_pct(conn, symbol: str, date_str: str) -> Optional[float]:
    rows = conn.execute(
        """
        SELECT date, market_close
        FROM historical_prices
        WHERE symbol = ? AND date <= ?
        ORDER BY date DESC
        LIMIT 2
        """,
        (symbol, date_str),
    ).fetchall()
    if len(rows) == 2 and rows[0]["market_close"] and rows[1]["market_close"]:
        prev_close = rows[1]["market_close"]
        curr_close = rows[0]["market_close"]
        return round(((curr_close - prev_close) / prev_close) * 100, 2)
    return None


def _compute_latest_indicators(conn, symbol: str):
    """Compute latest trading day's return, 20-day return Z-score, and 20-day volume ratio."""
    rows = conn.execute(
        """
        SELECT date, close, volume
        FROM historical_prices
        WHERE symbol = ?
        ORDER BY date DESC
        LIMIT 30
        """,
        (symbol,),
    ).fetchall()
    if len(rows) < 2:
        return None, None, None, None

    df = pd.DataFrame([dict(r) for r in reversed(rows)])
    df["ret"] = df["close"].pct_change() * 100.0
    latest_price = round(float(df["close"].iloc[-1]), 2)
    latest_ret = (
        round(float(df["ret"].iloc[-1]), 2) if pd.notna(df["ret"].iloc[-1]) else None
    )

    hist_rets = df["ret"].iloc[:-1].dropna()
    latest_z = None
    if (
        len(hist_rets) >= 5
        and hist_rets.std()
        and hist_rets.std() > 0
        and latest_ret is not None
    ):
        latest_z = round(float((latest_ret - hist_rets.mean()) / hist_rets.std()), 2)

    hist_vols = df["volume"].iloc[:-1]
    latest_vol_ratio = None
    if len(hist_vols) >= 5 and hist_vols.median() and hist_vols.median() > 0:
        latest_vol_ratio = round(float(df["volume"].iloc[-1] / hist_vols.median()), 2)

    return latest_price, latest_ret, latest_z, latest_vol_ratio


def _build_anomaly_detail(conn, row) -> AnomalyDetail:
    sector_change = (
        row["sector_return"]
        if "sector_return" in row.keys() and row["sector_return"] is not None
        else _get_sector_change_pct(conn, row["symbol"], row["date"])
    )
    market_change = (
        row["market_return"]
        if "market_return" in row.keys() and row["market_return"] is not None
        else _get_market_change_pct(conn, row["symbol"], row["date"])
    )
    return AnomalyDetail(
        id=row["id"],
        symbol=row["symbol"],
        date=row["date"],
        price_change_pct=row["return_pct"],
        price_z_score=row["z_score"],
        volume_ratio=row["volume_ratio"],
        sector_change_pct=sector_change,
        market_return_pct=market_change,
        relative_return_pct=row["relative_return"],
        classification=row["classification"],
        signal_tier=row["signal_tier"],
        ml_confirmed=bool(row["ml_confirmed"]) if "ml_confirmed" in row.keys() else False,
    )


def _ensure_evidence_for_anomaly(
    conn, row, cutoff_date: Optional[str] = None
) -> List[dict]:
    """Resolve and persist evidence before report generation to prevent race conditions."""
    anomaly_id = row["id"]
    if cutoff_date:
        cached_news = conn.execute(
            """
            SELECT * FROM news_articles
            WHERE anomaly_id = ? AND substr(published_at, 1, 10) <= ?
            ORDER BY published_at ASC
            """,
            (anomaly_id, cutoff_date),
        ).fetchall()
    else:
        cached_news = conn.execute(
            "SELECT * FROM news_articles WHERE anomaly_id = ? ORDER BY published_at ASC",
            (anomaly_id,),
        ).fetchall()

    news_items = [dict(n) for n in cached_news]
    if not news_items:
        fetched = fetch_news_for_date(
            row["company_name"], row["date"], max_items=5, symbol=row["symbol"]
        )
        for item in fetched:
            if cutoff_date and item["published_at"][:10] > cutoff_date:
                continue
            conn.execute(
                """
                INSERT INTO news_articles (anomaly_id, published_at, headline, source, url, sentiment, is_demo)
                VALUES (?, ?, ?, ?, ?, ?, 0)
                """,
                (
                    anomaly_id,
                    item["published_at"],
                    item["headline"],
                    item["source"],
                    item["url"],
                    item["sentiment"],
                ),
            )
            item_copy = dict(item)
            item_copy["is_demo"] = 0
            news_items.append(item_copy)
        conn.commit()

    return news_items


@app.get("/")
def health_check():
    return {"status": "ok", "service": "SignalTrace AI Backend"}


@app.get("/api/stocks", response_model=List[StockSummary])
def list_stocks():
    conn = get_db_connection()
    stocks = conn.execute("SELECT * FROM stocks ORDER BY symbol").fetchall()
    result: List[StockSummary] = []

    for s in stocks:
        latest_price, latest_ret, latest_z, latest_vol_ratio = (
            _compute_latest_indicators(conn, s["symbol"])
        )

        anom = conn.execute(
            """
            SELECT signal_tier
            FROM anomalies
            WHERE symbol = ?
            ORDER BY date DESC
            LIMIT 1
            """,
            (s["symbol"],),
        ).fetchone()

        result.append(
            StockSummary(
                symbol=s["symbol"],
                company_name=s["company_name"],
                sector_name=s["sector_name"],
                sector_index_symbol=s["sector_index_symbol"],
                latest_price=latest_price,
                latest_return_pct=latest_ret,
                latest_z_score=latest_z,
                latest_volume_ratio=latest_vol_ratio,
                anomaly_status=anom["signal_tier"] if anom else "Normal",
            )
        )

    conn.close()
    return result


@app.get("/api/stocks/{symbol}/history", response_model=List[PricePoint])
def get_stock_history(symbol: str, days: int = Query(default=90, ge=1, le=1000)):
    conn = get_db_connection()
    rows = conn.execute(
        """
        SELECT date, open, high, low, close, volume, sector_close
        FROM historical_prices
        WHERE symbol = ?
        ORDER BY date DESC
        LIMIT ?
        """,
        (symbol.upper(), days),
    ).fetchall()
    conn.close()

    if not rows:
        raise HTTPException(
            status_code=404, detail=f"No price history found for {symbol}"
        )

    return [
        PricePoint(
            date=r["date"],
            open=round(r["open"], 2),
            high=round(r["high"], 2),
            low=round(r["low"], 2),
            close=round(r["close"], 2),
            volume=int(r["volume"]),
            sector_close=(
                round(r["sector_close"], 2) if r["sector_close"] is not None else None
            ),
        )
        for r in reversed(rows)
    ]


@app.get("/api/anomalies", response_model=List[AnomalyDetail])
def list_anomalies(
    symbol: Optional[str] = Query(default=None),
    tier: Optional[str] = Query(default=None),
):
    conn = get_db_connection()
    query = "SELECT * FROM anomalies WHERE 1=1"
    params = []

    if symbol:
        query += " AND UPPER(symbol) = UPPER(?)"
        params.append(symbol)
    if tier:
        query += " AND LOWER(signal_tier) = LOWER(?)"
        params.append(tier)

    query += " ORDER BY date DESC, ABS(z_score) DESC LIMIT 100"
    rows = conn.execute(query, params).fetchall()
    result = [_build_anomaly_detail(conn, r) for r in rows]
    conn.close()
    return result


@app.get("/api/anomalies/{anomaly_id}", response_model=AnomalyDetail)
def get_anomaly(anomaly_id: int):
    conn = get_db_connection()
    row = conn.execute("SELECT * FROM anomalies WHERE id = ?", (anomaly_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Anomaly not found")
    detail = _build_anomaly_detail(conn, row)
    conn.close()
    return detail


@app.get("/api/anomalies/{anomaly_id}/evidence", response_model=EvidenceResponse)
def get_anomaly_evidence(
    anomaly_id: int, cutoff_date: Optional[str] = Query(default=None)
):
    conn = get_db_connection()
    row = conn.execute(
        """
        SELECT a.*, s.company_name, s.sector_name
        FROM anomalies a
        JOIN stocks s ON a.symbol = s.symbol
        WHERE a.id = ?
        """,
        (anomaly_id,),
    ).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Anomaly not found")

    sector_change = _get_sector_change_pct(conn, row["symbol"], row["date"])
    news_items = _ensure_evidence_for_anomaly(conn, row, cutoff_date=cutoff_date)
    conn.close()

    events: List[EvidenceItem] = []
    for n in news_items:
        is_demo = bool(n.get("is_demo", 0))
        events.append(
            EvidenceItem(
                timestamp=n["published_at"],
                event_type="news",
                title=n["headline"],
                details=f"Source: {n['source']} | Sentiment: {n['sentiment']}"
                + (" | Demo Data" if is_demo else ""),
                source=n["source"],
                url=n["url"],
                sentiment=n["sentiment"],
                is_demo=is_demo,
            )
        )

    sector_text = f"{sector_change}%" if sector_change is not None else "unavailable"
    events.append(
        EvidenceItem(
            timestamp=f"{row['date']}T15:30:00+05:30",
            event_type="quantitative_fact",
            title=f"Close: {row['return_pct']}% | Z-Score: {row['z_score']} | Volume: {row['volume_ratio']}x",
            details=f"{row['sector_name']} moved {sector_text} (relative return: {row['relative_return']}%). Classified as {row['classification']}.",
            is_demo=False,
        )
    )

    return EvidenceResponse(
        anomaly_id=anomaly_id,
        symbol=row["symbol"],
        date=row["date"],
        events=events,
    )


@app.post("/api/investigations", response_model=InvestigationResponse)
def create_investigation(payload: InvestigationRequest):
    conn = get_db_connection()

    if not payload.force_regenerate:
        existing = conn.execute(
            "SELECT * FROM investigation_reports WHERE anomaly_id = ?",
            (payload.anomaly_id,),
        ).fetchone()
        if existing:
            conn.close()
            return InvestigationResponse(
                anomaly_id=existing["anomaly_id"],
                report_markdown=existing["report_markdown"],
                generation_mode=existing["generation_mode"],
                created_at=existing["created_at"],
            )

    row = conn.execute(
        """
        SELECT a.*, s.company_name, s.sector_name
        FROM anomalies a
        JOIN stocks s ON a.symbol = s.symbol
        WHERE a.id = ?
        """,
        (payload.anomaly_id,),
    ).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Anomaly not found")

    news_rows = _ensure_evidence_for_anomaly(conn, row)
    sector_change = _get_sector_change_pct(conn, row["symbol"], row["date"])

    news_list = [
        {
            "timestamp": n["published_at"],
            "headline": n["headline"],
            "source": n["source"],
            "url": n["url"],
            "sentiment": n["sentiment"],
            "is_demo": bool(n.get("is_demo", 0)),
        }
        for n in news_rows
    ]

    llm_payload = {
        "symbol": row["symbol"],
        "company_name": row["company_name"],
        "date": row["date"],
        "price_change_pct": row["return_pct"],
        "price_z_score": row["z_score"],
        "volume_ratio": row["volume_ratio"],
        "sector_name": row["sector_name"],
        "sector_change_pct": sector_change,
        "sector_return_pct": sector_change,
        "market_return_pct": row["market_return"],
        "calculation_window": BASELINE_WINDOW,
        "event_category": row["event_category"],
        "relative_return_pct": row["relative_return"],
        "classification": row["classification"],
        "signal_tier": row["signal_tier"],
        "news_items": news_list,
    }

    try:
        report_md, mode = generate_investigation_report(llm_payload)
    except Exception:
        logger.exception("Report generation failed; using deterministic fallback")
        report_md, mode = build_fallback_report(llm_payload), "fallback"
    now = datetime.now(timezone.utc).isoformat()
    snapshot_ids = ",".join(str(n["id"]) for n in news_rows if "id" in n)

    conn.execute(
        """
        INSERT OR REPLACE INTO investigation_reports
        (anomaly_id, report_markdown, generation_mode, created_at, evidence_snapshot_ids)
        VALUES (?, ?, ?, ?, ?)
        """,
        (payload.anomaly_id, report_md, mode, now, snapshot_ids),
    )
    conn.commit()
    conn.close()

    return InvestigationResponse(
        anomaly_id=payload.anomaly_id,
        report_markdown=report_md,
        generation_mode=mode,
        created_at=now,
    )


@app.get("/api/replay", response_model=ReplayResponse)
def run_historical_replay(
    symbol: str = Query(..., examples=["SBIN.NS"]),
    date: str = Query(..., examples=["2026-12-16"]),
):
    sym = symbol.upper()
    conn = get_db_connection()

    rows = conn.execute(
        """
        SELECT date, open, high, low, close, volume, sector_close, market_close
        FROM historical_prices
        WHERE symbol = ? AND date <= ?
        ORDER BY date ASC
        """,
        (sym, date),
    ).fetchall()

    if not rows:
        conn.close()
        raise HTTPException(
            status_code=404, detail=f"No replay data found for {sym} up to {date}"
        )

    history = [
        PricePoint(
            date=r["date"],
            open=round(r["open"], 2),
            high=round(r["high"], 2),
            low=round(r["low"], 2),
            close=round(r["close"], 2),
            volume=int(r["volume"]),
            sector_close=(
                round(r["sector_close"], 2) if r["sector_close"] is not None else None
            ),
        )
        for r in rows[-90:]
    ]

    df = (
        pd.DataFrame([dict(r) for r in rows])
        .rename(
            columns={
                "open": "Open",
                "high": "High",
                "low": "Low",
                "close": "Close",
                "volume": "Volume",
            }
        )
        .set_index("date")
    )
    replay_result = run_replay_detection(df, date)

    anom_row = conn.execute(
        "SELECT id FROM anomalies WHERE symbol = ? AND date = ?",
        (sym, date),
    ).fetchone()

    anomaly: Optional[AnomalyDetail] = None
    if replay_result and replay_result["classification"] is not None:
        anomaly = AnomalyDetail(
            id=anom_row["id"] if anom_row else 0,
            symbol=sym,
            date=replay_result["date"],
            price_change_pct=replay_result["return_pct"],
            price_z_score=replay_result["z_score"],
            volume_ratio=replay_result["volume_ratio"],
            sector_change_pct=replay_result["sector_ret_pct"],
            market_return_pct=replay_result.get("market_ret_pct"),
            relative_return_pct=replay_result["relative_return"],
            classification=replay_result["classification"],
            signal_tier=replay_result["signal_tier"],
            ml_confirmed=False,
        )

    evidence: List[EvidenceItem] = []
    report_md: Optional[str] = None

    if anom_row:
        existing_rep = conn.execute(
            """
            SELECT report_markdown
            FROM investigation_reports
            WHERE anomaly_id = ? AND substr(created_at, 1, 10) <= ?
            """,
            (anom_row["id"], date),
        ).fetchone()
        if existing_rep:
            report_md = existing_rep["report_markdown"]

    conn.close()

    if anom_row:
        evidence = get_anomaly_evidence(anom_row["id"], cutoff_date=date).events

    return ReplayResponse(
        symbol=sym,
        as_of_date=date,
        banner=f"Replaying market state as of {date} - No future data used",
        anomaly=anomaly,
        history=history,
        evidence=evidence,
        report_markdown=report_md,
    )


@app.get("/api/anomalies/{anomaly_id}/similar", response_model=SimilarEventsResponse)
def get_similar_historical_events(
    anomaly_id: int, top_k: int = Query(default=3, ge=1, le=5)
):
    conn = get_db_connection()
    anom = conn.execute(
        "SELECT id, symbol, date FROM anomalies WHERE id = ?",
        (anomaly_id,),
    ).fetchone()
    if not anom:
        conn.close()
        raise HTTPException(status_code=404, detail="Anomaly not found")

    rows = conn.execute(
        """
        SELECT date, open, high, low, close, volume, sector_close
        FROM historical_prices
        WHERE symbol = ?
        ORDER BY date ASC
        """,
        (anom["symbol"],),
    ).fetchall()
    conn.close()

    df = (
        pd.DataFrame([dict(r) for r in rows])
        .rename(
            columns={
                "open": "Open",
                "high": "High",
                "low": "Low",
                "close": "Close",
                "volume": "Volume",
            }
        )
        .set_index("date")
    )

    result = find_similar_historical_events(df, anom["date"], top_k=top_k)

    return SimilarEventsResponse(
        anomaly_id=anomaly_id,
        symbol=anom["symbol"],
        target_date=anom["date"],
        matches=result["matches"],
        avg_5d_forward_return_pct=result["avg_5d_forward_return_pct"],
    )