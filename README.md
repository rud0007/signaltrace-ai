# SignalTrace AI

Explainable Market Anomaly & Event Intelligence System for NSE equities (`INFY.NS`, `TCS.NS`, `WIPRO.NS`, `SUNPHARMA.NS`, etc.).

## Tech Stack
- Backend: FastAPI, SQLite, Pandas, httpx, VADER Sentiment, Google Gemini (with multi-model fallback + deterministic template fallback)
- Frontend: React, TypeScript, Vite

## Local Setup (Backend)

1. Clone & open backend folder:
   git clone https://github.com/rud0007/signaltrace-ai.git
   cd signaltrace-ai/backend

2. Install dependencies:
   pip install -r requirements.txt

3. Configure environment variables:
   Copy `.env.example` to `.env` (never commit `.env`):
   GEMINI_API_KEY=your_gemini_api_key_here
   DATABASE_PATH=signaltrace.db
   ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
   NEWS_API_KEY=your_newsapi_key_here
   USE_OFFLINE_CACHE=true

   (If GEMINI_API_KEY is missing or rate-limited, the backend automatically falls back to a deterministic 7-section report.)

4. Run the server:
   On startup, `lifespan` initializes the SQLite schema, adds performance indexes, and seeds offline CSV price data + demo news if the database is empty.
   uvicorn main:app --reload --host 127.0.0.1 --port 8000

   API Base URL: http://127.0.0.1:8000
   OpenAPI Docs: http://127.0.0.1:8000/docs

## Cloud / Production Deployment Notes
- Set ALLOWED_ORIGINS to your deployed frontend URL (comma-separated if multiple).
- Set DATABASE_PATH to a persistent disk path on Render/Railway.
- Start command:
  uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}

## Key Endpoints

System & Market (Read-Only):
- GET /api/system/health — DB status, row counts, data freshness, AI dependency mode
- GET /api/market/summary — tracked stocks, anomaly counts, latest market date
- GET /api/market/sectors — stored sector index returns (null when unavailable)
- GET /api/stocks/{symbol}/metrics — latest standalone return, Z-score, volume ratio, sector-relative return

Core Forensics & Replay:
- GET /api/stocks — watchlist overview
- GET /api/stocks/{symbol}/history — OHLCV + sector close series
- GET /api/anomalies — filterable anomaly list (symbol, tier)
- GET /api/anomalies/{anomaly_id}/evidence — evidence timeline (with is_demo flags and optional cutoff_date)
- POST /api/investigations — generates or returns cached investigation report
- GET /api/replay — cutoff-safe historical market state replay
- GET /api/anomalies/{anomaly_id}/similar — similar historical events lookup
- GET /api/anomalies/{anomaly_id}/peers — same-day sector peer breakdown (company-specific vs sector-wide)
- GET /api/market/heatmap — per-sector anomaly counts and average return / relative gap
- GET /api/investigations/{anomaly_id}/export?format=md — downloadable Markdown forensic report

Tests (from `backend/`): `pip install -r requirements-dev.txt` then `pytest`. They use a temporary SQLite file.
