/**
 * ============================================================================
 * SignalTrace AI — ForensicCaseFile
 * ============================================================================
 * Full investigation dossier for a single anomaly.
 * Fetches evidence, investigation report, and similar events internally.
 * Peer data is fetched by <PeerBreakdown> itself.
 *
 * Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11,
 *               5.12, 10.4
 */

import React, { useState } from "react";
import {
  ArrowRight,
  Calculator,
  ChevronDown,
  ChevronUp,
  RotateCcw,
} from "lucide-react";
import { api } from "../api";
import type {
  AnomalyDetail,
  DataFreshness,
  EvidenceResponse,
  InvestigationResponse,
  SimilarEventsResponse,
} from "../types";
import { useAsync } from "../hooks";
import { fmtDate, fmtNum, fmtPct, tierClass } from "../utils";
import { DistributionChart } from "./DistributionChart";
import { EvidenceTimeline } from "./EvidenceTimeline";
import { ExportButton } from "./ExportButton";
import { InlineError } from "./InlineError";
import { ProvenanceBadge } from "./MarketPulseStrip";
import { PeerBreakdown } from "./PeerBreakdown";
import { SkeletonBlock } from "./SkeletonBlock";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface ForensicCaseFileProps {
  anomaly: AnomalyDetail;
  allAnomalies: AnomalyDetail[];
  onSwitchAnomaly: (a: AnomalyDetail) => void;
  /** Freshness of the price data (from /api/market/summary), null if unavailable. */
  freshness: DataFreshness | null;
  /** Switches to the Timeline tab for this anomaly. */
  onOpenTimeline: () => void;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const cardStyle: React.CSSProperties = {
  backgroundColor: "var(--bg-surface)",
  borderColor: "var(--border-hairline)",
};

const insetStyle: React.CSSProperties = {
  backgroundColor: "var(--bg-inset)",
  borderColor: "var(--border-hairline)",
};

const formatShortDate = (d?: string | null) => (d ? fmtDate(d) : "");

/**
 * Parse the numbered report into sections. Lines that are not a numbered
 * heading (bullets, the "Market/sector context (not company-specific):"
 * sub-heading, wrapped text) stay attached to the section above, one per line.
 */
function parseReportSections(markdown: string): { label: string; content: string }[] {
  const lines = markdown
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const sections: { label: string; content: string }[] = [];

  for (const line of lines) {
    if (line.startsWith("SIGNALTRACE AI INVESTIGATION REPORT")) continue;
    if (line.toLowerCase().startsWith("disclaimer:")) continue;

    const match = line.match(/^(?:\d+\.\s*)\*{0,2}([^:*]+)\*{0,2}:\s*(.*)$/);
    if (match) {
      sections.push({
        label: match[1].trim(),
        content: match[2].replace(/\*{2}/g, "").trim(),
      });
      continue;
    }

    if (sections.length > 0) {
      const prev = sections[sections.length - 1];
      const clean = line.replace(/\*{2}/g, "");
      prev.content = prev.content ? `${prev.content}\n${clean}` : clean;
    }
  }

  return sections;
}

/** Renders section text line by line; the market-context sub-heading is styled apart from company news bullets. */
function ReportContent({ text }: { text: string }) {
  return (
    <div className="whitespace-pre-line text-sm leading-relaxed">
      {text.split("\n").map((line, i) =>
        /^market\/sector context/i.test(line) ? (
          <div
            key={i}
            className="mt-3 text-[11px] font-semibold uppercase tracking-wide"
            style={{ color: "var(--text-muted)" }}
          >
            {line}
          </div>
        ) : (
          <div key={i}>{line}</div>
        )
      )}
    </div>
  );
}

/** Color class for a signed numeric value (return, pct). */
function returnColor(v: number | null | undefined): string {
  if (v == null) return "text-slate-400";
  return v >= 0 ? "text-[#10B981]" : "text-[#FB7185]";
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

/** Category/tier pill rendered in the Verdict Banner. */
function CategoryPill({ label }: { label: string }) {
  const lower = label.toLowerCase();

  if (lower.includes("company")) {
    return (
      <span className="inline-flex items-center rounded px-2.5 py-0.5 text-xs font-medium bg-[#14B8A6]/10 text-[#14B8A6] border border-[#14B8A6]/30">
        {label}
      </span>
    );
  }
  if (lower.includes("sector")) {
    return (
      <span className="inline-flex items-center rounded px-2.5 py-0.5 text-xs font-medium bg-[#F59E0B]/10 text-[#F59E0B] border border-[#F59E0B]/30">
        {label}
      </span>
    );
  }
  if (lower.includes("market") || lower.includes("wide")) {
    return (
      <span className="inline-flex items-center rounded px-2.5 py-0.5 text-xs font-medium bg-blue-500/10 text-blue-400 border border-blue-500/30">
        {label}
      </span>
    );
  }
  return (
    <span
      style={{ borderColor: "var(--border-hairline)", color: "var(--text-secondary)" }}
      className="inline-flex items-center rounded border px-2.5 py-0.5 text-xs font-medium"
    >
      {label}
    </span>
  );
}

/** Tier pill for signal_tier ("High Signal" | "Medium Signal" | "Sector Signal"). */
function TierPill({ tier }: { tier: string }) {
  return (
    <span className={`inline-flex items-center rounded border px-2.5 py-0.5 text-xs font-medium ${tierClass(tier)}`}>
      {tier}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function ForensicCaseFile({
  anomaly,
  allAnomalies,
  onSwitchAnomaly,
  freshness,
  onOpenTimeline,
}: ForensicCaseFileProps) {
  // ── Data fetch (one retryable bundle; each part reports its own error) ────
  const bundle = useAsync(async () => {
    let evidence: EvidenceResponse | null = null;
    let evidenceError: string | null = null;
    // Evidence first so the report is built from the same stored snapshot.
    try {
      evidence = await api.getAnomalyEvidence(anomaly.id);
    } catch (err) {
      evidenceError = err instanceof Error ? err.message : "Failed to load evidence";
    }
    const [invRes, simRes] = await Promise.allSettled([
      api.createInvestigation(anomaly.id, false),
      api.getSimilarAnomalies(anomaly.id),
    ]);
    return {
      evidence,
      evidenceError,
      investigation: invRes.status === "fulfilled" ? invRes.value : null,
      reportError:
        invRes.status === "rejected"
          ? invRes.reason instanceof Error
            ? invRes.reason.message
            : "Failed to load report"
          : null,
      similar: simRes.status === "fulfilled" ? simRes.value : null,
    };
  }, `case-${anomaly.id}`);

  const [regenerated, setRegenerated] = useState<{ id: number; report: InvestigationResponse } | null>(null);
  const [regenError, setRegenError] = useState<{ id: number; message: string } | null>(null);
  const [showCalc, setShowCalc] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const loading = bundle.loading;
  const refetch = bundle.retry;
  const evidence: EvidenceResponse | null = bundle.data?.evidence ?? null;
  const evidenceError = bundle.data?.evidenceError ?? bundle.error ?? null;
  const reportError = bundle.data?.reportError ?? null;
  const similar: SimilarEventsResponse | null = bundle.data?.similar ?? null;
  const investigation: InvestigationResponse | null =
    regenerated?.id === anomaly.id ? regenerated.report : (bundle.data?.investigation ?? null);
  const regenMessage = regenError?.id === anomaly.id ? regenError.message : null;

  // ── Regenerate handler ─────────────────────────────────────────────────────
  async function handleRegenerate() {
    setRegenerating(true);
    setRegenError(null);
    try {
      setRegenerated({ id: anomaly.id, report: await api.createInvestigation(anomaly.id, true) });
    } catch (err) {
      setRegenError({ id: anomaly.id, message: err instanceof Error ? err.message : "Regenerate failed" });
    } finally {
      setRegenerating(false);
    }
  }

  // ── Derived values ─────────────────────────────────────────────────────────
  const directNewsCount =
    evidence?.events.filter((e) => e.event_type === "news").length ?? null;
  const contextCount = evidence?.market_context.length ?? null;
  const dataMode = investigation?.data_mode ?? evidence?.data_mode ?? null;

  const reportSections =
    investigation?.report_markdown ? parseReportSections(investigation.report_markdown) : [];

  const generationLabel =
    investigation?.generation_mode === "llm"
      ? { text: "AI Grounded Report", color: "text-[#14B8A6]" }
      : investigation?.generation_mode === "fallback"
      ? { text: "Template Report", color: "text-[#F59E0B]" }
      : investigation
      ? { text: "Report", color: "text-slate-400" }
      : null;

  // ── Section divider style ──────────────────────────────────────────────────
  const sectionLabel = (text: string) => (
    <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-3">
      {text}
    </div>
  );

  // =========================================================================
  // Render
  // =========================================================================

  return (
    <div className="space-y-6">

      {/* ── 1. Header row ──────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          {/* Anomaly selector */}
          <select
            value={anomaly.id}
            onChange={(e) => {
              const found = allAnomalies.find((a) => a.id === Number(e.target.value));
              if (found) onSwitchAnomaly(found);
            }}
            style={cardStyle}
            className="rounded-lg border px-3 py-1.5 text-xs font-medium focus:outline-none"
          >
            {allAnomalies.map((a) => (
              <option key={a.id} value={a.id}>
                {a.symbol.replace(".NS", "")} • {formatShortDate(a.date)} (
                {a.price_change_pct > 0 ? "+" : ""}
                {a.price_change_pct.toFixed(2)}%)
              </option>
            ))}
          </select>

          {/* Generation mode label */}
          {generationLabel && (
            <span className={`text-xs ${generationLabel.color}`}>
              {generationLabel.text}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {/* Regenerate button */}
          <button
            onClick={handleRegenerate}
            disabled={regenerating || loading}
            style={cardStyle}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition hover:opacity-80 disabled:opacity-50"
          >
            <RotateCcw
              className={`h-3.5 w-3.5 ${regenerating ? "animate-spin" : ""}`}
            />
            Regenerate
          </button>

          {/* Switches to the Timeline tab for this anomaly */}
          <button
            onClick={onOpenTimeline}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#20b8cd] hover:underline"
          >
            See evidence timeline <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {regenMessage && <InlineError message={`Regenerate failed: ${regenMessage}`} onRetry={handleRegenerate} />}

      {/* ── 2. Verdict Banner (Req 5.1) ────────────────────────────────────── */}
      <div style={cardStyle} className="rounded-xl border p-5 space-y-4">
        {/* Pills row */}
        <div className="flex flex-wrap items-center gap-2">
          {anomaly.classification && (
            <CategoryPill label={anomaly.classification} />
          )}
          <TierPill tier={anomaly.signal_tier} />
        </div>

        {/* Delta strip (Req 5.1) */}
        <div className="flex flex-wrap items-center gap-6 font-mono text-sm tabular-nums">
          <div className="space-y-0.5">
            <div style={{ color: "var(--text-secondary)" }} className="text-[10px] font-sans font-medium">
              Stock
            </div>
            <div className={`font-semibold ${returnColor(anomaly.price_change_pct)}`}>
              {fmtPct(anomaly.price_change_pct)}
            </div>
          </div>

          <div className="space-y-0.5">
            <div style={{ color: "var(--text-secondary)" }} className="text-[10px] font-sans font-medium">
              Sector
            </div>
            <div className={`font-semibold ${returnColor(anomaly.sector_change_pct)}`}>
              {fmtPct(anomaly.sector_change_pct)}
            </div>
          </div>

          <div className="space-y-0.5">
            <div style={{ color: "var(--text-secondary)" }} className="text-[10px] font-sans font-medium">
              Nifty 50
            </div>
            <div className={`font-semibold ${returnColor(anomaly.market_return_pct)}`}>
              {fmtPct(anomaly.market_return_pct)}
            </div>
          </div>
        </div>
      </div>

      {/* ── 3. Signal Strength | Evidence Completeness | Data Quality ─────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Signal Strength */}
        <div style={cardStyle} className="rounded-xl border p-5 space-y-3">
          {sectionLabel("Signal Strength")}
          <div className="flex flex-wrap gap-6">
            <div>
              <div style={{ color: "var(--text-secondary)" }} className="text-xs mb-1">Z-score</div>
              <div className="font-mono text-2xl font-semibold tabular-nums">{anomaly.price_z_score.toFixed(2)}</div>
            </div>
            <div>
              <div style={{ color: "var(--text-secondary)" }} className="text-xs mb-1">Volume Ratio</div>
              <div className="font-mono text-2xl font-semibold tabular-nums">{fmtNum(anomaly.volume_ratio, "x")}</div>
            </div>
          </div>
          <p style={{ color: "var(--text-muted)" }} className="text-[11px]">
            Rule-based tier ({anomaly.signal_tier}), not a calibrated probability.
          </p>
        </div>

        {/* Evidence Completeness */}
        <div style={cardStyle} className="rounded-xl border p-5 space-y-3">
          {sectionLabel("Evidence Completeness")}
          {loading ? (
            <SkeletonBlock height="h-8" width="w-16" />
          ) : (
            <ul className="space-y-1.5 text-xs">
              <li className="flex justify-between gap-3">
                <span style={{ color: "var(--text-secondary)" }}>Company news</span>
                <span className="font-mono">{directNewsCount ?? "—"}</span>
              </li>
              <li className="flex justify-between gap-3">
                <span style={{ color: "var(--text-secondary)" }}>Market context articles</span>
                <span className="font-mono">{contextCount ?? "—"}</span>
              </li>
              <li className="flex justify-between gap-3">
                <span style={{ color: "var(--text-secondary)" }}>Sector benchmark</span>
                <span className={anomaly.sector_change_pct != null ? "text-up" : "text-warn"}>
                  {anomaly.sector_change_pct != null ? "Available" : "Unavailable"}
                </span>
              </li>
              <li className="flex justify-between gap-3">
                <span style={{ color: "var(--text-secondary)" }}>Nifty 50 benchmark</span>
                <span className={anomaly.market_return_pct != null ? "text-up" : "text-warn"}>
                  {anomaly.market_return_pct != null ? "Available" : "Unavailable"}
                </span>
              </li>
            </ul>
          )}
        </div>

        {/* Data Quality */}
        <div style={cardStyle} className="rounded-xl border p-5 space-y-3">
          {sectionLabel("Data Quality")}
          {dataMode ? (
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {Object.entries(dataMode).map(([k, v]) => (
                <ProvenanceBadge key={k} label={k.charAt(0).toUpperCase() + k.slice(1)} mode={v} />
              ))}
            </div>
          ) : (
            <p style={{ color: "var(--text-muted)" }} className="text-xs">
              {loading ? "Loading…" : "Data mode unavailable."}
            </p>
          )}
          <p className="text-xs">
            {freshness == null || freshness.is_stale == null ? (
              <span style={{ color: "var(--text-muted)" }}>Price freshness unknown.</span>
            ) : freshness.is_stale ? (
              <span className="text-warn">
                Stale: latest prices {freshness.age_days != null ? `${freshness.age_days} days old` : "are old"} (limit {freshness.stale_after_days}d).
              </span>
            ) : (
              <span className="text-up">
                Fresh: latest prices {freshness.age_days != null ? `${freshness.age_days} days old` : "current"}.
              </span>
            )}
          </p>
        </div>
      </div>

      {/* ── 4. Report section (Req 5.3, 5.4, 5.5, 10.4) ───────────────────── */}
      <div style={cardStyle} className="rounded-xl border p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {sectionLabel("Investigation Report")}
          {/* Regenerate button (secondary placement inside report card) */}
          <button
            onClick={handleRegenerate}
            disabled={regenerating || loading}
            style={{ color: "var(--text-secondary)", borderColor: "var(--border-hairline)" }}
            className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs transition hover:opacity-80 disabled:opacity-50"
          >
            <RotateCcw className={`h-3 w-3 ${regenerating ? "animate-spin" : ""}`} />
            {regenerating ? "Regenerating..." : "Regenerate"}
          </button>
        </div>

        {loading ? (
          <div className="space-y-3 py-4">
            <SkeletonBlock height="h-3" width="w-32" />
            <SkeletonBlock height="h-4" width="w-full" />
            <SkeletonBlock height="h-4" width="w-5/6" />
            <SkeletonBlock height="h-4" width="w-3/4" />
          </div>
        ) : reportError ? (
          <InlineError message={reportError} onRetry={refetch} />
        ) : investigation === null ? (
          /* Req 10.4 — prompt when no report yet */
          <div
            style={{ color: "var(--text-secondary)" }}
            className="py-6 text-center text-xs"
          >
            No report generated yet. Click <strong>Regenerate</strong> to create one.
          </div>
        ) : reportSections.length > 0 ? (
          <div>
            {reportSections.map((sec, idx) => (
              <div
                key={idx}
                style={{ borderColor: "var(--border-hairline)" }}
                className="grid grid-cols-1 gap-2 border-b py-4 first:pt-0 last:border-b-0 last:pb-0 md:grid-cols-4 md:gap-6"
              >
                <div
                  style={{ color: "var(--text-secondary)" }}
                  className="text-xs font-medium"
                >
                  {sec.label}
                </div>
                <div className="md:col-span-3">
                  <ReportContent text={sec.content} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="whitespace-pre-line text-sm leading-relaxed">
            {investigation.report_markdown}
          </div>
        )}

        {/* Footer row: disclaimer + calculation toggle */}
        <div
          style={{
            borderColor: "var(--border-hairline)",
            color: "var(--text-muted)",
          }}
          className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-xs"
        >
          <span>Automated market analysis, not financial advice.</span>
          <button
            onClick={() => setShowCalc((prev) => !prev)}
            style={{ color: "var(--text-secondary)" }}
            className="inline-flex items-center gap-1.5 hover:opacity-80"
          >
            <Calculator className="h-3.5 w-3.5" />
            {showCalc ? "Hide formulas" : "Show calculation"}
            {showCalc ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Req 5.3 — collapsible calculation drawer */}
        {showCalc && (
          <div
            style={{ ...insetStyle }}
            className="grid grid-cols-1 gap-4 rounded-lg border p-4 text-xs md:grid-cols-3"
          >
            <div>
              <div style={{ color: "var(--text-primary)" }} className="font-medium mb-1">
                Rolling Z-Score
              </div>
              <p className="font-mono text-[11px] mb-1">Z = (r_t − μ_20) / σ_20</p>
              <p style={{ color: "var(--text-secondary)" }}>
                Shifted by 1 session (<code>.shift(1)</code>) to prevent look-ahead bias.
              </p>
            </div>
            <div>
              <div style={{ color: "var(--text-primary)" }} className="font-medium mb-1">
                Volume Ratio
              </div>
              <p className="font-mono text-[11px] mb-1">VR = Vol_t / Median_Vol_20</p>
              <p style={{ color: "var(--text-secondary)" }}>
                Uses 20-day rolling median to resist single-day spike distortion.
              </p>
            </div>
            <div>
              <div style={{ color: "var(--text-primary)" }} className="font-medium mb-1">
                Relative Return &amp; Nifty 50
              </div>
              <p className="font-mono text-[11px] mb-1">RR = Stock_Ret − Sector_Ret</p>
              <p style={{ color: "var(--text-secondary)" }}>
                Nifty 50 session move:{" "}
                <strong className={returnColor(anomaly.market_return_pct)}>
                  {fmtPct(anomaly.market_return_pct)}
                </strong>
              </p>
            </div>
          </div>
        )}
      </div>

      {/* ── 5. Peer Breakdown (Req 5.6) ────────────────────────────────────── */}
      <div style={cardStyle} className="rounded-xl border p-5">
        {sectionLabel("Peer Breakdown")}
        <PeerBreakdown anomalyId={anomaly.id} date={anomaly.date} />
      </div>

      {/* ── 6. Evidence sections via EvidenceTimeline (Req 5.7, 5.8) ──────── */}
      <div style={cardStyle} className="rounded-xl border p-5">
        {sectionLabel("Evidence")}
        <EvidenceTimeline
          events={evidence?.events ?? []}
          marketContext={evidence?.market_context ?? []}
          dataMode={evidence?.data_mode}
          cutoffTimestamp={evidence?.cutoff_timestamp}
          loading={loading}
          error={evidenceError}
          onRetry={refetch}
        />
      </div>

      {/* ── 7. Comparable Past Events (Req 5.10, 5.11, 5.12) ──────────────── */}
      {similar !== null && similar.matches.length > 0 && (
        <div style={cardStyle} className="rounded-xl border p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            {sectionLabel(`Comparable Past Events (${anomaly.symbol.replace(".NS", "")})`)}
            {similar.avg_5d_forward_return_pct !== null && (
              <span
                style={{ color: "var(--text-secondary)" }}
                className="text-xs font-mono tabular-nums"
              >
                Avg next 5-day move:{" "}
                <strong className={returnColor(similar.avg_5d_forward_return_pct)}>
                  {fmtPct(similar.avg_5d_forward_return_pct)}
                </strong>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {similar.matches.map((sim, i) => (
              <div
                key={`${sim.date}-${i}`}
                style={insetStyle}
                className="rounded-lg border p-3 text-xs space-y-1"
              >
                <div className="flex justify-between font-mono tabular-nums">
                  <span>{formatShortDate(sim.date)}</span>
                  <span className={returnColor(sim.return_pct)}>
                    {fmtPct(sim.return_pct)}
                  </span>
                </div>
                <div style={{ color: "var(--text-muted)" }} className="font-mono text-[11px] tabular-nums">
                  Z: {sim.z_score} · Vol: {sim.volume_ratio}x · Next 5D:{" "}
                  <span className={returnColor(sim.forward_5d_return_pct)}>
                    {fmtPct(sim.forward_5d_return_pct)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <DistributionChart anomalies={allAnomalies} selected={anomaly} />

      {/* ── 8. Export button (Req 5.9) ─────────────────────────────────────── */}
      <ExportButton
        anomalyId={anomaly.id}
        symbol={anomaly.symbol}
        date={anomaly.date}
      />
    </div>
  );
}
