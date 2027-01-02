/**
 * Expandable market summary. Every headline is generated from backend data:
 * /api/market/summary, /api/market/sectors, /api/market/heatmap, /api/stocks
 * and the market_context articles returned by the evidence endpoint.
 */

import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import type { DiscoverCard } from "../hooks";
import type {
  HeatmapResponse,
  MarketSummary,
  SectorBenchmark,
  StockSummary,
} from "../types";
import { fmtDate, fmtDateTime, fmtPct, shortTicker, signClass } from "../utils";

interface Props {
  summary: MarketSummary | undefined;
  sectors: SectorBenchmark[];
  heatmap: HeatmapResponse | undefined;
  stocks: StockSummary[];
  contextCards: DiscoverCard[];
}

interface Item {
  id: string;
  headline: string;
  body: React.ReactNode;
}

const cardStyle = { backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" };

export function MarketSummaryAccordion({ summary, sectors, heatmap, stocks, contextCards }: Props) {
  const [open, setOpen] = useState<string | null>("anomalies");

  const items: Item[] = [];

  if (summary) {
    const tiers = Object.entries(summary.anomalies_by_tier)
      .map(([t, n]) => `${t} ${n}`)
      .join(", ");
    items.push({
      id: "anomalies",
      headline: `${summary.total_anomalies} anomalies flagged across ${summary.tracked_stocks} tracked stocks; ${summary.latest_day_anomalies} on the latest session`,
      body: (
        <p>
          Latest market date {fmtDate(summary.market_date)}. By tier: {tiers || "none"}. Price data
          is {summary.data_mode.prices}; news is {summary.data_mode.news}; reports are{" "}
          {summary.data_mode.ai.replace(/_/g, " ")}.
          {summary.data_freshness.is_stale === true &&
            ` Prices are ${summary.data_freshness.age_days} days old (stale after ${summary.data_freshness.stale_after_days}).`}
        </p>
      ),
    });
  }

  for (const sec of sectors) {
    const hm = heatmap?.sectors.find((h) => h.sector_name === sec.sector_name);
    const members = stocks.filter((s) => s.sector_name === sec.sector_name);
    items.push({
      id: `sector-${sec.sector_name}`,
      headline: `${sec.sector_name}: index ${sec.sector_return_pct == null ? "return unavailable" : fmtPct(sec.sector_return_pct)}${
        hm ? `, ${hm.anomaly_count} anomalies all-time` : ""
      }`,
      body: (
        <div className="space-y-1.5">
          <p>
            {sec.market_date ? `Index data as of ${fmtDate(sec.market_date)}.` : "No sector index data."}
            {hm &&
              ` All-time average stock return on anomaly days ${fmtPct(hm.avg_return_pct)}, average gap vs sector ${fmtPct(hm.avg_relative_gap_pct)}.`}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums">
            {members.map((m) => (
              <span key={m.symbol}>
                {shortTicker(m.symbol)}{" "}
                <span className={signClass(m.latest_return_pct)}>{fmtPct(m.latest_return_pct)}</span>
              </span>
            ))}
          </div>
        </div>
      ),
    });
  }

  const ctx = contextCards.filter((c) => c.kind === "market_context").slice(0, 3);
  items.push({
    id: "context",
    headline:
      ctx.length > 0
        ? `Market context: ${ctx[0].item.title}`
        : "Market context: no sector or broad-market articles in the loaded evidence",
    body:
      ctx.length > 0 ? (
        <ul className="space-y-2">
          {ctx.map((c) => (
            <li key={c.key}>
              <div className="font-medium" style={{ color: "var(--text-primary)" }}>
                {c.item.url ? (
                  <a href={c.item.url} target="_blank" rel="noreferrer" className="hover:underline">
                    {c.item.title}
                  </a>
                ) : (
                  c.item.title
                )}
              </div>
              <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                {c.item.source ?? "Unknown source"} · {fmtDateTime(c.item.timestamp)}
                {c.item.is_demo && " · Demo"}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p>The latest anomalies returned no articles classified as sector or market context.</p>
      ),
  });

  return (
    <section style={cardStyle} className="rounded-xl border">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3" style={{ borderColor: "var(--border-hairline)" }}>
        <h2 className="text-sm font-semibold">Market summary</h2>
        <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
          {summary ? `Updated ${fmtDateTime(summary.retrieved_at)}` : "Update time unavailable"}
        </span>
      </header>
      <ul>
        {items.map((it) => {
          const isOpen = open === it.id;
          return (
            <li key={it.id} className="border-b last:border-b-0" style={{ borderColor: "var(--border-hairline)" }}>
              <button
                onClick={() => setOpen(isOpen ? null : it.id)}
                aria-expanded={isOpen}
                className="flex w-full items-start gap-2 px-4 py-3 text-left text-[13px] hover:bg-[color:var(--bg-hover)]"
              >
                {isOpen ? <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
                <span>{it.headline}</span>
              </button>
              {isOpen && (
                <div className="px-4 pb-3.5 pl-9 text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                  {it.body}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
