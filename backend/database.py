import os
import sqlite3
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

DB_PATH = Path(os.getenv("DATABASE_PATH", "signaltrace.db"))


def get_db_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db() -> None:
    conn = get_db_connection()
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
            classification TEXT NOT NULL,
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
            FOREIGN KEY (anomaly_id) REFERENCES anomalies(id) ON DELETE CASCADE
        );
        """
    )
    try:
        cursor.execute(
            "ALTER TABLE news_articles ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0"
        )
    except sqlite3.OperationalError:
        pass  # column already exists



    conn.commit()
    conn.close()