from typing import Dict, Optional, Tuple
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest

BASELINE_WINDOW = 20


def _pct_change(series: pd.Series) -> pd.Series:
    """Daily % change that never forward-fills gaps and never yields +/-inf.

    Non-positive or missing prices are treated as missing, so a bad print cannot
    silently become a 0.0% (or infinite) return.
    """
    clean = pd.to_numeric(series, errors="coerce").where(lambda s: s > 0)
    return (clean / clean.shift(1) - 1) * 100


def compute_indicators(df: pd.DataFrame, window: int = BASELINE_WINDOW) -> pd.DataFrame:
    """
    SINGLE SOURCE OF TRUTH for every per-day metric (loader, replay, similar
    events, stock metrics, peers). Do not re-implement these formulas elsewhere.

    Computes daily returns, sector-relative returns, optional broad-market
    (Nifty 50) returns, anti-leakage rolling Z-score, and robust rolling-median
    volume ratio.
    Requires columns: Close, Volume, sector_close.
    Optional column: market_close.

    Data-quality contract: any metric that cannot be computed honestly is NaN
    (never 0.0): missing/non-positive prices, fewer than `window` prior
    sessions, zero standard deviation, missing/zero volume or zero volume baseline.

    Corporate actions: prices are used exactly as stored. The loader downloads
    with auto_adjust=False and the schema has no adj_close column, so splits and
    bonus issues can show up as false price shocks. See README "Methodology".
    """
    out = df.copy()
    out["return_pct"] = _pct_change(out["Close"])
    out["sector_ret_pct"] = _pct_change(out["sector_close"])
    out["rel_return_pct"] = out["return_pct"] - out["sector_ret_pct"]

    if "market_close" in out.columns:
        out["market_ret_pct"] = _pct_change(out["market_close"])
    else:
        out["market_ret_pct"] = np.nan

    volume = pd.to_numeric(out["Volume"], errors="coerce").where(lambda s: s > 0)

    # Anti-leakage: .shift(1) excludes today's row from the baseline window
    out["mu_20"] = out["return_pct"].shift(1).rolling(window).mean()
    out["sigma_20"] = out["return_pct"].shift(1).rolling(window).std()
    # Robust baseline: rolling median resists distortion from single extreme-volume days
    out["vol_20"] = volume.shift(1).rolling(window).median()

    # Safe division: replace 0 with NaN to prevent inf / -inf values
    out["z_score"] = (out["return_pct"] - out["mu_20"]) / out["sigma_20"].replace(0, np.nan)
    out["vol_ratio"] = volume / out["vol_20"].replace(0, np.nan)
    for col in ("z_score", "vol_ratio"):
        out[col] = out[col].replace([np.inf, -np.inf], np.nan)
    return out


def _num(value, ndigits: int = 2) -> Optional[float]:
    """Round a finite number; return None for NaN/inf/None."""
    if value is None:
        return None
    try:
        f = float(value)
    except (TypeError, ValueError):
        return None
    return round(f, ndigits) if np.isfinite(f) else None


def latest_metrics(df: pd.DataFrame, as_of: Optional[str] = None, window: int = BASELINE_WINDOW) -> Dict:
    """
    Metrics for the last row of `df` (or for `as_of`, using only rows <= as_of).
    Pure function over compute_indicators; every value is None when unavailable.
    `df` must be indexed by ISO date strings, sorted ascending.
    """
    empty = {
        "date": None, "close": None, "return_pct": None, "sector_return_pct": None,
        "market_return_pct": None, "relative_return_pct": None, "z_score": None,
        "volume_ratio": None, "calculation_window": window,
    }
    if df is None or df.empty:
        return empty
    frame = df[~df.index.duplicated(keep="last")].sort_index()
    if as_of is not None:
        frame = frame[frame.index <= as_of]
    if frame.empty:
        return empty
    if "sector_close" not in frame.columns:
        frame = frame.assign(sector_close=np.nan)

    last = compute_indicators(frame, window=window).iloc[-1]
    return {
        "date": frame.index[-1],
        "close": _num(last["Close"]),
        "return_pct": _num(last["return_pct"]),
        "sector_return_pct": _num(last["sector_ret_pct"]),
        "market_return_pct": _num(last["market_ret_pct"]),
        "relative_return_pct": _num(last["rel_return_pct"]),
        "z_score": _num(last["z_score"]),
        "volume_ratio": _num(last["vol_ratio"]),
        "calculation_window": window,
    }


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


