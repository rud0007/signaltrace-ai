import os
from pathlib import Path
from typing import Optional
import pandas as pd
import yfinance as yf
from dotenv import load_dotenv

from anomaly_engine import (
    apply_isolation_forest,
    classify_anomaly,
    classify_event_category,
    compute_indicators,
)
from database import get_db_connection, init_db

load_dotenv()

DATA_DIR = Path(__file__).parent / "data"
DATA_DIR.mkdir(exist_ok=True)

MARKET_INDEX_SYMBOL = "^NSEI"  # Nifty 50 broad-market benchmark

STOCKS = [
    ("TMPV.NS", "Tata Motors Passenger Vehicles", "Nifty Auto", "^CNXAUTO"),
    ("M&M.NS", "Mahindra & Mahindra", "Nifty Auto", "^CNXAUTO"),
    ("MARUTI.NS", "Maruti Suzuki India", "Nifty Auto", "^CNXAUTO"),
    ("TCS.NS", "Tata Consultancy Services", "Nifty IT", "^CNXIT"),
    ("INFY.NS", "Infosys Limited", "Nifty IT", "^CNXIT"),
    ("WIPRO.NS", "Wipro Limited", "Nifty IT", "^CNXIT"),
    ("HDFCBANK.NS", "HDFC Bank Limited", "Nifty Bank", "^NSEBANK"),
    ("ICICIBANK.NS", "ICICI Bank Limited", "Nifty Bank", "^NSEBANK"),
    ("SBIN.NS", "State Bank of India", "Nifty Bank", "^NSEBANK"),
    ("SUNPHARMA.NS", "Sun Pharmaceutical Industries", "Nifty Pharma", "^CNXPHARMA"),
    ("DRREDDY.NS", "Dr. Reddy's Laboratories", "Nifty Pharma", "^CNXPHARMA"),
    ("CIPLA.NS", "Cipla Limited", "Nifty Pharma", "^CNXPHARMA"),
]


def validate_and_clean_ohlcv(df: pd.DataFrame, symbol: str) -> pd.DataFrame:
    """
    Enforces basic OHLCV data-quality checks:
    - Removes duplicate dates (keeps latest)
    - Drops rows with null or non-positive OHLC prices
    - Drops rows with invalid OHLC relationships (High < Low)
    - Converts zero/negative volume to NaN so volume ratios stay valid
    """
    cleaned = df.copy()
    initial_len = len(cleaned)

    cleaned = cleaned[~cleaned.index.duplicated(keep="last")].sort_index()

    price_cols = ["Open", "High", "Low", "Close"]
    valid_prices = cleaned[price_cols].notna().all(axis=1) & (cleaned[price_cols] > 0).all(axis=1)
    valid_hl = cleaned["High"] >= cleaned["Low"]
    cleaned = cleaned[valid_prices & valid_hl].copy()

    if "Volume" in cleaned.columns:
        zero_vol = (cleaned["Volume"] <= 0).sum()
        if zero_vol > 0:
            cleaned.loc[cleaned["Volume"] <= 0, "Volume"] = float("nan")
            print(f"[Data Quality] {symbol}: replaced {zero_vol} zero/negative volume rows with NaN.")

    dropped = initial_len - len(cleaned)
    if dropped > 0:
        print(f"[Data Quality] {symbol}: dropped {dropped} invalid/duplicate OHLCV rows.")

    return cleaned


def _csv_path(symbol: str) -> Path:
    safe_name = symbol.replace("^", "IDX_").replace("&", "_")
    return DATA_DIR / f"{safe_name}.csv"


def _fetch_or_load_df(symbol: str, period: str, use_offline: bool) -> pd.DataFrame:
    csv_file = _csv_path(symbol)

    if use_offline and csv_file.exists():
        return pd.read_csv(csv_file, index_col="Date")

    try:
        df = yf.download(symbol, period=period, auto_adjust=False, progress=False)
    except Exception as exc:  # provider outage, rate limit, network error
        print(f"Live download raised for {symbol} ({type(exc).__name__}: {exc}); trying offline CSV.")
        df = pd.DataFrame()
    if df is None or df.empty:
        if csv_file.exists():
            print(f"Live download failed for {symbol}; using offline CSV fallback.")
            return pd.read_csv(csv_file, index_col="Date")
        return pd.DataFrame()

    if isinstance(df.columns, pd.MultiIndex):
        df.columns = df.columns.get_level_values(0)

    df.index = pd.to_datetime(df.index).strftime("%Y-%m-%d")
    df.index.name = "Date"
    df.to_csv(csv_file)
    return df


