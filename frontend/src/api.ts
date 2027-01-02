/**
 * ============================================================================
 * SignalTrace AI - Centralized REST API Client
 * ============================================================================
 * Connects directly to all FastAPI endpoints in `main.py` and `routes_market.py`.
 */

import type {
  AnomalyDetail,
  EvidenceResponse,
  HeatmapResponse,
  InvestigationResponse,
  MarketSummary,
  PeersResponse,
  PricePoint,
  ReplayResponse,
  SectorBenchmark,
  SimilarEventsResponse,
  StockMetrics,
  StockSummary,
  SystemHealth,
} from "./types";

const BASE_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });

  if (!res.ok) {
    throw new Error(await readErrorMessage(res));
  }

  return res.json();
}

/** Backend errors are `{detail}` (HTTPException / 422) or `{error, detail}` (500). */
export async function readErrorMessage(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  const detail = body?.detail;
  if (typeof detail === "string" && detail) return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    return detail.map((d: { msg?: string }) => d?.msg ?? "Invalid request").join("; ");
  }
  if (typeof body?.error === "string") return body.error;
  return `HTTP ${res.status}`;
}

export const api = {
  getStocks: () => request<StockSummary[]>("/api/stocks"),

  getStockHistory: (symbol: string, days = 90) =>
    request<PricePoint[]>(
      `/api/stocks/${encodeURIComponent(symbol)}/history?days=${days}`
    ),

  getAnomalies: (symbol?: string, tier?: string) => {
    const params = new URLSearchParams();
    if (symbol) params.set("symbol", symbol);
    if (tier) params.set("tier", tier);
    const qs = params.toString();
    return request<AnomalyDetail[]>(`/api/anomalies${qs ? `?${qs}` : ""}`);
  },

  getAnomalyDetail: (id: number) =>
    request<AnomalyDetail>(`/api/anomalies/${id}`),

  getAnomalyEvidence: (id: number) =>
    request<EvidenceResponse>(`/api/anomalies/${id}/evidence`),

  createInvestigation: (anomalyId: number, forceRegenerate = false) =>
    request<InvestigationResponse>("/api/investigations", {
      method: "POST",
      body: JSON.stringify({
        anomaly_id: anomalyId,
        force_regenerate: forceRegenerate,
      }),
    }),

  runReplay: (symbol: string, date: string) =>
    request<ReplayResponse>(
      `/api/replay?symbol=${encodeURIComponent(symbol)}&date=${encodeURIComponent(date)}`
    ),

  getSimilarAnomalies: (id: number) =>
    request<SimilarEventsResponse>(`/api/anomalies/${id}/similar`).catch(() => null),

  getMarketSectors: () =>
    request<SectorBenchmark[]>("/api/market/sectors").catch(() => []),

  getSystemHealth: () =>
    request<SystemHealth>("/api/system/health").catch(() => null),

  getMarketSummary: () =>
    request<MarketSummary>("/api/market/summary"),

  getHeatmap: () =>
    request<HeatmapResponse>("/api/market/heatmap"),

  getStockMetrics: (symbol: string) =>
    request<StockMetrics>(`/api/stocks/${encodeURIComponent(symbol)}/metrics`),

  getAnomalyPeers: (anomalyId: number) =>
    request<PeersResponse>(`/api/anomalies/${anomalyId}/peers`),

  exportInvestigation: (anomalyId: number): Promise<Response> =>
    fetch(`${BASE_URL}/api/investigations/${anomalyId}/export?format=md`),
};