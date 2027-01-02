/** Right rail: tracked-stock Watchlist and the active-anomaly Signal Feed. */

import { hasCachedCategory } from "../hooks";
import type { EnrichedAnomaly, StockSummary } from "../types";
import {
  categoryClass,
  fmtDate,
  fmtPct,
  shortSector,
  shortTicker,
  signClass,
  tierClass,
} from "../utils";

const cardStyle = { backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" };

export function Watchlist({
  stocks,
  selectedSymbol,
  onSelect,
  limit,
}: {
  stocks: StockSummary[];
  selectedSymbol: string;
  onSelect: (symbol: string) => void;
  limit?: number;
}) {
  const rows = limit ? stocks.slice(0, limit) : stocks;
  return (
    <section style={cardStyle} className="rounded-xl border">
      <header className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: "var(--border-hairline)" }}>
        <h2 className="text-sm font-semibold">Watchlist</h2>
        <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
          {stocks.length} tracked · NSE
        </span>
      </header>
      {rows.length === 0 ? (
        <p className="p-4 text-xs" style={{ color: "var(--text-muted)" }}>
          No stock data loaded.
        </p>
      ) : (
        <ul>
          {rows.map((s) => (
            <li key={s.symbol} className="border-b last:border-b-0" style={{ borderColor: "var(--border-hairline)" }}>
              <button
                onClick={() => onSelect(s.symbol)}
                className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-[color:var(--bg-hover)] ${
                  s.symbol === selectedSymbol ? "bg-[color:var(--bg-hover)]" : ""
                }`}
              >
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold">{shortTicker(s.symbol)}</span>
                  <span className="block truncate text-[10px]" style={{ color: "var(--text-muted)" }}>
                    NSE · {shortSector(s.sector_name)}
                  </span>
                </span>
                <span className="shrink-0 text-right font-mono text-xs tabular-nums">
                  <span className="block">
                    {s.latest_price == null
                      ? "—"
                      : `₹${s.latest_price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`}
                  </span>
                  <span className={`block ${signClass(s.latest_return_pct)}`}>{fmtPct(s.latest_return_pct)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function SignalFeed({
  anomalies,
  onOpen,
  limit = 6,
}: {
  anomalies: EnrichedAnomaly[];
  onOpen: (a: EnrichedAnomaly) => void;
  limit?: number;
}) {
  const rows = anomalies.slice(0, limit);
  return (
    <section style={cardStyle} className="rounded-xl border">
      <header className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: "var(--border-hairline)" }}>
        <h2 className="text-sm font-semibold">Active anomalies</h2>
        <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
          latest first
        </span>
      </header>
      {rows.length === 0 ? (
        <p className="p-4 text-xs" style={{ color: "var(--text-muted)" }}>
          No anomalies detected.
        </p>
      ) : (
        <ul>
          {rows.map((a) => (
            <li key={a.id} className="border-b last:border-b-0" style={{ borderColor: "var(--border-hairline)" }}>
              <button
                onClick={() => onOpen(a)}
                className="w-full px-4 py-3 text-left hover:bg-[color:var(--bg-hover)]"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold">{shortTicker(a.symbol)}</span>
                  <span className={`font-mono text-xs tabular-nums ${signClass(a.price_change_pct)}`}>
                    {fmtPct(a.price_change_pct)}
                  </span>
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className={`rounded border px-1.5 py-0.5 text-[10px] ${tierClass(a.signal_tier)}`}>
                    {a.signal_tier}
                  </span>
                  <span className={`rounded border px-1.5 py-0.5 text-[10px] ${categoryClass(a.event_category)}`}>
                    {a.event_category ?? (hasCachedCategory(a.id) ? "Category unavailable" : "Classifying…")}
                  </span>
                  <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
                    {fmtDate(a.date)} · Z {a.price_z_score.toFixed(2)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
