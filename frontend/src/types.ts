// it will check that every JSON data is in correct formate or not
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
  sector_change_pct: number;
  relative_return_pct: number;
  classification: string;
  signal_tier: string;
}

export interface EvidenceItem {
  timestamp: string;
  event_type: "quantitative_fact" | "news";
  title: string;
  details: string;
  source?: string | null;
  url?: string | null;
  sentiment?: string | null;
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