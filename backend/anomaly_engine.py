from typing import Dict, Optional, Tuple
import numpy as np
import pandas as pd


def compute_indicators(df: pd.DataFrame) -> pd.DataFrame:
    """
    Computes daily returns, sector-relative returns, anti-leakage 20-day
    rolling Z-score, and 20-day volume ratio.
    Requires columns: Close, Volume, sector_close.
    """
    out = df.copy()
    out["return_pct"] = out["Close"].pct_change() * 100
    out["sector_ret_pct"] = out["sector_close"].pct_change() * 100
    out["rel_return_pct"] = out["return_pct"] - out["sector_ret_pct"]

    # Anti-leakage: .shift(1) excludes today's row from the 20-day baseline
    out["mu_20"] = out["return_pct"].shift(1).rolling(20).mean()
    out["sigma_20"] = out["return_pct"].shift(1).rolling(20).std()
    out["vol_20"] = out["Volume"].shift(1).rolling(20).mean()

    # Safe division: replace 0 with NaN to prevent inf / -inf values
    out["z_score"] = (out["return_pct"] - out["mu_20"]) / out["sigma_20"].replace(0, np.nan)
    out["vol_ratio"] = out["Volume"] / out["vol_20"].replace(0, np.nan)
    return out


def classify_anomaly(
    z_score: float,
    vol_ratio: float,
    rel_ret: float,
    sector_ret: float,
) -> Tuple[Optional[str], Optional[str]]:
    """
    Applies SignalTrace AI's transparent rule-based Signal Tier classification.
    """
    if not all(np.isfinite([z_score, vol_ratio, rel_ret, sector_ret])):
        return None, None

    abs_z = abs(z_score)
    abs_rr = abs(rel_ret)
    abs_sec = abs(sector_ret)

    if abs_z >= 2.5 and vol_ratio >= 2.0 and abs_rr >= 2.0:
        return "Company-Specific Anomaly", "High Signal"
    if abs_z >= 2.5 and abs_sec >= 2.0 and abs_rr < 1.5:
        return "Sector-Wide Movement", "Sector Signal"
    if abs_z >= 2.5 and (vol_ratio >= 1.8 or abs_rr >= 2.0):
        return "Moderate Anomaly", "Medium Signal"
    return None, None


def run_replay_detection(df: pd.DataFrame, selected_date: str) -> Optional[Dict]:
    """
    Strict Anti-Leakage Historical Replay:
    Slices the DataFrame to dates <= selected_date BEFORE computing any rolling stats.
    """
    sliced = df[df.index <= selected_date].copy()
    if sliced.empty or selected_date not in sliced.index:
        return None

    computed = compute_indicators(sliced)
    row = computed.loc[selected_date]

    if not all(pd.notna([row["z_score"], row["vol_ratio"], row["rel_return_pct"], row["sector_ret_pct"]])):
        return None

    classification, tier = classify_anomaly(
        float(row["z_score"]),
        float(row["vol_ratio"]),
        float(row["rel_return_pct"]),
        float(row["sector_ret_pct"]),
    )

    return {
        "date": selected_date,
        "return_pct": round(float(row["return_pct"]), 2),
        "sector_ret_pct": round(float(row["sector_ret_pct"]), 2),
        "z_score": round(float(row["z_score"]), 2),
        "volume_ratio": round(float(row["vol_ratio"]), 2),
        "relative_return": round(float(row["rel_return_pct"]), 2),
        "classification": classification,
        "signal_tier": tier,
    }