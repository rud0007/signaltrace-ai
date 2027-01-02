/**
 * ============================================================================
 * SignalTrace AI — MarketPulseStrip and ProvenanceBadge
 * ============================================================================
 * Task 2.1: ProvenanceBadge sub-component (exported for reuse across panels).
 * Task 3.1: MarketPulseStrip — fetches /api/market/summary and renders the
 *            top-of-Overview pulse strip with market date, anomaly counts,
 *            tier pills, provenance badges, and a stale-data warning.
 */

import { useEffect, useState } from "react";
import { api } from "../api";
import type { MarketSummary } from "../types";
import { InlineError } from "./InlineError";
import { SkeletonBlock } from "./SkeletonBlock";

// ---------------------------------------------------------------------------
// ProvenanceBadge
// ---------------------------------------------------------------------------

interface ProvenanceBadgeProps {
  /** Data provenance label returned by the backend: "live" | "cached" | "demo" | "mixed" | any */
  mode: string;
  /** Optional prefix rendered as muted text before the badge (e.g. "Prices", "News", "AI") */
  label?: string;
}

const BADGE_BASE =
  "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium font-mono";

const BADGE_STYLES: Record<string, string> = {
  live: "bg-[#10B981]/10 text-[#10B981] border border-[#10B981]/30",
  cached: "bg-[#F59E0B]/10 text-[#F59E0B] border border-[#F59E0B]/30",
  mixed: "bg-[#F59E0B]/10 text-[#F59E0B] border border-[#F59E0B]/30",
  demo: "bg-slate-500/10 text-slate-400 border border-slate-500/30",
};

const BADGE_LABELS: Record<string, string> = {
  live: "Live",
  cached: "Cached",
  mixed: "Mixed",
  demo: "Demo",
};

export function ProvenanceBadge({ mode, label }: ProvenanceBadgeProps) {
  const styleClass =
    BADGE_STYLES[mode] ?? "bg-slate-500/10 text-slate-400 border border-slate-500/30";
  const badgeText = BADGE_LABELS[mode] ?? mode;

  return (
    <span className="inline-flex items-center gap-1.5">
      {label && (
        <span className="text-[10px] font-mono" style={{ color: "var(--text-muted)" }}>
          {label} ·
        </span>
      )}
      <span className={`${BADGE_BASE} ${styleClass}`}>{badgeText}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Format an ISO date string (YYYY-MM-DD) as "DD Mon YYYY", e.g. "16 Dec 2026". */
function fmtMarketDate(isoDate: string | null): string {
  if (!isoDate) return "—";
  const d = new Date(`${isoDate}T00:00:00`);
  if (isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/** Tier name → pill colour classes */
function tierPillClass(tier: string): string {
  const t = tier.toLowerCase();
  if (t === "high") return "bg-[#FB7185]/10 text-[#FB7185] border border-[#FB7185]/30";
  if (t === "medium") return "bg-[#F59E0B]/10 text-[#F59E0B] border border-[#F59E0B]/30";
  return "bg-slate-500/10 text-slate-400 border border-slate-500/30";
}

// ---------------------------------------------------------------------------
// MarketPulseStrip
// ---------------------------------------------------------------------------

const STRIP_CONTAINER =
  "w-full px-6 py-3 flex flex-wrap items-center gap-x-6 gap-y-2 border-b text-xs";

export function MarketPulseStrip() {
  const [summary, setSummary] = useState<MarketSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchSummary = () => {
    setLoading(true);
    setError(null);
    api
      .getMarketSummary()
      .then((data) => {
        setSummary(data);
        setLoading(false);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Failed to load market summary");
        setLoading(false);
      });
  };

  useEffect(() => {
    fetchSummary();
  }, []);

  // ── Loading state ──────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div
        className={STRIP_CONTAINER}
        style={{
          background: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
        }}
      >
        <SkeletonBlock height="h-5" width="w-36" />
        <SkeletonBlock height="h-5" width="w-24" />
        <SkeletonBlock height="h-5" width="w-48" />
      </div>
    );
  }

  // ── Error state ────────────────────────────────────────────────────────────
  if (error) {
    return (
      <div
        className={STRIP_CONTAINER}
        style={{
          background: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
        }}
      >
        <div className="w-full">
          <InlineError message={error} onRetry={fetchSummary} />
        </div>
      </div>
    );
  }

  if (!summary) return null;

  const { data_freshness, data_mode, anomalies_by_tier } = summary;
  const isStale = data_freshness?.is_stale === true;
  const ageDays = data_freshness?.age_days ?? null;

  // ── Loaded state ───────────────────────────────────────────────────────────
  return (
    <div
      className={STRIP_CONTAINER}
      style={{
        background: "var(--bg-surface)",
        borderColor: "var(--border-hairline)",
      }}
    >
      {/* Market date */}
      <span className="inline-flex items-center gap-1.5">
        <span style={{ color: "var(--text-muted)" }}>Market data</span>
        <span className="font-mono tabular-nums" style={{ color: "var(--text-primary)" }}>
          {fmtMarketDate(summary.market_date)}
        </span>
      </span>

      {/* Divider */}
      <span style={{ color: "var(--border-hairline)" }}>|</span>

      {/* Tracked stocks */}
      <span className="inline-flex items-center gap-1.5">
        <span className="font-mono tabular-nums font-semibold" style={{ color: "var(--text-primary)" }}>
          {summary.tracked_stocks}
        </span>
        <span style={{ color: "var(--text-muted)" }}>stocks tracked</span>
      </span>

      {/* Total anomalies */}
      <span className="inline-flex items-center gap-1.5">
        <span className="font-mono tabular-nums font-semibold" style={{ color: "var(--text-primary)" }}>
          {summary.total_anomalies}
        </span>
        <span style={{ color: "var(--text-muted)" }}>anomalies detected</span>
      </span>

      {/* Latest-day anomalies */}
      <span className="inline-flex items-center gap-1.5">
        <span className="font-mono tabular-nums font-semibold" style={{ color: "var(--text-primary)" }}>
          {summary.latest_day_anomalies}
        </span>
        <span style={{ color: "var(--text-muted)" }}>today</span>
      </span>

      {/* Tier pills */}
      {Object.entries(anomalies_by_tier).map(([tier, count]) => (
        <span
          key={tier}
          className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium font-mono border ${tierPillClass(tier)}`}
        >
          {tier}&nbsp;{count}
        </span>
      ))}

      {/* Stale warning */}
      {isStale && (
        <span className="inline-flex items-center gap-1 text-[#F59E0B]">
          <span>⚠</span>
          <span>
            Price data may be stale{ageDays !== null ? ` (${ageDays}d old)` : ""}
          </span>
        </span>
      )}

      {/* Provenance badges */}
      <span className="inline-flex items-center gap-3 ml-auto">
        <ProvenanceBadge label="Prices" mode={data_mode.prices} />
        <ProvenanceBadge label="News" mode={data_mode.news} />
        <ProvenanceBadge label="AI" mode={data_mode.ai} />
      </span>
    </div>
  );
}
