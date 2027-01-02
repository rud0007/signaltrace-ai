/**
 * ============================================================================
 * SignalTrace AI - Shared TypeScript Data Contracts
 * ============================================================================
 * Strictly mirrors the FastAPI Pydantic schemas in `backend/schemas.py` and
 * `backend/routes_market.py`.
 */

export interface StockSummary {
  symbol: string;
  company_name: string;
  sector_name: string;
  sector_index_symbol: string;
  latest_price: number | null;
  latest_return_pct: number | null;
  latest_z_score: number | null;
  latest_volume_ratio: number | null;
  anomaly_status: string;
}

export interface PricePoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  sector_close: number | null;
}

export interface AnomalyDetail {
  id: number;
  symbol: string;
  date: string;
  price_change_pct: number;
  price_z_score: number;
  volume_ratio: number;
  sector_change_pct: number | null;
  market_return_pct?: number | null;
  relative_return_pct: number;
  classification: string;
  signal_tier: string;
  ml_confirmed?: boolean;
}

export interface EvidenceItem {
  timestamp: string;
  event_type: "quantitative_fact" | "news";
  title: string;
  details: string;
  source?: string | null;
  url?: string | null;
  sentiment?: string | null;
  is_demo?: boolean;
}

export interface EvidenceResponse {
  anomaly_id: number;
  symbol: string;
  date: string;
  events: EvidenceItem[];
}

export interface InvestigationResponse {
  anomaly_id: number;
  report_markdown: string;
  generation_mode: "llm" | "fallback";
  created_at: string;
}

export interface ReplayResponse {
  symbol: string;
  as_of_date: string;
  banner: string;
  anomaly: AnomalyDetail | null;
  history: PricePoint[];
  evidence: EvidenceItem[];
  report_markdown: string | null;
}

export interface SimilarEventItem {
  date: string;
  return_pct: number;
  z_score: number;
  volume_ratio: number;
  forward_5d_return_pct: number;
}

export interface SimilarEventsResponse {
  anomaly_id: number;
  symbol: string;
  target_date: string;
  matches: SimilarEventItem[];
  avg_5d_forward_return_pct: number | null;
}

export interface SectorBenchmark {
  sector_name: string;
  sector_index_symbol: string;
  market_date: string | null;
  sector_return_pct: number | null;
  source_basis: string;
}

export interface SystemHealth {
  status: string;
  database: string;
  counts: {
    stocks: number;
    historical_prices: number;
    anomalies: number;
    news_articles: number;
  };
  data_freshness: {
    latest_market_date: string | null;
    checked_at: string;
  };
  dependencies: {
    market_data_mode: string;
    ai_mode: string;
  };
}