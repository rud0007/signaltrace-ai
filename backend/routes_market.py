import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import pandas as pd
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response

from data_mode import ai_mode, prices_mode
from database import get_db
from metrics import symbol_metrics
from news_service import classify_news_relevance
from schemas import HeatmapResponse, InvestigationRequest, PeersResponse

router = APIRouter(prefix="/api", tags=["System & Market"])

STALE_AFTER_DAYS = 7


def _freshness(latest_date: Optional[str]) -> Dict[str, Any]:
    """Age of the newest stored price row. `is_stale` is null when there is no data."""
    age_days: Optional[int] = None
    if latest_date:
        try:
            age_days = max(
                0, (datetime.now(timezone.utc).date() - datetime.fromisoformat(latest_date).date()).days
            )
        except ValueError:
            age_days = None
    return {
        "latest_market_date": latest_date,
        "age_days": age_days,
        "is_stale": (age_days > STALE_AFTER_DAYS) if age_days is not None else None,
        "stale_after_days": STALE_AFTER_DAYS,
        "market_timezone": "Asia/Kolkata",
        "checked_at": datetime.now(timezone.utc).isoformat(),
    }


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
        "data_freshness": _freshness(latest_date),
        "dependencies": {
            "market_data_mode": "cached_sqlite",
            "ai_mode": "gemini_live_with_fallback" if has_gemini_key else "deterministic_fallback",
            "price_basis": "unadjusted_close",
        },
        "data_mode": {"prices": prices_mode(), "ai": ai_mode()},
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
        news_total = conn.execute("SELECT COUNT(*) FROM news_articles").fetchone()[0]
        news_demo = conn.execute(
            "SELECT COUNT(*) FROM news_articles WHERE is_demo = 1"
        ).fetchone()[0]

    return {
        "market_date": latest_date,
        "tracked_stocks": total_stocks,
        "total_anomalies": total_anomalies,
        "latest_day_anomalies": recent_anomalies,
        "anomalies_by_tier": anomalies_by_tier,
        "retrieved_at": datetime.now(timezone.utc).isoformat(),
        "data_freshness": _freshness(latest_date),
        "data_mode": {
            "prices": prices_mode(),
            "news": (
                "none" if news_total == 0
                else "demo" if news_demo == news_total
                else "mixed" if news_demo
                else "cached"
            ),
            "ai": ai_mode(),
        },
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
            symbols = [
                s["symbol"]
                for s in conn.execute(
                    "SELECT symbol FROM stocks WHERE sector_name = ? ORDER BY symbol",
                    (sec["sector_name"],),
                ).fetchall()
            ]
            rows: list = []
            for sym in symbols:
                rows = conn.execute(
                    """
                    SELECT date, sector_close
                    FROM historical_prices
                    WHERE symbol = ? AND sector_close IS NOT NULL
                    ORDER BY date DESC
                    LIMIT 2
                    """,
                    (sym,),
                ).fetchall()
                if len(rows) == 2:
                    break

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
    """Latest return, Z-score, volume ratio and sector-relative return.

    Uses the same engine as anomaly detection and replay (`compute_indicators`),
    so values match those endpoints. Any metric that cannot be computed
    (short history, zero std dev, zero volume baseline, missing benchmark) is `null`.
    """
    sym = symbol.upper()
    with get_db() as conn:
        stock = conn.execute("SELECT * FROM stocks WHERE symbol = ?", (sym,)).fetchone()
        if not stock:
            raise HTTPException(status_code=404, detail=f"Stock {sym} not found")
        m = symbol_metrics(conn, sym)

    return {
        "symbol": sym,
        "market_date": m["date"],
        "return_pct": m["return_pct"],
        "return_zscore": m["z_score"],
        "volume_ratio": m["volume_ratio"],
        "sector_return_pct": m["sector_return_pct"],
        "relative_return_pct": m["relative_return_pct"],
        "calculation_window": m["calculation_window"],
        "retrieved_at": datetime.now(timezone.utc).isoformat(),
    }


# ---------------------------------------------------------------------------
# Bonus endpoints: peers, heatmap, markdown export
# ---------------------------------------------------------------------------

MIN_PEERS_FOR_VERDICT = 2
MIN_PEER_COVERAGE = 0.5


def _peer_metrics(conn, symbol: str, date: str) -> Dict[str, Optional[float]]:
    """Same-day metrics from the shared engine; all None if the symbol has no row on `date`."""
    m = symbol_metrics(conn, symbol, as_of=date)
    if m["date"] != date:
        return {"ret": None, "sector_ret": None, "vol_ratio": None}
    return {"ret": m["return_pct"], "sector_ret": m["sector_return_pct"], "vol_ratio": m["volume_ratio"]}


@router.get(
    "/anomalies/{anomaly_id}/peers",
    response_model=PeersResponse,
    tags=["Forensics"],
    summary="Same-day sector peer breakdown for an anomaly",
    responses={404: {"description": "Anomaly not found"}},
)
def get_anomaly_peers(anomaly_id: int) -> PeersResponse:
    """Compare the anomalous stock with its sector peers on the anomaly date.

    Each peer reports its daily return, its gap versus the sector index return,
    and its volume relative to its own prior 20-day median (same engine as the
    anomaly detector).

    `verdict` is `sector_wide` when at least half of the peers moved in the same
    direction by at least half as much as the subject stock, otherwise
    `company_specific`. It is `insufficient_data` when fewer than 2 peers have a
    usable return that day, or fewer than half of the sector's other stocks do
    (see `peer_count`, `peer_universe`, `peer_coverage`), because a sector-wide
    conclusion from so few stocks would be unsupported.

    `event_category` is the engine's stored 4-way classification (Company-specific,
    Sector-wide, Market-wide, Mixed / unconfirmed) and `market_return_pct` is the
    Nifty 50 return that day; both are `null` when unavailable. `verdict` is the
    peer-based view and can differ from `event_category`, which also uses the
    broad market.
    """
    with get_db() as conn:
        anom = conn.execute(
            """
            SELECT a.id, a.symbol, a.date, a.event_category, a.market_return, s.sector_name
            FROM anomalies a JOIN stocks s ON a.symbol = s.symbol
            WHERE a.id = ?
            """,
            (anomaly_id,),
        ).fetchone()
        if not anom:
            raise HTTPException(status_code=404, detail="Anomaly not found")

        members = conn.execute(
            "SELECT symbol, company_name FROM stocks WHERE sector_name = ? ORDER BY symbol",
            (anom["sector_name"],),
        ).fetchall()

        metrics = {m["symbol"]: _peer_metrics(conn, m["symbol"], anom["date"]) for m in members}

    subject = metrics.get(anom["symbol"]) or {"ret": None, "sector_ret": None}
    sector_ret = subject["sector_ret"]
    if sector_ret is None:
        sector_ret = next((v["sector_ret"] for v in metrics.values() if v["sector_ret"] is not None), None)

    items = []
    for m in members:
        v = metrics[m["symbol"]]
        ret = v["ret"]
        items.append(
            {
                "symbol": m["symbol"],
                "company_name": m["company_name"],
                "is_subject": m["symbol"] == anom["symbol"],
                "daily_return_pct": ret,
                "relative_gap_pct": round(ret - sector_ret, 2) if ret is not None and sector_ret is not None else None,
                "volume_ratio": v["vol_ratio"],
            }
        )

    others = [i["daily_return_pct"] for i in items if not i["is_subject"] and i["daily_return_pct"] is not None]
    peer_universe = sum(1 for i in items if not i["is_subject"])
    peer_count = len(others)
    coverage = round(peer_count / peer_universe, 2) if peer_universe else None

    peer_median = None
    if others:
        ordered = sorted(others)
        mid = len(ordered) // 2
        peer_median = round(ordered[mid] if len(ordered) % 2 else (ordered[mid - 1] + ordered[mid]) / 2, 2)

    subject_ret = subject["ret"]
    if (
        peer_count < MIN_PEERS_FOR_VERDICT
        or coverage is None
        or coverage < MIN_PEER_COVERAGE
        or subject_ret is None
        or subject_ret == 0
    ):
        verdict = "insufficient_data"
    else:
        aligned = [r for r in others if r * subject_ret > 0 and abs(r) >= abs(subject_ret) / 2]
        verdict = "sector_wide" if len(aligned) * 2 >= len(others) else "company_specific"

    return PeersResponse(
        anomaly_id=anom["id"],
        symbol=anom["symbol"],
        date=anom["date"],
        sector_name=anom["sector_name"],
        sector_return_pct=sector_ret,
        market_return_pct=anom["market_return"],
        event_category=anom["event_category"],
        peer_median_return_pct=peer_median,
        peer_count=peer_count,
        peer_universe=peer_universe,
        peer_coverage=coverage,
        verdict=verdict,
        verdict_basis=(
            "sector_wide if >=50% of peers moved the same direction by at least half the "
            "subject's absolute return; otherwise company_specific. insufficient_data if "
            f"fewer than {MIN_PEERS_FOR_VERDICT} peers, under {int(MIN_PEER_COVERAGE * 100)}% peer "
            "coverage, or no subject return."
        ),
        peers=items,
    )


@router.get(
    "/market/heatmap",
    response_model=HeatmapResponse,
    tags=["System & Market"],
    summary="Per-sector anomaly counts and average return/gap",
)
def market_heatmap() -> HeatmapResponse:
    """Aggregate stored anomalies by sector for heatmap rendering.

    Every tracked sector is listed. Sectors without anomalies have
    `anomaly_count` 0 and `null` averages, never a fake 0.0%.
    """
    with get_db() as conn:
        sectors = conn.execute(
            """
            SELECT sector_name, MIN(sector_index_symbol) AS sector_index_symbol
            FROM stocks GROUP BY sector_name ORDER BY sector_name
            """
        ).fetchall()
        stats = {
            r["sector_name"]: r
            for r in conn.execute(
                """
                SELECT s.sector_name, COUNT(*) AS n,
                       AVG(a.return_pct) AS avg_ret, AVG(a.relative_return) AS avg_gap
                FROM anomalies a JOIN stocks s ON a.symbol = s.symbol
                GROUP BY s.sector_name
                """
            ).fetchall()
        }
        tiers: Dict[str, Dict[str, int]] = {}
        for r in conn.execute(
            """
            SELECT s.sector_name, a.signal_tier, COUNT(*) AS n
            FROM anomalies a JOIN stocks s ON a.symbol = s.symbol
            GROUP BY s.sector_name, a.signal_tier
            """
        ).fetchall():
            tiers.setdefault(r["sector_name"], {})[r["signal_tier"]] = r["n"]

    out = []
    total = 0
    for sec in sectors:
        st = stats.get(sec["sector_name"])
        count = st["n"] if st else 0
        total += count
        out.append(
            {
                "sector_name": sec["sector_name"],
                "sector_index_symbol": sec["sector_index_symbol"],
                "anomaly_count": count,
                "avg_return_pct": round(st["avg_ret"], 2) if st else None,
                "avg_relative_gap_pct": round(st["avg_gap"], 2) if st else None,
                "anomalies_by_tier": tiers.get(sec["sector_name"], {}),
            }
        )
    return HeatmapResponse(total_anomalies=total, sectors=out)


def _fmt(value: Any, suffix: str = "") -> str:
    return f"{value}{suffix}" if value is not None else "unavailable"


@router.get(
    "/investigations/{anomaly_id}/export",
    tags=["Forensics"],
    summary="Download the investigation report as Markdown",
    responses={
        200: {"content": {"text/markdown": {}}, "description": "Markdown file attachment"},
        404: {"description": "Anomaly not found"},
    },
)
def export_investigation(
    anomaly_id: int,
    format: str = Query(default="md", pattern="^md$", description="Export format. Only `md` is supported."),
) -> Response:
    """Export a forensic report as a `.md` file: anomaly metrics, the exact
    evidence snapshot used for the report, and the 7-section AI/fallback analysis.

    If no report exists yet, one is generated first (same path as
    `POST /api/investigations`).
    """
    # Imported lazily: main imports this module at load time.
    from main import create_investigation

    with get_db() as conn:
        exists = conn.execute("SELECT 1 FROM anomalies WHERE id = ?", (anomaly_id,)).fetchone()
    if not exists:
        raise HTTPException(status_code=404, detail="Anomaly not found")

    create_investigation(InvestigationRequest(anomaly_id=anomaly_id))

    with get_db() as conn:
        a = conn.execute(
            """
            SELECT a.*, s.company_name, s.sector_name
            FROM anomalies a JOIN stocks s ON a.symbol = s.symbol WHERE a.id = ?
            """,
            (anomaly_id,),
        ).fetchone()
        rep = conn.execute(
            "SELECT * FROM investigation_reports WHERE anomaly_id = ?", (anomaly_id,)
        ).fetchone()
        ids = [int(i) for i in (rep["evidence_snapshot_ids"] or "").split(",") if i.strip().isdigit()]
        if ids:
            marks = ",".join("?" * len(ids))
            news = conn.execute(
                f"SELECT * FROM news_articles WHERE id IN ({marks}) ORDER BY published_at ASC", ids
            ).fetchall()
        else:
            news = []

    lines = [
        f"# SignalTrace AI Investigation: {a['company_name']} ({a['symbol']}) on {a['date']}",
        "",
        f"_Generated: {rep['created_at']} | Mode: {rep['generation_mode']}_",
        "",
        "## Anomaly Metrics",
        "",
        "| Metric | Value |",
        "|---|---|",
        f"| Daily return | {_fmt(a['return_pct'], '%')} |",
        f"| Return Z-score | {_fmt(a['z_score'])} |",
        f"| Volume ratio | {_fmt(a['volume_ratio'], 'x')} |",
        f"| {a['sector_name']} sector return | {_fmt(a['sector_return'], '%')} |",
        f"| Broad-market return | {_fmt(a['market_return'], '%')} |",
        f"| Relative return vs sector | {_fmt(a['relative_return'], '%')} |",
        f"| Classification | {a['classification']} |",
        f"| Event category | {_fmt(a['event_category'])} |",
        f"| Signal tier (rule-based signal strength, not a calibrated probability) | {a['signal_tier']} |",
        "",
        "## Evidence Snapshot",
        "",
    ]
    def _line(n) -> str:
        demo = " [DEMO]" if n["is_demo"] else ""
        return (
            f"- {n['published_at']} | {n['source']}{demo} | {n['sentiment']} | "
            f"[{n['headline']}]({n['url']})"
        )

    direct, context = [], []
    for n in news:
        kind = classify_news_relevance(n["headline"], a["company_name"], a["symbol"], a["sector_name"])
        if kind == "direct":
            direct.append(n)
        elif kind == "market_context":
            context.append(n)
    if direct:
        lines.extend(_line(n) for n in direct)
    else:
        lines.append("No relevant financial news was found in the retrieval window.")
    if context:
        lines += ["", "### Market and sector context (not company-specific)", ""]
        lines.extend(_line(n) for n in context)
    lines += ["", "## Analysis", "", rep["report_markdown"], ""]

    filename = f"signaltrace_{a['symbol'].replace('.', '_')}_{a['date']}.md"
    return Response(
        content="\n".join(lines),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