def classify_event_category(
    z_score: float,
    vol_ratio: float,
    rel_ret: float,
    sector_ret: float,
    market_ret: Optional[float] = None,
) -> str:
    """
    Four-way explainable event classification:
    - 'Company-specific': Stock diverges sharply from sector and market on high volume.
    - 'Market-wide': Broad market (Nifty 50) and sector move together in the same direction.
    - 'Sector-wide': Sector benchmark moves sharply and stock broadly follows it.
    - 'Mixed / unconfirmed': Conflicting, moderate, or incomplete benchmark evidence.
    """
    if not all(np.isfinite([z_score, vol_ratio, rel_ret, sector_ret])):
        return "Mixed / unconfirmed"

    abs_z = abs(z_score)
    abs_rr = abs(rel_ret)
    abs_sec = abs(sector_ret)
    has_mkt = market_ret is not None and np.isfinite(market_ret)

    # 1. Company-specific divergence
    if abs_z >= 2.5 and vol_ratio >= 2.0 and abs_rr >= 2.0:
        return "Company-specific"

    # 2. Broad market-wide move (Nifty 50 + sector moving in same direction as stock)
    if (
        has_mkt
        and abs_z >= 2.5
        and abs(market_ret) >= 1.5
        and abs_sec >= 1.5
        and np.sign(z_score) == np.sign(market_ret)
        and abs_rr < 2.0
    ):
        return "Market-wide"

    # 3. Sector-wide move (sector moves sharply and stock tracks it)
    if abs_z >= 2.5 and abs_sec >= 2.0 and abs_rr < 1.5:
        return "Sector-wide"

    return "Mixed / unconfirmed"


def classify_anomaly(
    z_score: float,
    vol_ratio: float,
    rel_ret: float,
    sector_ret: float,
    market_ret: Optional[float] = None,
) -> Tuple[Optional[str], Optional[str]]:
    """
    Applies SignalTrace AI's transparent rule-based Signal Tier classification.
    Keeps existing tier strings ('High Signal', 'Sector Signal', 'Medium Signal')
    for backward compatibility with the frontend.

    The tier measures rule-based SIGNAL STRENGTH (how far past fixed thresholds a
    move is). It is not a statistically calibrated probability or a confidence
    interval, and it says nothing about evidence completeness.
    """
    if not all(np.isfinite([z_score, vol_ratio, rel_ret, sector_ret])):
        return None, None

    abs_z = abs(z_score)
    abs_rr = abs(rel_ret)
    abs_sec = abs(sector_ret)
    has_mkt = market_ret is not None and np.isfinite(market_ret)

    if abs_z >= 2.5 and vol_ratio >= 2.0 and abs_rr >= 2.0:
        return "Company-Specific Anomaly", "High Signal"
    if (
        has_mkt
        and abs_z >= 2.5
        and abs(market_ret) >= 1.5
        and abs_sec >= 1.5
        and np.sign(z_score) == np.sign(market_ret)
        and abs_rr < 2.0
    ):
        return "Market-Wide Movement", "Sector Signal"
    if abs_z >= 2.5 and abs_sec >= 2.0 and abs_rr < 1.5:
        return "Sector-Wide Movement", "Sector Signal"
    if abs_z >= 2.5 and (vol_ratio >= 1.8 or abs_rr >= 2.0):
        return "Moderate Anomaly", "Medium Signal"
    return None, None


