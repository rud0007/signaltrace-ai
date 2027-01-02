/**
 * ============================================================================
 * SignalTrace AI - Institutional workspace shell (Perplexity Finance inspired)
 * ============================================================================
 * Every number, headline and badge on screen comes from the FastAPI backend.
 * Loading, error (with retry) and empty states are handled per panel so one
 * failing endpoint never blanks the page.
 */

import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { AnomalyHeatmap } from "./components/AnomalyHeatmap";
import { DiscoverNews } from "./components/DiscoverNews";
import { EvidenceTimeline } from "./components/EvidenceTimeline";
import { ForensicCaseFile } from "./components/ForensicCaseFile";
import { HistoricalReplayPanel, StockChartPanel } from "./components/ForensicViews";
import { InlineError } from "./components/InlineError";
import { MarketPulseStrip } from "./components/MarketPulseStrip";
import { MarketSummaryAccordion } from "./components/MarketSummaryAccordion";
import { DistributionChart } from "./components/DistributionChart";
import { SignalFeed, Watchlist } from "./components/RightRail";
import { Screener } from "./components/Screener";
import { SkeletonBlock } from "./components/SkeletonBlock";
import { StockMetricsPanel } from "./components/StockMetricsPanel";
import { TopBar, type NavSection } from "./components/TopBar";
import {
  useAsync,
  useDiscoverNews,
  useEnrichedAnomalies,
  useEventCategories,
  useSectorSparks,
} from "./hooks";
import type { AnomalyDetail, ReplayResponse } from "./types";
import { fmtDate, fmtPct, shortTicker, signClass, tierClass } from "./utils";

type ThemeMode = "dark" | "light";

const cardStyle: React.CSSProperties = {
  backgroundColor: "var(--bg-surface)",
  borderColor: "var(--border-hairline)",
};

