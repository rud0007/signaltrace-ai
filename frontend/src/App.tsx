import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertOctagon,
  BarChart3,
  Clock,
  FileSearch,
  History,
  LayoutDashboard,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { api } from "./api";
import {
  EvidenceTimeline,
  HistoricalReplayPanel,
  StockChartPanel,
} from "./components/ForensicViews";
import type {
  AnomalyDetail,
  EvidenceItem,
  InvestigationResponse,
  PricePoint,
  ReplayResponse,
  StockSummary,
} from "./types";

type TabKey = "overview" | "monitoring" | "investigation" | "timeline" | "replay";

export function App() {
  const [activeTab, setActiveTab] = useState<TabKey>("overview");

  // Core Data States
  const [stocks, setStocks] = useState<StockSummary[]>([]);
  const [anomalies, setAnomalies] = useState<AnomalyDetail[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState<string>("TATAMOTORS.NS");
  const [history, setHistory] = useState<PricePoint[]>([]);

  // Active Investigation & Evidence States
  const [selectedAnomaly, setSelectedAnomaly] = useState<AnomalyDetail | null>(null);
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [investigation, setInvestigation] = useState<InvestigationResponse | null>(null);

  // Replay State
  const [replayData, setReplayData] = useState<ReplayResponse | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);

  // Loading & Error Flags
  const [bootLoading, setBootLoading] = useState(true);
  const [chartLoading, setChartLoading] = useState(false);
  const [forensicLoading, setForensicLoading] = useState(false);
  const [replayLoading, setReplayLoading] = useState(false);
  const [backendError, setBackendError] = useState<string | null>(null);

  // 1. Initial Load: Stocks + Anomalies
  const loadInitialData = async () => {
    setBootLoading(true);
    setBackendError(null);
    try {
      const [stockList, anomalyList] = await Promise.all([api.getStocks(), api.getAnomalies()]);
     const activeStocks = stockList.filter((s) => s.latest_price !== null);
setStocks(activeStocks);
      setAnomalies(anomalyList);
if (activeStocks.length > 0) {
  setSelectedSymbol(activeStocks[0].symbol);
}
      if (anomalyList.length > 0) {
        await inspectAnomaly(anomalyList[0], false);
      }
    } catch (err) {
      setBackendError(
        err instanceof Error
          ? err.message
          : "Cannot connect to FastAPI backend on http://127.0.0.1:8000"
      );
    } finally {
      setBootLoading(false);
    }
  };

  useEffect(() => {
    loadInitialData();
  }, []);

  // 2. Fetch 90-day Price History whenever selectedSymbol changes
  useEffect(() => {
    if (!selectedSymbol) return;
    setChartLoading(true);
    api
      .getStockHistory(selectedSymbol, 90)
      .then(setHistory)
      .catch(() => setHistory([]))
      .finally(() => setChartLoading(false));
  }, [selectedSymbol]);

  // 3. Load Evidence + AI Investigation Report for a chosen anomaly
  const inspectAnomaly = async (anom: AnomalyDetail, switchTab = true) => {
    setSelectedAnomaly(anom);
    setSelectedSymbol(anom.symbol);
    if (switchTab) setActiveTab("investigation");

    setForensicLoading(true);
    try {
      const [evRes, invRes] = await Promise.all([
        api.getAnomalyEvidence(anom.id),
        api.createInvestigation(anom.id),
      ]);
      setEvidence(evRes.events);
      setInvestigation(invRes);
    } catch {
      setEvidence([]);
      setInvestigation(null);
    } finally {
      setForensicLoading(false);
    }
  };

  // 4. Run Historical Replay
  const handleRunReplay = async (symbol: string, date: string) => {
    setReplayLoading(true);
    setReplayError(null);
    try {
      const res = await api.runReplay(symbol, date);
      setReplayData(res);
    } catch (err) {
      setReplayData(null);
      setReplayError(err instanceof Error ? err.message : "Replay failed for selected date");
    } finally {
      setReplayLoading(false);
    }
  };

  const getBadgeStyle = (tier: string) => {
    const t = tier.toLowerCase();
    if (t.includes("high"))
      return "border-rose-500/40 bg-rose-500/15 text-rose-400";
    if (t.includes("medium"))
      return "border-amber-500/40 bg-amber-500/15 text-amber-400";
    if (t.includes("sector"))
      return "border-purple-500/40 bg-purple-500/15 text-purple-400";
    return "border-slate-700 bg-slate-800/60 text-slate-400";
  };

  const navItems: { key: TabKey; label: string; icon: React.ReactNode }[] = [
    { key: "overview", label: "1. Market Overview", icon: <LayoutDashboard className="h-4 w-4" /> },
    { key: "monitoring", label: "2. Stock Monitoring", icon: <BarChart3 className="h-4 w-4" /> },
    { key: "investigation", label: "3. AI Investigation", icon: <FileSearch className="h-4 w-4" /> },
    { key: "timeline", label: "4. Evidence Timeline", icon: <Clock className="h-4 w-4" /> },
    { key: "replay", label: "5. Historical Replay", icon: <History className="h-4 w-4" /> },
  ];

  // Group sector summary stats for top bar
  const sectors = ['Nifty Auto', 'Nifty IT', 'Nifty Bank', 'Nifty Pharma'].map((secName) => {
    const secStocks = stocks.filter((s) => s.sector_name === secName);
    const avgRet =
      secStocks.length > 0
        ? secStocks.reduce((acc, s) => acc + (s.latest_return_pct || 0), 0) / secStocks.length
        : 0;
    const flaggedCount = anomalies.filter((a) =>
      secStocks.some((s) => s.symbol === a.symbol)
    ).length;
    return { name: secName, avgRet: Number(avgRet.toFixed(2)), flaggedCount };
  });

  return (
    <div className="min-h-screen bg-[#0B1120] text-[#F8FAFC]">
      {/* Top Institutional Terminal Header */}
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-[#0B1120]/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-sky-500/40 bg-sky-500/15 text-sky-400">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-white">SignalTrace AI</h1>
                <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-400">
                  NSE FORENSICS
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Explainable Market Anomaly & Event Intelligence Terminal
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs text-emerald-400 sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              FastAPI Connected
            </span>
            <button
              onClick={loadInitialData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111827] px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-600 hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${bootLoading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* 5-Screen Navigation Tabs */}
        <div className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-6 pb-2">
          {navItems.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`flex items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition ${activeTab === tab.key
                  ? "bg-sky-500 text-slate-950"
                  : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-100"
                }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Content Container */}
      <main className="mx-auto max-w-7xl px-6 py-6">
        {backendError && (
          <div className="mb-6 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-300">
            <strong>Backend Connection Error:</strong> {backendError}. Make sure Uvicorn is running
            on port 8000.
          </div>
        )}

        {/* Top Sector Benchmark Summary Strip */}
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {sectors.map((sec) => (
            <div
              key={sec.name}
              className="rounded-xl border border-slate-800 bg-[#111827] p-4"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-400">{sec.name}</span>
                <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                  {sec.flaggedCount} Flags
                </span>
              </div>
              <div
                className={`mt-2 font-mono text-xl font-bold ${sec.avgRet >= 0 ? "text-emerald-400" : "text-rose-400"
                  }`}
              >
                {sec.avgRet >= 0 ? "+" : ""}
                {sec.avgRet}% <span className="text-xs font-normal text-slate-500">avg move</span>
              </div>
            </div>
          ))}

          <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-400">Total Detected Anomalies</span>
              <AlertOctagon className="h-4 w-4 text-rose-400" />
            </div>
            <div className="mt-2 font-mono text-xl font-bold text-white">
              {anomalies.length}{" "}
              <span className="text-xs font-normal text-slate-400">events across 9 stocks</span>
            </div>
          </div>
        </div>

        {/* ================================================================= */}
        {/* SCREEN 1: MARKET OVERVIEW                                         */}
        {/* ================================================================= */}
        {activeTab === "overview" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Watchlist Table (2 cols) */}
            <div className="lg:col-span-2 rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
              <div className="border-b border-slate-800 px-5 py-4">
                <h2 className="text-sm font-semibold text-white">
                  Tracked NSE Coverage Universe (Watchlist)
                </h2>
                <p className="text-xs text-slate-400">
                  Click any stock to open its 90-day interactive chart & sector comparison.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-[#0B1120]/60 text-slate-400 uppercase">
                    <tr>
                      <th className="px-4 py-3">Stock</th>
                      <th className="px-4 py-3">Sector</th>
                      <th className="px-4 py-3 text-right">Last Price</th>
                      <th className="px-4 py-3 text-right">1D Return</th>
                      <th className="px-4 py-3 text-right">Last Z-Score</th>
                      <th className="px-4 py-3 text-right">Vol Ratio</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {stocks.map((st) => (
                      <tr
                        key={st.symbol}
                        onClick={() => {
                          setSelectedSymbol(st.symbol);
                          setActiveTab("monitoring");
                        }}
                        className="cursor-pointer transition hover:bg-slate-800/40"
                      >
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-100">
                            {st.symbol.replace(".NS", "")}
                          </div>
                          <div className="text-[11px] text-slate-400">{st.company_name}</div>
                        </td>
                        <td className="px-4 py-3 text-slate-300">{st.sector_name}</td>
                        <td className="px-4 py-3 text-right font-mono text-slate-100">
                          {st.latest_price ? `₹${st.latest_price.toLocaleString()}` : "—"}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono font-medium ${(st.latest_return_pct || 0) >= 0
                              ? "text-emerald-400"
                              : "text-rose-400"
                            }`}
                        >
                          {st.latest_return_pct !== null
                            ? `${st.latest_return_pct > 0 ? "+" : ""}${st.latest_return_pct}%`
                            : "—"}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-200">
                          {st.latest_z_score !== null ? st.latest_z_score : "—"}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-200">
                          {st.latest_volume_ratio !== null ? `${st.latest_volume_ratio}x` : "—"}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${getBadgeStyle(
                              st.anomaly_status
                            )}`}
                          >
                            {st.anomaly_status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Recent Flagged Anomalies Feed (1 col) */}
            <div className="rounded-xl border border-slate-800 bg-[#111827] flex flex-col">
              <div className="border-b border-slate-800 px-5 py-4">
                <h2 className="text-sm font-semibold text-white">Recent Flagged Anomalies</h2>
                <p className="text-xs text-slate-400">
                  Click an event to launch AI Forensic Investigation.
                </p>
              </div>
              <div className="max-h-[480px] divide-y divide-slate-800/70 overflow-y-auto">
                {anomalies.slice(0, 15).map((anom) => (
                  <button
                    key={anom.id}
                    onClick={() => inspectAnomaly(anom, true)}
                    className="w-full px-5 py-3.5 text-left transition hover:bg-slate-800/50"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-sky-400">
                        {anom.symbol.replace(".NS", "")}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">{anom.date}</span>
                    </div>
                    <div className="mt-1 flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-200">
                        {anom.classification}
                      </span>
                      <span
                        className={`font-mono text-xs font-bold ${anom.price_change_pct >= 0 ? "text-emerald-400" : "text-rose-400"
                          }`}
                      >
                        {anom.price_change_pct > 0 ? "+" : ""}
                        {anom.price_change_pct}%
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-3 font-mono text-[11px] text-slate-400">
                      <span>Z: {anom.price_z_score}</span>
                      <span>Vol: {anom.volume_ratio}x</span>
                      <span>Rel: {anom.relative_return_pct}%</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* SCREEN 2: STOCK MONITORING                                        */}
        {/* ================================================================= */}
        {activeTab === "monitoring" && (
          <StockChartPanel
            stocks={stocks}
            selectedSymbol={selectedSymbol}
            onSelectSymbol={setSelectedSymbol}
            history={history}
            anomalies={anomalies}
            loading={chartLoading}
          />
        )}

        {/* ================================================================= */}
        {/* SCREEN 3: ANOMALY INVESTIGATION REPORT                            */}
        {/* ================================================================= */}
        {activeTab === "investigation" && (
          <div className="space-y-5">
            {/* Anomaly Selector Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#111827] p-4">
              <div className="flex items-center gap-3">
                <span className="text-xs font-medium uppercase text-slate-400">
                  Investigating Event:
                </span>
                <select
                  value={selectedAnomaly?.id || ""}
                  onChange={(e) => {
                    const found = anomalies.find((a) => a.id === Number(e.target.value));
                    if (found) inspectAnomaly(found, false);
                  }}
                  className="rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                >
                  {anomalies.map((a) => (
                    <option key={a.id} value={a.id}>
                      #{a.id} | {a.symbol} | {a.date} | {a.classification} ({a.price_change_pct}%)
                    </option>
                  ))}
                </select>
              </div>

              {investigation && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 font-mono text-xs text-sky-400">
                  <Sparkles className="h-3.5 w-3.5" />
                  Engine Mode: {investigation.generation_mode.toUpperCase()}
                </span>
              )}
            </div>

            {selectedAnomaly && (
              <>
                {/* Quantitative Metric Strip */}
                <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
                  <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
                    <div className="text-xs text-slate-400">Daily Return</div>
                    <div
                      className={`mt-1 font-mono text-xl font-bold ${selectedAnomaly.price_change_pct >= 0 ? "text-emerald-400" : "text-rose-400"
                        }`}
                    >
                      {selectedAnomaly.price_change_pct > 0 ? "+" : ""}
                      {selectedAnomaly.price_change_pct}%
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
                    <div className="text-xs text-slate-400">20D Rolling Z-Score</div>
                    <div className="mt-1 font-mono text-xl font-bold text-white">
                      {selectedAnomaly.price_z_score}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
                    <div className="text-xs text-slate-400">Volume Spike Ratio</div>
                    <div className="mt-1 font-mono text-xl font-bold text-sky-400">
                      {selectedAnomaly.volume_ratio}x
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
                    <div className="text-xs text-slate-400">Sector-Relative Return</div>
                    <div className="mt-1 font-mono text-xl font-bold text-amber-400">
                      {selectedAnomaly.relative_return_pct > 0 ? "+" : ""}
                      {selectedAnomaly.relative_return_pct}%
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
                    <div className="text-xs text-slate-400">Forensic Classification</div>
                    <div className="mt-1 text-sm font-bold text-rose-400">
                      {selectedAnomaly.classification}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      {selectedAnomaly.signal_tier}
                    </div>
                  </div>
                </div>

                {/* 7-Section AI Investigation Report */}
                <div className="rounded-xl border border-slate-800 bg-[#111827] p-6">
                  <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="h-5 w-5 text-sky-400" />
                      <h3 className="text-base font-semibold text-white">
                        Grounded AI Forensic Report — {selectedAnomaly.symbol} ({selectedAnomaly.date})
                      </h3>
                    </div>
                    <button
                      onClick={() => setActiveTab("timeline")}
                      className="text-xs font-medium text-sky-400 hover:underline"
                    >
                      View Evidence Timeline →
                    </button>
                  </div>

                  {forensicLoading ? (
                    <div className="py-10 text-center text-sm text-slate-400">
                      Synthesizing grounded 7-section investigation report...
                    </div>
                  ) : investigation ? (
                    <div className="space-y-3 whitespace-pre-line text-sm leading-relaxed text-slate-200">
                      {investigation.report_markdown}
                    </div>
                  ) : (
                    <div className="text-sm text-slate-400">No report generated yet.</div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* SCREEN 4: EVIDENCE TIMELINE                                       */}
        {/* ================================================================= */}
        {activeTab === "timeline" && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-800 bg-[#111827] p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-white">
                  Chronological Evidence Timeline
                </h3>
                <p className="text-xs text-slate-400">
                  Separates verified quantitative market facts from retrieved news articles without
                  assuming causality.
                </p>
              </div>
              <select
                value={selectedAnomaly?.id || ""}
                onChange={(e) => {
                  const found = anomalies.find((a) => a.id === Number(e.target.value));
                  if (found) inspectAnomaly(found, false);
                }}
                className="rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 font-mono text-xs text-slate-100"
              >
                {anomalies.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.symbol} • {a.date} ({a.signal_tier})
                  </option>
                ))}
              </select>
            </div>

            <EvidenceTimeline events={evidence} loading={forensicLoading} />
          </div>
        )}

        {/* ================================================================= */}
        {/* SCREEN 5: HISTORICAL EVENT REPLAY                                 */}
        {/* ================================================================= */}
        {activeTab === "replay" && (
          <HistoricalReplayPanel
            stocks={stocks}
            anomalies={anomalies}
            replayData={replayData}
            loading={replayLoading}
            error={replayError}
            onRunReplay={handleRunReplay}
          />
        )}
      </main>
    </div>
  );
}

export default App;