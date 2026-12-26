import React, { useMemo, useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  Calendar,
  ExternalLink,
  History,
  Layers,
  Newspaper,
  Play,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import type { AnomalyDetail, EvidenceItem, PricePoint, ReplayResponse, StockSummary } from "../types";

/* -------------------------------------------------------------------------- */
/* 1. STOCK MONITORING CHART (Price + Volume + Anomaly Markers + Sector Toggle) */
/* -------------------------------------------------------------------------- */
interface StockChartPanelProps {
  stocks: StockSummary[];
  selectedSymbol: string;
  onSelectSymbol: (sym: string) => void;
  history: PricePoint[];
  anomalies: AnomalyDetail[];
  loading: boolean;
}

export const StockChartPanel: React.FC<StockChartPanelProps> = ({
  stocks,
  selectedSymbol,
  onSelectSymbol,
  history,
  anomalies,
  loading,
}) => {
  const [showSectorOverlay, setShowSectorOverlay] = useState(true);

  const currentStock = stocks.find((s) => s.symbol === selectedSymbol);
  const stockAnomalies = useMemo(
    () => anomalies.filter((a) => a.symbol === selectedSymbol),
    [anomalies, selectedSymbol]
  );

  // Normalize both stock & sector index to % return from Day 0 when overlay is active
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
      const anom = anomalyMap.get(pt.date);

      return {
        ...pt,
        stockPct,
        sectorPct,
        volumeMillions: Number((pt.volume / 1_000_000).toFixed(2)),
        anomalyTier: anom?.signal_tier || null,
        anomalyZ: anom?.price_z_score || null,
      };
    });
  }, [history, stockAnomalies]);

  const flaggedPoints = chartData.filter((d) => d.anomalyTier !== null);

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#111827] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Select NSE Equity
          </label>
          <select
            value={selectedSymbol}
            onChange={(e) => onSelectSymbol(e.target.value)}
            className="rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-sm font-medium text-slate-100 focus:border-sky-500 focus:outline-none"
          >
            {stocks.map((s) => (
              <option key={s.symbol} value={s.symbol}>
                {s.company_name} ({s.symbol}) — {s.sector_name}
              </option>
            ))}
          </select>
        </div>

        <button
          onClick={() => setShowSectorOverlay((prev) => !prev)}
          className={`flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition ${
            showSectorOverlay
              ? "border-sky-500/50 bg-sky-500/15 text-sky-400"
              : "border-slate-700 bg-[#0B1120] text-slate-400 hover:text-slate-200"
          }`}
        >
          <Layers className="h-4 w-4" />
          Sector Index Overlay ({currentStock?.sector_name || "Benchmark"}):{" "}
          {showSectorOverlay ? "ON (Normalized %)" : "OFF (INR Price)"}
        </button>
      </div>

      {/* Main Chart Card */}
      <div className="rounded-xl border border-slate-800 bg-[#111827] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              {currentStock?.company_name || selectedSymbol} — 90-Day Price, Volume & Anomaly Trajectory
            </h3>
            <p className="text-xs text-slate-400">
              Red markers indicate statistically flagged anomalies (|Z| ≥ 2.5). Toggle Sector Overlay to
              isolate company-specific divergence.
            </p>
          </div>
          <span className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 font-mono text-xs text-rose-400">
            {flaggedPoints.length} Anomalies in Window
          </span>
        </div>

        {loading ? (
          <div className="flex h-80 items-center justify-center text-sm text-slate-400">
            Loading historical NSE series...
          </div>
        ) : (
          <div className="h-96 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="date" tick={{ fill: "#94A3B8", fontSize: 11 }} minTickGap={25} />
                <YAxis
                  yAxisId="left"
                  tick={{ fill: "#94A3B8", fontSize: 11 }}
                  domain={["auto", "auto"]}
                  tickFormatter={(v) => (showSectorOverlay ? `${v}%` : `₹${v}`)}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fill: "#64748B", fontSize: 11 }}
                  tickFormatter={(v) => `${v}M`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0B1120",
                    borderColor: "#334155",
                    borderRadius: "8px",
                    fontSize: "12px",
                  }}
                />
                <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }} />

                <Bar
                  yAxisId="right"
                  dataKey="volumeMillions"
                  name="Volume (Millions)"
                  fill="#1E293B"
                  radius={[2, 2, 0, 0]}
                />

                {showSectorOverlay ? (
                  <>
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="stockPct"
                      name={`${selectedSymbol} Return (%)`}
                      stroke="#0EA5E9"
                      strokeWidth={2.2}
                      dot={false}
                    />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="sectorPct"
                      name={`${currentStock?.sector_name || "Sector"} Return (%)`}
                      stroke="#F59E0B"
                      strokeWidth={1.8}
                      strokeDasharray="4 4"
                      dot={false}
                    />
                  </>
                ) : (
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="close"
                    name="Close Price (₹)"
                    stroke="#0EA5E9"
                    strokeWidth={2.2}
                    dot={false}
                  />
                )}

                {flaggedPoints.map((pt) => (
                  <ReferenceDot
                    key={pt.date}
                    yAxisId="left"
                    x={pt.date}
                    y={showSectorOverlay ? pt.stockPct : pt.close}
                    r={5}
                    fill="#EF4444"
                    stroke="#0B1120"
                    strokeWidth={1.5}
                  />
                ))}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. EVIDENCE TIMELINE (Separates Quantitative Facts vs Timestamped News)    */
