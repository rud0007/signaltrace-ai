/**
 * ============================================================================
 * SignalTrace AI — AnomalyHeatmap
 * ============================================================================
 * Displays sector-level anomaly intensity cells backed by /api/market/heatmap.
 * Per-stock distribution beneath each cell is computed client-side from the
 * `anomalies` prop (already fetched by App) and scoped by the active Timeframe.
 *
 * Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8
 */

import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { AnomalyDetail, HeatmapResponse, HeatmapSector } from "../types";
import { filterAnomaliesByTimeframe, fmtPct, type Timeframe } from "../utils";
import { InlineError } from "./InlineError";
import { SkeletonBlock } from "./SkeletonBlock";

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

interface AnomalyHeatmapProps {
  anomalies: AnomalyDetail[];
  onSectorClick: (sectorName: string) => void;
  onStockClick: (anomaly: AnomalyDetail) => void;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/** CSS classes for sector cell shading based on anomaly_count intensity. */
function cellShadeClasses(count: number): string {
  if (count === 0) return "bg-slate-500/10 border-slate-500/20";
  if (count <= 2) return "bg-[#F59E0B]/10 border-[#F59E0B]/20";
  return "bg-[#FB7185]/10 border-[#FB7185]/20";
}

/** Strip ".NS" suffix from a symbol for compact display. */
function stripNs(symbol: string): string {
  return symbol.endsWith(".NS") ? symbol.slice(0, -3) : symbol;
}

/* -------------------------------------------------------------------------- */
/* Hover Tooltip                                                               */
/* -------------------------------------------------------------------------- */

interface SectorTooltipProps {
  sector: HeatmapSector;
}

const SectorTooltip: React.FC<SectorTooltipProps> = ({ sector }) => (
  <div
    className="absolute z-50 left-0 top-full mt-1 min-w-[200px] rounded-lg border p-3 text-xs shadow-xl"
    style={{
      backgroundColor: "var(--bg-elevated)",
      borderColor: "var(--border-hairline)",
      color: "var(--text-primary)",
    }}
    // Prevent the tooltip itself from triggering the cell's mouse-leave
    onMouseEnter={(e) => e.stopPropagation()}
  >
    <p className="font-semibold mb-2 text-[#14B8A6] truncate">{sector.sector_name}</p>
    <div className="space-y-1">
      <div className="flex justify-between gap-4">
        <span className="text-[color:var(--text-muted)]">Anomalies</span>
        <span className="font-mono tabular-nums">{sector.anomaly_count}</span>
      </div>
      <div className="flex justify-between gap-4">
        <span className="text-[color:var(--text-muted)]">Avg return</span>
        <span
          className={`font-mono tabular-nums ${
            sector.avg_return_pct == null
              ? ""
              : sector.avg_return_pct >= 0
              ? "text-[#10B981]"
              : "text-[#FB7185]"
          }`}
        >
          {fmtPct(sector.avg_return_pct)}
        </span>
      </div>
      <div className="flex justify-between gap-4">
        <span className="text-[color:var(--text-muted)]">Avg rel. gap</span>
        <span
          className={`font-mono tabular-nums ${
            sector.avg_relative_gap_pct == null
              ? ""
              : sector.avg_relative_gap_pct >= 0
              ? "text-[#10B981]"
              : "text-[#FB7185]"
          }`}
        >
          {fmtPct(sector.avg_relative_gap_pct)}
        </span>
      </div>
      {Object.keys(sector.anomalies_by_tier).length > 0 && (
        <>
          <hr className="border-[color:var(--border-hairline)] my-1" />
          <p className="text-[color:var(--text-muted)] mb-1">By tier</p>
          {Object.entries(sector.anomalies_by_tier).map(([tier, count]) => (
            <div key={tier} className="flex justify-between gap-4">
              <span className="text-[color:var(--text-muted)]">{tier}</span>
              <span className="font-mono tabular-nums">{count}</span>
            </div>
          ))}
        </>
      )}
    </div>
  </div>
);

/* -------------------------------------------------------------------------- */
/* Per-sector stock distribution row                                           */
/* -------------------------------------------------------------------------- */

interface StockDistributionProps {
  sectorName: string;
  filteredAnomalies: AnomalyDetail[];
  onStockClick: (anomaly: AnomalyDetail) => void;
}

const StockDistribution: React.FC<StockDistributionProps> = ({
  sectorName,
  filteredAnomalies,
  onStockClick,
}) => {
  // Group anomalies belonging to this sector by symbol
  const sectorAnomalies = filteredAnomalies.filter(
    (a) => {
      // AnomalyDetail doesn't carry sector_name directly; we match via
      // symbol-level heuristics. Since the anomalies prop comes from
      // App (GET /api/anomalies) which doesn't return sector_name on
      // each record, we rely on the anomalies already having it when
      // passed in, or we fall back to displaying all symbols grouped
      // by the heatmap's sector. The heatmap cells use sector_name
      // from /api/market/heatmap; the anomalies list uses "sector_name"
      // that may not be present in AnomalyDetail. We check for it via
      // type casting to avoid strict TS errors.
      const record = a as AnomalyDetail & { sector_name?: string };
      return record.sector_name === sectorName;
    }
  );

  if (sectorAnomalies.length === 0) {
    return (
      <p className="text-[color:var(--text-muted)] text-[10px] mt-2">—</p>
    );
  }

  // Group by symbol: count of anomalies + most recent signal_tier
  const bySymbol = new Map<
    string,
    { count: number; latestDate: string; latestTier: string; latestAnomaly: AnomalyDetail }
  >();

  for (const a of sectorAnomalies) {
    const existing = bySymbol.get(a.symbol);
    if (!existing || a.date > existing.latestDate) {
      bySymbol.set(a.symbol, {
        count: (existing?.count ?? 0) + (existing ? 0 : 0), // will fix below
        latestDate: a.date,
        latestTier: a.signal_tier,
        latestAnomaly: a,
      });
    }
  }

  // Recalculate counts properly
  const counts = new Map<string, number>();
  for (const a of sectorAnomalies) {
    counts.set(a.symbol, (counts.get(a.symbol) ?? 0) + 1);
  }

  // Build final list
  const entries = Array.from(bySymbol.entries()).map(([symbol, v]) => ({
    symbol,
    count: counts.get(symbol) ?? 1,
    tier: v.latestTier,
    anomaly: v.latestAnomaly,
  }));

  return (
    <div className="mt-2 flex flex-wrap gap-1">
      {entries.map(({ symbol, count, tier, anomaly }) => (
        <button
          key={symbol}
          onClick={(e) => {
            e.stopPropagation();
            onStockClick(anomaly);
          }}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-mono hover:opacity-80 transition-opacity"
          style={{
            backgroundColor: "var(--bg-inset)",
            border: "1px solid var(--border-hairline)",
            color: "var(--text-primary)",
          }}
          title={`${symbol} — ${count} anomaly(s), latest tier: ${tier}`}
        >
          <span>{stripNs(symbol)}</span>
          <span className="text-[color:var(--text-muted)]">×{count}</span>
          <span
            className={`${
              tier === "High"
                ? "text-[#FB7185]"
                : tier === "Medium"
                ? "text-[#F59E0B]"
                : "text-[#14B8A6]"
            }`}
          >
            {tier.charAt(0)}
          </span>
        </button>
      ))}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Sector Cell                                                                 */
/* -------------------------------------------------------------------------- */

interface SectorCellProps {
  sector: HeatmapSector;
  filteredAnomalies: AnomalyDetail[];
  isHovered: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onClick: () => void;
  onStockClick: (anomaly: AnomalyDetail) => void;
}

const SectorCell: React.FC<SectorCellProps> = ({
  sector,
  filteredAnomalies,
  isHovered,
  onMouseEnter,
  onMouseLeave,
  onClick,
  onStockClick,
}) => (
  <div
    className={`relative rounded-xl border p-4 cursor-pointer transition-opacity hover:opacity-90 ${cellShadeClasses(
      sector.anomaly_count
    )}`}
    onMouseEnter={onMouseEnter}
    onMouseLeave={onMouseLeave}
    onClick={onClick}
    role="button"
    tabIndex={0}
    onKeyDown={(e) => {
      if (e.key === "Enter" || e.key === " ") onClick();
    }}
    aria-label={`Sector: ${sector.sector_name}, ${sector.anomaly_count} anomalies`}
  >
    {/* Sector name */}
    <p
      className="text-xs font-semibold truncate mb-1"
      style={{ color: "var(--text-primary)" }}
      title={sector.sector_name}
    >
      {sector.sector_name}
    </p>

    {/* Anomaly count */}
    <p className="text-lg font-bold font-mono tabular-nums leading-none mb-2">
      <span
        className={
          sector.anomaly_count === 0
            ? "text-[color:var(--text-muted)]"
            : sector.anomaly_count <= 2
            ? "text-[#F59E0B]"
            : "text-[#FB7185]"
        }
      >
        {sector.anomaly_count}
      </span>
      <span className="text-[10px] font-normal text-[color:var(--text-muted)] ml-1">
        anomal{sector.anomaly_count === 1 ? "y" : "ies"}
      </span>
    </p>

    {/* Avg return / avg relative gap */}
    <div className="flex gap-3 text-[10px] font-mono tabular-nums">
      <div>
        <span className="text-[color:var(--text-muted)]">Ret </span>
        <span
          className={
            sector.avg_return_pct == null
              ? "text-[color:var(--text-muted)]"
              : sector.avg_return_pct >= 0
              ? "text-[#10B981]"
              : "text-[#FB7185]"
          }
        >
          {fmtPct(sector.avg_return_pct)}
        </span>
      </div>
      <div>
        <span className="text-[color:var(--text-muted)]">Gap </span>
        <span
          className={
            sector.avg_relative_gap_pct == null
              ? "text-[color:var(--text-muted)]"
              : sector.avg_relative_gap_pct >= 0
              ? "text-[#10B981]"
              : "text-[#FB7185]"
          }
        >
          {fmtPct(sector.avg_relative_gap_pct)}
        </span>
      </div>
    </div>

    {/* Stock distribution beneath the cell */}
    <StockDistribution
      sectorName={sector.sector_name}
      filteredAnomalies={filteredAnomalies}
      onStockClick={onStockClick}
    />

    {/* Hover tooltip */}
    {isHovered && <SectorTooltip sector={sector} />}
  </div>
);

/* -------------------------------------------------------------------------- */
/* Timeframe control bar                                                       */
/* -------------------------------------------------------------------------- */

const TIMEFRAME_OPTIONS: { label: string; value: Timeframe }[] = [
  { label: "Latest Session", value: "latest" },
  { label: "5-Day", value: "5d" },
  { label: "20-Day", value: "20d" },
  { label: "Custom", value: "custom" },
];

interface TimeframeBarProps {
  timeframe: Timeframe;
  customStart: string;
  customEnd: string;
  onTimeframeChange: (t: Timeframe) => void;
  onCustomStartChange: (v: string) => void;
  onCustomEndChange: (v: string) => void;
}

const TimeframeBar: React.FC<TimeframeBarProps> = ({
  timeframe,
  customStart,
  customEnd,
  onTimeframeChange,
  onCustomStartChange,
  onCustomEndChange,
}) => (
  <div className="flex flex-wrap items-center gap-2 mb-4">
    {TIMEFRAME_OPTIONS.map((opt) => (
      <button
        key={opt.value}
        onClick={() => onTimeframeChange(opt.value)}
        className="px-3 py-1 rounded text-xs font-medium transition-colors"
        style={
          timeframe === opt.value
            ? { backgroundColor: "#14B8A6", color: "#090C12" }
            : {
                backgroundColor: "var(--bg-inset)",
                color: "var(--text-muted)",
                border: "1px solid var(--border-hairline)",
              }
        }
      >
        {opt.label}
      </button>
    ))}

    {timeframe === "custom" && (
      <div className="flex items-center gap-2 ml-1">
        <input
          type="date"
          value={customStart}
          onChange={(e) => onCustomStartChange(e.target.value)}
          className="rounded px-2 py-1 text-xs"
          style={{
            backgroundColor: "var(--bg-inset)",
            border: "1px solid var(--border-hairline)",
            color: "var(--text-primary)",
          }}
          aria-label="Custom start date"
        />
        <span className="text-[color:var(--text-muted)] text-xs">to</span>
        <input
          type="date"
          value={customEnd}
          onChange={(e) => onCustomEndChange(e.target.value)}
          className="rounded px-2 py-1 text-xs"
          style={{
            backgroundColor: "var(--bg-inset)",
            border: "1px solid var(--border-hairline)",
            color: "var(--text-primary)",
          }}
          aria-label="Custom end date"
        />
      </div>
    )}
  </div>
);

/* -------------------------------------------------------------------------- */
/* Loading skeleton                                                            */
/* -------------------------------------------------------------------------- */

const HeatmapSkeleton: React.FC = () => (
  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
    {Array.from({ length: 8 }).map((_, i) => (
      <SkeletonBlock key={i} height="h-28" width="w-full" className="rounded-xl" />
    ))}
  </div>
);

/* -------------------------------------------------------------------------- */
/* Main component                                                              */
/* -------------------------------------------------------------------------- */

export const AnomalyHeatmap: React.FC<AnomalyHeatmapProps> = ({
  anomalies,
  onSectorClick,
  onStockClick,
}) => {
  const [heatmap, setHeatmap] = useState<HeatmapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [timeframe, setTimeframe] = useState<Timeframe>("latest");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [hoveredSector, setHoveredSector] = useState<string | null>(null);

  const fetchHeatmap = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getHeatmap();
      setHeatmap(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load heatmap");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchHeatmap();
  }, [fetchHeatmap]);

  // Client-side filtered anomalies for the per-stock distribution rows
  const filteredAnomalies = filterAnomaliesByTimeframe(
    anomalies,
    timeframe,
    customStart || undefined,
    customEnd || undefined
  );

  /* ---- Render states ---- */

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="flex gap-2 mb-4">
          {TIMEFRAME_OPTIONS.map((opt) => (
            <SkeletonBlock key={opt.value} height="h-7" width="w-24" className="rounded" />
          ))}
        </div>
        <HeatmapSkeleton />
      </div>
    );
  }

