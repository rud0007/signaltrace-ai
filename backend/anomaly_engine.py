from typing import Dict, Optional, Tuple
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest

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

def apply_isolation_forest(
    df: pd.DataFrame,
    contamination: float = 0.05,
    train_ratio: float = 0.67,
) -> pd.DataFrame:
    """
    Leakage-safe Isolation Forest: fits ONLY on the initial calibration window
    (first `train_ratio` of valid rows) and predicts strictly on the subsequent
    unseen period. Calibration rows remain ml_confirmed=False so no in-sample
    or look-ahead leakage occurs.
    """
    out = df.copy()
    out["ml_confirmed"] = False
    out["ml_score"] = np.nan

    features = ["return_pct", "vol_ratio", "rel_return_pct"]
    valid = out[features].replace([np.inf, -np.inf], np.nan).dropna()
    if len(valid) < 40:
        return out

    split_idx = int(len(valid) * train_ratio)
    train_df = valid.iloc[:split_idx]
    test_df = valid.iloc[split_idx:]

    if len(train_df) < 20 or len(test_df) < 5:
        return out

    model = IsolationForest(
        n_estimators=100,
        contamination=contamination,
        random_state=42,
    )
    model.fit(train_df)

    preds = model.predict(test_df)           # -1 = anomaly, 1 = normal
    scores = model.decision_function(test_df)

    out.loc[test_df.index, "ml_confirmed"] = (preds == -1)
    out.loc[test_df.index, "ml_score"] = np.round(scores, 4)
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

def find_similar_historical_events(
    df: pd.DataFrame,
    target_date: str,
    top_k: int = 3,
    forward_days: int = 5,
) -> Dict:
    """
    Finds past trading dates (strictly BEFORE target_date) for the same stock
    with a similar Z-score direction/magnitude and volume ratio, and computes
    how the stock moved over the next `forward_days` trading days.
    """
    computed = compute_indicators(df)
    if target_date not in computed.index:
        return {"target_date": target_date, "matches": [], "avg_5d_forward_return_pct": None}

    target_row = computed.loc[target_date]
    target_z = target_row["z_score"]
    target_vr = target_row["vol_ratio"]

    if not (pd.notna(target_z) and pd.notna(target_vr)):
        return {"target_date": target_date, "matches": [], "avg_5d_forward_return_pct": None}

    # Pre-compute forward 5-day return on the full series, then filter strictly to past dates
    computed["fwd_5d_ret_pct"] = (computed["Close"].shift(-forward_days) / computed["Close"] - 1) * 100

    # Strict anti-leakage: only consider dates at least `forward_days` before target_date
    target_pos = computed.index.get_loc(target_date)
    if target_pos <= forward_days:
        return {"target_date": target_date, "matches": [], "avg_5d_forward_return_pct": None}

    past = computed.iloc[: target_pos - forward_days].dropna(
        subset=["z_score", "vol_ratio", "fwd_5d_ret_pct"]
    ).copy()

    # Match same direction (both negative drops or both positive spikes)
    same_dir = past[np.sign(past["z_score"]) == np.sign(target_z)].copy()
    if same_dir.empty:
        return {"target_date": target_date, "matches": [], "avg_5d_forward_return_pct": None}

    # Distance metric combining Z-score closeness and Volume Ratio closeness
    same_dir["distance"] = (
        (same_dir["z_score"] - target_z).abs()
        + 0.5 * (same_dir["vol_ratio"] - target_vr).abs()
    )

    nearest = same_dir.nsmallest(top_k, "distance")
    matches = [
        {
            "date": dt,
            "return_pct": round(float(r["return_pct"]), 2),
            "z_score": round(float(r["z_score"]), 2),
            "volume_ratio": round(float(r["vol_ratio"]), 2),
            "forward_5d_return_pct": round(float(r["fwd_5d_ret_pct"]), 2),
        }
        for dt, r in nearest.iterrows()
    ]

    avg_fwd = round(float(nearest["fwd_5d_ret_pct"].mean()), 2) if matches else None
    return {
        "target_date": target_date,
        "matches": matches,
        "avg_5d_forward_return_pct": avg_fwd,
    }