def build_calculation_explanation(
    return_pct: float,
    z_score: float,
    vol_ratio: float,
    sector_ret: Optional[float],
    rel_ret: Optional[float],
    market_ret: Optional[float] = None,
    window: int = BASELINE_WINDOW,
) -> Dict:
    """
    Returns plain-language formulas and baseline metadata for the UI's
    'Show calculation' disclosure panel.
    """
    sec_str = f"{sector_ret:.2f}%" if sector_ret is not None and np.isfinite(sector_ret) else "unavailable"
    rel_str = f"{rel_ret:.2f}%" if rel_ret is not None and np.isfinite(rel_ret) else "unavailable"
    mkt_str = f"{market_ret:.2f}%" if market_ret is not None and np.isfinite(market_ret) else "unavailable"

    return {
        "calculation_window": window,
        "anti_leakage_rule": (
            f"Baselines use the preceding {window} trading sessions (shifted by 1 day) "
            "so the event day's return and volume never enter their own baseline."
        ),
        "metrics": [
            {
                "name": "Return Z-Score",
                "value": round(float(z_score), 2),
                "formula": f"(Today's Return - {window}-day Mean Return) / {window}-day Std Dev",
                "plain_english": f"Daily move of {return_pct:.2f}% was {abs(z_score):.2f} standard deviations from its prior {window}-day average.",
            },
            {
                "name": "Volume Ratio",
                "value": round(float(vol_ratio), 2),
                "formula": f"Today's Volume / {window}-day Median Volume",
                "plain_english": f"Trading volume was {vol_ratio:.2f}x the prior {window}-day median (median resists single-day spike distortion).",
            },
            {
                "name": "Sector-Relative Return",
                "value": round(float(rel_ret), 2) if rel_ret is not None and np.isfinite(rel_ret) else None,
                "formula": "Stock Daily Return - Sector Index Daily Return",
                "plain_english": f"Stock moved {return_pct:.2f}% vs. sector benchmark {sec_str} (relative divergence: {rel_str}).",
            },
            {
                "name": "Broad-Market Context (Nifty 50)",
                "value": round(float(market_ret), 2) if market_ret is not None and np.isfinite(market_ret) else None,
                "formula": "Nifty 50 (^NSEI) Daily Percentage Change",
                "plain_english": f"Broad Indian market (Nifty 50) moved {mkt_str} over the same trading session.",
            },
        ],
    }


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

    market_ret = float(row["market_ret_pct"]) if pd.notna(row["market_ret_pct"]) else None

    classification, tier = classify_anomaly(
        float(row["z_score"]),
        float(row["vol_ratio"]),
        float(row["rel_return_pct"]),
        float(row["sector_ret_pct"]),
        market_ret=market_ret,
    )
    event_category = classify_event_category(
        float(row["z_score"]),
        float(row["vol_ratio"]),
        float(row["rel_return_pct"]),
        float(row["sector_ret_pct"]),
        market_ret=market_ret,
    )

    return {
        "date": selected_date,
        "return_pct": round(float(row["return_pct"]), 2),
        "sector_ret_pct": round(float(row["sector_ret_pct"]), 2),
        "market_ret_pct": round(market_ret, 2) if market_ret is not None else None,
        "z_score": round(float(row["z_score"]), 2),
        "volume_ratio": round(float(row["vol_ratio"]), 2),
        "relative_return": round(float(row["rel_return_pct"]), 2),
        "classification": classification,
        "event_category": event_category if classification else None,
        "signal_tier": tier,
        "calculation_window": BASELINE_WINDOW,
        "calculation_explanation": build_calculation_explanation(
            float(row["return_pct"]),
            float(row["z_score"]),
            float(row["vol_ratio"]),
            float(row["sector_ret_pct"]),
            float(row["rel_return_pct"]),
            market_ret=market_ret,
        ),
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

    computed["fwd_5d_ret_pct"] = (computed["Close"].shift(-forward_days) / computed["Close"] - 1) * 100

    target_pos = computed.index.get_loc(target_date)
    if target_pos <= forward_days:
        return {"target_date": target_date, "matches": [], "avg_5d_forward_return_pct": None}

    past = computed.iloc[: target_pos - forward_days].dropna(
        subset=["z_score", "vol_ratio", "fwd_5d_ret_pct"]
    ).copy()

    same_dir = past[np.sign(past["z_score"]) == np.sign(target_z)].copy()
    if same_dir.empty:
        return {"target_date": target_date, "matches": [], "avg_5d_forward_return_pct": None}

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