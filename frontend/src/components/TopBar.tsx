/** Top command bar (brand, global search, data status pill, quick actions) and the tab strip. */

import { Moon, RefreshCw, Search, Sun } from "lucide-react";
import { useMemo, useState } from "react";
import type { AnomalyDetail, MarketSummary, StockSummary } from "../types";
import { fmtDate, fmtPct, shortTicker } from "../utils";
import { ProvenanceBadge } from "./MarketPulseStrip";

export type NavSection =
  | "overview"
  | "screener"
  | "investigation"
  | "heatmap"
  | "replay"
  | "timeline"
  | "watchlist"
  | "methodology";

const NAV_ITEMS: { key: NavSection; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "screener", label: "Screener" },
  { key: "investigation", label: "Investigation" },
  { key: "heatmap", label: "Heatmap" },
  { key: "replay", label: "Replay Lab" },
  { key: "timeline", label: "Timeline" },
  { key: "watchlist", label: "Watchlist" },
  { key: "methodology", label: "Methodology" },
];

// ---------------------------------------------------------------------------
// Global search
// ---------------------------------------------------------------------------

function GlobalSearch({
  stocks,
  anomalies,
  onSelectStock,
  onSelectAnomaly,
}: {
  stocks: StockSummary[];
  anomalies: AnomalyDetail[];
  onSelectStock: (symbol: string) => void;
  onSelectAnomaly: (a: AnomalyDetail) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const q = query.trim().toLowerCase();

  const results = useMemo(() => {
    if (!q) return { stocks: [] as StockSummary[], anomalies: [] as AnomalyDetail[] };
    return {
      stocks: stocks
        .filter((s) =>
          [s.symbol, s.company_name, s.sector_name].some((f) => f.toLowerCase().includes(q))
        )
        .slice(0, 5),
      anomalies: anomalies
        .filter((a) => a.symbol.toLowerCase().includes(q) || a.date.includes(q) || a.classification.toLowerCase().includes(q))
        .slice(0, 5),
    };
  }, [q, stocks, anomalies]);

  const choose = (fn: () => void) => {
    fn();
    setQuery("");
    setOpen(false);
  };
  const empty = results.stocks.length === 0 && results.anomalies.length === 0;

  return (
    <div
      className="relative w-full max-w-md"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2" style={{ color: "var(--text-muted)" }} />
      <input
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter") {
            if (results.anomalies[0]) choose(() => onSelectAnomaly(results.anomalies[0]));
            else if (results.stocks[0]) choose(() => onSelectStock(results.stocks[0].symbol));
          }
        }}
        placeholder="Search stocks, sectors or anomalies"
        aria-label="Search stocks and anomalies"
        style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", color: "var(--text-primary)" }}
        className="w-full rounded-full border py-2 pl-9 pr-4 text-xs outline-none focus:border-[color:var(--accent-primary)]"
      />
      {open && q && (
        <div
          style={{ backgroundColor: "var(--bg-elevated)", borderColor: "var(--border-strong)" }}
          className="absolute left-0 right-0 top-full z-50 mt-1.5 max-h-80 overflow-y-auto rounded-xl border p-1.5 shadow-2xl"
        >
          {empty && (
            <p className="px-3 py-2 text-xs" style={{ color: "var(--text-muted)" }}>
              No matches in {stocks.length} stocks and {anomalies.length} anomalies.
            </p>
          )}
          {results.stocks.length > 0 && (
            <div className="px-2 pb-1 pt-1.5 text-[10px] uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>
              Stocks
            </div>
          )}
          {results.stocks.map((s) => (
            <button
              key={s.symbol}
              onClick={() => choose(() => onSelectStock(s.symbol))}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-[color:var(--bg-hover)]"
            >
              <span>
                <strong>{shortTicker(s.symbol)}</strong>{" "}
                <span style={{ color: "var(--text-secondary)" }}>{s.company_name}</span>
              </span>
              <span style={{ color: "var(--text-muted)" }}>{s.sector_name}</span>
            </button>
          ))}
          {results.anomalies.length > 0 && (
            <div className="px-2 pb-1 pt-1.5 text-[10px] uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>
              Anomalies
            </div>
          )}
          {results.anomalies.map((a) => (
            <button
              key={a.id}
              onClick={() => choose(() => onSelectAnomaly(a))}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-[color:var(--bg-hover)]"
            >
              <span>
                <strong>{shortTicker(a.symbol)}</strong>{" "}
                <span style={{ color: "var(--text-secondary)" }}>{fmtDate(a.date)}</span>
              </span>
              <span className="font-mono" style={{ color: "var(--text-muted)" }}>
                {fmtPct(a.price_change_pct)} · {a.signal_tier}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Data status pill
// ---------------------------------------------------------------------------

function StatusPill({
  summary,
  loading,
  offline,
}: {
  summary: MarketSummary | undefined;
  loading: boolean;
  offline: boolean;
}) {
  const pill = "hidden items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] md:inline-flex";
  const style = { borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-surface)", color: "var(--text-secondary)" };

  if (offline) {
    return (
      <span className={pill} style={style}>
        <span className="h-1.5 w-1.5 rounded-full bg-[#e5635c]" />
        Backend offline
      </span>
    );
  }
  if (!summary) {
    return (
      <span className={pill} style={style}>
        <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />
        {loading ? "Connecting…" : "Status unavailable"}
      </span>
    );
  }
  const f = summary.data_freshness;
  const dot = f.is_stale === true ? "bg-[#e0a23a]" : f.is_stale === false ? "bg-[#34b67f]" : "bg-slate-500";
  const fresh =
    f.is_stale === true
      ? `Stale${f.age_days != null ? ` · ${f.age_days}d old` : ""}`
      : f.is_stale === false
        ? "Fresh"
        : "Freshness unknown";
  return (
    <span
      className={pill}
      style={style}
      title={`Market data as of ${fmtDate(summary.market_date)} (${f.market_timezone}). Stale after ${f.stale_after_days} days.`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      <span>
        {fresh} · {fmtDate(summary.market_date)}
      </span>
      <ProvenanceBadge label="Prices" mode={summary.data_mode.prices} />
      <span className="hidden lg:inline-flex">
        <ProvenanceBadge label="News" mode={summary.data_mode.news} />
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Bar + tabs
// ---------------------------------------------------------------------------

interface TopBarProps {
  activeTab: NavSection;
  onTab: (t: NavSection) => void;
  stocks: StockSummary[];
  anomalies: AnomalyDetail[];
  summary: MarketSummary | undefined;
  summaryLoading: boolean;
  backendOffline: boolean;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  onSelectStock: (symbol: string) => void;
  onSelectAnomaly: (a: AnomalyDetail) => void;
}

export function TopBar(props: TopBarProps) {
  const iconBtn =
    "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition hover:bg-[color:var(--bg-hover)]";
  const iconStyle = { borderColor: "var(--border-hairline)", color: "var(--text-secondary)" };
  return (
    <header
      style={{ backgroundColor: "var(--bg-header)", borderColor: "var(--border-hairline)" }}
      className="sticky top-0 z-40 border-b backdrop-blur"
    >
      <div className="mx-auto grid max-w-7xl grid-cols-[auto_1fr_auto] items-center gap-4 px-4 py-3 sm:px-6">
        <button onClick={() => props.onTab("overview")} className="flex items-center gap-2 text-left">
          <span
            className="flex h-7 w-7 items-center justify-center rounded-md text-xs font-bold"
            style={{ backgroundColor: "var(--accent-primary)", color: "var(--accent-primary-text)" }}
          >
            ST
          </span>
          <span className="hidden text-sm font-semibold tracking-tight sm:inline">SignalTrace AI</span>
        </button>

        <div className="flex justify-center">
          <GlobalSearch
            stocks={props.stocks}
            anomalies={props.anomalies}
            onSelectStock={props.onSelectStock}
            onSelectAnomaly={props.onSelectAnomaly}
          />
        </div>

        <div className="flex items-center gap-2">
          <StatusPill summary={props.summary} loading={props.summaryLoading} offline={props.backendOffline} />
          <button onClick={props.onRefresh} className={iconBtn} style={iconStyle} title="Reload all data">
            <RefreshCw className={`h-3 w-3 ${props.refreshing ? "animate-spin" : ""}`} />
            <span className="hidden lg:inline">Refresh</span>
          </button>
          <button
            onClick={props.onToggleTheme}
            className={iconBtn}
            style={iconStyle}
            title={`Switch to ${props.theme === "dark" ? "light" : "dark"} mode`}
          >
            {props.theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      <nav className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 scroll-thin sm:px-6" aria-label="Sections">
        {NAV_ITEMS.map((tab) => {
          const active = props.activeTab === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => props.onTab(tab.key)}
              aria-current={active ? "page" : undefined}
              style={{
                color: active ? "var(--text-primary)" : "var(--text-secondary)",
                borderBottomColor: active ? "var(--accent-primary)" : "transparent",
              }}
              className="whitespace-nowrap border-b-2 px-3 py-2.5 text-xs font-medium transition hover:text-[color:var(--text-primary)]"
            >
              {tab.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
