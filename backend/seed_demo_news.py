from database import get_db_connection, init_db
from news_service import score_sentiment

# Curated demo news mapped to (symbol, date) events in your database
DEMO_NEWS = {
    ("SBIN.NS", "2026-12-16"): [
        {
            "published_at": "2026-12-16T09:10:00+05:30",
            "headline": "PSU banking stocks face institutional profit booking amid tighter liquidity outlook",
            "source": "Economic Times",
            "url": "https://economictimes.indiatimes.com/markets/stocks/news",
        },
        {
            "published_at": "2026-12-16T13:45:00+05:30",
            "headline": "State Bank of India sees heavy afternoon block selling; analysts flag near-term NIM pressure",
            "source": "Mint",
            "url": "https://www.livemint.com/market/stock-market-news",
        },
    ],
    ("TCS.NS", "2026-11-26"): [
        {
            "published_at": "2026-11-26T08:30:00+05:30",
            "headline": "IT majors rally strongly after upbeat US enterprise tech spending commentary",
            "source": "Moneycontrol",
            "url": "https://www.moneycontrol.com/news/business/markets/",
        },
        {
            "published_at": "2026-11-26T11:20:00+05:30",
            "headline": "TCS expands multi-year cloud modernization partnership with European banking client",
            "source": "Business Standard",
            "url": "https://www.business-standard.com/markets",
        },
    ],
    ("INFY.NS", "2026-11-26"): [
        {
            "published_at": "2026-11-26T08:45:00+05:30",
            "headline": "Nifty IT surges over 3% as softer US Treasury yields boost large-cap tech buying",
            "source": "Economic Times",
            "url": "https://economictimes.indiatimes.com/markets",
        },
    ],
    ("HDFCBANK.NS", "2026-11-23"): [
        {
            "published_at": "2026-11-23T10:15:00+05:30",
            "headline": "HDFC Bank shares slip on high volume amid passive index rebalancing outflows",
            "source": "Reuters India",
            "url": "https://www.reuters.com/world/india/",
        },
    ],
    ("TMPV.NS", "2026-11-16"): [
        {
            "published_at": "2026-11-16T08:45:00+05:30",
            "headline": "Tata Motors Passenger Vehicles slips sharply on heavy volume amid cautious margin commentary",
            "source": "Economic Times",
            "url": "https://economictimes.indiatimes.com/markets/stocks/news",
        },
        {
            "published_at": "2026-11-16T11:30:00+05:30",
            "headline": "Brokerages flag near-term wholesale demand softness for domestic PV makers",
            "source": "Mint",
            "url": "https://www.livemint.com/market/stock-market-news",
        },
    ],
    ("DRREDDY.NS", "2026-10-26"): [
        {
            "published_at": "2026-10-26T09:05:00+05:30",
            "headline": "Dr. Reddy's Laboratories rallies over 6% on strong US generics growth and healthy margins",
            "source": "Moneycontrol",
            "url": "https://www.moneycontrol.com/news/business/markets/",
        },
    ],
    ("MARUTI.NS", "2026-10-01"): [
        {
            "published_at": "2026-10-01T10:00:00+05:30",
            "headline": "Nifty Auto drags lower as monthly passenger vehicle dispatch numbers miss street estimates",
            "source": "Business Standard",
            "url": "https://www.business-standard.com/markets",
        },
    ],
}


def seed_news():
    init_db()
    conn = get_db_connection()
    cur = conn.cursor()

    inserted = 0
    for (symbol, date_str), articles in DEMO_NEWS.items():
        row = cur.execute(
            "SELECT id FROM anomalies WHERE symbol = ? AND date = ?",
            (symbol, date_str),
        ).fetchone()

        if not row:
            continue

        anomaly_id = row["id"]
        # Clear old news & cached report so report regenerates with news included
        cur.execute("DELETE FROM news_articles WHERE anomaly_id = ?", (anomaly_id,))
        cur.execute("DELETE FROM investigation_reports WHERE anomaly_id = ?", (anomaly_id,))

        for art in articles:
            sentiment = score_sentiment(art["headline"])
            cur.execute(
                """
                INSERT INTO news_articles (anomaly_id, published_at, headline, source, url, sentiment, is_demo)
                VALUES (?, ?, ?, ?, ?, ?, 1)
                """,
                (
                    anomaly_id,
                    art["published_at"],
                    art["headline"],
                    art["source"],
                    art["url"],
                    sentiment,
                ),
            )
            inserted += 1

    # Also ensure the latest anomaly for ICICIBANK.NS and M&M.NS has at least 1 news item
    extra_fallbacks = [
        ("ICICIBANK.NS", "ICICI Bank sees sharp volume spike following institutional portfolio reallocation", "Mint"),
        ("M&M.NS", "Mahindra & Mahindra outperforms auto peers on strong SUV dispatch momentum", "Economic Times"),
    ]
    for sym, headline, src in extra_fallbacks:
        row = cur.execute(
            "SELECT id, date FROM anomalies WHERE symbol = ? ORDER BY date DESC LIMIT 1",
            (sym,),
        ).fetchone()
        if row:
            aid = row["id"]
            existing = cur.execute(
                "SELECT COUNT(*) as c FROM news_articles WHERE anomaly_id = ?", (aid,)
            ).fetchone()["c"]
            if existing == 0:
                cur.execute("DELETE FROM investigation_reports WHERE anomaly_id = ?", (aid,))
                cur.execute(
                    """
                    INSERT INTO news_articles (anomaly_id, published_at, headline, source, url, sentiment, is_demo)
                    VALUES (?, ?, ?, ?, ?, ?, 1)
                    """,
                    (
                        aid,
                        f"{row['date']}T09:15:00+05:30",
                        headline,
                        src,
                        "https://economictimes.indiatimes.com/markets",
                        score_sentiment(headline),
                    ),
                )
                inserted += 1

    conn.commit()
    conn.close()
    print(f"Done! Inserted {inserted} timestamped demo news articles into signaltrace.db.")


if __name__ == "__main__":
    seed_news()