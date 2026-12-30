import os
from pathlib import Path
import pandas as pd
import yfinance as yf
from dotenv import load_dotenv

from database import get_db_connection, init_db

from anomaly_engine import apply_isolation_forest, classify_anomaly, compute_indicators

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

    # 1. Deduplicate dates and sort chronologically
    cleaned = cleaned[~cleaned.index.duplicated(keep="last")].sort_index()

    # 2. Drop null or non-positive prices
    price_cols = ["Open", "High", "Low", "Close"]
    valid_prices = cleaned[price_cols].notna().all(axis=1) & (cleaned[price_cols] > 0).all(axis=1)

    # 3. Drop invalid OHLC (High < Low)
    valid_hl = cleaned["High"] >= cleaned["Low"]

    cleaned = cleaned[valid_prices & valid_hl].copy()

    # 4. Guard against zero/negative volume (set to NaN instead of 0)
    if "Volume" in cleaned.columns:
        zero_vol = (cleaned["Volume"] <= 0).sum()
        if zero_vol > 0:
            cleaned.loc[cleaned["Volume"] <= 0, "Volume"] = float("nan")
            print(f"[Data Quality] {symbol}: replaced {zero_vol} zero/negative volume rows with NaN.")

    dropped = initial_len - len(cleaned)
    if dropped > 0:
        print(f"[Data Quality] {symbol}: dropped {dropped} invalid/duplicate OHLCV rows.")

    return cleaned

load_dotenv()

DATA_DIR = Path(__file__).parent / "data"
DATA_DIR.mkdir(exist_ok=True)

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


def _csv_path(symbol: str) -> Path:
    safe_name = symbol.replace("^", "IDX_").replace("&", "_")
    return DATA_DIR / f"{safe_name}.csv"


def _fetch_or_load_df(symbol: str, period: str, use_offline: bool) -> pd.DataFrame:
    csv_file = _csv_path(symbol)

    if use_offline and csv_file.exists():
        df = pd.read_csv(csv_file, index_col="Date")
        return df

    df = yf.download(symbol, period=period, auto_adjust=False, progress=False)
    if df.empty:
        # Fallback to local CSV if live download fails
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


def load_data(period: str = "1y", force_refresh: bool = False):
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
        df = _fetch_or_load_df(idx_sym, period, use_offline)
        if not df.empty:
            idx_df = df[~df.index.duplicated(keep="last")].sort_index()
            idx_df = idx_df[idx_df["Close"].notna() & (idx_df["Close"] > 0)]
            sector_dfs[idx_sym] = idx_df[["Close"]].rename(columns={"Close": "sector_close"})

    # 3. Load stocks, align dates, run anomaly_engine, and save to SQLite
    df = df[["Open", "High", "Low", "Close", "Volume"]].copy()
    df = validate_and_clean_ohlcv(df, sym)
    merged = df.join(sector_dfs[idx_sym], how="inner").dropna()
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
        merged = df.join(sector_dfs[idx_sym], how="inner").dropna()
        computed = compute_indicators(merged)
        computed = apply_isolation_forest(computed)

        for date_str, row in computed.iterrows():
            cur.execute(
                """
                INSERT OR REPLACE INTO historical_prices
                (symbol, date, open, high, low, close, volume, sector_close)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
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
                ),
            )

            if pd.notna(row["z_score"]) and pd.notna(row["vol_ratio"]) and pd.notna(row["rel_return_pct"]):
                classification, tier = classify_anomaly(
                    float(row["z_score"]),
                    float(row["vol_ratio"]),
                    float(row["rel_return_pct"]),
                    float(row["sector_ret_pct"]),
                )
                if classification:
                    total_anomalies += 1
                    cur.execute(
                        """
                        INSERT INTO anomalies
                        (symbol, date, return_pct, z_score, volume_ratio, relative_return, classification, signal_tier, ml_confirmed)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            sym,
                            date_str,
                            round(float(row["return_pct"]), 2),
                            round(float(row["z_score"]), 2),
                            round(float(row["vol_ratio"]), 2),
                            round(float(row["rel_return_pct"]), 2),
                            classification,
                            tier,
                            1 if bool(row["ml_confirmed"]) else 0,
                        ),
                    )

    conn.commit()
    conn.close()
    print(f"Done! Loaded {len(STOCKS)} stocks, saved offline CSVs to backend/data/, and detected {total_anomalies} anomalies.")


if __name__ == "__main__":
    load_data(force_refresh=True)