def load_data(
    period: str = "1y",
    force_refresh: bool = False,
    use_offline: Optional[bool] = None,
):
    if use_offline is None:
        use_offline = os.getenv("USE_OFFLINE_CACHE", "false").lower() == "true" and not force_refresh

    init_db()
    conn = get_db_connection()
    cur = conn.cursor()

    # 1. Insert stock metadata
    for sym, name, sector, idx_sym in STOCKS:
        cur.execute(
            """
            INSERT OR REPLACE INTO stocks (symbol, company_name, sector_name, sector_index_symbol)
            VALUES (?, ?, ?, ?)
            """,
            (sym, name, sector, idx_sym),
        )
    conn.commit()

    # 2. Download or load sector indices
    sector_dfs = {}
    for idx_sym in set(s[3] for s in STOCKS):
        print(f"Loading index {idx_sym}...")
        idx_raw = _fetch_or_load_df(idx_sym, period, use_offline)
        if not idx_raw.empty:
            idx_df = idx_raw[~idx_raw.index.duplicated(keep="last")].sort_index()
            idx_df = idx_df[idx_df["Close"].notna() & (idx_df["Close"] > 0)]
            sector_dfs[idx_sym] = idx_df[["Close"]].rename(columns={"Close": "sector_close"})

    # 2b. Download or load broad-market benchmark (Nifty 50)
    print(f"Loading broad-market index {MARKET_INDEX_SYMBOL}...")
    mkt_raw = _fetch_or_load_df(MARKET_INDEX_SYMBOL, period, use_offline)
    market_df = pd.DataFrame()
    if not mkt_raw.empty:
        mkt_clean = mkt_raw[~mkt_raw.index.duplicated(keep="last")].sort_index()
        mkt_clean = mkt_clean[mkt_clean["Close"].notna() & (mkt_clean["Close"] > 0)]
        market_df = mkt_clean[["Close"]].rename(columns={"Close": "market_close"})

    # 3. Load stocks, align dates, run anomaly_engine, and save to SQLite
    cur.execute("DELETE FROM historical_prices")
    cur.execute("DELETE FROM anomalies")

    total_anomalies = 0
    for sym, name, sector, idx_sym in STOCKS:
        print(f"Analyzing {sym}...")
        df = _fetch_or_load_df(sym, period, use_offline)
        if df.empty or idx_sym not in sector_dfs:
            print(f"Skipping {sym} (no data)")
            continue

        df = df[["Open", "High", "Low", "Close", "Volume"]].copy()
        df = validate_and_clean_ohlcv(df, sym)

        merged = df.join(sector_dfs[idx_sym], how="inner").dropna(
            subset=["Open", "High", "Low", "Close", "Volume", "sector_close"]
        )
        if not market_df.empty:
            merged = merged.join(market_df, how="left")
        else:
            merged["market_close"] = float("nan")

        computed = compute_indicators(merged)
        computed = apply_isolation_forest(computed)

        for date_str, row in computed.iterrows():
            market_close_val = float(row["market_close"]) if pd.notna(row["market_close"]) else None

            cur.execute(
                """
                INSERT OR REPLACE INTO historical_prices
                (symbol, date, open, high, low, close, volume, sector_close, market_close)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    sym,
                    date_str,
                    float(row["Open"]),
                    float(row["High"]),
                    float(row["Low"]),
                    float(row["Close"]),
                    int(row["Volume"]),
                    float(row["sector_close"]),
                    market_close_val,
                ),
            )

            if pd.notna(row["z_score"]) and pd.notna(row["vol_ratio"]) and pd.notna(row["rel_return_pct"]):
                mkt_ret = float(row["market_ret_pct"]) if pd.notna(row["market_ret_pct"]) else None
                sec_ret = float(row["sector_ret_pct"])

                classification, tier = classify_anomaly(
                    float(row["z_score"]),
                    float(row["vol_ratio"]),
                    float(row["rel_return_pct"]),
                    sec_ret,
                    market_ret=mkt_ret,
                )
                if classification:
                    event_category = classify_event_category(
                        float(row["z_score"]),
                        float(row["vol_ratio"]),
                        float(row["rel_return_pct"]),
                        sec_ret,
                        market_ret=mkt_ret,
                    )
                    total_anomalies += 1
                    cur.execute(
                        """
                        INSERT INTO anomalies
                        (symbol, date, return_pct, z_score, volume_ratio, relative_return,
                         sector_return, market_return, classification, event_category, signal_tier, ml_confirmed)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            sym,
                            date_str,
                            round(float(row["return_pct"]), 2),
                            round(float(row["z_score"]), 2),
                            round(float(row["vol_ratio"]), 2),
                            round(float(row["rel_return_pct"]), 2),
                            round(sec_ret, 2),
                            round(mkt_ret, 2) if mkt_ret is not None else None,
                            classification,
                            event_category,
                            tier,
                            1 if bool(row["ml_confirmed"]) else 0,
                        ),
                    )

    conn.commit()
    conn.close()
    print(f"Done! Loaded {len(STOCKS)} stocks + {MARKET_INDEX_SYMBOL}, saved offline CSVs to backend/data/, and detected {total_anomalies} anomalies.")


if __name__ == "__main__":
    load_data(force_refresh=True)