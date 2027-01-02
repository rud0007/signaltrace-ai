/**
 * Sector-grouped treemap heatmap.
 *  - Tiles are the tracked stocks, grouped by sector (symbol -> sector_name comes
 *    from /api/stocks, so tiles always populate).
 *  - Tile colour: latest session % return, -3% red to +3% green, gray when null.
 *  - Tile size: 1 + the stock's anomaly count (market cap is not available).
 *  - Sector header stats come from /api/market/heatmap and are all-time, not
 *    tied to a timeframe.
 */

import { Maximize2, Minimize2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { AnomalyDetail, HeatmapResponse, StockSummary } from "../types";
import { fmtNum, fmtPct, returnTileColor, shortTicker } from "../utils";
import { InlineError } from "./InlineError";
import { SkeletonBlock } from "./SkeletonBlock";

interface Props {
  stocks: StockSummary[];
  anomalies: AnomalyDetail[];
  heatmap: HeatmapResponse | undefined;
  loading: boolean;
  error?: string;
  onRetry: () => void;
  onSelectStock: (symbol: string) => void;
  onInspectAnomaly: (a: AnomalyDetail) => void;
  defaultExpanded?: boolean;
}

export function AnomalyHeatmap({
  stocks,
  anomalies,
  heatmap,
  loading,
  error,
  onRetry,
  onSelectStock,
  onInspectAnomaly,
  defaultExpanded = false,
}: Props) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const groups = useMemo(() => {
    const countBySymbol = new Map<string, number>();
    const latestBySymbol = new Map<string, AnomalyDetail>();
    for (const a of anomalies) {
      countBySymbol.set(a.symbol, (countBySymbol.get(a.symbol) ?? 0) + 1);
      const cur = latestBySymbol.get(a.symbol);
      if (!cur || a.date > cur.date) latestBySymbol.set(a.symbol, a);
    }
    const bySector = new Map<string, StockSummary[]>();
    for (const s of stocks) {
      bySector.set(s.sector_name, [...(bySector.get(s.sector_name) ?? []), s]);
    }
    return Array.from(bySector.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([sector, members]) => {
        const tiles = members.map((s) => ({
          stock: s,
          weight: 1 + (countBySymbol.get(s.symbol) ?? 0),
          anomalyCount: countBySymbol.get(s.symbol) ?? 0,
          latest: latestBySymbol.get(s.symbol) ?? null,
        }));
        return {
          sector,
          tiles,
          weight: tiles.reduce((sum, t) => sum + t.weight, 0),
          stats: heatmap?.sectors.find((h) => h.sector_name === sector),
        };
      });
  }, [stocks, anomalies, heatmap]);

  if (loading && !heatmap) {
    return <SkeletonBlock height="h-64" width="w-full" className="rounded-xl" />;
  }

  const tileHeight = expanded ? 132 : 72;

  return (
    <section
      style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" }}
      className="rounded-xl border p-4"
    >
      <header className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Sector heatmap</h2>
          <p className="mt-0.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
            Tile colour: latest session return. Tile size: 1 + anomaly count. Sector stats: all-time
            (no timeframe on /api/market/heatmap).
          </p>
        </div>
        <button
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs hover:bg-[color:var(--bg-hover)]"
          style={{ borderColor: "var(--border-hairline)", color: "var(--text-secondary)" }}
        >
          {expanded ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
          {expanded ? "Collapse" : "Expand"}
        </button>
      </header>

      {error && (
        <div className="mb-3">
          <InlineError message={`Sector stats unavailable: ${error}`} onRetry={onRetry} />
        </div>
      )}

      {groups.length === 0 ? (
        <p className="py-8 text-center text-xs" style={{ color: "var(--text-muted)" }}>
          No tracked stocks loaded.
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {groups.map((g) => (
            <div
              key={g.sector}
              style={{ flexGrow: g.weight, flexBasis: `${Math.max(g.tiles.length * 110, 220)}px` }}
              className="min-w-[200px]"
            >
              <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-[11px]">
                <span className="font-semibold" style={{ color: "var(--text-primary)" }}>
                  {g.sector}
                </span>
                <span className="font-mono tabular-nums" style={{ color: "var(--text-muted)" }}>
                  {g.stats
                    ? `${g.stats.anomaly_count} anomalies · ret ${fmtPct(g.stats.avg_return_pct)} · gap ${fmtPct(g.stats.avg_relative_gap_pct)}`
                    : "stats unavailable"}
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {g.tiles.map((t) => (
                  <button
                    key={t.stock.symbol}
                    onClick={() => (t.latest ? onInspectAnomaly(t.latest) : onSelectStock(t.stock.symbol))}
                    style={{
                      flexGrow: t.weight,
                      flexBasis: "96px",
                      minHeight: tileHeight,
                      backgroundColor: returnTileColor(t.stock.latest_return_pct),
                    }}
                    className="relative flex flex-col justify-between rounded-md border border-transparent p-2 text-left transition hover:border-[color:var(--border-strong)]"
                    title={`${t.stock.company_name}: ${
                      t.stock.latest_return_pct == null ? "return unavailable" : fmtPct(t.stock.latest_return_pct)
                    }${t.anomalyCount ? `, ${t.anomalyCount} anomalies` : ""}`}
                  >
                    <span className="text-xs font-semibold" style={{ color: "var(--text-primary)" }}>
                      {shortTicker(t.stock.symbol)}
                    </span>
                    <span className="font-mono text-sm font-semibold tabular-nums" style={{ color: "var(--text-primary)" }}>
                      {fmtPct(t.stock.latest_return_pct)}
                    </span>
                    {expanded && (
                      <span className="mt-1 space-y-0.5 text-[10px]" style={{ color: "var(--text-secondary)" }}>
                        <span className="block truncate">{t.stock.company_name}</span>
                        <span className="block font-mono">
                          Z {fmtNum(t.stock.latest_z_score)} · Vol {fmtNum(t.stock.latest_volume_ratio, "x")}
                        </span>
                        <span className="block">
                          {t.anomalyCount} anomal{t.anomalyCount === 1 ? "y" : "ies"}
                        </span>
                      </span>
                    )}
                    {t.anomalyCount > 0 && (
                      <span className="absolute right-1.5 top-1.5 rounded bg-black/30 px-1 font-mono text-[9px]" style={{ color: "var(--text-primary)" }}>
                        ×{t.anomalyCount}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <footer className="mt-3 flex flex-wrap items-center gap-3 text-[10px]" style={{ color: "var(--text-muted)" }}>
        <span>-3%</span>
        <span
          className="h-2 w-28 rounded"
          style={{ background: "linear-gradient(90deg, rgba(229,99,92,.8), rgba(255,255,255,.08), rgba(52,182,127,.8))" }}
        />
        <span>+3%</span>
        <span className="ml-2 inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: "var(--tile-null)" }} />
          no return data
        </span>
      </footer>
    </section>
  );
}
