/**
 * Provenance badges and the Market Pulse metric strip (Nifty 50, sector
 * benchmarks, anomaly counts). Every number comes from the backend.
 */

import type { EnrichedAnomaly, MarketSummary, SectorBenchmark } from "../types";
import { fmtDate, fmtPct, signClass, TIER_ORDER, tierClass } from "../utils";
import { InlineError } from "./InlineError";
import { SkeletonBlock } from "./SkeletonBlock";
import { Sparkline } from "./Sparkline";

// ---------------------------------------------------------------------------
// ProvenanceBadge
// ---------------------------------------------------------------------------

interface ProvenanceBadgeProps {
  /** Backend data_mode value: live | cached | offline | demo | mixed | none | live_llm | deterministic_fallback */
  mode: string;
  /** Optional muted prefix, e.g. "Prices". */
  label?: string;
}

const BADGE_BASE = "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium font-mono border";

const BADGE_STYLES: Record<string, string> = {
  live: "bg-[#34b67f]/10 text-[#34b67f] border-[#34b67f]/30",
  live_llm: "bg-[#34b67f]/10 text-[#34b67f] border-[#34b67f]/30",
  cached: "bg-[#e0a23a]/10 text-[#e0a23a] border-[#e0a23a]/30",
  offline: "bg-[#e0a23a]/10 text-[#e0a23a] border-[#e0a23a]/30",
  mixed: "bg-[#e0a23a]/10 text-[#e0a23a] border-[#e0a23a]/30",
  demo: "bg-slate-500/10 text-slate-400 border-slate-500/30",
  deterministic_fallback: "bg-slate-500/10 text-slate-400 border-slate-500/30",
  none: "bg-slate-500/10 text-slate-500 border-slate-500/20",
};

const BADGE_LABELS: Record<string, string> = {
  live: "Live",
  live_llm: "Live LLM",
  cached: "Cached",
  offline: "Offline",
  mixed: "Mixed",
  demo: "Demo",
  deterministic_fallback: "Template",
  none: "None",
};

export function ProvenanceBadge({ mode, label }: ProvenanceBadgeProps) {
  const style = BADGE_STYLES[mode] ?? "bg-slate-500/10 text-slate-400 border-slate-500/30";
  return (
    <span className="inline-flex items-center gap-1.5">
      {label && (
        <span className="text-[10px] font-mono" style={{ color: "var(--text-muted)" }}>
          {label} ·
        </span>
      )}
      <span className={`${BADGE_BASE} ${style}`}>{BADGE_LABELS[mode] ?? mode}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Market Pulse strip
// ---------------------------------------------------------------------------

interface MarketPulseProps {
  summary: MarketSummary | undefined;
  summaryError?: string;
  summaryLoading: boolean;
  onRetrySummary: () => void;
  sectors: SectorBenchmark[];
  sectorSparks: Record<string, number[]> | undefined;
  anomalies: EnrichedAnomaly[];
}

const cardStyle = { backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" };

function MetricCard({ children }: { children: React.ReactNode }) {
  return (
    <div style={cardStyle} className="min-w-[184px] flex-1 rounded-xl border p-3.5">
      {children}
    </div>
  );
}

/** Daily Nifty 50 session moves carried on anomaly rows (first non-null per date). */
function niftySeries(anomalies: EnrichedAnomaly[]): { date: string; value: number }[] {
  const byDate = new Map<string, number>();
  for (const a of anomalies) {
    if (a.market_return_pct != null && !byDate.has(a.date)) byDate.set(a.date, a.market_return_pct);
  }
  return Array.from(byDate.entries())
    .map(([date, value]) => ({ date, value }))
    .sort((x, y) => x.date.localeCompare(y.date));
}

export function MarketPulseStrip({
  summary,
  summaryError,
  summaryLoading,
  onRetrySummary,
  sectors,
  sectorSparks,
  anomalies,
}: MarketPulseProps) {
  const nifty = niftySeries(anomalies);
  const niftyLast = nifty.length ? nifty[nifty.length - 1] : null;

  return (
    <div className="space-y-2">
      <div className="flex gap-3 overflow-x-auto pb-1 scroll-thin">
        <MetricCard>
          <div className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
            Nifty 50 <span style={{ color: "var(--text-muted)" }}>(^NSEI)</span>
          </div>
          <div className={`mt-1 font-mono text-lg font-semibold tabular-nums ${signClass(niftyLast?.value)}`}>
            {niftyLast ? fmtPct(niftyLast.value) : "Unavailable"}
          </div>
          <div className="mt-1 flex items-end justify-between gap-2">
            <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
              {niftyLast ? `Session move ${fmtDate(niftyLast.date)}, anomaly days only` : "No Nifty data on loaded anomalies"}
            </span>
            <Sparkline values={nifty.map((n) => n.value)} width={64} />
          </div>
        </MetricCard>

        {sectors.map((sec) => (
          <MetricCard key={sec.sector_index_symbol}>
            <div className="truncate text-[11px]" style={{ color: "var(--text-secondary)" }} title={sec.sector_name}>
              {sec.sector_name}
            </div>
            <div className={`mt-1 font-mono text-lg font-semibold tabular-nums ${signClass(sec.sector_return_pct)}`}>
              {sec.sector_return_pct == null ? "Unavailable" : fmtPct(sec.sector_return_pct)}
            </div>
            <div className="mt-1 flex items-end justify-between gap-2">
              <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
                {sec.market_date ? `Index, ${fmtDate(sec.market_date)}` : "No index data"}
              </span>
              <Sparkline values={sectorSparks?.[sec.sector_name] ?? []} width={64} />
            </div>
          </MetricCard>
        ))}

        <MetricCard>
          <div className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
            Anomalies
          </div>
          {summaryLoading ? (
            <SkeletonBlock height="h-6" width="w-16" className="mt-2" />
          ) : summary ? (
            <>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums">
                {summary.total_anomalies}
                <span className="ml-2 text-[11px] font-normal" style={{ color: "var(--text-muted)" }}>
                  {summary.latest_day_anomalies} on latest session
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {[...TIER_ORDER, ...Object.keys(summary.anomalies_by_tier).filter((t) => !TIER_ORDER.includes(t))]
                  .filter((t) => summary.anomalies_by_tier[t] != null)
                  .map((tier) => (
                    <span
                      key={tier}
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${tierClass(tier)}`}
                    >
                      {tier} {summary.anomalies_by_tier[tier]}
                    </span>
                  ))}
              </div>
            </>
          ) : (
            <div className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
              Unavailable
            </div>
          )}
        </MetricCard>
      </div>

      {summaryError && <InlineError message={`Market summary: ${summaryError}`} onRetry={onRetrySummary} />}
      {sectors.length === 0 && !summaryLoading && (
        <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
          Sector benchmarks unavailable.
        </p>
      )}
    </div>
  );
}
