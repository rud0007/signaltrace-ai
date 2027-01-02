/**
 * ============================================================================
 * SignalTrace AI - Editorial Fintech Workspace (100% Live API Driven)
 * ============================================================================
 * - Defaults to Light mode with instant Dark/Light switcher in top header.
 * - Fetches real sector index benchmarks from `/api/market/sectors`.
 * - Resolves evidence sequentially before generating AI investigation reports.
 * - Renders historical similar events with 5-day forward return context.
 */

import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowRight,
  Calculator,
  ChevronDown,
  ChevronUp,
  Moon,
  RefreshCw,
  RotateCcw,
  Sun,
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
  SectorBenchmark,
  SimilarEventsResponse,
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
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [investigation, setInvestigation] = useState<InvestigationResponse | null>(null);
  const [similarData, setSimilarData] = useState<SimilarEventsResponse | null>(null);
  const [showCalcDetails, setShowCalcDetails] = useState<boolean>(false);

  // Historical Replay States
  const [replayData, setReplayData] = useState<ReplayResponse | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);

  // System Health & Loading Flags
  const [systemHealth, setSystemHealth] = useState<SystemHealth | null>(null);
  const [bootLoading, setBootLoading] = useState<boolean>(true);
  const [chartLoading, setChartLoading] = useState<boolean>(false);
  const [forensicLoading, setForensicLoading] = useState<boolean>(false);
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
    forceRegenerate = false
  ) => {
    setSelectedAnomaly(anom);
    setSelectedSymbol(anom.symbol);
    if (targetTab) setActiveTab(targetTab);

    setForensicLoading(true);
    try {
      // Step 1: Ensure evidence rows are resolved in SQLite first
      const evRes = await api.getAnomalyEvidence(anom.id);
      setEvidence(evRes.events);

      // Step 2: Generate/fetch report and comparable historical events
      const [invRes, simRes] = await Promise.all([
        api.createInvestigation(anom.id, forceRegenerate),
        api.getSimilarAnomalies(anom.id),
      ]);
      setInvestigation(invRes);
      setSimilarData(simRes);
    } catch {
      setEvidence([]);
      setInvestigation(null);
      setSimilarData(null);
    } finally {
      setForensicLoading(false);
    }
  };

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

  const parsedReportSections = useMemo(() => {
    if (!investigation?.report_markdown) return [];
    const lines = investigation.report_markdown
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

    const sections: { label: string; content: string }[] = [];
    for (const line of lines) {
      if (line.startsWith("SIGNALTRACE AI INVESTIGATION REPORT")) continue;
      if (line.toLowerCase().startsWith("disclaimer:")) continue;

      // Bullet lines belong to the previous section (e.g., Relevant News Identified)
      if (line.startsWith("-") && sections.length > 0) {
        const prev = sections[sections.length - 1];
        prev.content = prev.content ? `${prev.content}\n${line}` : line;
        continue;
      }

      // Match numbered section headers like "4. Relevant News Identified:"
      const match = line.match(/^(?:\d+\.\s*)\*{0,2}([^:*]+)\*{0,2}:\s*(.*)$/);
      if (match) {
        sections.push({
          label: match[1].trim(),
          content: match[2].replace(/\*{2}/g, "").trim(),
        });
      }
    }
    return sections;
  }, [investigation]);

  const renderFlagPill = (status: string) => {
    const lower = status.toLowerCase();
    if (lower.includes("high")) {
      return (
        <span className="inline-flex items-center rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-xs font-medium text-rose-500">
          High
        </span>
      );
    }
    if (lower.includes("medium")) {
      return (
        <span className="inline-flex items-center rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-500">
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
                          className={`font-mono font-semibold ${spotlightAnomaly.price_change_pct >= 0
                              ? "text-emerald-500"
                              : "text-rose-500"
                            }`}
                        >
                          {spotlightAnomaly.price_change_pct > 0 ? "+" : ""}
                          {spotlightAnomaly.price_change_pct.toFixed(2)}%
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-500/15">
                        <div
                          className={`h-full rounded-full ${spotlightAnomaly.price_change_pct >= 0
                              ? "bg-emerald-500"
                              : "bg-rose-500"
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
                        <span style={{ color: "var(--text-secondary)" }} className="font-mono">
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
                        <span className="font-mono font-semibold text-amber-500">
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
                    className={`mt-2 font-mono text-xl font-semibold ${sec.avgRet === null
                        ? "text-slate-400"
                        : sec.avgRet >= 0
                          ? "text-emerald-500"
                          : "text-rose-500"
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
                          <td className="px-5 py-3.5 text-right font-mono">
                            {st.latest_price !== null
                              ? `₹${st.latest_price.toLocaleString("en-IN", {
                                maximumFractionDigits: 2,
                              })}`
                              : "—"}
                          </td>
                          <td
                            className={`px-5 py-3.5 text-right font-mono font-medium ${(st.latest_return_pct ?? 0) >= 0
                                ? "text-emerald-500"
                                : "text-rose-500"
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
                            className="px-5 py-3.5 text-right font-mono"
                          >
                            {st.latest_z_score !== null ? st.latest_z_score.toFixed(2) : "—"}
                          </td>
                          <td
                            style={{ color: "var(--text-secondary)" }}
                            className="px-5 py-3.5 text-right font-mono"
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
        )}

        {/* ================================================================= */}
        {/* SCREEN 3: ANOMALY INVESTIGATION                                   */}
        {/* ================================================================= */}
        {activeTab === "investigation" && (
          <div className="space-y-6">
            {selectedAnomaly ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h1 className="text-2xl font-semibold tracking-tight">
                      {selectedAnomaly.symbol}, {formatLongDate(selectedAnomaly.date)}
                    </h1>
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      <select
                        value={selectedAnomaly.id}
                        onChange={(e) => {
                          const found = anomalies.find((a) => a.id === Number(e.target.value));
                          if (found) inspectAnomaly(found, false);
                        }}
                        style={cardStyle}
                        className="rounded-lg border px-3 py-1.5 text-xs font-medium focus:outline-none"
                      >
                        {anomalies.map((a) => (
                          <option key={a.id} value={a.id}>
                            Change event: {a.symbol.replace(".NS", "")} • {formatShortDate(a.date)}{" "}
                            ({a.price_change_pct > 0 ? "+" : ""}
                            {a.price_change_pct}%)
                          </option>
                        ))}
                      </select>

                      {investigation && (
                        <span style={{ color: "var(--text-secondary)" }} className="text-xs">
                          {investigation.generation_mode === "llm"
                            ? "AI grounded report"
                            : "Template fallback report"}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => inspectAnomaly(selectedAnomaly, false, true)}
                      disabled={forensicLoading}
                      style={cardStyle}
                      className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition hover:opacity-80 disabled:opacity-50"
                    >
                      <RotateCcw
                        className={`h-3.5 w-3.5 ${forensicLoading ? "animate-spin" : ""}`}
                      />
                      Regenerate
                    </button>

                    <button
                      onClick={() => setActiveTab("timeline")}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-500 hover:underline"
                    >
                      See evidence timeline <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* 5-Column KPI Row */}
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                  <div style={cardStyle} className="rounded-xl border p-4">
                    <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                      Daily return
                    </div>
                    <div
                      className={`mt-2 font-mono text-2xl font-semibold ${selectedAnomaly.price_change_pct >= 0
                          ? "text-emerald-500"
                          : "text-rose-500"
                        }`}
                    >
                      {selectedAnomaly.price_change_pct > 0 ? "+" : ""}
                      {selectedAnomaly.price_change_pct.toFixed(2)}%
                    </div>
                  </div>

                  <div style={cardStyle} className="rounded-xl border p-4">
                    <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                      Z-score
                    </div>
                    <div className="mt-2 font-mono text-2xl font-semibold">
                      {selectedAnomaly.price_z_score.toFixed(2)}
                    </div>
                  </div>

                  <div style={cardStyle} className="rounded-xl border p-4">
                    <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                      Volume ratio
                    </div>
                    <div className="mt-2 font-mono text-2xl font-semibold">
                      {selectedAnomaly.volume_ratio.toFixed(2)}x
                    </div>
                  </div>

                  <div style={cardStyle} className="rounded-xl border p-4">
                    <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                      Sector move
                    </div>
                    <div
                      className={`mt-2 font-mono text-2xl font-semibold ${(selectedAnomaly.sector_change_pct ?? 0) >= 0
                          ? "text-emerald-500"
                          : "text-rose-500"
                        }`}
                    >
                      {selectedAnomaly.sector_change_pct !== null
                        ? `${selectedAnomaly.sector_change_pct > 0 ? "+" : ""}${selectedAnomaly.sector_change_pct.toFixed(
                          2
                        )}%`
                        : "N/A"}
                    </div>
                  </div>

                  <div style={cardStyle} className="rounded-xl border p-4">
                    <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                      vs sector
                    </div>
                    <div
                      className={`mt-2 font-mono text-2xl font-semibold ${selectedAnomaly.relative_return_pct >= 0
                          ? "text-emerald-500"
                          : "text-rose-500"
                        }`}
                    >
                      {selectedAnomaly.relative_return_pct > 0 ? "+" : ""}
                      {selectedAnomaly.relative_return_pct.toFixed(2)}%
                    </div>
                  </div>
                </div>

                {/* 2-Column Structured Report Card */}
                <div style={cardStyle} className="rounded-xl border p-6">
                  {forensicLoading ? (
                    <div
                      style={{ color: "var(--text-secondary)" }}
                      className="py-12 text-center text-xs"
                    >
                      Resolving evidence snapshot and generating grounded report...
                    </div>
                  ) : parsedReportSections.length > 0 ? (
                    <div>
                      {parsedReportSections.map((sec, idx) => (
                        <div
                          key={idx}
                          style={{ borderColor: "var(--border-hairline)" }}
                          className="grid grid-cols-1 gap-2 border-b py-4 first:pt-0 last:border-b-0 last:pb-0 md:grid-cols-4 md:gap-6"
                        >
                          <div
                            style={{ color: "var(--text-secondary)" }}
                            className="text-xs font-medium"
                          >
                            {sec.label}
                          </div>
                          <div className="text-sm leading-relaxed md:col-span-3">
                            {sec.content}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : investigation ? (
                    <div className="whitespace-pre-line text-sm leading-relaxed">
                      {investigation.report_markdown}
                    </div>
                  ) : (
                    <div style={{ color: "var(--text-secondary)" }} className="text-xs">
                      No report available.
                    </div>
                  )}

                  <div
                    style={{
                      borderColor: "var(--border-hairline)",
                      color: "var(--text-muted)",
                    }}
                    className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-xs"
                  >
                    <span>Automated market analysis, not financial advice.</span>
                    <button
                      onClick={() => setShowCalcDetails((prev) => !prev)}
                      style={{ color: "var(--text-secondary)" }}
                      className="inline-flex items-center gap-1.5 hover:opacity-80"
                    >
                      <Calculator className="h-3.5 w-3.5" />
                      {showCalcDetails ? "Hide formulas" : "Show calculation"}
                      {showCalcDetails ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>

                  {showCalcDetails && (
                    <div
                      style={{
                        backgroundColor: "var(--bg-inset)",
                        borderColor: "var(--border-hairline)",
                        color: "var(--text-secondary)",
                      }}
                      className="mt-4 grid grid-cols-1 gap-4 rounded-lg border p-4 text-xs md:grid-cols-3"
                    >
                      <div>
                        <div style={{ color: "var(--text-primary)" }} className="font-medium">
                          Rolling Z-Score
                        </div>
                        <p className="mt-1 font-mono text-[11px]">Z = (r_t - μ_20) / σ_20</p>
                        <p className="mt-1">
                          Shifted by 1 session (<code>.shift(1)</code>) to prevent look-ahead bias.
                        </p>
                      </div>
                      <div>
                        <div style={{ color: "var(--text-primary)" }} className="font-medium">
                          Volume Ratio
                        </div>
                        <p className="mt-1 font-mono text-[11px]">VR = Vol_t / Median_Vol_20</p>
                        <p className="mt-1">
                          Uses 20-day rolling median to resist single-day spike distortion.
                        </p>
                      </div>
                      <div>
                        <div style={{ color: "var(--text-primary)" }} className="font-medium">
                          Relative Return & Nifty 50
                        </div>
                        <p className="mt-1 font-mono text-[11px]">RR = Stock_Ret - Sector_Ret</p>
                        <p className="mt-1">
                          Nifty 50 session move:{" "}
                          <strong>
                            {selectedAnomaly.market_return_pct !== undefined &&
                              selectedAnomaly.market_return_pct !== null
                              ? `${selectedAnomaly.market_return_pct > 0 ? "+" : ""}${selectedAnomaly.market_return_pct
                              }%`
                              : "Unavailable"}
                          </strong>
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Similar Historical Events Section */}
                {similarData && similarData.matches.length > 0 && (
                  <div style={cardStyle} className="rounded-xl border p-5">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span style={{ color: "var(--text-secondary)" }} className="font-medium">
                        Comparable past events ({selectedAnomaly.symbol.replace(".NS", "")})
                      </span>
                      {similarData.avg_5d_forward_return_pct !== null && (
                        <span style={{ color: "var(--text-secondary)" }} className="font-mono">
                          Avg next 5D move:{" "}
                          <strong
                            className={
                              similarData.avg_5d_forward_return_pct >= 0
                                ? "text-emerald-500"
                                : "text-rose-500"
                            }
                          >
                            {similarData.avg_5d_forward_return_pct > 0 ? "+" : ""}
                            {similarData.avg_5d_forward_return_pct}%
                          </strong>
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      {similarData.matches.map((sim, i) => (
                        <div
                          key={`${sim.date}-${i}`}
                          style={{
                            backgroundColor: "var(--bg-inset)",
                            borderColor: "var(--border-hairline)",
                          }}
                          className="rounded-lg border p-3 text-xs"
                        >
                          <div className="flex justify-between font-mono">
                            <span>{formatShortDate(sim.date)}</span>
                            <span
                              className={
                                sim.return_pct >= 0 ? "text-emerald-500" : "text-rose-500"
                              }
                            >
                              {sim.return_pct > 0 ? "+" : ""}
                              {sim.return_pct}%
                            </span>
                          </div>
                          <div
                            style={{ color: "var(--text-muted)" }}
                            className="mt-1 font-mono text-[11px]"
                          >
                            Z: {sim.z_score} • Vol: {sim.volume_ratio}x • Next 5D:{" "}
                            {sim.forward_5d_return_pct > 0 ? "+" : ""}
                            {sim.forward_5d_return_pct}%
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div
                style={{ ...cardStyle, color: "var(--text-secondary)" }}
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
                  if (found) inspectAnomaly(found, false);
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

            <EvidenceTimeline events={evidence} loading={forensicLoading} />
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