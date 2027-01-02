"""
DB-facing metric helpers. All math lives in anomaly_engine.compute_indicators;
this module only loads price rows and calls it, so stock lists, stock metrics,
replay and peer breakdowns can never drift apart.
"""

from typing import Dict, Optional

import pandas as pd

from anomaly_engine import BASELINE_WINDOW, latest_metrics

# window + 1 prior closes for the return baseline, plus headroom.
DEFAULT_LOOKBACK_ROWS = 60


def load_price_df(conn, symbol: str, as_of: Optional[str] = None, limit: Optional[int] = DEFAULT_LOOKBACK_ROWS) -> pd.DataFrame:
    """Price rows (<= as_of, newest `limit`) as an ascending, de-duplicated date-indexed frame."""
    sql = (
        "SELECT date, open, high, low, close, volume, sector_close, market_close "
        "FROM historical_prices WHERE symbol = ?"
    )
    params: list = [symbol]
    if as_of is not None:
        sql += " AND date <= ?"
        params.append(as_of)
    sql += " ORDER BY date DESC"
    if limit:
        sql += " LIMIT ?"
        params.append(limit)

    rows = conn.execute(sql, params).fetchall()
    if not rows:
        return pd.DataFrame()
    df = pd.DataFrame([dict(r) for r in rows]).rename(
        columns={"open": "Open", "high": "High", "low": "Low", "close": "Close", "volume": "Volume"}
    )
    df = df.drop_duplicates(subset="date", keep="last").set_index("date").sort_index()
    return df


def symbol_metrics(conn, symbol: str, as_of: Optional[str] = None) -> Dict:
    """Latest (or as-of) metrics for one symbol; all values None when unavailable."""
    return latest_metrics(load_price_df(conn, symbol, as_of), window=BASELINE_WINDOW)
