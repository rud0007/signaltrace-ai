import numpy as np
import pandas as pd

from anomaly_engine import (
    build_calculation_explanation,
    classify_anomaly,
    classify_event_category,
    compute_indicators,
    run_replay_detection,
)
from database import get_db_connection


def _make_synthetic_df(n: int = 35, constant_price: bool = False) -> pd.DataFrame:
    dates = pd.bdate_range("2026-01-01", periods=n).strftime("%Y-%m-%d")
    rng = np.random.default_rng(42)
    if constant_price:
        close = np.full(n, 100.0)
    else:
        returns = rng.normal(0.001, 0.01, size=n)
        close = 100.0 * np.cumprod(1.0 + returns)

    sector_close = 1000.0 * np.cumprod(1.0 + rng.normal(0.0005, 0.006, size=n))
    market_close = 22000.0 * np.cumprod(1.0 + rng.normal(0.0004, 0.005, size=n))
    volume = np.full(n, 1_000_000, dtype=float)

    return pd.DataFrame(
        {
            "Open": close,
            "High": close * 1.01,
            "Low": close * 0.99,
            "Close": close,
            "Volume": volume,
            "sector_close": sector_close,
            "market_close": market_close,
        },
        index=dates,
    )


def run_unit_and_scenario_tests() -> None:
    print("=== 1. AUTOMATED UNIT & 4-WAY SCENARIO TESTS ===")

    # 1. Normal day
    cls, tier = classify_anomaly(z_score=0.8, vol_ratio=1.1, rel_ret=0.3, sector_ret=0.2, market_ret=0.1)
    assert cls is None and tier is None
    print("[PASS] Normal Market Day -> No anomaly flagged")

    # 2. Company-specific
    cls, tier = classify_anomaly(z_score=-4.2, vol_ratio=3.1, rel_ret=-6.5, sector_ret=-0.4, market_ret=0.2)
    cat = classify_event_category(z_score=-4.2, vol_ratio=3.1, rel_ret=-6.5, sector_ret=-0.4, market_ret=0.2)
    assert tier == "High Signal" and cat == "Company-specific"
    print("[PASS] Company-Specific Decline -> High Signal / Company-specific")

    # 3. Sector-wide
    cls, tier = classify_anomaly(z_score=-3.1, vol_ratio=1.4, rel_ret=-0.5, sector_ret=-2.8, market_ret=-0.3)
    cat = classify_event_category(z_score=-3.1, vol_ratio=1.4, rel_ret=-0.5, sector_ret=-2.8, market_ret=-0.3)
    assert tier == "Sector Signal" and cat == "Sector-wide"
    print("[PASS] Sector-Wide Decline -> Sector Signal / Sector-wide")

    # 4. Market-wide (Nifty 50 + sector drop together)
    cls, tier = classify_anomaly(z_score=-3.4, vol_ratio=1.6, rel_ret=-0.6, sector_ret=-2.4, market_ret=-2.1)
    cat = classify_event_category(z_score=-3.4, vol_ratio=1.6, rel_ret=-0.6, sector_ret=-2.4, market_ret=-2.1)
    assert cls == "Market-Wide Movement" and tier == "Sector Signal" and cat == "Market-wide"
    print("[PASS] Market-Wide Decline -> Market-Wide Movement / Market-wide")

    # 5. Ambiguous / Mixed (missing benchmark or conflicting signals)
    cat_mixed = classify_event_category(z_score=2.7, vol_ratio=1.9, rel_ret=1.2, sector_ret=0.4, market_ret=None)
    assert cat_mixed == "Mixed / unconfirmed"
    print("[PASS] Ambiguous / Missing Benchmark -> Mixed / unconfirmed")

    # 6. Zero standard deviation guard (constant prices -> z_score must be NaN, not inf)
    flat_df = compute_indicators(_make_synthetic_df(n=30, constant_price=True))
    assert flat_df["z_score"].isna().all()
    print("[PASS] Zero Std Dev Guard -> NaN instead of inf/-inf")

    # 7. Short history window (< 20 trading days -> rolling metrics stay NaN)
    short_df = compute_indicators(_make_synthetic_df(n=12))
    assert short_df["z_score"].isna().all() and short_df["vol_ratio"].isna().all()
    print("[PASS] Short History Guard (<20 days) -> Clean NaN output")

    # 8. Null volume & missing session gap guard
    gap_df = _make_synthetic_df(n=30)
    gap_df = gap_df.drop(gap_df.index[10])  # simulate market holiday / missing session
    gap_df.iloc[-1, gap_df.columns.get_loc("Volume")] = np.nan
    gap_out = compute_indicators(gap_df)
    assert pd.isna(gap_out["vol_ratio"].iloc[-1]) and pd.notna(gap_out["z_score"].iloc[-1])
    print("[PASS] Missing Session & Null Volume Guard -> No crash, clean NaN vol_ratio")

    # 9. .shift(1) baseline exclusion (changing today's return must NOT change today's mu_20/sigma_20)
    base_df = _make_synthetic_df(n=30)
    mod_df = base_df.copy()
    mod_df.iloc[-1, mod_df.columns.get_loc("Close")] *= 1.25  # +25% shock on last day
    out_base = compute_indicators(base_df)
    out_mod = compute_indicators(mod_df)
    assert np.isclose(out_base["mu_20"].iloc[-1], out_mod["mu_20"].iloc[-1])
    assert np.isclose(out_base["sigma_20"].iloc[-1], out_mod["sigma_20"].iloc[-1])
    print("[PASS] Anti-Leakage .shift(1) Check -> Today's return excluded from its own baseline")

    # 10. Plain-language calculation explainer sanity check
    exp = build_calculation_explanation(-8.7, -4.36, 3.12, -0.5, -8.2, market_ret=-0.2)
    assert exp["calculation_window"] == 20 and len(exp["metrics"]) == 4
    print("[PASS] Calculation Explanation Helper -> Valid 4-metric plain-English payload")


