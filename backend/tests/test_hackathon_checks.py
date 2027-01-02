"""
Hackathon QA checks. Every test runs against a throwaway SQLite file in
pytest's tmp_path; the real signaltrace.db is never opened, and no network
call is made (news fetching and Gemini HTTP are stubbed).
"""

import sqlite3
from datetime import date, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient

import ai_engine
import database
import main

CUTOFF = "2026-03-10"
DAY_BEFORE = "2026-03-09T10:00:00+05:30"
DAY_AFTER = "2026-03-11T10:00:00+05:30"


def _seed_prices(conn, symbol, sector_close, end=CUTOFF, days=30):
    end_d = date.fromisoformat(end)
    for i in range(days):
        d = (end_d - timedelta(days=days - 1 - i)).isoformat()
        close = 100 + i * 0.1 + (8 if i == days - 1 else 0)  # jump on last day
        conn.execute(
            """INSERT INTO historical_prices
               (symbol, date, open, high, low, close, volume, sector_close, market_close)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                symbol, d, close, close, close, close,
                1000 + (i % 3) * 10 if i < days - 1 else 5000,
                None if sector_close is None else 1000 + i * 0.5,
                2000 + i,
            ),
        )


def _add_stock(conn, symbol, name, sector, index):
    conn.execute(
        "INSERT INTO stocks (symbol, company_name, sector_name, sector_index_symbol) VALUES (?,?,?,?)",
        (symbol, name, sector, index),
    )


def _add_news(conn, anomaly_id, published, headline, url, is_demo=0):
    cur = conn.execute(
        """INSERT INTO news_articles (anomaly_id, published_at, headline, source, url, sentiment, is_demo)
           VALUES (?, ?, ?, 'Test Wire', ?, 'Neutral', ?)""",
        (anomaly_id, published, headline, url, is_demo),
    )
    return cur.lastrowid


@pytest.fixture()
def db_path(tmp_path, monkeypatch):
    path = tmp_path / "test_signaltrace.db"
    monkeypatch.setattr(database, "DB_PATH", path)
    assert path.name != "signaltrace.db"
    database.init_db()
    # Never hit the network for news in tests.
    monkeypatch.setattr(main, "fetch_news_for_date", lambda *a, **k: [])
    return path


@pytest.fixture()
def client(db_path):
    # No `with` block: skips lifespan so the offline CSV loader never runs.
    return TestClient(main.app)


@pytest.fixture()
def seeded(db_path):
    """IT sector (3 stocks) with one anomaly on CUTOFF for INFY.NS, plus Auto with no sector data."""
    conn = sqlite3.connect(db_path)
    for sym, name in [("INFY.NS", "Infosys"), ("TCS.NS", "TCS"), ("WIPRO.NS", "Wipro")]:
        _add_stock(conn, sym, name, "IT", "^CNXIT")
        _seed_prices(conn, sym, sector_close=True)
    _add_stock(conn, "MARUTI.NS", "Maruti Suzuki", "Auto", "^CNXAUTO")
    _seed_prices(conn, "MARUTI.NS", sector_close=None)
    cur = conn.execute(
        """INSERT INTO anomalies (symbol, date, return_pct, z_score, volume_ratio,
           relative_return, sector_return, market_return, classification, event_category, signal_tier)
           VALUES ('INFY.NS', ?, 7.9, 5.1, 5.0, 7.5, 0.4, 0.05, 'Company-Specific', 'Company-specific', 'High')""",
        (CUTOFF,),
    )
    anomaly_id = cur.lastrowid
    for n, (published, headline) in enumerate(
        [(DAY_BEFORE, "Infosys wins deal"), (DAY_AFTER, "FUTURE: Infosys guidance cut")]
    ):
        _add_news(conn, anomaly_id, published, headline, f"https://example.com/seed-{n}")
    conn.commit()
    conn.close()
    return anomaly_id


# ---------------------------------------------------------------- replay

def test_replay_does_not_leak_post_cutoff_news(client, seeded):
    resp = client.get("/api/replay", params={"symbol": "INFY.NS", "date": CUTOFF})
    assert resp.status_code == 200
    body = resp.json()

    titles = [e["title"] for e in body["evidence"]]
    assert "Infosys wins deal" in titles
    assert not any("FUTURE" in t for t in titles)
    assert all(e["timestamp"][:10] <= CUTOFF for e in body["evidence"])
    assert all(p["date"] <= CUTOFF for p in body["history"])
    assert "FUTURE" not in resp.text


# ---------------------------------------------------------------- gemini fallback

class _FakeClient:
    """Stand-in for httpx.Client used inside ai_engine."""

    def __init__(self, behavior):
        self.behavior = behavior

    def __call__(self, *a, **k):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def post(self, url, json=None):
        return self.behavior()


class _BadJsonResponse:
    status_code = 200

    def json(self):
        raise ValueError("Expecting value: line 1 column 1 (char 0)")


class _ServerError:
    status_code = 503

    def json(self):
        return {}


def _raise_timeout():
    raise httpx.ReadTimeout("timed out")


@pytest.mark.parametrize(
    "behavior",
    [lambda: _ServerError(), _raise_timeout, lambda: _BadJsonResponse()],
    ids=["api_failure", "timeout", "malformed_json"],
)
def test_gemini_failures_fall_back_to_deterministic_report(client, seeded, monkeypatch, behavior):
    monkeypatch.setattr(ai_engine, "GEMINI_API_KEY", "fake-key")
    monkeypatch.setattr(ai_engine.httpx, "Client", _FakeClient(behavior))

    resp = client.post("/api/investigations", json={"anomaly_id": seeded, "force_regenerate": True})
    assert resp.status_code == 200
    body = resp.json()
    assert body["generation_mode"] == "fallback"
    for n, title in enumerate(
        ["What Happened", "Unusual Signals Detected", "Sector Comparison",
         "Relevant News Identified", "Supporting Evidence",
         "System Confidence & Signal Strength", "Limitations"], start=1
    ):
        assert f"{n}. {title}" in body["report_markdown"]


def test_unexpected_generator_exception_still_returns_fallback(client, seeded, monkeypatch):
    def boom(_):
        raise RuntimeError("generator exploded")

    monkeypatch.setattr(main, "generate_investigation_report", boom)
    resp = client.post("/api/investigations", json={"anomaly_id": seeded, "force_regenerate": True})
    assert resp.status_code == 200
    assert resp.json()["generation_mode"] == "fallback"


# ---------------------------------------------------------------- evidence snapshot

def test_evidence_and_investigation_share_one_snapshot(client, seeded, db_path):
    ev = client.get(f"/api/anomalies/{seeded}/evidence").json()
    ev_headlines = sorted(e["title"] for e in ev["events"] if e["event_type"] == "news")

    inv = client.post("/api/investigations", json={"anomaly_id": seeded, "force_regenerate": True})
    assert inv.status_code == 200

    conn = sqlite3.connect(db_path)
    ids = conn.execute(
        "SELECT evidence_snapshot_ids FROM investigation_reports WHERE anomaly_id = ?", (seeded,)
    ).fetchone()[0]
    snap = sorted(
        r[0]
        for r in conn.execute(
            f"SELECT headline FROM news_articles WHERE id IN ({ids})"
        ).fetchall()
    )
    conn.close()

    assert ev_headlines == snap
    assert len(ev_headlines) == 2
    for headline in ev_headlines:
        assert headline in inv.json()["report_markdown"]


# ---------------------------------------------------------------- edge cases

def test_empty_database_returns_clean_200s(client):
    for path in ["/api/market/summary", "/api/market/sectors", "/api/anomalies", "/api/stocks", "/api/market/heatmap"]:
        assert client.get(path).status_code == 200, path

    summary = client.get("/api/market/summary").json()
    assert summary["market_date"] is None
    assert summary["total_anomalies"] == 0
    assert summary["anomalies_by_tier"] == {}
    assert client.get("/api/market/sectors").json() == []
    assert client.get("/api/anomalies").json() == []
    assert client.get("/api/stocks").json() == []


def test_missing_sector_data_is_null_not_zero(client, db_path):
    conn = sqlite3.connect(db_path)
    _add_stock(conn, "MARUTI.NS", "Maruti Suzuki", "Auto", "^CNXAUTO")
    _seed_prices(conn, "MARUTI.NS", sector_close=None)
    conn.commit()
    conn.close()

    assert client.get("/api/market/summary").status_code == 200
    sectors = client.get("/api/market/sectors")
    assert sectors.status_code == 200
    auto = next(s for s in sectors.json() if s["sector_name"] == "Auto")
    assert auto["sector_return_pct"] is None
    assert auto["source_basis"] == "unavailable"
    assert client.get("/api/anomalies").json() == []

    heat = client.get("/api/market/heatmap").json()
    auto_heat = next(s for s in heat["sectors"] if s["sector_name"] == "Auto")
    assert auto_heat["anomaly_count"] == 0
    assert auto_heat["avg_return_pct"] is None


# ---------------------------------------------------------------- bonus endpoints

def test_peers_breakdown(client, seeded):
    resp = client.get(f"/api/anomalies/{seeded}/peers")
    assert resp.status_code == 200
    body = resp.json()
    assert body["sector_name"] == "IT"
    assert {p["symbol"] for p in body["peers"]} == {"INFY.NS", "TCS.NS", "WIPRO.NS"}
    subject = next(p for p in body["peers"] if p["is_subject"])
    assert subject["symbol"] == "INFY.NS"
    assert subject["daily_return_pct"] is not None
    assert subject["relative_gap_pct"] is not None
    assert subject["volume_ratio"] is not None
    assert body["verdict"] in {"sector_wide", "company_specific"}


def test_peers_unknown_anomaly_is_404(client, db_path):
    resp = client.get("/api/anomalies/9999/peers")
    assert resp.status_code == 404


def test_heatmap_aggregates_by_sector(client, seeded):
    body = client.get("/api/market/heatmap").json()
    assert body["total_anomalies"] == 1
    it = next(s for s in body["sectors"] if s["sector_name"] == "IT")
    assert it["anomaly_count"] == 1
    assert it["avg_return_pct"] == 7.9
    assert it["avg_relative_gap_pct"] == 7.5
    assert it["anomalies_by_tier"] == {"High": 1}


def test_markdown_export(client, seeded):
    resp = client.get(f"/api/investigations/{seeded}/export", params={"format": "md"})
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/markdown")
    assert ".md" in resp.headers["content-disposition"]
    text = resp.text
    for heading in ["## Anomaly Metrics", "## Evidence Snapshot", "## Analysis"]:
        assert heading in text
    assert "7. Limitations" in text
    assert "Infosys wins deal" in text


def test_export_unknown_anomaly_is_404_and_bad_format_rejected(client, seeded):
    assert client.get("/api/investigations/9999/export").status_code == 404
    assert client.get(f"/api/investigations/{seeded}/export", params={"format": "pdf"}).status_code == 422


# ---------------------------------------------------------------- polish

def test_unexpected_error_returns_structured_json_with_cors(db_path, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("secret internal detail")

    monkeypatch.setattr(main, "get_db_connection", boom)
    c = TestClient(main.app, raise_server_exceptions=False)
    resp = c.get("/api/stocks", headers={"Origin": "http://localhost:5174"})
    assert resp.status_code == 500
    assert resp.json()["error"] == "internal_server_error"
    assert "secret" not in resp.text
    assert resp.headers["access-control-allow-origin"] == "http://localhost:5174"


def test_default_cors_origins_cover_both_dev_ports():
    for origin in [
        "http://localhost:5173", "http://127.0.0.1:5173",
        "http://localhost:5174", "http://127.0.0.1:5174",
    ]:
        assert origin in main.DEFAULT_DEV_ORIGINS.split(",")


def test_no_openapi_deprecation_warnings(client):
    assert client.get("/openapi.json").status_code == 200


# ---------------------------------------------------------------- market context sync

def _payload(**over):
    base = {
        "symbol": "INFY.NS", "company_name": "Infosys", "date": CUTOFF,
        "price_change_pct": 7.9, "price_z_score": 5.1, "volume_ratio": 5.0,
        "sector_name": "IT", "sector_change_pct": 0.4, "sector_return_pct": 0.4,
        "market_return_pct": -0.35, "calculation_window": 20,
        "event_category": "Company-specific", "relative_return_pct": 7.5,
        "classification": "Company-Specific", "signal_tier": "High", "news_items": [],
    }
    base.update(over)
    return base


def test_fallback_report_includes_market_context():
    report = ai_engine.build_fallback_report(_payload())
    assert "Nifty 50 broad market changed by -0.35%" in report
    assert "IT changed by 0.4%" in report
    assert "20 trading sessions" in report
    assert "Event category: Company-specific" in report
    for n in range(1, 8):
        assert f"{n}. " in report


def test_fallback_report_handles_missing_market_context():
    report = ai_engine.build_fallback_report(
        _payload(market_return_pct=None, sector_return_pct=None, sector_change_pct=None,
                 calculation_window=None, event_category=None)
    )
    assert "Nifty 50 broad market changed by unavailable" in report
    assert "IT changed by unavailable" in report
    assert "calculation window: unavailable" in report
    assert "Event category: unavailable" in report
    assert "None" not in report


def test_sector_return_falls_back_to_legacy_sector_change_pct():
    legacy = _payload(sector_return_pct=None, sector_change_pct=1.2)
    assert "IT changed by 1.2%" in ai_engine.build_fallback_report(legacy)


def test_gemini_prompt_carries_market_context(client, seeded, monkeypatch):
    sent = {}

    class Capture(_FakeClient):
        def post(self, url, json=None):
            sent["body"] = json
            return _ServerError()

    monkeypatch.setattr(ai_engine, "GEMINI_API_KEY", "fake-key")
    monkeypatch.setattr(ai_engine.httpx, "Client", Capture(None))
    resp = client.post("/api/investigations", json={"anomaly_id": seeded, "force_regenerate": True})
    assert resp.status_code == 200

    prompt = sent["body"]["contents"][0]["parts"][0]["text"]
    assert '"market_return_pct": 0.05' in prompt
    assert '"sector_return_pct":' in prompt
    assert '"calculation_window": 20' in prompt
    assert '"event_category": "Company-specific"' in prompt
    # Same context reaches the fallback report stored for the anomaly.
    assert "Nifty 50 broad market changed by 0.05%" in resp.json()["report_markdown"]
    assert "Event category: Company-specific" in resp.json()["report_markdown"]


def test_peers_exposes_event_category_and_keeps_existing_fields(client, seeded, db_path):
    body = client.get(f"/api/anomalies/{seeded}/peers").json()
    assert body["event_category"] == "Company-specific"
    assert body["market_return_pct"] == 0.05
    for key in ["verdict", "verdict_basis", "sector_return_pct", "peer_median_return_pct", "peers"]:
        assert key in body

    conn = sqlite3.connect(db_path)
    conn.execute("UPDATE anomalies SET event_category = NULL, market_return = NULL WHERE id = ?", (seeded,))
    conn.commit()
    conn.close()
    body = client.get(f"/api/anomalies/{seeded}/peers").json()
    assert body["event_category"] is None
    assert body["market_return_pct"] is None


# ================================================================ review checklist hardening
import numpy as np
import pandas as pd

from anomaly_engine import compute_indicators, latest_metrics
from replay_utils import published_by_cutoff, replay_cutoff_iso


def _frame(closes, volumes=None, sector=None, market=None):
    n = len(closes)
    idx = [(date(2026, 1, 1) + timedelta(days=i)).isoformat() for i in range(n)]
    return pd.DataFrame(
        {
            "Close": closes,
            "Volume": volumes if volumes is not None else [1000] * n,
            "sector_close": sector if sector is not None else [float(c) for c in closes],
            "market_close": market if market is not None else [float(c) for c in closes],
        },
        index=idx,
    )


# ---------------------------------------------------------------- 1/4/9: engine data quality

def test_engine_zero_std_is_nan_not_inf_or_zero():
    out = compute_indicators(_frame([100.0] * 30))
    assert out["z_score"].isna().all()
    assert not np.isinf(out[["z_score", "vol_ratio"]].to_numpy(dtype=float)).any()


def test_engine_zero_volume_baseline_and_zero_volume_day():
    out = compute_indicators(_frame([100 + i for i in range(30)], volumes=[0] * 29 + [500]))
    assert pd.isna(out["vol_ratio"].iloc[-1])
    out = compute_indicators(_frame([100 + i for i in range(30)], volumes=[1000] * 29 + [0]))
    assert pd.isna(out["vol_ratio"].iloc[-1])  # incomplete session: no fake 0.0x


def test_engine_insufficient_history_and_missing_benchmarks():
    short = compute_indicators(_frame([100 + i for i in range(10)]))
    assert short["z_score"].isna().all() and short["vol_ratio"].isna().all()

    closes = [100 + (i % 5) for i in range(30)]
    out = compute_indicators(_frame(closes, sector=[np.nan] * 30, market=[np.nan] * 30))
    assert pd.isna(out["sector_ret_pct"].iloc[-1])
    assert pd.isna(out["rel_return_pct"].iloc[-1])
    assert pd.isna(out["market_ret_pct"].iloc[-1])


def test_engine_invalid_prices_do_not_become_returns():
    closes = [100.0] * 10 + [0.0, -5.0, np.nan] + [100.0] * 17
    out = compute_indicators(_frame(closes))
    assert not np.isinf(out["return_pct"].to_numpy(dtype=float)).any()
    assert out["return_pct"].iloc[10:14].isna().all()


def test_latest_metrics_empty_duplicates_and_as_of():
    assert latest_metrics(pd.DataFrame())["return_pct"] is None
    df = _frame([100 + (i % 7) for i in range(40)])
    dup = pd.concat([df, df.iloc[[-1]]])
    assert latest_metrics(dup)["date"] == df.index[-1]
    spiked = df.copy()
    spiked.iloc[-1, spiked.columns.get_loc("Close")] = 500.0
    as_of = df.index[-2]
    assert latest_metrics(spiked, as_of=as_of) == latest_metrics(df, as_of=as_of)
    assert latest_metrics(df, as_of="1999-01-01")["date"] is None


# ---------------------------------------------------------------- 1: no drift between endpoints

def test_stock_metrics_match_engine_and_stock_list(client, seeded, db_path):
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    import metrics as metrics_mod

    expected = metrics_mod.symbol_metrics(conn, "INFY.NS")
    conn.close()

    m = client.get("/api/stocks/INFY.NS/metrics").json()
    assert m["return_pct"] == expected["return_pct"]
    assert m["return_zscore"] == expected["z_score"]
    assert m["volume_ratio"] == expected["volume_ratio"]
    assert m["sector_return_pct"] == expected["sector_return_pct"]
    assert m["calculation_window"] == 20

    listed = next(s for s in client.get("/api/stocks").json() if s["symbol"] == "INFY.NS")
    assert listed["latest_z_score"] == expected["z_score"]
    assert listed["latest_volume_ratio"] == expected["volume_ratio"]

    peers = client.get(f"/api/anomalies/{seeded}/peers").json()
    subject = next(p for p in peers["peers"] if p["is_subject"])
    assert subject["daily_return_pct"] == expected["return_pct"]
    assert subject["volume_ratio"] == expected["volume_ratio"]


def _seed_custom(db_path, symbol, closes, volumes, sector_close=True):
    conn = sqlite3.connect(db_path)
    _add_stock(conn, symbol, symbol, "Misc", "^MISC")
    for i, (c, v) in enumerate(zip(closes, volumes)):
        d = (date(2026, 1, 1) + timedelta(days=i)).isoformat()
        conn.execute(
            """INSERT INTO historical_prices (symbol, date, open, high, low, close, volume, sector_close, market_close)
               VALUES (?,?,?,?,?,?,?,?,NULL)""",
            (symbol, d, c, c, c, c, v, 100.0 + i if sector_close else None),
        )
    conn.commit()
    conn.close()


@pytest.mark.parametrize(
    "closes,volumes",
    [
        ([100.0, 101.0, 102.0], [10, 10, 10]),                 # insufficient history
        ([100.0] * 30, [1000] * 30),                            # zero std dev
        ([100.0 + (i % 4) for i in range(30)], [0] * 30),       # zero volume baseline
        ([100.0 + (i % 4) for i in range(29)] + [104.0], [1000] * 29 + [0]),  # incomplete session
    ],
    ids=["short_history", "zero_std", "zero_volume_baseline", "zero_volume_today"],
)
def test_stock_endpoints_return_null_for_bad_data(client, db_path, closes, volumes):
    _seed_custom(db_path, "BAD.NS", closes, volumes)
    resp = client.get("/api/stocks/BAD.NS/metrics")
    assert resp.status_code == 200
    body = resp.json()
    if len(closes) < 21:
        assert body["return_zscore"] is None and body["volume_ratio"] is None
    if closes[-1] == closes[0] and len(set(closes)) == 1:
        assert body["return_zscore"] is None
    if volumes[-1] == 0:
        assert body["volume_ratio"] is None
    listed = client.get("/api/stocks")
    assert listed.status_code == 200
    assert client.get("/api/stocks/NOPE.NS/metrics").status_code == 404


def test_missing_sector_benchmark_gives_null_relative_return(client, db_path):
    closes = [100.0 + (i % 5) for i in range(30)]
    _seed_custom(db_path, "NOSEC.NS", closes, [1000] * 30, sector_close=False)
    body = client.get("/api/stocks/NOSEC.NS/metrics").json()
    assert body["sector_return_pct"] is None
    assert body["relative_return_pct"] is None
    assert body["return_pct"] is not None


# ---------------------------------------------------------------- 2/10: 15:30 IST replay cutoff

@pytest.mark.parametrize(
    "published,allowed",
    [
        ("2026-03-10T15:29:00+05:30", True),
        ("2026-03-10T15:30:00+05:30", True),
        ("2026-03-10T15:31:00+05:30", False),
        ("2026-03-10T09:59:00+00:00", True),    # 15:29 IST
        ("2026-03-10T10:01:00+00:00", False),   # 15:31 IST
        ("2026-03-10T09:59:00Z", True),
        ("2026-03-10T10:00:01", False),         # naive is read as UTC (later in IST)
        ("2026-03-10T00:00:00+00:00", False),   # loader's "no time given" placeholder
        ("2026-03-10", False),                  # date-only on the cutoff day is ambiguous
        ("2026-03-09", True),                   # date-only on an earlier day is safe
        ("2026-03-11T01:00:00+05:30", False),
        ("not a timestamp", False),
        ("", False),
        (None, False),
    ],
)
def test_published_by_cutoff_rules(published, allowed):
    assert published_by_cutoff(published, CUTOFF) is allowed


def test_replay_blocks_news_after_1530_ist_on_replay_day(client, seeded, db_path):
    conn = sqlite3.connect(db_path)
    _add_news(conn, seeded, "2026-03-10T15:29:00+05:30", "Infosys at 15:29", "https://example.com/a")
    _add_news(conn, seeded, "2026-03-10T15:31:00+05:30", "Infosys at 15:31", "https://example.com/b")
    _add_news(conn, seeded, "2026-03-10", "Infosys date only", "https://example.com/c")
    _add_news(conn, seeded, "2026-03-10T10:01:00+00:00", "Infosys utc 15:31", "https://example.com/d")
    conn.commit()
    conn.close()

    body = client.get("/api/replay", params={"symbol": "INFY.NS", "date": CUTOFF}).json()
    titles = {e["title"] for e in body["evidence"]}
    assert "Infosys at 15:29" in titles
    assert not titles & {"Infosys at 15:31", "Infosys date only", "Infosys utc 15:31"}
    assert body["cutoff_timestamp"] == "2026-03-10T15:30:00+05:30" == replay_cutoff_iso(CUTOFF)

    direct = client.get(f"/api/anomalies/{seeded}/evidence", params={"cutoff_date": CUTOFF}).json()
    assert "Infosys at 15:29" in {e["title"] for e in direct["events"]}
    assert "Infosys at 15:31" not in {e["title"] for e in direct["events"]}


def test_replay_never_uses_future_prices(client, seeded, db_path):
    baseline = client.get("/api/replay", params={"symbol": "INFY.NS", "date": CUTOFF}).json()

    conn = sqlite3.connect(db_path)
    for i in range(1, 4):
        d = (date.fromisoformat(CUTOFF) + timedelta(days=i)).isoformat()
        conn.execute(
            """INSERT INTO historical_prices (symbol, date, open, high, low, close, volume, sector_close, market_close)
               VALUES ('INFY.NS', ?, 9999, 9999, 9999, 9999, 99999999, 99999, 99999)""",
            (d,),
        )
    conn.commit()
    conn.close()

    after = client.get("/api/replay", params={"symbol": "INFY.NS", "date": CUTOFF}).json()
    assert max(p["date"] for p in after["history"]) == CUTOFF
    assert after["history"] == baseline["history"]
    assert after["anomaly"] == baseline["anomaly"]
    assert "9999" not in str(after["history"])


def test_replay_hides_reports_written_after_cutoff(client, seeded, db_path):
    conn = sqlite3.connect(db_path)
    conn.execute(
        """INSERT INTO investigation_reports (anomaly_id, report_markdown, generation_mode, created_at)
           VALUES (?, 'LATE REPORT', 'fallback', '2026-03-10T10:05:00+00:00')""",  # 15:35 IST
        (seeded,),
    )
    conn.commit()
    conn.close()
    params = {"symbol": "INFY.NS", "date": CUTOFF}
    assert client.get("/api/replay", params=params).json()["report_markdown"] is None

    conn = sqlite3.connect(db_path)
    conn.execute("UPDATE investigation_reports SET created_at = '2026-03-10T09:55:00+00:00'")  # 15:25 IST
    conn.commit()
    conn.close()
    assert client.get("/api/replay", params=params).json()["report_markdown"] == "LATE REPORT"


def test_replay_input_validation(client, seeded):
    assert client.get("/api/replay", params={"symbol": "INFY.NS", "date": "10-03-2026"}).status_code == 422
    assert client.get("/api/replay", params={"symbol": "INFY.NS", "date": "2026-13-45"}).status_code == 422
    assert client.get("/api/replay", params={"symbol": "NOPE.NS", "date": CUTOFF}).status_code == 404
    assert client.get("/api/replay", params={"symbol": "INFY.NS", "date": "2020-01-01"}).status_code == 404
    bad = client.get(f"/api/anomalies/{seeded}/evidence", params={"cutoff_date": "garbage"})
    assert bad.status_code == 422


# ---------------------------------------------------------------- 3: news relevance

def test_irrelevant_news_is_excluded_and_context_is_separated(client, seeded, db_path):
    conn = sqlite3.connect(db_path)
    _add_news(conn, seeded, DAY_BEFORE, "Celebrity wedding dominates weekend headlines", "https://example.com/gossip")
    _add_news(conn, seeded, DAY_BEFORE, "Nifty IT index rallies as US yields ease", "https://example.com/context")
    conn.commit()
    conn.close()

    ev = client.get(f"/api/anomalies/{seeded}/evidence").json()
    direct_titles = [e["title"] for e in ev["events"] if e["event_type"] == "news"]
    context_titles = [e["title"] for e in ev["market_context"]]
    assert "Infosys wins deal" in direct_titles
    assert "Nifty IT index rallies as US yields ease" not in direct_titles
    assert context_titles == ["Nifty IT index rallies as US yields ease"]
    assert all(e["relevance"] == "direct" for e in ev["events"] if e["event_type"] == "news")
    assert "Celebrity" not in str(ev)

    report = client.post("/api/investigations", json={"anomaly_id": seeded, "force_regenerate": True}).json()
    md = report["report_markdown"]
    assert "Celebrity" not in md
    assert "Market/sector context (not company-specific)" in md
    assert md.index("Infosys wins deal") < md.index("Market/sector context")
    assert md.index("Market/sector context") < md.index("Nifty IT index rallies")


def test_duplicate_news_rows_are_collapsed(client, seeded, db_path):
    conn = sqlite3.connect(db_path)
    _add_news(conn, seeded, DAY_BEFORE, "Infosys wins deal!", "https://example.com/dup?utm_source=x")
    _add_news(conn, seeded, DAY_BEFORE, "Infosys wins deal", "https://example.com/seed-0")
    conn.commit()
    conn.close()
    ev = client.get(f"/api/anomalies/{seeded}/evidence").json()
    assert [e["title"] for e in ev["events"] if e["event_type"] == "news"].count("Infosys wins deal") == 1


def test_news_provider_failure_does_not_break_evidence(client, db_path, monkeypatch):
    conn = sqlite3.connect(db_path)
    _add_stock(conn, "INFY.NS", "Infosys", "IT", "^CNXIT")
    cur = conn.execute(
        """INSERT INTO anomalies (symbol, date, return_pct, z_score, volume_ratio, relative_return,
           classification, signal_tier) VALUES ('INFY.NS', ?, 3, 3, 3, 3, 'x', 'High Signal')""",
        (CUTOFF,),
    )
    anomaly_id = cur.lastrowid
    conn.commit()
    conn.close()

    def down(*a, **k):
        raise httpx.ConnectError("provider down")

    monkeypatch.setattr(main, "fetch_news_for_date", down)
    resp = client.get(f"/api/anomalies/{anomaly_id}/evidence")
    assert resp.status_code == 200
    assert [e["event_type"] for e in resp.json()["events"]] == ["quantitative_fact"]
    assert client.post("/api/investigations", json={"anomaly_id": anomaly_id}).status_code == 200


def test_live_fetch_keeps_only_relevant_items_and_records_ids(client, seeded, db_path, monkeypatch):
    conn = sqlite3.connect(db_path)
    conn.execute("DELETE FROM news_articles")
    conn.commit()
    conn.close()
    monkeypatch.setattr(
        main,
        "fetch_news_for_date",
        lambda *a, **k: [
            {"published_at": DAY_BEFORE, "headline": "Infosys signs cloud deal", "source": "Wire",
             "url": "https://example.com/live1", "sentiment": "Neutral"},
            {"published_at": DAY_BEFORE, "headline": "Local sports roundup", "source": "Wire",
             "url": "https://example.com/live2", "sentiment": "Neutral"},
        ],
    )
    inv = client.post("/api/investigations", json={"anomaly_id": seeded, "force_regenerate": True}).json()
    assert inv["data_mode"]["news"] == "live"
    conn = sqlite3.connect(db_path)
    ids = conn.execute("SELECT evidence_snapshot_ids FROM investigation_reports").fetchone()[0]
    stored = conn.execute("SELECT headline FROM news_articles").fetchall()
    conn.close()
    assert ids and len(ids.split(",")) == 1
    assert stored == [("Infosys signs cloud deal",)]


# ---------------------------------------------------------------- 6: peer coverage

def test_peers_full_coverage_reports_counts(client, seeded):
    body = client.get(f"/api/anomalies/{seeded}/peers").json()
    assert body["peer_count"] == 2 and body["peer_universe"] == 2 and body["peer_coverage"] == 1.0
    assert body["verdict"] in {"sector_wide", "company_specific"}


def test_peers_low_coverage_is_insufficient_data_not_sector_wide(client, seeded, db_path):
    conn = sqlite3.connect(db_path)
    conn.execute("DELETE FROM historical_prices WHERE symbol IN ('TCS.NS','WIPRO.NS') AND date = ?", (CUTOFF,))
    conn.commit()
    conn.close()
    body = client.get(f"/api/anomalies/{seeded}/peers").json()
    assert body["peer_count"] == 0
    assert body["peer_coverage"] == 0.0
    assert body["verdict"] == "insufficient_data"
    assert body["peer_median_return_pct"] is None
    assert len(body["peers"]) == 3  # existing shape preserved


def test_peers_single_peer_is_insufficient_data(client, seeded, db_path):
    conn = sqlite3.connect(db_path)
    conn.execute("DELETE FROM historical_prices WHERE symbol = 'WIPRO.NS' AND date = ?", (CUTOFF,))
    conn.commit()
    conn.close()
    body = client.get(f"/api/anomalies/{seeded}/peers").json()
    assert body["peer_count"] == 1 and body["peer_coverage"] == 0.5
    assert body["verdict"] == "insufficient_data"


def test_peers_sector_with_no_other_stocks(client, db_path):
    conn = sqlite3.connect(db_path)
    _add_stock(conn, "SOLO.NS", "Solo Ltd", "Solo", "^SOLO")
    _seed_prices(conn, "SOLO.NS", sector_close=True)
    cur = conn.execute(
        """INSERT INTO anomalies (symbol, date, return_pct, z_score, volume_ratio, relative_return,
           classification, signal_tier) VALUES ('SOLO.NS', ?, 3, 3, 3, 3, 'x', 'High Signal')""",
        (CUTOFF,),
    )
    conn.commit()
    anomaly_id = cur.lastrowid
    conn.close()
    body = client.get(f"/api/anomalies/{anomaly_id}/peers").json()
    assert body["peer_universe"] == 0 and body["peer_coverage"] is None
    assert body["verdict"] == "insufficient_data"


# ---------------------------------------------------------------- 7: confidence terminology

def test_fallback_separates_signal_strength_from_probability():
    report = ai_engine.build_fallback_report(_payload(news_items=[]))
    section6 = report.split("6. System Confidence & Signal Strength:")[1].split("7. Limitations")[0]
    assert "Signal strength" in section6
    assert "Evidence completeness" in section6
    assert "0 company-specific news item(s)" in section6
    assert "Neither is a statistically calibrated probability" in section6
    assert "%" not in section6


def test_prompt_forbids_calibrated_confidence_claims():
    assert "Never present either as a statistical probability" in ai_engine.SYSTEM_PROMPT


# ---------------------------------------------------------------- 8/11/12: transparency & consistency

def test_data_mode_on_evidence_replay_investigation(client, seeded, db_path):
    ev = client.get(f"/api/anomalies/{seeded}/evidence").json()
    assert ev["data_mode"]["news"] == "cached"
    assert ev["data_mode"]["prices"] in {"cached", "offline"}
    assert ev["data_mode"]["ai"] in {"live_llm", "deterministic_fallback"}

    rep = client.get("/api/replay", params={"symbol": "INFY.NS", "date": CUTOFF}).json()
    assert rep["data_mode"]["news"] == "cached"

    inv = client.post("/api/investigations", json={"anomaly_id": seeded, "force_regenerate": True}).json()
    assert inv["data_mode"]["ai"] in {"live_llm", "deterministic_fallback"}
    cached = client.post("/api/investigations", json={"anomaly_id": seeded}).json()
    assert cached["data_mode"]["news"] == "cached"

    conn = sqlite3.connect(db_path)
    conn.execute("UPDATE news_articles SET is_demo = 1")
    conn.commit()
    conn.close()
    assert client.get(f"/api/anomalies/{seeded}/evidence").json()["data_mode"]["news"] == "demo"
    demo_items = [e for e in client.get(f"/api/anomalies/{seeded}/evidence").json()["events"] if e["event_type"] == "news"]
    assert all(e["is_demo"] for e in demo_items)  # existing flag untouched


def test_summary_and_health_expose_freshness_and_mode(client, seeded):
    s = client.get("/api/market/summary").json()
    assert s["market_date"] == CUTOFF  # existing field unchanged
    assert s["data_freshness"]["latest_market_date"] == CUTOFF
    assert isinstance(s["data_freshness"]["age_days"], int) and s["data_freshness"]["age_days"] >= 0
    assert isinstance(s["data_freshness"]["is_stale"], bool)
    assert s["data_freshness"]["market_timezone"] == "Asia/Kolkata"
    assert s["data_mode"]["news"] == "cached"

    h = client.get("/api/system/health").json()
    assert h["data_freshness"]["latest_market_date"] == CUTOFF
    assert h["dependencies"]["price_basis"] == "unadjusted_close"
    assert h["dependencies"]["market_data_mode"] == "cached_sqlite"  # existing value unchanged


def test_empty_db_freshness_is_null(client):
    s = client.get("/api/market/summary").json()
    assert s["data_freshness"]["is_stale"] is None and s["data_freshness"]["age_days"] is None
    assert s["data_mode"]["news"] == "none"


def test_timestamps_are_iso8601_with_explicit_offsets(client, seeded):
    ev = client.get(f"/api/anomalies/{seeded}/evidence").json()
    fact = next(e for e in ev["events"] if e["event_type"] == "quantitative_fact")
    assert fact["timestamp"].endswith("+05:30")
    inv = client.post("/api/investigations", json={"anomaly_id": seeded, "force_regenerate": True}).json()
    assert inv["created_at"].endswith("+00:00")
    assert client.get("/api/market/summary").json()["retrieved_at"].endswith("+00:00")


def test_loader_survives_provider_exception(monkeypatch, tmp_path):
    import loader

    monkeypatch.setattr(loader, "DATA_DIR", tmp_path)
    (tmp_path / "X.csv").write_text("Date,Open,High,Low,Close,Volume\n2026-01-01,1,1,1,1,10\n")

    def boom(*a, **k):
        raise RuntimeError("yfinance down")

    monkeypatch.setattr(loader.yf, "download", boom)
    df = loader._fetch_or_load_df("X", "1y", use_offline=False)
    assert len(df) == 1  # fell back to the cached CSV
    assert loader._fetch_or_load_df("MISSING", "1y", use_offline=False).empty
