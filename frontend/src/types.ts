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
  /** "direct" = names the company; "market_context" = sector / broad-market story. */
  relevance?: "direct" | "market_context" | null;
}

export interface EvidenceResponse {
  anomaly_id: number;
  symbol: string;
  date: string;
  events: EvidenceItem[];
  market_context: EvidenceItem[];
  cutoff_timestamp: string | null;
  data_mode: Record<string, string> | null;
}

export interface InvestigationResponse {
  anomaly_id: number;
  report_markdown: string;
  generation_mode: "llm" | "fallback";
  created_at: string;
  data_mode?: Record<string, string> | null;
}

export interface ReplayResponse {
  symbol: string;
  as_of_date: string;
  banner: string;
  anomaly: AnomalyDetail | null;
  history: PricePoint[];
  evidence: EvidenceItem[];
  report_markdown: string | null;
  market_context: EvidenceItem[];
  /** 15:30 IST on as_of_date, ISO-8601 with +05:30 offset. */
  cutoff_timestamp: string | null;
  data_mode: Record<string, string> | null;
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
    age_days: number | null;
    is_stale: boolean | null;
    stale_after_days: number;
    market_timezone: string;
    checked_at: string;
  };
  dependencies: {
    market_data_mode: string;
    ai_mode: string;
    price_basis: string;
  };
  data_mode: { prices: string; ai: string };
}

export interface MarketSummary {
  market_date: string | null;
  tracked_stocks: number;
  total_anomalies: number;
  latest_day_anomalies: number;
  anomalies_by_tier: Record<string, number>;
  retrieved_at: string;
  data_freshness: {
    latest_market_date: string | null;
    age_days: number | null;
    is_stale: boolean | null;
    stale_after_days: number;
    market_timezone: string;
    checked_at: string;
  };
  data_mode: { prices: string; news: string; ai: string };
}

export interface HeatmapSector {
  sector_name: string;
  sector_index_symbol: string;
  anomaly_count: number;
  avg_return_pct: number | null;
  avg_relative_gap_pct: number | null;
  anomalies_by_tier: Record<string, number>;
}

export interface HeatmapResponse {
  total_anomalies: number;
  sectors: HeatmapSector[];
}

export interface StockMetrics {
  symbol: string;
  market_date: string | null;
  return_pct: number | null;
  return_zscore: number | null;
  volume_ratio: number | null;
  sector_return_pct: number | null;
  relative_return_pct: number | null;
  calculation_window: number;
  retrieved_at: string;
}

export interface PeerItem {
  symbol: string;
  company_name: string;
  is_subject: boolean;
  daily_return_pct: number | null;
  relative_gap_pct: number | null;
  volume_ratio: number | null;
}

export type PeerVerdict = "company_specific" | "sector_wide" | "insufficient_data";

export interface PeersResponse {
  anomaly_id: number;
  symbol: string;
  date: string;
  sector_name: string;
  sector_return_pct: number | null;
  market_return_pct: number | null;
  event_category: string | null;
  peer_median_return_pct: number | null;
  verdict: PeerVerdict | null;
  peer_count: number;
  peer_universe: number;
  peer_coverage: number | null;
  verdict_basis: string;
  peers: PeerItem[];
}

export type DataFreshness = MarketSummary["data_freshness"];

/** Anomaly joined client-side with stock sector and the 4-way category from /peers. */
export interface EnrichedAnomaly extends AnomalyDetail {
  sector_name: string | null;
  event_category: string | null;
}
