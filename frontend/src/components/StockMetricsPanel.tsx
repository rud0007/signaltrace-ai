/**
 * ============================================================================
 * StockMetricsPanel — Latest computed metrics for a selected stock
 * ============================================================================
 * Requirements: 4.1, 4.2, 4.3, 4.4, 4.5
 */

import React, { useCallback, useEffect, useState } from "react";
import type { StockMetrics } from "../types";
import { api } from "../api";
import { fmtNum, fmtPct } from "../utils";
import { InlineError } from "./InlineError";
import { SkeletonBlock } from "./SkeletonBlock";

interface StockMetricsPanelProps {
  symbol: string;
}

/** Format an ISO date string as "DD Mon YYYY", e.g. "16 Dec 2026". */
function formatMarketDate(isoDate: string | null): string {
  if (!isoDate) return "—";
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Colour class for a return / relative return / sector return value. */
function returnColor(v: number | null | undefined): string {
  if (v == null) return "text-slate-400";
  if (v > 0) return "text-[#10B981]";
  if (v < 0) return "text-[#FB7185]";
  return "text-slate-400";
}

/** Wrap a "—" string in a tooltip span; pass through any other value unchanged. */
function MaybeNull({ value, color }: { value: string; color?: string }): React.ReactElement {
  if (value === "—") {
    return (
      <span
        title="Insufficient history to compute this metric"
        className="text-slate-400 tabular-nums font-mono"
      >
        —
      </span>
    );
  }
  return (
    <span className={`tabular-nums font-mono ${color ?? ""}`}>{value}</span>
  );
}

interface KpiCardProps {
  label: string;
  value: string;
  color?: string;
}

function KpiCard({ label, value, color }: KpiCardProps): React.ReactElement {
  return (
    <div
      className="flex flex-col gap-1 rounded-xl border p-4"
      style={{
        backgroundColor: "var(--bg-elevated)",
        borderColor: "var(--border-hairline)",
      }}
    >
      <span className="text-xs text-slate-500 uppercase tracking-wide">{label}</span>
      <span className="text-xl font-semibold leading-tight">
        <MaybeNull value={value} color={color} />
      </span>
    </div>
  );
}

export function StockMetricsPanel({ symbol }: StockMetricsPanelProps): React.ReactElement {
  const [metrics, setMetrics] = useState<StockMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchMetrics = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .getStockMetrics(symbol)
      .then((data) => {
        setMetrics(data);
        setLoading(false);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Failed to load metrics");
        setLoading(false);
      });
  }, [symbol]);

  // Re-fetch whenever symbol changes; reset state on each new symbol
  useEffect(() => {
    setMetrics(null);
    setLoading(true);
    setError(null);
    fetchMetrics();
  }, [fetchMetrics]);

  const cardStyle: React.CSSProperties = {
    backgroundColor: "var(--bg-surface)",
    borderColor: "var(--border-hairline)",
  };

  // ── Loading state ──────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div
        className="rounded-xl border p-5 flex flex-col gap-3"
        style={cardStyle}
      >
        {/* Heading skeleton */}
        <SkeletonBlock height="h-4" width="w-32" />
        {/* 5 metric skeletons in a row */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} height="h-14" className="rounded-xl" />
          ))}
        </div>
        {/* Footnote skeleton */}
        <SkeletonBlock height="h-3" width="w-48" />
      </div>
    );
  }

  // ── Error state ────────────────────────────────────────────────────────────
  if (error) {
    return (
      <div
        className="rounded-xl border p-5"
        style={cardStyle}
      >
        <InlineError message={error} onRetry={fetchMetrics} />
      </div>
    );
  }

  // ── Loaded state ───────────────────────────────────────────────────────────
  if (!metrics) return <></>;

  const kpis: KpiCardProps[] = [
    {
      label: "Return",
      value: fmtPct(metrics.return_pct),
      color: returnColor(metrics.return_pct),
    },
    {
      label: "Z-score",
      value: fmtNum(metrics.return_zscore, "", 2),
      color: metrics.return_zscore == null ? "text-slate-400" : undefined,
    },
    {
      label: "Volume Ratio",
      value: fmtNum(metrics.volume_ratio, "x", 2),
      color: metrics.volume_ratio == null ? "text-slate-400" : undefined,
    },
    {
      label: "Sector Return",
      value: fmtPct(metrics.sector_return_pct),
      color: returnColor(metrics.sector_return_pct),
    },
    {
      label: "vs Sector",
      value: fmtPct(metrics.relative_return_pct),
      color: returnColor(metrics.relative_return_pct),
    },
  ];

  return (
    <div
      className="rounded-xl border p-5 flex flex-col gap-3"
      style={cardStyle}
    >
      {/* Heading row */}
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-slate-200">Latest Metrics</span>
        <span className="text-xs text-slate-500">
          as of {formatMarketDate(metrics.market_date)}
        </span>
      </div>

      {/* KPI grid — 2 cols on mobile, 5 on wide screens */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {kpis.map((kpi) => (
          <KpiCard key={kpi.label} {...kpi} />
        ))}
      </div>

      {/* Footnote */}
      <p className="text-xs text-slate-500">
        Calculation window: {metrics.calculation_window} sessions
      </p>
    </div>
  );
}
