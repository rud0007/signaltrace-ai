/**
 * ============================================================================
 * SignalTrace AI - Theme-Aware Forensic Visualization Components
 * ============================================================================
 * Adapts automatically to both Dark and Light themes via CSS custom variables.
 */

import React, { useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowRight, Calendar } from "lucide-react";
import type {
  AnomalyDetail,
  PricePoint,
  ReplayResponse,
  StockSummary,
} from "../types";
// Re-export the extracted EvidenceTimeline so existing consumers continue to work.
export { EvidenceTimeline } from "./EvidenceTimeline";
import { EvidenceTimeline as EvidenceTimelineComponent } from "./EvidenceTimeline";
import { fmtDateTime } from "../utils";
import { InlineError } from "./InlineError";
import { ProvenanceBadge } from "./MarketPulseStrip";

function formatShortDate(isoDate?: string): string {
  if (!isoDate) return "";
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * Formats an ISO date (YYYY-MM-DD) as "DD Mon YYYY" interpreted in the
 * Asia/Kolkata timezone, for the IST cutoff banner.
 */
function formatISTDate(isoDate?: string): string {
  if (!isoDate) return "";
  // Construct midnight IST by anchoring to IST offset (+05:30)
  const parsed = new Date(`${isoDate}T00:00:00+05:30`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(parsed);
}

const cardStyle: React.CSSProperties = {
  backgroundColor: "var(--bg-surface)",
  borderColor: "var(--border-hairline)",
};

const insetInputStyle: React.CSSProperties = {
  backgroundColor: "var(--bg-inset)",
  borderColor: "var(--border-hairline)",
  color: "var(--text-primary)",
};

/* -------------------------------------------------------------------------- */
/* 1. STOCK MONITORING CHART                                                  */
/* -------------------------------------------------------------------------- */
interface StockChartPanelProps {
  stocks: StockSummary[];
  selectedSymbol: string;
  onSelectSymbol: (sym: string) => void;
  history: PricePoint[];
  historyDays: number;
  onChangeDays: (days: number) => void;
  anomalies: AnomalyDetail[];
  loading: boolean;
  onInspectAnomaly: (anom: AnomalyDetail) => void;
}

export const StockChartPanel: React.FC<StockChartPanelProps> = ({
  stocks,
  selectedSymbol,
  onSelectSymbol,
  history,
  historyDays,
  onChangeDays,
  anomalies,
  loading,
  onInspectAnomaly,
}) => {
  const [focusedAnomaly, setFocusedAnomaly] = useState<AnomalyDetail | null>(null);

  const currentStock = stocks.find((s) => s.symbol === selectedSymbol);
  const stockAnomalies = useMemo(
    () => anomalies.filter((a) => a.symbol === selectedSymbol),
    [anomalies, selectedSymbol]
  );

  const chartData = useMemo(() => {
    if (!history.length) return [];
    const baseClose = history[0].close;
    // First real sector close; when none exists the sector line is simply absent.
    const baseSector = history.find((p) => p.sector_close != null)?.sector_close ?? null;
    const anomalyMap = new Map(stockAnomalies.map((a) => [a.date, a]));

    return history.map((pt) => {
      const stockPct = baseClose ? Number((((pt.close - baseClose) / baseClose) * 100).toFixed(2)) : null;
      const sectorPct =
        pt.sector_close != null && baseSector
          ? Number((((pt.sector_close - baseSector) / baseSector) * 100).toFixed(2))
          : null;
      const anom = anomalyMap.get(pt.date) || null;

      return { ...pt, stockPct, sectorPct, anomalyObj: anom };
    });
  }, [history, stockAnomalies]);

  const flaggedPoints = chartData.filter((d) => d.anomalyObj !== null);

  const activePointAnomaly =
    focusedAnomaly && focusedAnomaly.symbol === selectedSymbol
      ? focusedAnomaly
      : flaggedPoints[flaggedPoints.length - 1]?.anomalyObj || null;

  const rangeOptions = [
    { label: "1M", days: 30 },
    { label: "3M", days: 90 },
    { label: "6M", days: 180 },
    { label: "1Y", days: 365 },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {currentStock?.company_name || selectedSymbol} against{" "}
          {currentStock?.sector_name || "Sector Benchmark"}
        </h1>
        <p style={{ color: "var(--text-secondary)" }} className="mt-1 text-xs">
          Normalized cumulative return comparison. Click any coral anomaly marker to inspect.
        </p>
      </div>

      <div style={cardStyle} className="rounded-xl border p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={selectedSymbol}
              onChange={(e) => {
                setFocusedAnomaly(null);
                onSelectSymbol(e.target.value);
              }}
              style={insetInputStyle}
              className="rounded-lg border px-3 py-1.5 font-mono text-xs font-medium focus:outline-none"
            >
              {stocks.map((s) => (
                <option key={s.symbol} value={s.symbol}>
                  {s.symbol}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5">
              {rangeOptions.map((r) => {
                const isSelected = historyDays === r.days;
                return (
                  <button
                    key={r.days}
                    onClick={() => onChangeDays(r.days)}
                    style={
                      isSelected
                        ? {
                            backgroundColor: "var(--accent-primary)",
                            color: "var(--accent-primary-text)",
                          }
                        : insetInputStyle
                    }
                    className="rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold transition"
                  >
                    {r.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-5 text-xs">
            <span className="inline-flex items-center gap-1.5 text-blue-500">
              <span className="h-0.5 w-3 bg-blue-500" />
              {selectedSymbol.replace(".NS", "")}
            </span>
            <span
              style={{ color: "var(--text-secondary)" }}
              className="inline-flex items-center gap-1.5"
            >
              <span className="h-0.5 w-3 border-t border-dashed border-slate-400" />
              {currentStock?.sector_name || "Sector"}
            </span>
            <span className="inline-flex items-center gap-1.5 text-rose-500">
              <span className="h-2 w-2 rounded-full bg-rose-500" />
              Anomaly
            </span>
          </div>
        </div>

        {loading ? (
          <div
            style={{ color: "var(--text-secondary)" }}
            className="flex h-80 items-center justify-center text-xs"
          >
            Loading market trajectory...
          </div>
        ) : chartData.length === 0 ? (
          <div
            style={{ color: "var(--text-secondary)" }}
            className="flex h-80 items-center justify-center text-xs"
          >
            No price history available for {selectedSymbol}.
          </div>
        ) : (
          <div className="h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 12, right: 12, left: -16, bottom: 4 }}>
                <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  axisLine={{ stroke: "var(--border-hairline)" }}
                  tickLine={false}
                  minTickGap={30}
                />
                <YAxis
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  domain={["auto", "auto"]}
                  tickFormatter={(v) => `${v}%`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-strong)",
                    color: "var(--text-primary)",
                    borderRadius: "8px",
                    fontSize: "12px",
                  }}
                />

                <Line
                  type="monotone"
                  dataKey="sectorPct"
                  name={`${currentStock?.sector_name || "Sector"} (%)`}
                  stroke="#94a3b8"
                  strokeWidth={1.75}
                  strokeDasharray="4 4"
                  dot={false}
                />

                <Line
                  type="monotone"
                  dataKey="stockPct"
                  name={`${selectedSymbol.replace(".NS", "")} (%)`}
                  stroke="#3b82f6"
                  strokeWidth={2.5}
                  dot={false}
                />

                {flaggedPoints.map((pt) => (
                  <ReferenceDot
                    key={pt.date}
                    x={pt.date}
                    y={pt.stockPct ?? undefined}
                    r={6.5}
                    fill="#ef4444"
                    stroke="var(--bg-surface)"
                    strokeWidth={2}
                    style={{ cursor: "pointer" }}
                    onClick={() => {
                      if (pt.anomalyObj) setFocusedAnomaly(pt.anomalyObj);
                    }}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {activePointAnomaly && (
        <div
          style={cardStyle}
          className="flex flex-wrap items-center justify-between gap-4 rounded-xl border px-5 py-4"
        >
          <div className="space-y-1">
            <div className="text-xs font-semibold">
              {formatShortDate(activePointAnomaly.date)}: {activePointAnomaly.classification}
            </div>
            <div
              style={{ color: "var(--text-secondary)" }}
              className="flex flex-wrap items-center gap-4 font-mono text-xs tabular-nums"
            >
              <span>
                Return{" "}
                <strong
                  className={
                    activePointAnomaly.price_change_pct >= 0 ? "text-[#10B981]" : "text-[#FB7185]"
                  }
                >
                  {activePointAnomaly.price_change_pct > 0 ? "+" : ""}
                  {activePointAnomaly.price_change_pct.toFixed(2)}%
                </strong>
              </span>
              <span>
                Z-score <strong>{activePointAnomaly.price_z_score.toFixed(2)}</strong>
              </span>
              <span>
                Volume <strong>{activePointAnomaly.volume_ratio.toFixed(2)}x</strong>
              </span>
              <span>
                vs sector{" "}
                <strong>
                  {activePointAnomaly.relative_return_pct > 0 ? "+" : ""}
                  {activePointAnomaly.relative_return_pct.toFixed(2)}%
                </strong>
              </span>
            </div>
          </div>

          <button
            onClick={() => onInspectAnomaly(activePointAnomaly)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-500 hover:underline"
          >
            Open investigation <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. HISTORICAL EVENT REPLAY                                                 */
/* -------------------------------------------------------------------------- */
interface ReplayPanelProps {
  stocks: StockSummary[];
  anomalies: AnomalyDetail[];
  replayData: ReplayResponse | null;
  loading: boolean;
  error: string | null;
  onRunReplay: (symbol: string, date: string) => void;
  /** Re-runs the last replay request. */
  onRetry: () => void;
}

export const HistoricalReplayPanel: React.FC<ReplayPanelProps> = ({
  stocks,
  anomalies,
  replayData,
  loading,
  error,
  onRunReplay,
  onRetry,
}) => {
  const defaultAnom = anomalies[0];
  const [symbol, setSymbol] = useState(defaultAnom?.symbol ?? stocks[0]?.symbol ?? "");
  const [date, setDate] = useState(defaultAnom?.date ?? "");

  const presetAnomalies = anomalies.slice(0, 6);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Replay a past day using only what was known then
        </h1>
        <p style={{ color: "var(--text-secondary)" }} className="mt-1 text-xs">
          Recomputes indicators and filters out all price rows and news articles after the cutoff
          date.
        </p>
      </div>

      <div style={cardStyle} className="flex flex-wrap items-center gap-3 rounded-xl border p-4">
        <select
          value={symbol}
          onChange={(e) => setSymbol(e.target.value)}
          style={insetInputStyle}
          className="rounded-lg border px-3.5 py-2 text-xs font-medium focus:outline-none"
        >
          {stocks.map((s) => (
            <option key={s.symbol} value={s.symbol}>
              {s.company_name} ({s.symbol.replace(".NS", "")})
            </option>
          ))}
        </select>

        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          style={insetInputStyle}
          className="rounded-lg border px-3.5 py-2 font-mono text-xs focus:outline-none"
        />

        <button
          onClick={() => onRunReplay(symbol, date)}
          disabled={loading || !symbol || !date}
          style={{
            backgroundColor: "var(--accent-primary)",
            color: "var(--accent-primary-text)",
          }}
          className="rounded-lg px-4 py-2 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50"
        >
          {loading ? "Running replay..." : "Run replay"}
        </button>
      </div>

      {presetAnomalies.length > 0 && (
        <div className="space-y-3">
          <div style={{ color: "var(--text-secondary)" }} className="text-xs font-medium">
            Or pick a detected event
          </div>
          <div style={cardStyle} className="overflow-hidden rounded-xl border">
            <table className="w-full text-left text-xs">
              <thead
                style={{
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-secondary)",
                }}
                className="border-b text-[11px] font-medium"
              >
                <tr>
                  <th className="px-5 py-3">Stock</th>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3 text-right">Move</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {presetAnomalies.map((a) => (
                  <tr
                    key={a.id}
                    style={{ borderColor: "var(--border-hairline)" }}
                    className="border-b transition last:border-b-0 hover:bg-slate-500/5"
                  >
                    <td className="px-5 py-3.5 font-semibold">{a.symbol.replace(".NS", "")}</td>
                    <td style={{ color: "var(--text-secondary)" }} className="px-5 py-3.5 font-mono">
                      {formatShortDate(a.date).replace(/\s\d{4}$/, "")}
                    </td>
                    <td
                      className={`px-5 py-3.5 text-right font-mono font-medium tabular-nums ${
                        a.price_change_pct >= 0 ? "text-[#10B981]" : "text-[#FB7185]"
                      }`}
                    >
                      {a.price_change_pct > 0 ? "+" : ""}
                      {a.price_change_pct.toFixed(2)}%
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        onClick={() => {
                          setSymbol(a.symbol);
                          setDate(a.date);
                          onRunReplay(a.symbol, a.date);
                        }}
                        className="font-medium text-blue-500 hover:underline"
                      >
                        Replay this day
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {error && <InlineError message={error} onRetry={onRetry} />}

      {replayData && (
        <div className="space-y-5 pt-2">
          {/* ── IST cutoff banner ──────────────────────────────────────────── */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-4 py-3 text-xs text-[#F59E0B]">
            <span className="inline-flex items-center gap-2 font-medium">
              <Calendar className="h-4 w-4" />
              {replayData.cutoff_timestamp
                ? `Frozen at ${fmtDateTime(replayData.cutoff_timestamp)}`
                : `Cutoff time unavailable for ${formatISTDate(replayData.as_of_date)}`}
            </span>
            <span className="font-mono text-[11px]">No future data used</span>
          </div>

          {/* ── Provenance badges ──────────────────────────────────────────── */}
          {replayData.data_mode && Object.keys(replayData.data_mode).length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              {Object.entries(replayData.data_mode).map(([key, value]) => (
                <ProvenanceBadge
                  key={key}
                  label={key.charAt(0).toUpperCase() + key.slice(1)}
                  mode={value}
                />
              ))}
            </div>
          )}

          {/* ── Signal metrics grid ────────────────────────────────────────── */}
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <div style={cardStyle} className="rounded-xl border p-4">
              <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                Replayed stock
              </div>
              <div className="mt-1.5 font-mono text-lg font-semibold tabular-nums">
                {replayData.symbol.replace(".NS", "")}
              </div>
            </div>
            <div style={cardStyle} className="rounded-xl border p-4">
              <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                Signal on {replayData.as_of_date}
              </div>
              <div
                className={`mt-1.5 text-lg font-semibold ${
                  replayData.anomaly ? "text-[#FB7185]" : "text-slate-400"
                }`}
              >
                {replayData.anomaly ? replayData.anomaly.signal_tier : "No flag"}
              </div>
            </div>
            <div style={cardStyle} className="rounded-xl border p-4">
              <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                Z-score
              </div>
              <div className="mt-1.5 font-mono text-lg font-semibold tabular-nums">
                {replayData.anomaly != null
                  ? replayData.anomaly.price_z_score.toFixed(2)
                  : "—"}
              </div>
            </div>
            <div style={cardStyle} className="rounded-xl border p-4">
              <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                vs sector
              </div>
              <div className="mt-1.5 font-mono text-lg font-semibold tabular-nums">
                {replayData.anomaly != null
                  ? `${replayData.anomaly.relative_return_pct > 0 ? "+" : ""}${replayData.anomaly.relative_return_pct.toFixed(2)}%`
                  : "—"}
              </div>
            </div>
          </div>

          {/* ── Price window chart ─────────────────────────────────────────── */}
          <div style={cardStyle} className="rounded-xl border p-5">
            <div style={{ color: "var(--text-secondary)" }} className="mb-3 text-xs font-medium">
              Price window ending {formatShortDate(replayData.as_of_date)}
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={replayData.history}>
                  <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                    minTickGap={25}
                  />
                  <YAxis
                    tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                    domain={["auto", "auto"]}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--bg-surface)",
                      borderColor: "var(--border-strong)",
                      color: "var(--text-primary)",
                      borderRadius: "8px",
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="close"
                    name="Close (₹)"
                    stroke="#3b82f6"
                    strokeWidth={2}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* ── Evidence timeline (always rendered so market_context is never hidden) ── */}
          <div className="space-y-3">
            <div style={{ color: "var(--text-secondary)" }} className="text-xs font-medium">
              Evidence available up to {formatShortDate(replayData.as_of_date)}
            </div>
            <EvidenceTimelineComponent
              events={replayData.evidence}
              marketContext={replayData.market_context ?? []}
              dataMode={replayData.data_mode}
              cutoffTimestamp={replayData.cutoff_timestamp}
            />
          </div>

          {/* ── AI investigation report ────────────────────────────────────── */}
          <div style={cardStyle} className="rounded-xl border p-5 space-y-3">
            <div style={{ color: "var(--text-secondary)" }} className="text-xs font-medium">
              Investigation report
            </div>
            {replayData.report_markdown ? (
              <div className="whitespace-pre-line text-sm leading-relaxed">
                {replayData.report_markdown}
              </div>
            ) : (
              <p style={{ color: "var(--text-secondary)" }} className="text-xs">
                No report was generated for this replay. Run an investigation from the{" "}
                <strong>Investigations</strong> tab to produce a full AI-grounded report for this
                anomaly.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};