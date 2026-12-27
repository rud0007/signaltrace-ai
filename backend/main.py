from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from ai_engine import generate_investigation_report
from database import get_db_connection, init_db
from news_service import fetch_news_for_date

import pandas as pd

from schemas import (
    AnomalyDetail,
    EvidenceItem,
    EvidenceResponse,
    InvestigationRequest,
    InvestigationResponse,
    PricePoint,
    ReplayResponse,
    StockSummary,
    SimilarEventsResponse,
)
from anomaly_engine import find_similar_historical_events


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="SignalTrace AI API",
    description="Explainable Market Anomaly & Event Intelligence System (NSE)",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _get_sector_change_pct(conn, symbol: str, date_str: str) -> float:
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
    return 0.0


def _build_anomaly_detail(conn, row) -> AnomalyDetail:
    sector_change = _get_sector_change_pct(conn, row["symbol"], row["date"])
    return AnomalyDetail(
        id=row["id"],
        symbol=row["symbol"],
        date=row["date"],
        price_change_pct=row["return_pct"],
        price_z_score=row["z_score"],
        volume_ratio=row["volume_ratio"],
        sector_change_pct=sector_change,
        relative_return_pct=row["relative_return"],
        classification=row["classification"],
        signal_tier=row["signal_tier"],
        ml_confirmed=bool(row["ml_confirmed"]) if "ml_confirmed" in row.keys() else False,
    )


@app.get("/")
def health_check():
    return {"status": "ok", "service": "SignalTrace AI Backend"}


