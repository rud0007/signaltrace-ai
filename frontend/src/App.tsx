/**
 * ============================================================================
 * SignalTrace AI - Editorial Fintech Workspace (100% Live API Driven)
 * ============================================================================
 * - Defaults to Light mode with instant Dark/Light switcher in top header.
 * - Fetches real sector index benchmarks from `/api/market/sectors`.
 * - Resolves evidence sequentially before generating AI investigation reports.
 * - Renders historical similar events with 5-day forward return context.
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Moon,
  RefreshCw,
  Sun,
} from "lucide-react";
import { api } from "./api";
import {
  EvidenceTimeline,
  HistoricalReplayPanel,
  StockChartPanel,
} from "./components/ForensicViews";
import { AnomalyHeatmap } from "./components/AnomalyHeatmap";
import { ForensicCaseFile } from "./components/ForensicCaseFile";
import { StockMetricsPanel } from "./components/StockMetricsPanel";
import { MarketPulseStrip } from "./components/MarketPulseStrip";
import type {
  AnomalyDetail,
  EvidenceItem,
  PricePoint,
  ReplayResponse,
  SectorBenchmark,
  StockSummary,
  SystemHealth,
} from "./types";

type NavSection =
  | "overview"
  | "monitoring"
  | "investigation"
  | "timeline"
  | "replay"
  | "methodology";

type ThemeMode = "dark" | "light";

export function App() {
  // Default to Light mode unless user explicitly toggled Dark mode earlier
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem("signaltrace_theme");
    return saved === "light" || saved === "dark" ? saved : "dark";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("signaltrace_theme", theme);
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === "dark" ? "light" : "dark"));

  const [activeTab, setActiveTab] = useState<NavSection>("overview");

  // Live API Data States
  const [stocks, setStocks] = useState<StockSummary[]>([]);
  const [sectors, setSectors] = useState<SectorBenchmark[]>([]);
  const [anomalies, setAnomalies] = useState<AnomalyDetail[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState<string>("SBIN.NS");
  const [history, setHistory] = useState<PricePoint[]>([]);
  const [historyDays, setHistoryDays] = useState<number>(90);

  // Active Investigation & Evidence States
  const [selectedAnomaly, setSelectedAnomaly] = useState<AnomalyDetail | null>(null);

  // Standalone Timeline States (Task 4.4)
  const [timelineEvidence, setTimelineEvidence] = useState<{
    events: EvidenceItem[];
    marketContext: EvidenceItem[];
    dataMode: Record<string, string> | null;
  } | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);

  // Historical Replay States
  const [replayData, setReplayData] = useState<ReplayResponse | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);

  // System Health & Loading Flags
  const [systemHealth, setSystemHealth] = useState<SystemHealth | null>(null);
  const [bootLoading, setBootLoading] = useState<boolean>(true);
  const [chartLoading, setChartLoading] = useState<boolean>(false);
  const [replayLoading, setReplayLoading] = useState<boolean>(false);
  const [backendError, setBackendError] = useState<string | null>(null);

  const formatShortDate = (isoDate?: string | null) => {
    if (!isoDate) return "";
    const parsed = new Date(`${isoDate}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return isoDate;
    return parsed.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  };

  const formatLongDate = (isoDate?: string | null) => {
    if (!isoDate) return "";
    const parsed = new Date(`${isoDate}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return isoDate;
    return parsed.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  };

  const loadInitialData = async () => {
    setBootLoading(true);
    setBackendError(null);
    try {
      const [stockList, sectorList, anomalyList, health] = await Promise.all([
        api.getStocks(),
        api.getMarketSectors(),
        api.getAnomalies(),
        api.getSystemHealth(),
      ]);

      const activeStocks = stockList.filter((s) => s.latest_price !== null);
      setStocks(activeStocks);
      setSectors(sectorList);
      setAnomalies(anomalyList);
      setSystemHealth(health);

      if (anomalyList.length > 0) {
        await inspectAnomaly(anomalyList[0], false, false);
      } else if (activeStocks.length > 0) {
        setSelectedSymbol(activeStocks[0].symbol);
      }
    } catch (err) {
      setBackendError(
        err instanceof Error
          ? err.message
          : "Cannot connect to FastAPI backend on port 8000."
      );
    } finally {
      setBootLoading(false);
    }
  };

  useEffect(() => {
    loadInitialData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedSymbol) return;
    setChartLoading(true);
    api
      .getStockHistory(selectedSymbol, historyDays)
      .then(setHistory)
      .catch(() => setHistory([]))
      .finally(() => setChartLoading(false));
  }, [selectedSymbol, historyDays]);

  const inspectAnomaly = async (
    anom: AnomalyDetail,
    targetTab?: NavSection | false,
    _forceRegenerate = false
  ) => {
    setSelectedAnomaly(anom);
    setSelectedSymbol(anom.symbol);
    if (targetTab) setActiveTab(targetTab);
  };

  const loadTimeline = useCallback(async (anomalyId: number) => {
    setTimelineLoading(true);
    setTimelineError(null);
    try {
      const res = await api.getAnomalyEvidence(anomalyId);
      setTimelineEvidence({
        events: res.events,
        marketContext: res.market_context,
        dataMode: res.data_mode,
      });
    } catch (err) {
      setTimelineError(
        err instanceof Error ? err.message : "Failed to load evidence timeline"
      );
    } finally {
      setTimelineLoading(false);
    }
  }, []);

  // Reload timeline whenever the selected anomaly changes and the timeline tab is active
  useEffect(() => {
    if (activeTab === "timeline" && selectedAnomaly) {
      loadTimeline(selectedAnomaly.id);
    }
  }, [activeTab, selectedAnomaly, loadTimeline]);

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

  const datasetDateLabel = useMemo(() => {
    if (systemHealth?.data_freshness?.latest_market_date) {
      return formatShortDate(systemHealth.data_freshness.latest_market_date);
    }
    if (history.length > 0) return formatShortDate(history[history.length - 1].date);
    if (anomalies.length > 0) return formatShortDate(anomalies[0].date);
    return "Local SQLite";
  }, [systemHealth, history, anomalies]);

  const spotlightAnomaly = useMemo(() => (anomalies.length > 0 ? anomalies[0] : null), [anomalies]);

  const spotlightStock = useMemo(() => {
    if (!spotlightAnomaly) return null;
    return stocks.find((s) => s.symbol === spotlightAnomaly.symbol) || null;
  }, [spotlightAnomaly, stocks]);

  /** Combines backend `/api/market/sectors` with constituent stock counts */
  const sectorCards = useMemo(() => {
    if (sectors.length > 0) {
      return sectors.map((sec) => {
        const count = stocks.filter((s) => s.sector_name === sec.sector_name).length;
        return {
          name: sec.sector_name,
          stockCount: count,
          avgRet: sec.sector_return_pct,
          sourceBasis: sec.source_basis,
        };
      });
    }

    return ["Nifty Auto", "Nifty IT", "Nifty Bank", "Nifty Pharma"].map((secName) => {
      const secStocks = stocks.filter((s) => s.sector_name === secName);
      const validReturns = secStocks
        .map((s) => s.latest_return_pct)
        .filter((v): v is number => v !== null);
      const avgRet =
        validReturns.length > 0
          ? Number(
            (validReturns.reduce((acc, val) => acc + val, 0) / validReturns.length).toFixed(2)
          )
          : null;
      return { name: secName, stockCount: secStocks.length, avgRet, sourceBasis: "basket" };
    });
  }, [sectors, stocks]);

  const renderFlagPill = (status: string) => {
    const lower = status.toLowerCase();
    if (lower.includes("high")) {
      return (
        <span className="inline-flex items-center rounded-md border border-[#FB7185]/30 bg-[#FB7185]/10 px-2.5 py-0.5 text-xs font-medium text-[#FB7185]">
          High
        </span>
      );
    }
    if (lower.includes("medium")) {
      return (
        <span className="inline-flex items-center rounded-md border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-2.5 py-0.5 text-xs font-medium text-[#F59E0B]">
          Medium
        </span>
      );
    }
    if (lower.includes("sector")) {
      return (
        <span className="inline-flex items-center rounded-md border border-blue-500/30 bg-blue-500/10 px-2.5 py-0.5 text-xs font-medium text-blue-500">
          Sector
        </span>
      );
    }
    return (
      <span
        style={{ borderColor: "var(--border-hairline)", color: "var(--text-secondary)" }}
        className="inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-medium"
      >
        {status}
      </span>
    );
  };

  const navItems: { key: NavSection; label: string }[] = [
    { key: "overview", label: "Overview" },
    { key: "monitoring", label: "Markets" },
    { key: "investigation", label: "Investigations" },
    { key: "timeline", label: "Timeline" },
    { key: "replay", label: "Replay" },
    { key: "methodology", label: "Methodology" },
  ];

  const cardStyle: React.CSSProperties = {
    backgroundColor: "var(--bg-surface)",
    borderColor: "var(--border-hairline)",
  };

  return (
    <div
      style={{ backgroundColor: "var(--bg-canvas)", color: "var(--text-primary)" }}
      className="min-h-screen transition-colors duration-200"
    >
      {/* =================================================================== */}
      {/* TOP NAVIGATION BAR WITH THEME SWITCHER                              */}
      {/* =================================================================== */}
      <header
        style={{
          backgroundColor: "var(--bg-header)",
          borderColor: "var(--border-hairline)",
        }}
        className="sticky top-0 z-30 border-b backdrop-blur"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-3.5">
          <div className="flex flex-wrap items-center gap-6">
            <button
              onClick={() => setActiveTab("overview")}
              className="flex items-center gap-2.5 text-left"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-blue-500/15 text-blue-500">
                <Activity className="h-4 w-4" />
              </span>
              <span className="text-sm font-semibold tracking-tight">SignalTrace AI</span>
            </button>

            <nav className="flex flex-wrap items-center gap-1">
              {navItems.map((tab) => {
                const isActive = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    onClick={() => setActiveTab(tab.key)}
                    style={{
                      backgroundColor: isActive ? "var(--bg-pill-active)" : "transparent",
                      color: isActive ? "var(--text-primary)" : "var(--text-secondary)",
                    }}
                    className="rounded-md px-3 py-1.5 text-xs font-medium transition hover:opacity-90"
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5 text-xs">
            <span
              style={{ color: "var(--text-secondary)" }}
              className="hidden items-center gap-1.5 sm:inline-flex"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${backendError ? "bg-rose-500" : "bg-emerald-500"
                  }`}
              />
              {backendError
                ? "Backend offline"
                : `${systemHealth?.dependencies?.market_data_mode === "live"
                  ? "Live data"
                  : "Cached data"
                }, ${datasetDateLabel}`}
            </span>

            <button
              onClick={loadInitialData}
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-secondary)",
              }}
              className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition hover:opacity-80"
            >
              <RefreshCw className={`h-3 w-3 ${bootLoading ? "animate-spin" : ""}`} />
              Refresh
            </button>

            <button
              onClick={toggleTheme}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-primary)",
              }}
              className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition hover:opacity-80"
            >
              {theme === "dark" ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-amber-400" />
                  <span>Light</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-blue-600" />
                  <span>Dark</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* =================================================================== */}
      {/* MAIN CONTENT CONTAINER                                              */}
      {/* =================================================================== */}
      <main className="mx-auto max-w-6xl px-6 py-8">
        {backendError && (
          <div className="mb-6 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-500">
            <strong>Backend Connection Error:</strong> {backendError}
          </div>
        )}

        {/* ================================================================= */}
        {/* SCREEN 1: MARKET OVERVIEW                                         */}
        {/* ================================================================= */}
        {activeTab === "overview" && (
          <div className="space-y-8">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Market overview</h1>
              <p style={{ color: "var(--text-secondary)" }} className="mt-1 text-xs">
                Statistical anomaly screening across tracked NSE equities and sector benchmarks.
              </p>
            </div>

            <MarketPulseStrip />

            {/* Hero Spotlight Banner */}
            {spotlightAnomaly && (
              <div style={cardStyle} className="rounded-xl border p-6">
                <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
                  <div className="space-y-3">
                    <div className="text-xs font-medium text-blue-500">
                      Biggest recent flag, {formatShortDate(spotlightAnomaly.date)}
                    </div>
                    <h2 className="text-lg font-semibold">
                      {spotlightAnomaly.symbol.replace(".NS", "")}{" "}
                      {spotlightAnomaly.price_change_pct < 0 ? "fell" : "rose"}{" "}
                      {Math.abs(spotlightAnomaly.price_change_pct).toFixed(2)}%, far more than its
                      sector
                    </h2>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <button
                        onClick={() => inspectAnomaly(spotlightAnomaly, "investigation")}
                        style={{
                          backgroundColor: "var(--accent-primary)",
                          color: "var(--accent-primary-text)",
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition hover:opacity-90"
                      >
                        Investigate {spotlightAnomaly.symbol.replace(".NS", "")}
                      </button>
                      <button
                        onClick={() => inspectAnomaly(spotlightAnomaly, "timeline")}
                        style={{
                          borderColor: "var(--border-hairline)",
                          color: "var(--text-primary)",
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border px-4 py-2 text-xs font-medium transition hover:opacity-80"
                      >
                        View evidence
                      </button>
                    </div>
                  </div>

                  {/* Visual Stock vs Sector Divergence Bar */}
                  <div
                    style={{
                      backgroundColor: "var(--bg-inset)",
                      borderColor: "var(--border-hairline)",
                    }}
                    className="w-full rounded-lg border p-4 lg:w-80"
                  >
                    <div className="space-y-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-medium">
                          {spotlightAnomaly.symbol.replace(".NS", "")}
                        </span>
                        <span
                          className={`font-mono font-semibold tabular-nums ${spotlightAnomaly.price_change_pct >= 0
                              ? "text-[#10B981]"
                              : "text-[#FB7185]"
                            }`}
                        >
                          {spotlightAnomaly.price_change_pct > 0 ? "+" : ""}
                          {spotlightAnomaly.price_change_pct.toFixed(2)}%
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-500/15">
                        <div
                          className={`h-full rounded-full ${spotlightAnomaly.price_change_pct >= 0
                              ? "bg-[#10B981]"
                              : "bg-[#FB7185]"
                            }`}
                          style={{
                            width: `${Math.min(
                              100,
                              Math.abs(spotlightAnomaly.price_change_pct) * 14
                            )}%`,
                          }}
                        />
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <span style={{ color: "var(--text-secondary)" }}>
                          {spotlightStock?.sector_name || "Sector Benchmark"}
                        </span>
                        <span style={{ color: "var(--text-secondary)" }} className="font-mono tabular-nums">
                          {spotlightAnomaly.sector_change_pct !== null
                            ? `${spotlightAnomaly.sector_change_pct > 0 ? "+" : ""}${spotlightAnomaly.sector_change_pct.toFixed(
                              2
                            )}%`
                            : "Unavailable"}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-500/15">
                        <div
                          className="h-full rounded-full bg-slate-400"
                          style={{
                            width: `${Math.min(
                              100,
                              Math.abs(spotlightAnomaly.sector_change_pct ?? 0) * 14
                            )}%`,
                          }}
                        />
                      </div>

                      <div
                        style={{ borderColor: "var(--border-hairline)" }}
                        className="flex items-center justify-between border-t pt-2 text-[11px]"
                      >
                        <span style={{ color: "var(--text-secondary)" }}>
                          Gap (Relative Return)
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-[#F59E0B]">
                          {spotlightAnomaly.relative_return_pct > 0 ? "+" : ""}
                          {spotlightAnomaly.relative_return_pct.toFixed(2)}%
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Sector Benchmarks & Anomaly Summary Strip */}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
              {sectorCards.map((sec) => (
                <div key={sec.name} style={cardStyle} className="rounded-xl border p-4">
                  <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                    {sec.name} ({sec.stockCount} stocks)
                  </div>
                  <div
                    className={`mt-2 font-mono text-xl font-semibold tabular-nums ${sec.avgRet === null
                        ? "text-slate-400"
                        : sec.avgRet >= 0
                          ? "text-[#10B981]"
                          : "text-[#FB7185]"
                      }`}
                  >
                    {sec.avgRet === null
                      ? "Unavailable"
                      : `${sec.avgRet > 0 ? "+" : ""}${sec.avgRet.toFixed(2)}%`}
                  </div>
                </div>
              ))}

              <div style={cardStyle} className="rounded-xl border p-4">
                <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                  Anomalies detected
                </div>
                <div className="mt-2 font-mono text-xl font-semibold">{anomalies.length}</div>
              </div>
            </div>

            {/* Watchlist Table */}
            <div style={cardStyle} className="overflow-hidden rounded-xl border">
              {bootLoading ? (
                <div
                  style={{ color: "var(--text-secondary)" }}
                  className="p-10 text-center text-xs"
                >
                  Loading NSE coverage universe...
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead
                      style={{
                        borderColor: "var(--border-hairline)",
                        color: "var(--text-secondary)",
                      }}
                      className="border-b text-[11px] font-medium"
                    >
                      <tr>
                        <th className="px-5 py-3.5">Stock</th>
                        <th className="px-5 py-3.5">Sector</th>
                        <th className="px-5 py-3.5 text-right">Price</th>
                        <th className="px-5 py-3.5 text-right">1 day</th>
                        <th className="px-5 py-3.5 text-right">Z-score</th>
                        <th className="px-5 py-3.5 text-right">Volume</th>
                        <th className="px-5 py-3.5 text-right">Latest flag</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stocks.map((st) => (
                        <tr
                          key={st.symbol}
                          onClick={() => {
                            setSelectedSymbol(st.symbol);
                            setActiveTab("monitoring");
                          }}
                          style={{ borderColor: "var(--border-hairline)" }}
                          className="cursor-pointer border-b transition last:border-b-0 hover:bg-slate-500/5"
                        >
                          <td className="px-5 py-3.5 font-semibold">
                            {st.symbol.replace(".NS", "")}
                          </td>
                          <td style={{ color: "var(--text-secondary)" }} className="px-5 py-3.5">
                            {st.sector_name.replace("Nifty ", "")}
                          </td>
                          <td className="px-5 py-3.5 text-right font-mono tabular-nums">
                            {st.latest_price !== null
                              ? `₹${st.latest_price.toLocaleString("en-IN", {
                                maximumFractionDigits: 2,
                              })}`
                              : "—"}
                          </td>
                          <td
                            className={`px-5 py-3.5 text-right font-mono font-medium tabular-nums ${(st.latest_return_pct ?? 0) >= 0
                                ? "text-[#10B981]"
                                : "text-[#FB7185]"
                              }`}
                          >
                            {st.latest_return_pct !== null
                              ? `${st.latest_return_pct > 0 ? "+" : ""}${st.latest_return_pct.toFixed(
                                2
                              )}%`
                              : "—"}
                          </td>
                          <td
                            style={{ color: "var(--text-secondary)" }}
                            className="px-5 py-3.5 text-right font-mono tabular-nums"
                          >
                            {st.latest_z_score !== null ? st.latest_z_score.toFixed(2) : "—"}
                          </td>
                          <td
                            style={{ color: "var(--text-secondary)" }}
                            className="px-5 py-3.5 text-right font-mono tabular-nums"
                          >
                            {st.latest_volume_ratio !== null
                              ? `${st.latest_volume_ratio.toFixed(2)}x`
                              : "—"}
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            {renderFlagPill(st.anomaly_status)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* SCREEN 2: STOCK MONITORING (MARKETS)                              */}
        {/* ================================================================= */}
        {activeTab === "monitoring" && (
          <div className="space-y-6">
            <AnomalyHeatmap
              anomalies={anomalies}
              onSectorClick={(sectorName) => {
                // Filter selectedSymbol to first stock in this sector
                const firstInSector = stocks.find(s => s.sector_name === sectorName);
                if (firstInSector) setSelectedSymbol(firstInSector.symbol);
              }}
              onStockClick={(anom) => inspectAnomaly(anom, "investigation")}
            />
            <StockChartPanel
              stocks={stocks}
              selectedSymbol={selectedSymbol}
              onSelectSymbol={setSelectedSymbol}
              history={history}
              historyDays={historyDays}
              onChangeDays={setHistoryDays}
              anomalies={anomalies}
              loading={chartLoading}
              onInspectAnomaly={(anom) => inspectAnomaly(anom, "investigation")}
            />
            <StockMetricsPanel symbol={selectedSymbol} />
          </div>
        )}

        {/* ================================================================= */}
        {/* SCREEN 3: ANOMALY INVESTIGATION                                   */}
        {/* ================================================================= */}
        {activeTab === "investigation" && (
          <div>
            {selectedAnomaly ? (
              <ForensicCaseFile
                anomaly={selectedAnomaly}
                allAnomalies={anomalies}
                onSwitchAnomaly={(a) => {
                  setSelectedAnomaly(a);
                  setSelectedSymbol(a.symbol);
                }}
              />
            ) : (
              <div
                style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", color: "var(--text-secondary)" }}
                className="rounded-xl border p-8 text-center text-xs"
              >
                Select an anomaly from Market Overview to open its investigation.
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* SCREEN 4: EVIDENCE TIMELINE                                       */}
        {/* ================================================================= */}
        {activeTab === "timeline" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">
                  {selectedAnomaly
                    ? `Evidence timeline: ${selectedAnomaly.symbol.replace(
                      ".NS",
                      ""
                    )}, ${formatLongDate(selectedAnomaly.date).replace(/\s\d{4}$/, "")}`
                    : "Evidence timeline"}
                </h1>
                <p style={{ color: "var(--text-secondary)" }} className="mt-1 text-xs">
                  Facts and news are shown by time. Being close in time does not prove cause.
                </p>
              </div>

              <select
                value={selectedAnomaly?.id || ""}
                onChange={(e) => {
                  const found = anomalies.find((a) => a.id === Number(e.target.value));
                  if (found) {
                    inspectAnomaly(found, false);
                    loadTimeline(found.id);
                  }
                }}
                style={cardStyle}
                className="rounded-lg border px-3 py-2 text-xs"
              >
                {anomalies.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.symbol.replace(".NS", "")} • {formatShortDate(a.date)}
                  </option>
                ))}
              </select>
            </div>

            <EvidenceTimeline
              events={timelineEvidence?.events ?? []}
              marketContext={timelineEvidence?.marketContext ?? []}
              dataMode={timelineEvidence?.dataMode}
              loading={timelineLoading}
              error={timelineError}
              onRetry={() => selectedAnomaly && loadTimeline(selectedAnomaly.id)}
            />
          </div>
        )}

        {/* ================================================================= */}
        {/* SCREEN 5: HISTORICAL REPLAY                                       */}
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

        {/* ================================================================= */}
        {/* SCREEN 6: METHODOLOGY                                             */}
        {/* ================================================================= */}
        {activeTab === "methodology" && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">How SignalTrace works</h1>
              <p style={{ color: "var(--text-secondary)" }} className="mt-1 text-xs">
                Statistical definitions, look-ahead prevention rules, and analytical boundaries.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div style={cardStyle} className="rounded-xl border p-5">
                <h3 className="text-sm font-semibold">No future data</h3>
                <p
                  style={{ color: "var(--text-secondary)" }}
                  className="mt-2 text-xs leading-relaxed"
                >
                  The 20-day baseline is shifted by one session (<code>.shift(1)</code>).
                  Historical replay removes all prices and news after the cutoff.
                </p>
              </div>

              <div style={cardStyle} className="rounded-xl border p-5">
                <h3 className="text-sm font-semibold">Data sources</h3>
                <p
                  style={{ color: "var(--text-secondary)" }}
                  className="mt-2 text-xs leading-relaxed"
                >
                  NSE daily price and volume data in local SQLite, with a deterministic template
                  fallback when news or AI services fail.
                </p>
              </div>

              <div style={cardStyle} className="rounded-xl border p-5">
                <h3 className="text-sm font-semibold">Correlation is not cause</h3>
                <p
                  style={{ color: "var(--text-secondary)" }}
                  className="mt-2 text-xs leading-relaxed"
                >
                  News is shown as context from the same period, never as proof of why a price
                  moved.
                </p>
              </div>

              <div style={cardStyle} className="rounded-xl border p-5">
                <h3 className="text-sm font-semibold">Not advice</h3>
                <p
                  style={{ color: "var(--text-secondary)" }}
                  className="mt-2 text-xs leading-relaxed"
                >
                  An educational prototype for HackIEEE. No price forecasts or buy and sell calls.
                </p>
              </div>
            </div>

            <div style={cardStyle} className="rounded-xl border p-6">
              <h3 className="text-sm font-semibold">Core formulas</h3>
              <div
                style={{ color: "var(--text-secondary)" }}
                className="mt-4 space-y-2.5 font-mono text-xs"
              >
                <div>Z = (today&apos;s return − 20-day mean) ÷ 20-day standard deviation</div>
                <div>Volume ratio = today&apos;s volume ÷ 20-day median</div>
                <div>Relative return = stock return − sector return</div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;