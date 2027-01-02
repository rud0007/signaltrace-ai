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
import { ArrowRight, Calendar, ExternalLink } from "lucide-react";
import type {
  AnomalyDetail,
  EvidenceItem,
  PricePoint,
  ReplayResponse,
  StockSummary,
} from "../types";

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
    const baseClose = history[0].close || 1;
    const baseSector = history[0].sector_close || 1;
    const anomalyMap = new Map(stockAnomalies.map((a) => [a.date, a]));

    return history.map((pt) => {
      const stockPct = Number((((pt.close - baseClose) / baseClose) * 100).toFixed(2));
      const sectorPct =
        pt.sector_close !== null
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
                    y={pt.stockPct}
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
              className="flex flex-wrap items-center gap-4 font-mono text-xs"
            >
              <span>
                Return{" "}
                <strong
                  className={
                    activePointAnomaly.price_change_pct >= 0 ? "text-emerald-500" : "text-rose-500"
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
/* 2. EVIDENCE TIMELINE                                                       */
/* -------------------------------------------------------------------------- */
interface EvidenceTimelineProps {
  events: EvidenceItem[];
  loading?: boolean;
}

export const EvidenceTimeline: React.FC<EvidenceTimelineProps> = ({ events, loading }) => {
  if (loading) {
    return (
      <div
        style={{ ...cardStyle, color: "var(--text-secondary)" }}
        className="rounded-xl border p-6 text-xs"
      >
        Loading chronological evidence...
      </div>
    );
  }

  if (!events.length) {
    return (
      <div
        style={{ ...cardStyle, color: "var(--text-secondary)" }}
        className="rounded-xl border p-6 text-xs"
      >
        No evidence entries recorded for this event window.
      </div>
    );
  }

  const formatTimeLabel = (ts: string) => {
    const timeMatch = ts.match(/(\d{2}:\d{2})/);
    return timeMatch ? timeMatch[1] : ts;
  };

  return (
    <div style={cardStyle} className="rounded-xl border">
      {events.map((ev, idx) => {
        const isFact = ev.event_type === "quantitative_fact";
        const isDemo = Boolean(ev.is_demo) || Boolean(ev.url && ev.url.includes("example.com"));

        return (
          <div
            key={`${ev.timestamp}-${idx}`}
            style={{ borderColor: "var(--border-hairline)" }}
            className="grid grid-cols-1 gap-2 border-b p-5 last:border-b-0 sm:grid-cols-[88px_1fr] sm:gap-6"
          >
            <div style={{ color: "var(--text-secondary)" }} className="font-mono text-xs">
              {formatTimeLabel(ev.timestamp)}
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                {isFact ? (
                  <span className="font-medium text-amber-500">Market fact</span>
                ) : (
                  <span style={{ color: "var(--text-secondary)" }} className="font-medium">
                    News: <strong>{ev.source || "Financial Press"}</strong>
                  </span>
                )}

                {ev.sentiment && (
                  <span
                    className={`font-medium ${
                      ev.sentiment === "Negative"
                        ? "text-rose-500"
                        : ev.sentiment === "Positive"
                        ? "text-emerald-500"
                        : "text-slate-400"
                    }`}
                  >
                    Sentiment: {ev.sentiment}
                  </span>
                )}

                {isDemo && (
                  <span
                    style={{
                      borderColor: "var(--border-hairline)",
                      color: "var(--text-secondary)",
                    }}
                    className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
                  >
                    Demo data
                  </span>
                )}
              </div>

              <div className="text-sm font-semibold">{ev.title}</div>
              <p style={{ color: "var(--text-secondary)" }} className="text-xs leading-relaxed">
                {ev.details}
              </p>

              {ev.url && (
                <a
                  href={ev.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 pt-1 text-xs font-medium text-blue-500 hover:underline"
                >
                  Open source article <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
        );
      })}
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
}

export const HistoricalReplayPanel: React.FC<ReplayPanelProps> = ({
  stocks,
  anomalies,
  replayData,
  loading,
  error,
  onRunReplay,
}) => {
  const defaultAnom = anomalies[0];
  const [symbol, setSymbol] = useState(defaultAnom?.symbol || stocks[0]?.symbol || "SBIN.NS");
  const [date, setDate] = useState(defaultAnom?.date || "2026-12-16");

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
          disabled={loading}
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
                      className={`px-5 py-3.5 text-right font-mono font-medium ${
                        a.price_change_pct >= 0 ? "text-emerald-500" : "text-rose-500"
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

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-400">
          {error}
        </div>
      )}

      {replayData && (
        <div className="space-y-5 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-500">
            <span className="inline-flex items-center gap-2 font-medium">
              <Calendar className="h-4 w-4" />
              {replayData.banner || `Historical cutoff enforced as of ${replayData.as_of_date}`}
            </span>
            <span className="font-mono text-[11px]">No future data used</span>
          </div>

          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <div style={cardStyle} className="rounded-xl border p-4">
              <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                Replayed stock
              </div>
              <div className="mt-1.5 font-mono text-lg font-semibold">
                {replayData.symbol.replace(".NS", "")}
              </div>
            </div>
            <div style={cardStyle} className="rounded-xl border p-4">
              <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                Signal on {replayData.as_of_date}
              </div>
              <div className="mt-1.5 text-lg font-semibold text-rose-500">
                {replayData.anomaly ? replayData.anomaly.signal_tier : "No flag"}
              </div>
            </div>
            <div style={cardStyle} className="rounded-xl border p-4">
              <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                Z-score
              </div>
              <div className="mt-1.5 font-mono text-lg font-semibold">
                {replayData.anomaly ? replayData.anomaly.price_z_score.toFixed(2) : "—"}
              </div>
            </div>
            <div style={cardStyle} className="rounded-xl border p-4">
              <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                vs sector
              </div>
              <div className="mt-1.5 font-mono text-lg font-semibold">
                {replayData.anomaly
                  ? `${replayData.anomaly.relative_return_pct > 0 ? "+" : ""}${replayData.anomaly.relative_return_pct.toFixed(2)}%`
                  : "—"}
              </div>
            </div>
          </div>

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

          {replayData.evidence.length > 0 && (
            <div className="space-y-3">
              <div style={{ color: "var(--text-secondary)" }} className="text-xs font-medium">
                Evidence available up to {formatShortDate(replayData.as_of_date)}
              </div>
              <EvidenceTimeline events={replayData.evidence} />
            </div>
          )}
        </div>
      )}
    </div>
  );
};