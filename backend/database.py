"""
============================================================================
SignalTrace AI - SQLite Connection & Schema Management
============================================================================
Anchors the default SQLite database path inside the `backend/` directory so
running Uvicorn from any working directory always connects to the populated DB.
"""

import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

DEFAULT_DB = Path(__file__).resolve().parent / "signaltrace.db"
DB_PATH = Path(os.getenv("DATABASE_PATH", str(DEFAULT_DB)))


def get_db_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


@contextmanager
def get_db():
    conn = get_db_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.executescript(
            """
            CREATE TABLE IF NOT EXISTS stocks (
                symbol TEXT PRIMARY KEY,
                company_name TEXT NOT NULL,
                sector_name TEXT NOT NULL,
                sector_index_symbol TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS historical_prices (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                symbol TEXT NOT NULL,
                date TEXT NOT NULL,
                open REAL NOT NULL,
                high REAL NOT NULL,
                low REAL NOT NULL,
                close REAL NOT NULL,
                volume INTEGER NOT NULL,
                sector_close REAL,
                market_close REAL,
                UNIQUE(symbol, date),
                FOREIGN KEY (symbol) REFERENCES stocks(symbol) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS anomalies (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                symbol TEXT NOT NULL,
                date TEXT NOT NULL,
                return_pct REAL NOT NULL,
                z_score REAL NOT NULL,
                volume_ratio REAL NOT NULL,
                relative_return REAL NOT NULL,
                sector_return REAL,
                market_return REAL,
                classification TEXT NOT NULL,
                event_category TEXT,
                signal_tier TEXT NOT NULL,
                ml_confirmed INTEGER DEFAULT 0,
                FOREIGN KEY (symbol) REFERENCES stocks(symbol) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS news_articles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                anomaly_id INTEGER NOT NULL,
                published_at TEXT NOT NULL,
                headline TEXT NOT NULL,
                source TEXT NOT NULL,
                url TEXT NOT NULL,
                sentiment TEXT NOT NULL,
                is_demo INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (anomaly_id) REFERENCES anomalies(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS investigation_reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                anomaly_id INTEGER NOT NULL UNIQUE,
                report_markdown TEXT NOT NULL,
                generation_mode TEXT NOT NULL,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                model_name TEXT,
                evidence_snapshot_ids TEXT,
                FOREIGN KEY (anomaly_id) REFERENCES anomalies(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_prices_symbol_date ON historical_prices(symbol, date DESC);
            CREATE INDEX IF NOT EXISTS idx_anomalies_symbol_date ON anomalies(symbol, date DESC);
            CREATE INDEX IF NOT EXISTS idx_anomalies_date ON anomalies(date DESC);
            CREATE INDEX IF NOT EXISTS idx_news_anomaly_id ON news_articles(anomaly_id);
            CREATE INDEX IF NOT EXISTS idx_news_published_at ON news_articles(published_at);
            """
        )

        # Safe column migrations for existing SQLite databases
        for stmt in [
            "ALTER TABLE historical_prices ADD COLUMN market_close REAL",
            "ALTER TABLE anomalies ADD COLUMN sector_return REAL",
            "ALTER TABLE anomalies ADD COLUMN market_return REAL",
            "ALTER TABLE anomalies ADD COLUMN event_category TEXT",
            "ALTER TABLE news_articles ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE investigation_reports ADD COLUMN model_name TEXT",
            "ALTER TABLE investigation_reports ADD COLUMN evidence_snapshot_ids TEXT",
        ]:
            try:
                cursor.execute(stmt)
            except sqlite3.OperationalError:
                pass