def run_replay_invariance_test() -> None:
    conn = get_db_connection()
    rows = conn.execute(
        """
        SELECT date, open, high, low, close, volume, sector_close, market_close
        FROM historical_prices
        WHERE symbol = 'M&M.NS'
        ORDER BY date ASC
        """
    ).fetchall()
    conn.close()

    df = (
        pd.DataFrame([dict(r) for r in rows])
        .rename(columns={"open": "Open", "high": "High", "low": "Low", "close": "Close", "volume": "Volume"})
        .set_index("date")
    )

    mid_date = df.index[len(df) // 2]
    res_full = run_replay_detection(df, mid_date)
    res_truncated = run_replay_detection(df.loc[:mid_date], mid_date)

    # Append extreme synthetic future rows after mid_date and verify replay is completely unchanged
    future_rows = pd.DataFrame(
        {
            "Open": [99999.0, 10.0],
            "High": [100000.0, 20.0],
            "Low": [99000.0, 5.0],
            "Close": [99500.0, 12.0],
            "Volume": [999_999_999, 1],
            "sector_close": [50000.0, 100.0],
            "market_close": [50000.0, 100.0],
        },
        index=["2099-01-01", "2099-01-02"],
    )
    res_with_future = run_replay_detection(pd.concat([df, future_rows]), mid_date)

    assert res_full == res_truncated == res_with_future
    print(f"[PASS] Anti-Leakage Replay Invariance (M&M.NS on {mid_date}) -> Adding future rows changes nothing")


def run_chronological_validation() -> None:
    conn = get_db_connection()
    prices = pd.read_sql_query("SELECT symbol, date FROM historical_prices ORDER BY date ASC", conn)
    anoms = pd.read_sql_query(
        "SELECT symbol, date, return_pct, z_score, signal_tier, event_category, market_return FROM anomalies ORDER BY date ASC",
        conn,
    )
    conn.close()

    unique_dates = sorted(prices["date"].unique())
    split_date = unique_dates[int(len(unique_dates) * 0.67)]

    cal_days = len(prices[prices["date"] < split_date])
    test_days = len(prices[prices["date"] >= split_date])

    cal_anoms = anoms[anoms["date"] < split_date]
    test_anoms = anoms[anoms["date"] >= split_date]

    print("\n=== 2. CHRONOLOGICAL 8-MONTH CALIBRATION / 4-MONTH UNSEEN TEST SPLIT ===")
    print(f"Calibration Set (~8 months): {len(cal_anoms)} anomalies across {cal_days} stock-days ({len(cal_anoms) / cal_days * 100:.2f}% flag rate)")
    print(f"Unseen Test Set (~4 months): {len(test_anoms)} anomalies across {test_days} stock-days ({len(test_anoms) / test_days * 100:.2f}% flag rate)")
    print(f"Unseen Test Tier Breakdown : {test_anoms['signal_tier'].value_counts().to_dict()}")
    print(f"Unseen 4-Way Categories    : {test_anoms['event_category'].value_counts().to_dict()}")

    top_unseen = test_anoms.reindex(test_anoms["z_score"].abs().sort_values(ascending=False).index).head(5)
    print("\nTop 5 Strongest Unseen Test-Set Anomalies (Great candidates for your Live Demo & Replay):")
    for _, r in top_unseen.iterrows():
        mkt_str = f"{r['market_return']}%" if pd.notna(r["market_return"]) else "N/A"
        print(
            f"- {r['symbol']} on {r['date']}: Return {r['return_pct']}%, Z-Score {r['z_score']}, "
            f"Nifty50 {mkt_str} ({r['signal_tier']} | {r['event_category']})"
        )


if __name__ == "__main__":
    run_unit_and_scenario_tests()
    run_replay_invariance_test()
    run_chronological_validation()