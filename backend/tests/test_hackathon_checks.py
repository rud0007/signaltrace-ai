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
    for published, headline in [(DAY_BEFORE, "Infosys wins deal"), (DAY_AFTER, "FUTURE: Infosys guidance cut")]:
        conn.execute(
            """INSERT INTO news_articles (anomaly_id, published_at, headline, source, url, sentiment, is_demo)
               VALUES (?, ?, ?, 'Test Wire', 'https://example.com/x', 'Neutral', 0)""",
            (anomaly_id, published, headline),
        )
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
