//
import type {
  AnomalyDetail,
  EvidenceResponse,
  InvestigationResponse,
  PricePoint,
  ReplayResponse,
  StockSummary,
} from "./types";

const BASE_URL = "http://127.0.0.1:8000";

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "API request failed" }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export const api = {
  getStocks: () => request<StockSummary[]>("/api/stocks"),

  getStockHistory: (symbol: string, days = 90) =>
    request<PricePoint[]>(`/api/stocks/${encodeURIComponent(symbol)}/history?days=${days}`),

  getAnomalies: (symbol?: string, tier?: string) => {
    const params = new URLSearchParams();
    if (symbol) params.set("symbol", symbol);
    if (tier) params.set("tier", tier);
    const qs = params.toString();
    return request<AnomalyDetail[]>(`/api/anomalies${qs ? `?${qs}` : ""}`);
  },

  getAnomalyDetail: (id: number) => request<AnomalyDetail>(`/api/anomalies/${id}`),

  getAnomalyEvidence: (id: number) =>
    request<EvidenceResponse>(`/api/anomalies/${id}/evidence`),

  createInvestigation: (anomalyId: number) =>
    request<InvestigationResponse>("/api/investigations", {
      method: "POST",
      body: JSON.stringify({ anomaly_id: anomalyId }),
    }),

  runReplay: (symbol: string, date: string) =>
    request<ReplayResponse>(
      `/api/replay?symbol=${encodeURIComponent(symbol)}&date=${encodeURIComponent(date)}`
    ),
};