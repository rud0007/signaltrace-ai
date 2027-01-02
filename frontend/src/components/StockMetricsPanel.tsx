/**
 * ============================================================================
 * StockMetricsPanel — Latest computed metrics for a selected stock
 * ============================================================================
 * Requirements: 4.1, 4.2, 4.3, 4.4, 4.5
 */

import React from "react";
import { useAsync } from "../hooks";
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
  if (v == null) return "text-[color:var(--text-muted)]";
  if (v > 0) return "text-up";
  if (v < 0) return "text-down";
  return "text-[color:var(--text-secondary)]";
}

/** Wrap a "—" string in a tooltip span; pass through any other value unchanged. */
function MaybeNull({ value, color }: { value: string; color?: string }): React.ReactElement {
  if (value === "—") {
    return (
      <span
        title="Insufficient history to compute this metric"
        className="tabular-nums font-mono text-[color:var(--text-muted)]"
      >
        —
      </span>
    );
  }
  return (
    <span className={`tabular-nums font-mono ${color ?? "text-[color:var(--text-primary)]"}`}>{value}</span>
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
      <span className="text-xs uppercase tracking-wide" style={{ color: "var(--text-secondary)" }}>{label}</span>
      <span className="text-xl font-semibold leading-tight">
        <MaybeNull value={value} color={color} />
      </span>
    </div>
  );
}

export function StockMetricsPanel({ symbol }: StockMetricsPanelProps): React.ReactElement {
  const { data: metrics, error, loading, retry: fetchMetrics } = useAsync(
    () => api.getStockMetrics(symbol),
    `metrics-${symbol}`
  );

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
      color: metrics.return_zscore == null ? "text-[color:var(--text-muted)]" : undefined,
    },
    {
      label: "Volume Ratio",
      value: fmtNum(metrics.volume_ratio, "x", 2),
      color: metrics.volume_ratio == null ? "text-[color:var(--text-muted)]" : undefined,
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
        <span className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>Latest Metrics</span>
        <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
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
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
        Calculation window: {metrics.calculation_window} sessions
      </p>
    </div>
  );
}
