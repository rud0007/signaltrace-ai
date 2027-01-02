/**
 * ============================================================================
 * SignalTrace AI — EvidenceTimeline
 * ============================================================================
 * Extracted and upgraded from ForensicViews.tsx (task 3.6).
 *
 * Renders two visually separated citation sections:
 *   • Direct Company News  — items from `events` where event_type === 'news'
 *   • Quantitative fact    — items from `events` where event_type === 'quantitative_fact'
 *   • General Market News  — all items from `marketContext`
 *
 * Requirements: 5.7, 5.8, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8
 */

import { ExternalLink } from "lucide-react";
import type { EvidenceItem } from "../types";
import { InlineError } from "./InlineError";
import { fmtDateTime } from "../utils";
import { ProvenanceBadge } from "./MarketPulseStrip";
import { SkeletonBlock } from "./SkeletonBlock";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface EvidenceTimelineProps {
  /** Direct company news + quantitative fact items */
  events: EvidenceItem[];
  /** Sector / broad-market news items */
  marketContext: EvidenceItem[];
  /** Per-source provenance map, e.g. { prices: "live", news: "demo", ai: "demo" } */
  dataMode?: Record<string, string> | null;
  /** ISO-8601 replay cutoff; when set, a banner states the evidence window */
  cutoffTimestamp?: string | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const cardStyle: React.CSSProperties = {
  backgroundColor: "var(--bg-surface)",
  borderColor: "var(--border-hairline)",
};

/** Colour class for sentiment chip. */
function sentimentClass(sentiment: string | null | undefined): string {
  if (sentiment === "Positive") return "text-[#10B981]";
  if (sentiment === "Negative") return "text-[#FB7185]";
  return "text-slate-400";
}

// ---------------------------------------------------------------------------
// Sub-component: a single evidence item row
// ---------------------------------------------------------------------------

function EvidenceRow({ ev }: { ev: EvidenceItem }) {
  const isDemo = Boolean(ev.is_demo) || Boolean(ev.url && ev.url.includes("example.com"));
  const isFact = ev.event_type === "quantitative_fact";

  return (
    <div style={{ borderColor: "var(--border-hairline)" }} className="space-y-1.5 border-b p-4 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        {isFact ? (
          <span className="font-medium text-amber-500">Market fact</span>
        ) : (
          <span style={{ color: "var(--text-secondary)" }} className="font-medium">
            {ev.source || "Unknown source"}
          </span>
        )}
        {ev.relevance && (
          <span
            className={`rounded border px-1.5 py-0.5 text-[10px] ${
              ev.relevance === "direct"
                ? "border-[#20b8cd]/40 text-[#20b8cd]"
                : "border-[#5b9bd5]/40 text-[#5b9bd5]"
            }`}
          >
            {ev.relevance === "direct" ? "Company" : "Market context"}
          </span>
        )}
        {ev.sentiment && <span className={`font-medium ${sentimentClass(ev.sentiment)}`}>{ev.sentiment}</span>}
        {isDemo && (
          <span
            style={{ borderColor: "var(--border-hairline)", color: "var(--text-secondary)" }}
            className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
          >
            Demo
          </span>
        )}
      </div>

      <div className="text-sm font-semibold">{ev.title}</div>

      <div style={{ color: "var(--text-muted)" }} className="font-mono text-[11px]">
        {isFact ? "Market close" : "Published"} {fmtDateTime(ev.timestamp)}
      </div>

      {ev.details && (
        <p style={{ color: "var(--text-secondary)" }} className="text-xs leading-relaxed">
          {ev.details}
        </p>
      )}

      {ev.url && (
        <a
          href={ev.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 pt-0.5 text-xs font-medium text-[#20b8cd] hover:underline"
        >
          Open source article <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-component: section skeleton (heading + 2 item placeholders)
// ---------------------------------------------------------------------------

function SectionSkeleton() {
  return (
    <div className="space-y-3">
      <SkeletonBlock height="h-4" width="w-40" />
      <div style={cardStyle} className="rounded-xl border divide-y divide-[var(--border-hairline)]">
        {[0, 1].map((i) => (
          <div key={i} className="p-4">
            <div className="space-y-2">
              <SkeletonBlock height="h-3" width="w-24" />
              <SkeletonBlock height="h-4" width="w-full" />
              <SkeletonBlock height="h-3" width="w-3/4" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

export function EvidenceTimeline({
  events,
  marketContext,
  dataMode,
  cutoffTimestamp,
  loading,
  error,
  onRetry,
}: EvidenceTimelineProps) {
  // ── Loading state (Req 13.5, 9.1) ─────────────────────────────────────────
  if (loading) {
    return (
      <div className="space-y-6">
        <SectionSkeleton />
        <SectionSkeleton />
      </div>
    );
  }

  // ── Error state (Req 13.6, 9.2) ───────────────────────────────────────────
  if (error) {
    return <InlineError message={error} onRetry={onRetry ?? (() => {})} />;
  }

  // ── Partition events into news items vs. quantitative fact ─────────────────
  const directNews = events.filter((e) => e.event_type === "news");
  const quantFacts = events.filter((e) => e.event_type === "quantitative_fact");

  // ── Loaded state ───────────────────────────────────────────────────────────
  return (
    <div className="space-y-6">
      {/* Provenance badge row (Req 13.4) */}
      {dataMode && Object.keys(dataMode).length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          {Object.entries(dataMode).map(([key, value]) => (
            <ProvenanceBadge
              key={key}
              label={key.charAt(0).toUpperCase() + key.slice(1)}
              mode={value}
            />
          ))}
        </div>
      )}

      {cutoffTimestamp && (
        <p style={{ color: "var(--text-secondary)" }} className="text-xs">
          Evidence limited to articles published by {fmtDateTime(cutoffTimestamp)}. Retrieval time is not recorded by the API.
        </p>
      )}

      {/* ── Direct Company News (Req 13.1, 13.2, 13.3, 13.7) ─────────────── */}
      <div className="space-y-3">
        <div className="text-xs font-bold" style={{ color: "var(--text-primary)" }}>
          Direct Company News
        </div>

        {/* Quantitative fact rows always shown when present */}
        {quantFacts.length > 0 && (
          <div style={cardStyle} className="rounded-xl border">
            {quantFacts.map((ev, idx) => (
              <EvidenceRow key={`fact-${idx}`} ev={ev} />
            ))}
          </div>
        )}

        {/* News items or empty-state message (Req 13.7) */}
        {directNews.length > 0 ? (
          <div style={cardStyle} className="rounded-xl border">
            {directNews.map((ev, idx) => (
              <EvidenceRow key={`news-${idx}`} ev={ev} />
            ))}
          </div>
        ) : (
          <p
            style={{ color: "var(--text-secondary)" }}
            className="text-xs py-2"
          >
            No company-specific news found in the retrieval window.
          </p>
        )}
      </div>

      {/* ── General Market News (Req 13.1, 13.2, 13.3, 13.8) ─────────────── */}
      <div className="space-y-3">
        <div className="text-xs font-bold" style={{ color: "var(--text-primary)" }}>
          General Market News
        </div>

        {marketContext.length > 0 ? (
          <div style={cardStyle} className="rounded-xl border">
            {marketContext.map((ev, idx) => (
              <EvidenceRow key={`ctx-${idx}`} ev={ev} />
            ))}
          </div>
        ) : (
          <p
            style={{ color: "var(--text-secondary)" }}
            className="text-xs py-2"
          >
            No general market news found for this period.
          </p>
        )}
      </div>
    </div>
  );
}