export function App() {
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
  const [reloadToken, setReloadToken] = useState(0);

  // ── Core data (one request group, retryable) ──────────────────────────────
  const boot = useAsync(async () => {
    const [stockList, sectorList, anomalyList] = await Promise.all([
      api.getStocks(),
      api.getMarketSectors(),
      api.getAnomalies(),
    ]);
    return {
      stocks: stockList.filter((s) => s.latest_price !== null),
      sectors: sectorList,
      anomalies: anomalyList,
    };
  }, `boot-${reloadToken}`);

  const stocks = useMemo(() => boot.data?.stocks ?? [], [boot.data]);
  const sectors = boot.data?.sectors ?? [];
  const anomalies = useMemo(() => boot.data?.anomalies ?? [], [boot.data]);

  const summary = useAsync(() => api.getMarketSummary(), `summary-${reloadToken}`);
  const heatmap = useAsync(() => api.getHeatmap(), `heatmap-${reloadToken}`);
  const discover = useDiscoverNews(anomalies, 6);
  const sparks = useSectorSparks(stocks);

  // 4-way event category is only exposed by /peers: load lazily for what is shown.
  const categoryTargets = useMemo(
    () => (activeTab === "screener" ? anomalies : anomalies.slice(0, 8)),
    [activeTab, anomalies]
  );
  const categories = useEventCategories(categoryTargets);
  const enriched = useEnrichedAnomalies(anomalies, stocks, categories.version);

  // ── Selection state ───────────────────────────────────────────────────────
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [symbolChoice, setSymbolChoice] = useState("");
  const [historyDays, setHistoryDays] = useState(90);

  const selectedAnomaly = enriched.find((a) => a.id === selectedId) ?? enriched[0] ?? null;
  const selectedSymbol = symbolChoice || selectedAnomaly?.symbol || stocks[0]?.symbol || "";

  const openAnomaly = (a: AnomalyDetail, tab: NavSection = "investigation") => {
    setSelectedId(a.id);
    setSymbolChoice(a.symbol);
    setActiveTab(tab);
  };
  const openStock = (symbol: string) => {
    setSymbolChoice(symbol);
    setActiveTab("watchlist");
  };
  const openAnomalyById = (id: number) => {
    const found = enriched.find((a) => a.id === id);
    if (found) openAnomaly(found);
  };

  // ── Per-tab data ──────────────────────────────────────────────────────────
  const history = useAsync(
    () => api.getStockHistory(selectedSymbol, historyDays),
    activeTab === "watchlist" && selectedSymbol ? `hist-${selectedSymbol}-${historyDays}-${reloadToken}` : null
  );
  const timeline = useAsync(
    () => api.getAnomalyEvidence(selectedAnomaly!.id),
    activeTab === "timeline" && selectedAnomaly ? `timeline-${selectedAnomaly.id}-${reloadToken}` : null
  );

  const [replayData, setReplayData] = useState<ReplayResponse | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [replayLoading, setReplayLoading] = useState(false);
  const [lastReplay, setLastReplay] = useState<[string, string] | null>(null);

  const handleRunReplay = async (symbol: string, date: string) => {
    setLastReplay([symbol, date]);
    setReplayLoading(true);
    setReplayError(null);
    try {
      setReplayData(await api.runReplay(symbol, date));
    } catch (err) {
      setReplayData(null);
      setReplayError(err instanceof Error ? err.message : "Replay failed for selected date");
    } finally {
      setReplayLoading(false);
    }
  };

  const bootError = boot.error;

  return (
    <div style={{ backgroundColor: "var(--bg-canvas)", color: "var(--text-primary)" }} className="min-h-screen">
      <TopBar
        activeTab={activeTab}
        onTab={setActiveTab}
        stocks={stocks}
        anomalies={anomalies}
        summary={summary.data}
        summaryLoading={summary.loading}
        backendOffline={Boolean(bootError) && Boolean(summary.error)}
        theme={theme}
        onToggleTheme={toggleTheme}
        onRefresh={() => setReloadToken((t) => t + 1)}
        refreshing={boot.loading}
        onSelectStock={openStock}
        onSelectAnomaly={(a) => openAnomaly(a)}
      />

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {bootError && (
          <div className="mb-6">
            <InlineError message={`Backend connection error: ${bootError}`} onRetry={boot.retry} />
          </div>
        )}

        {/* ============================ OVERVIEW ============================ */}
        {activeTab === "overview" && (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="min-w-0 space-y-6">
              <MarketPulseStrip
                summary={summary.data}
                summaryError={summary.error}
                summaryLoading={summary.loading}
                onRetrySummary={summary.retry}
                sectors={sectors}
                sectorSparks={sparks.data}
                anomalies={enriched}
              />
              <MarketSummaryAccordion
                summary={summary.data}
                sectors={sectors}
                heatmap={heatmap.data}
                stocks={stocks}
                contextCards={discover.data ?? []}
              />
              <AnomalyHeatmap
                stocks={stocks}
                anomalies={anomalies}
                heatmap={heatmap.data}
                loading={boot.loading || heatmap.loading}
                error={heatmap.error}
                onRetry={heatmap.retry}
                onSelectStock={openStock}
                onInspectAnomaly={(a) => openAnomaly(a)}
              />
              <DiscoverNews
                cards={discover.data}
                loading={boot.loading || discover.loading}
                error={discover.error}
                onRetry={discover.retry}
                onOpenAnomaly={openAnomalyById}
              />
            </div>

            <aside className="min-w-0 space-y-6">
              {boot.loading ? (
                <>
                  <SkeletonBlock height="h-72" width="w-full" className="rounded-xl" />
                  <SkeletonBlock height="h-64" width="w-full" className="rounded-xl" />
                </>
              ) : (
                <>
                  <Watchlist stocks={stocks} selectedSymbol={selectedSymbol} onSelect={openStock} />
                  <SignalFeed
                    anomalies={enriched}
                    categoriesLoaded={categories.loaded >= Math.min(8, categories.total)}
                    onOpen={(a) => openAnomaly(a)}
                  />
                </>
              )}
            </aside>
          </div>
        )}

        {/* ============================ SCREENER ============================ */}
        {activeTab === "screener" &&
          (boot.loading ? (
            <SkeletonBlock height="h-96" width="w-full" className="rounded-xl" />
          ) : (
            <Screener
              anomalies={enriched}
              selected={selectedAnomaly}
              categoriesLoaded={categories.loaded}
              categoriesTotal={categories.total}
              onOpen={(a) => openAnomaly(a)}
            />
          ))}

        {/* ========================== INVESTIGATION ========================= */}
        {activeTab === "investigation" &&
          (selectedAnomaly ? (
            <ForensicCaseFile
              anomaly={selectedAnomaly}
              allAnomalies={anomalies}
              freshness={summary.data?.data_freshness ?? null}
              onOpenTimeline={() => setActiveTab("timeline")}
              onSwitchAnomaly={(a) => {
                setSelectedId(a.id);
                setSymbolChoice(a.symbol);
              }}
            />
          ) : (
            <div style={cardStyle} className="rounded-xl border p-8 text-center text-xs">
              {boot.loading ? "Loading anomalies…" : "No anomalies available. Pick one from the Screener once data loads."}
            </div>
          ))}

        {/* ============================= HEATMAP ============================ */}
        {activeTab === "heatmap" && (
          <div className="space-y-6">
            <AnomalyHeatmap
              stocks={stocks}
              anomalies={anomalies}
              heatmap={heatmap.data}
              loading={boot.loading || heatmap.loading}
              error={heatmap.error}
              onRetry={heatmap.retry}
              onSelectStock={openStock}
              onInspectAnomaly={(a) => openAnomaly(a)}
              defaultExpanded
            />
            <section style={cardStyle} className="overflow-hidden rounded-xl border">
              <header className="border-b px-4 py-3 text-sm font-semibold" style={{ borderColor: "var(--border-hairline)" }}>
                Sector anomaly statistics <span className="text-[11px] font-normal" style={{ color: "var(--text-muted)" }}>(all-time)</span>
              </header>
              {heatmap.data ? (
                <table className="w-full text-xs">
                  <thead style={{ color: "var(--text-secondary)" }}>
                    <tr className="text-left">
                      <th className="px-4 py-2.5 font-medium">Sector</th>
                      <th className="px-4 py-2.5 text-right font-medium">Anomalies</th>
                      <th className="px-4 py-2.5 text-right font-medium">Avg return</th>
                      <th className="px-4 py-2.5 text-right font-medium">Avg gap vs sector</th>
                      <th className="px-4 py-2.5 font-medium">Tiers</th>
                    </tr>
                  </thead>
                  <tbody>
                    {heatmap.data.sectors.map((s) => (
                      <tr key={s.sector_index_symbol} className="border-t" style={{ borderColor: "var(--border-hairline)" }}>
                        <td className="px-4 py-2.5 font-medium">{s.sector_name}</td>
                        <td className="px-4 py-2.5 text-right font-mono">{s.anomaly_count}</td>
                        <td className={`px-4 py-2.5 text-right font-mono ${signClass(s.avg_return_pct)}`}>{fmtPct(s.avg_return_pct)}</td>
                        <td className={`px-4 py-2.5 text-right font-mono ${signClass(s.avg_relative_gap_pct)}`}>{fmtPct(s.avg_relative_gap_pct)}</td>
                        <td className="px-4 py-2.5">
                          <span className="flex flex-wrap gap-1">
                            {Object.entries(s.anomalies_by_tier).map(([tier, n]) => (
                              <span key={tier} className={`rounded border px-1.5 py-0.5 text-[10px] ${tierClass(tier)}`}>
                                {tier} {n}
                              </span>
                            ))}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : heatmap.error ? (
                <div className="p-4">
                  <InlineError message={heatmap.error} onRetry={heatmap.retry} />
                </div>
              ) : (
                <div className="p-4">
                  <SkeletonBlock height="h-24" width="w-full" />
                </div>
              )}
            </section>
          </div>
        )}

        {/* ============================== REPLAY ============================ */}
        {activeTab === "replay" && (
          <HistoricalReplayPanel
            stocks={stocks}
            anomalies={anomalies}
            replayData={replayData}
            loading={replayLoading}
            error={replayError}
            onRunReplay={handleRunReplay}
            onRetry={() => lastReplay && handleRunReplay(lastReplay[0], lastReplay[1])}
          />
        )}

        {/* ============================= TIMELINE =========================== */}
        {activeTab === "timeline" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="text-xl font-semibold tracking-tight">
                  {selectedAnomaly
                    ? `Evidence timeline: ${shortTicker(selectedAnomaly.symbol)}, ${fmtDate(selectedAnomaly.date)}`
                    : "Evidence timeline"}
                </h1>
                <p className="mt-1 text-xs" style={{ color: "var(--text-secondary)" }}>
                  Facts and news are shown by publication time. Being close in time does not prove cause.
                </p>
              </div>
              <select
                value={selectedAnomaly?.id ?? ""}
                onChange={(e) => {
                  const found = anomalies.find((a) => a.id === Number(e.target.value));
                  if (found) openAnomaly(found, "timeline");
                }}
                style={cardStyle}
                className="rounded-lg border px-3 py-2 text-xs"
              >
                {anomalies.map((a) => (
                  <option key={a.id} value={a.id}>
                    {shortTicker(a.symbol)} • {fmtDate(a.date)}
                  </option>
                ))}
              </select>
            </div>

            {selectedAnomaly ? (
              <EvidenceTimeline
                events={timeline.data?.events ?? []}
                marketContext={timeline.data?.market_context ?? []}
                dataMode={timeline.data?.data_mode}
                loading={timeline.loading}
                error={timeline.error}
                onRetry={timeline.retry}
              />
            ) : (
              <div style={cardStyle} className="rounded-xl border p-8 text-center text-xs">
                No anomaly selected.
              </div>
            )}
          </div>
        )}

        {/* ============================ WATCHLIST =========================== */}
        {activeTab === "watchlist" && (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="min-w-0 space-y-6">
              {history.error && <InlineError message={`Price history: ${history.error}`} onRetry={history.retry} />}
              <StockChartPanel
                stocks={stocks}
                selectedSymbol={selectedSymbol}
                onSelectSymbol={setSymbolChoice}
                history={history.data ?? []}
                historyDays={historyDays}
                onChangeDays={setHistoryDays}
                anomalies={anomalies}
                loading={history.loading}
                onInspectAnomaly={(a) => openAnomaly(a)}
              />
              {selectedSymbol && <StockMetricsPanel symbol={selectedSymbol} />}
              <DistributionChart anomalies={anomalies} selected={selectedAnomaly} />
            </div>
            <aside className="min-w-0">
              <Watchlist stocks={stocks} selectedSymbol={selectedSymbol} onSelect={setSymbolChoice} />
            </aside>
          </div>
        )}

        {/* ============================ METHODOLOGY ========================= */}
        {activeTab === "methodology" && (
          <div className="space-y-6">
            <div>
              <h1 className="text-xl font-semibold tracking-tight">How SignalTrace works</h1>
              <p className="mt-1 text-xs" style={{ color: "var(--text-secondary)" }}>
                Statistical definitions, look-ahead prevention rules, and analytical boundaries.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {[
                {
                  title: "No future data",
                  body: "The 20-day baseline is shifted by one session. Replay keeps only prices up to the replay date and news published by 15:30 IST that day; date-only or unparseable timestamps on the cutoff day are excluded.",
                },
                {
                  title: "Signal strength, not probability",
                  body: "Signal tiers (High, Medium, Sector) come from fixed thresholds on Z-score, volume ratio and sector-relative return. They are not calibrated probabilities. Evidence completeness (news and benchmark availability) and data quality (data mode, freshness) are reported separately.",
                },
                {
                  title: "Data sources and modes",
                  body: "Prices are read from local SQLite and stored unadjusted, so splits or bonus issues can look like price shocks. Badges show whether prices and news are live, cached, offline or demo, and whether the data is stale.",
                },
                {
                  title: "Correlation is not cause",
                  body: "Company news is evidence that names the company. Sector and market stories are shown separately as context. Neither is proof of why a price moved. Educational prototype, not financial advice.",
                },
              ].map((c) => (
                <div key={c.title} style={cardStyle} className="rounded-xl border p-5">
                  <h3 className="text-sm font-semibold">{c.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                    {c.body}
                  </p>
                </div>
              ))}
            </div>

            <div style={cardStyle} className="rounded-xl border p-6">
              <h3 className="text-sm font-semibold">Core formulas</h3>
              <div className="mt-4 space-y-2.5 font-mono text-xs" style={{ color: "var(--text-secondary)" }}>
                <div>Z = (today&apos;s return − 20-day mean) ÷ 20-day standard deviation</div>
                <div>Volume ratio = today&apos;s volume ÷ 20-day median volume</div>
                <div>Relative return = stock return − sector index return</div>
                <div>Missing inputs (short history, zero deviation, zero volume) give no value, never 0.</div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