/* -------------------------------------------------------------------------- */
interface EvidenceTimelineProps {
  events: EvidenceItem[];
  loading?: boolean;
}

export const EvidenceTimeline: React.FC<EvidenceTimelineProps> = ({ events, loading }) => {
  if (loading) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#111827] p-6 text-sm text-slate-400">
        Retrieving timestamped evidence & sentiment...
      </div>
    );
  }

  if (!events.length) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#111827] p-6 text-sm text-slate-400">
        Select an anomaly to inspect its chronological evidence timeline.
      </div>
    );
  }

  return (
    <div className="relative space-y-4 border-l-2 border-slate-800 pl-6 ml-3">
      {events.map((ev, idx) => {
        const isFact = ev.event_type === "quantitative_fact";
        return (
          <div
            key={`${ev.timestamp}-${idx}`}
            className="relative rounded-xl border border-slate-800 bg-[#111827] p-4 transition hover:border-slate-700"
          >
            {/* Timeline Node Dot */}
            <span
              className={`absolute -left-[33px] top-5 flex h-4 w-4 items-center justify-center rounded-full ring-4 ring-[#0B1120] ${
                isFact ? "bg-rose-500" : "bg-sky-500"
              }`}
            />

            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                    isFact
                      ? "bg-rose-500/15 text-rose-400 border border-rose-500/30"
                      : "bg-sky-500/15 text-sky-400 border border-sky-500/30"
                  }`}
                >
                  {isFact ? (
                    <>
                      <AlertTriangle className="h-3 w-3" /> Observed Market Fact
                    </>
                  ) : (
                    <>
                      <Newspaper className="h-3 w-3" /> Retrieved News Headline
                    </>
                  )}
                </span>

                {ev.sentiment && (
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                      ev.sentiment === "Negative"
                        ? "bg-red-500/15 text-red-400"
                        : ev.sentiment === "Positive"
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-slate-700/60 text-slate-300"
                    }`}
                  >
                    Sentiment: {ev.sentiment}
                  </span>
                )}
              </div>

              <span className="font-mono text-xs text-slate-400">{ev.timestamp}</span>
            </div>

            <h4 className="text-sm font-semibold text-slate-100">{ev.title}</h4>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">{ev.details}</p>

            {ev.url && (
              <a
                href={ev.url}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-sky-400 hover:underline"
              >
                Verify Source ({ev.source || "External Link"}) <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        );
      })}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. HISTORICAL EVENT REPLAY (Anti-Leakage Point-in-Time Reconstruction)      */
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
  const [symbol, setSymbol] = useState(defaultAnom?.symbol || stocks[0]?.symbol || "TATAMOTORS.NS");
  const [date, setDate] = useState(defaultAnom?.date || "2025-11-10");

  // Quick-select preset dates where real anomalies exist
  const presetAnomalies = anomalies.slice(0, 6);

  return (
    <div className="space-y-5">
      {/* Control Bar */}
      <div className="rounded-xl border border-slate-800 bg-[#111827] p-5">
        <div className="mb-4 flex items-center gap-2">
          <History className="h-5 w-5 text-sky-400" />
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              Historical Event Replay (Zero Look-Ahead Bias)
            </h3>
            <p className="text-xs text-slate-400">
              Select a past trading date to reconstruct exact market conditions using strictly data
              available up to that day.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label className="mb-1 block text-xs text-slate-400">Stock Symbol</label>
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              {stocks.map((s) => (
                <option key={s.symbol} value={s.symbol}>
                  {s.company_name} ({s.symbol})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">As-Of Trading Date</label>
            <div className="relative">
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 font-mono text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <button
            onClick={() => onRunReplay(symbol, date)}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            {loading ? "Reconstructing..." : "Run Historical Replay"}
          </button>
        </div>

        {/* Preset Anomaly Dates for 1-Click Demo */}
        {presetAnomalies.length > 0 && (
          <div className="mt-4 border-t border-slate-800 pt-3">
            <span className="mr-2 text-xs text-slate-400">Quick-Load Detected Events:</span>
            <div className="mt-2 flex flex-wrap gap-2">
              {presetAnomalies.map((a) => (
                <button
                  key={a.id}
                  onClick={() => {
                    setSymbol(a.symbol);
                    setDate(a.date);
                    onRunReplay(a.symbol, a.date);
                  }}
                  className="rounded-md border border-slate-700 bg-[#0B1120] px-2.5 py-1 font-mono text-xs text-slate-300 hover:border-sky-500/60 hover:text-sky-400"
                >
                  {a.symbol.replace(".NS", "")} • {a.date} ({a.price_change_pct > 0 ? "+" : ""}
                  {a.price_change_pct}%)
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-300">
          {error}
        </div>
      )}

      {replayData && (
        <div className="space-y-5">
          {/* Anti-Leakage Banner */}
          <div className="flex items-center justify-between rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-amber-300">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Calendar className="h-4 w-4" />
              {replayData.banner}
            </div>
            <span className="font-mono text-xs uppercase">Anti-Leakage Filter Active</span>
          </div>

          {/* Reconstructed Status Card */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
              <div className="text-xs text-slate-400">Replayed Equity</div>
              <div className="mt-1 font-mono text-lg font-bold text-slate-100">
                {replayData.symbol}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
              <div className="text-xs text-slate-400">Anomaly Status on {replayData.as_of_date}</div>
              <div className="mt-1 text-lg font-bold text-rose-400">
                {replayData.anomaly ? replayData.anomaly.signal_tier : "Normal Day (No Flag)"}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
              <div className="text-xs text-slate-400">Rolling Z-Score</div>
              <div className="mt-1 font-mono text-lg font-bold text-slate-100">
                {replayData.anomaly ? replayData.anomaly.price_z_score : "—"}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
              <div className="text-xs text-slate-400">Sector-Relative Return</div>
              <div className="mt-1 flex items-center gap-1 font-mono text-lg font-bold text-slate-100">
                {replayData.anomaly ? (
                  <>
                    {replayData.anomaly.relative_return_pct >= 0 ? (
                      <TrendingUp className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <TrendingDown className="h-4 w-4 text-rose-400" />
                    )}
                    {replayData.anomaly.relative_return_pct}%
                  </>
                ) : (
                  "—"
                )}
              </div>
            </div>
          </div>

          {/* Reconstructed Historical Chart up to As-Of Date */}
          <div className="rounded-xl border border-slate-800 bg-[#111827] p-5">
            <h4 className="mb-3 text-sm font-semibold text-slate-200">
              Reconstructed 90-Day Price Window Ending {replayData.as_of_date}
            </h4>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={replayData.history}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                  <XAxis dataKey="date" tick={{ fill: "#94A3B8", fontSize: 11 }} minTickGap={20} />
                  <YAxis tick={{ fill: "#94A3B8", fontSize: 11 }} domain={["auto", "auto"]} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#0B1120",
                      borderColor: "#334155",
                      borderRadius: "8px",
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="close"
                    name="Close Price (₹)"
                    stroke="#0EA5E9"
                    strokeWidth={2}
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Replayed Evidence */}
          {replayData.evidence.length > 0 && (
            <div>
              <h4 className="mb-3 text-sm font-semibold text-slate-200">
                Evidence Available on {replayData.as_of_date}
              </h4>
              <EvidenceTimeline events={replayData.evidence} />
            </div>
          )}
        </div>
      )}
    </div>
  );
};