from pathlib import Path
import pandas as pd

from anomaly_engine import classify_anomaly, compute_indicators, run_replay_detection
from loader import STOCKS, _csv_path


def run_unit_tests() -> None:
    print("=== 1. AUTOMATED SCENARIO TESTS ===")

    # Test 1: Normal Market Day
    cls, tier = classify_anomaly(z_score=0.8, vol_ratio=1.1, rel_ret=0.3, sector_ret=0.5)
    assert cls is None and tier is None, f"Normal day failed: {cls}, {tier}"
    print("[PASS] Normal Market Day -> No anomaly flagged")

    # Test 2: Company-Specific Decline (Stock -5.0%, Sector -1.0%)
    cls, tier = classify_anomaly(z_score=-3.4, vol_ratio=2.8, rel_ret=-4.0, sector_ret=-1.0)
    assert cls == "Company-Specific Anomaly" and tier == "High Signal", f"Company-specific failed: {cls}, {tier}"
    print("[PASS] Company-Specific Decline -> High Signal")

    # Test 3: Sector-Wide Decline (Stock -4.5%, Sector -4.2%)
    cls, tier = classify_anomaly(z_score=-3.1, vol_ratio=2.1, rel_ret=-0.3, sector_ret=-4.2)
    assert cls == "Sector-Wide Movement" and tier == "Sector Signal", f"Sector-wide failed: {cls}, {tier}"
    print("[PASS] Sector-Wide Decline -> Sector Signal")

    # Test 4: Zero Look-Ahead Bias in Historical Replay
    sample_csv = _csv_path("M&M.NS")
    sector_csv = _csv_path("^CNXAUTO")
    if sample_csv.exists() and sector_csv.exists():
        df = pd.read_csv(sample_csv, index_col="Date")[["Open", "High", "Low", "Close", "Volume"]]
        sec = pd.read_csv(sector_csv, index_col="Date")[["Close"]].rename(columns={"Close": "sector_close"})
        merged = df.join(sec, how="inner").dropna()

        mid_date = merged.index[len(merged) // 2]
        res_original = run_replay_detection(merged, mid_date)

        # Corrupt all future dates after mid_date
        corrupted = merged.copy()
        corrupted.loc[corrupted.index > mid_date, "Close"] *= 50.0
        res_corrupted = run_replay_detection(corrupted, mid_date)

        assert res_original == res_corrupted, "Look-ahead bias detected in replay!"
        print(f"[PASS] Anti-Leakage Replay Check (M&M.NS on {mid_date}) -> Zero future data leakage\n")


def run_chronological_split_evaluation() -> None:
    print("=== 2. CHRONOLOGICAL 8-MONTH CALIBRATION / 4-MONTH UNSEEN TEST SPLIT ===")
    cal_days = cal_flags = 0
    test_days = test_flags = 0
    tier_counts = {"High Signal": 0, "Medium Signal": 0, "Sector Signal": 0}
    top_test_events = []

    for sym, name, sector, idx_sym in STOCKS:
        stock_csv = _csv_path(sym)
        sector_csv = _csv_path(idx_sym)
        if not stock_csv.exists() or not sector_csv.exists():
            continue

        df = pd.read_csv(stock_csv, index_col="Date")[["Open", "High", "Low", "Close", "Volume"]]
        sec = pd.read_csv(sector_csv, index_col="Date")[["Close"]].rename(columns={"Close": "sector_close"})
        merged = df.join(sec, how="inner").dropna()
        computed = compute_indicators(merged).dropna(subset=["z_score", "vol_ratio", "rel_return_pct"])

        # 67% (~8 months) Calibration | 33% (~4 months) Unseen Test
        split_idx = int(len(computed) * 0.67)
        cal_df = computed.iloc[:split_idx]
        test_df = computed.iloc[split_idx:]

        for date_str, row in cal_df.iterrows():
            cal_days += 1
            cls, _ = classify_anomaly(row["z_score"], row["vol_ratio"], row["rel_return_pct"], row["sector_ret_pct"])
            if cls:
                cal_flags += 1

        for date_str, row in test_df.iterrows():
            test_days += 1
            cls, tier = classify_anomaly(row["z_score"], row["vol_ratio"], row["rel_return_pct"], row["sector_ret_pct"])
            if cls:
                test_flags += 1
                tier_counts[tier] = tier_counts.get(tier, 0) + 1
                top_test_events.append((abs(row["z_score"]), sym, date_str, round(row["return_pct"], 2), round(row["z_score"], 2), tier))

    print(f"Calibration Set (~8 months): {cal_flags} anomalies across {cal_days} stock-days ({(cal_flags / cal_days) * 100:.2f}% flag rate)")
    print(f"Unseen Test Set (~4 months): {test_flags} anomalies across {test_days} stock-days ({(test_flags / test_days) * 100:.2f}% flag rate)")
    print(f"Unseen Test Tier Breakdown : {tier_counts}\n")

    print("Top 5 Strongest Unseen Test-Set Anomalies (Great candidates for your Live Demo & Replay):")
    for _, sym, dt, ret, z, tier in sorted(top_test_events, reverse=True)[:5]:
        print(f"  - {sym} on {dt}: Return {ret}%, Z-Score {z} ({tier})")


if __name__ == "__main__":
    run_unit_tests()
    run_chronological_split_evaluation()