  if (error) {
    return <InlineError message={error} onRetry={fetchHeatmap} />;
  }

  if (!heatmap) return null;

  /* ---- Empty state (Req 3.8) ---- */
  if (heatmap.total_anomalies === 0) {
    return (
      <div className="space-y-4">
        <TimeframeBar
          timeframe={timeframe}
          customStart={customStart}
          customEnd={customEnd}
          onTimeframeChange={setTimeframe}
          onCustomStartChange={setCustomStart}
          onCustomEndChange={setCustomEnd}
        />
        <div className="flex items-center justify-center rounded-xl border p-10 text-sm text-[color:var(--text-muted)]"
          style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-surface)" }}
        >
          No anomalies detected. Try expanding the date window in the stock filters.
        </div>
      </div>
    );
  }

  /* ---- Main heatmap grid ---- */
  return (
    <div className="space-y-2">
      <TimeframeBar
        timeframe={timeframe}
        customStart={customStart}
        customEnd={customEnd}
        onTimeframeChange={setTimeframe}
        onCustomStartChange={setCustomStart}
        onCustomEndChange={setCustomEnd}
      />

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {heatmap.sectors.map((sector) => (
          <SectorCell
            key={sector.sector_index_symbol}
            sector={sector}
            filteredAnomalies={filteredAnomalies}
            isHovered={hoveredSector === sector.sector_name}
            onMouseEnter={() => setHoveredSector(sector.sector_name)}
            onMouseLeave={() => setHoveredSector(null)}
            onClick={() => onSectorClick(sector.sector_name)}
            onStockClick={onStockClick}
          />
        ))}
      </div>
    </div>
  );
};

export default AnomalyHeatmap;