@app.get("/api/stocks", response_model=List[StockSummary])
def list_stocks():
    conn = get_db_connection()
    stocks = conn.execute("SELECT * FROM stocks ORDER BY symbol").fetchall()
    result: List[StockSummary] = []

    for s in stocks:
        prices = conn.execute(
            """
            SELECT date, close FROM historical_prices
            WHERE symbol = ?
            ORDER BY date DESC
            LIMIT 2
            """,
            (s["symbol"],),
        ).fetchall()

        latest_price = round(prices[0]["close"], 2) if prices else None
        latest_ret = None
        if len(prices) == 2 and prices[1]["close"]:
            latest_ret = round(((prices[0]["close"] - prices[1]["close"]) / prices[1]["close"]) * 100, 2)

        anom = conn.execute(
            """
            SELECT z_score, volume_ratio, signal_tier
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
                latest_z_score=anom["z_score"] if anom else None,
                latest_volume_ratio=anom["volume_ratio"] if anom else None,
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
        raise HTTPException(status_code=404, detail=f"No price history found for {symbol}")

    # Return chronological order
    return [
        PricePoint(
            date=r["date"],
            open=round(r["open"], 2),
            high=round(r["high"], 2),
            low=round(r["low"], 2),
            close=round(r["close"], 2),
            volume=int(r["volume"]),
            sector_close=round(r["sector_close"], 2) if r["sector_close"] is not None else None,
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
def get_anomaly_evidence(anomaly_id: int):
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

    # Check cached news first
    cached_news = conn.execute(
        "SELECT * FROM news_articles WHERE anomaly_id = ? ORDER BY published_at ASC",
        (anomaly_id,),
    ).fetchall()

    news_items = [dict(n) for n in cached_news]
    if not news_items:
        fetched = fetch_news_for_date(row["company_name"], row["date"], max_items=5)
        for item in fetched:
            conn.execute(
                """
                INSERT INTO news_articles (anomaly_id, published_at, headline, source, url, sentiment)
                VALUES (?, ?, ?, ?, ?, ?)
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
        conn.commit()
        news_items = fetched

    conn.close()

    events: List[EvidenceItem] = []
    for n in news_items:
        events.append(
            EvidenceItem(
                timestamp=n["published_at"],
                event_type="news",
                title=n["headline"],
                details=f"Source: {n['source']} | Sentiment: {n['sentiment']}",
                source=n["source"],
                url=n["url"],
                sentiment=n["sentiment"],
            )
        )

    events.append(
        EvidenceItem(
            timestamp=f"{row['date']}T15:30:00+05:30",
            event_type="quantitative_fact",
            title=f"Close: {row['return_pct']}% | Z-Score: {row['z_score']} | Volume: {row['volume_ratio']}x",
            details=f"{row['sector_name']} moved {sector_change}% (relative return: {row['relative_return']}%). Classified as {row['classification']}.",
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

    # Return cached report if already generated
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

    sector_change = _get_sector_change_pct(conn, row["symbol"], row["date"])
    news_rows = conn.execute(
        "SELECT published_at, headline, source, url, sentiment FROM news_articles WHERE anomaly_id = ?",
        (payload.anomaly_id,),
    ).fetchall()

    news_list = [
        {
            "timestamp": n["published_at"],
            "headline": n["headline"],
            "source": n["source"],
            "url": n["url"],
            "sentiment": n["sentiment"],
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
        "relative_return_pct": row["relative_return"],
        "classification": row["classification"],
        "signal_tier": row["signal_tier"],
        "news_items": news_list,
    }

    report_md, mode = generate_investigation_report(llm_payload)
    now = datetime.now(timezone.utc).isoformat()

    conn.execute(
        """
        INSERT OR REPLACE INTO investigation_reports (anomaly_id, report_markdown, generation_mode, created_at)
        VALUES (?, ?, ?, ?)
        """,
        (payload.anomaly_id, report_md, mode, now),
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
    symbol: str = Query(..., example="M&M.NS"),
    date: str = Query(..., example="2025-11-10"),
):
    sym = symbol.upper()
    conn = get_db_connection()

    # Anti-leakage: strictly filter date <= selected date
    rows = conn.execute(
        """
        SELECT date, open, high, low, close, volume, sector_close
        FROM historical_prices
        WHERE symbol = ? AND date <= ?
        ORDER BY date DESC
        LIMIT 90
        """,
        (sym, date),
    ).fetchall()

    if not rows:
        conn.close()
        raise HTTPException(status_code=404, detail=f"No replay data found for {sym} up to {date}")

    history = [
        PricePoint(
            date=r["date"],
            open=round(r["open"], 2),
            high=round(r["high"], 2),
            low=round(r["low"], 2),
            close=round(r["close"], 2),
            volume=int(r["volume"]),
            sector_close=round(r["sector_close"], 2) if r["sector_close"] is not None else None,
        )
        for r in reversed(rows)
    ]

    anom_row = conn.execute(
        "SELECT * FROM anomalies WHERE symbol = ? AND date = ?",
        (sym, date),
    ).fetchone()

    anomaly = _build_anomaly_detail(conn, anom_row) if anom_row else None
    evidence: List[EvidenceItem] = []
    report_md: Optional[str] = None

    if anom_row:
        existing_rep = conn.execute(
            "SELECT report_markdown FROM investigation_reports WHERE anomaly_id = ?",
            (anom_row["id"],),
        ).fetchone()
        if existing_rep:
            report_md = existing_rep["report_markdown"]

    conn.close()

    if anom_row:
        evidence = get_anomaly_evidence(anom_row["id"]).events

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
def get_similar_historical_events(anomaly_id: int, top_k: int = Query(default=3, ge=1, le=5)):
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

    df = pd.DataFrame(
        [dict(r) for r in rows]
    ).rename(
        columns={
            "open": "Open",
            "high": "High",
            "low": "Low",
            "close": "Close",
            "volume": "Volume",
        }
    ).set_index("date")

    result = find_similar_historical_events(df, anom["date"], top_k=top_k)

    return SimilarEventsResponse(
        anomaly_id=anomaly_id,
        symbol=anom["symbol"],
        target_date=anom["date"],
        matches=result["matches"],
        avg_5d_forward_return_pct=result["avg_5d_forward_return_pct"],
    )