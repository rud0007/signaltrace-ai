import pandas as pd
import yfinance as yf
from database import get_db_connection, init_db

STOCKS = [
    ("TATAMOTORS.NS", "Tata Motors Limited", "Nifty Auto", "^CNXAUTO"),
    ("M&M.NS", "Mahindra & Mahindra", "Nifty Auto", "^CNXAUTO"),
    ("MARUTI.NS", "Maruti Suzuki India", "Nifty Auto", "^CNXAUTO"),
    ("TCS.NS", "Tata Consultancy Services", "Nifty IT", "^CNXIT"),
    ("INFY.NS", "Infosys Limited", "Nifty IT", "^CNXIT"),
    ("WIPRO.NS", "Wipro Limited", "Nifty IT", "^CNXIT"),
    ("HDFCBANK.NS", "HDFC Bank Limited", "Nifty Bank", "^NSEBANK"),
    ("ICICIBANK.NS", "ICICI Bank Limited", "Nifty Bank", "^NSEBANK"),
    ("SBIN.NS", "State Bank of India", "Nifty Bank", "^NSEBANK"),
]


def classify_anomaly(z_score: float, vol_ratio: float, rel_ret: float, sector_ret: float):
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


def load_data(period: str = "1y"):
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

    # 2. Download sector indices once
    sector_dfs = {}
    for idx_sym in set(s[3] for s in STOCKS):
        print(f"Downloading index {idx_sym}...")
        df = yf.download(idx_sym, period=period, auto_adjust=False, progress=False)
        if not df.empty:
            if isinstance(df.columns, pd.MultiIndex):
                df.columns = df.columns.get_level_values(0)
            df = df[["Close"]].rename(columns={"Close": "sector_close"})
            df.index = pd.to_datetime(df.index).strftime("%Y-%m-%d")
            sector_dfs[idx_sym] = df

    # 3. Download stocks, align, compute anti-leakage metrics & save
    cur.execute("DELETE FROM historical_prices")
    cur.execute("DELETE FROM anomalies")

    for sym, name, sector, idx_sym in STOCKS:
        print(f"Downloading & analyzing {sym}...")
        df = yf.download(sym, period=period, auto_adjust=False, progress=False)
        if df.empty or idx_sym not in sector_dfs:
            print(f"Skipping {sym} (no data)")
            continue

        if isinstance(df.columns, pd.MultiIndex):
            df.columns = df.columns.get_level_values(0)

        df = df[["Open", "High", "Low", "Close", "Volume"]].copy()
        df.index = pd.to_datetime(df.index).strftime("%Y-%m-%d")

        # Inner join on trading date with sector index
        merged = df.join(sector_dfs[idx_sym], how="inner").dropna()
        merged["return_pct"] = merged["Close"].pct_change() * 100
        merged["sector_ret_pct"] = merged["sector_close"].pct_change() * 100
        merged["rel_return_pct"] = merged["return_pct"] - merged["sector_ret_pct"]

        # Anti-leakage rolling stats: .shift(1) ensures today's value is excluded
        merged["mu_20"] = merged["return_pct"].shift(1).rolling(20).mean()
        merged["sigma_20"] = merged["return_pct"].shift(1).rolling(20).std()
        merged["vol_20"] = merged["Volume"].shift(1).rolling(20).mean()

        merged["z_score"] = (merged["return_pct"] - merged["mu_20"]) / merged["sigma_20"]
        merged["vol_ratio"] = merged["Volume"] / merged["vol_20"]

        for date_str, row in merged.iterrows():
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
                    cur.execute(
                        """
                        INSERT INTO anomalies
                        (symbol, date, return_pct, z_score, volume_ratio, relative_return, classification, signal_tier)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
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
                        ),
                    )

    conn.commit()
    conn.close()
    print("Done! Real NSE data & anomalies loaded into signaltrace.db.")


if __name__ == "__main__":
    load_data()