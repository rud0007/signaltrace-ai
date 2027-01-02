import React from "react";
import { api } from "../api";
import { cacheEventCategory, getCachedCategory, useAsync, useCategoryVersion } from "../hooks";
import type { PeerVerdict } from "../types";
import { categoryClass, fmtNum, fmtPct, signClass } from "../utils";
import { InlineError } from "./InlineError";
import { SkeletonBlock } from "./SkeletonBlock";

interface PeerBreakdownProps {
  anomalyId: number;
  date: string;
}

const VERDICT_LABELS: Record<PeerVerdict, { text: string; cls: string }> = {
  company_specific: { text: "Company-specific vs peers", cls: "border-[#20b8cd]/40 bg-[#20b8cd]/10 text-[#20b8cd]" },
  sector_wide: { text: "Sector-wide vs peers", cls: "border-[#e0a23a]/40 bg-[#e0a23a]/10 text-[#e0a23a]" },
  insufficient_data: { text: "Insufficient peer data", cls: "border-[#e0a23a]/40 bg-[#e0a23a]/10 text-[#e0a23a]" },
};

export function PeerBreakdown({ anomalyId, date }: PeerBreakdownProps): React.ReactElement {
  useCategoryVersion(); // re-render when another view loads this anomaly's category
  const { data: peers, error, loading, retry } = useAsync(
    () =>
      api.getAnomalyPeers(anomalyId).then((p) => {
        cacheEventCategory(anomalyId, p.event_category ?? null);
        return p;
      }),
    `peers-${anomalyId}`
  );

  if (loading) {
    return (
      <div className="space-y-2">
        <SkeletonBlock height="h-6" width="w-40" />
        <SkeletonBlock height="h-8" width="w-full" />
        <SkeletonBlock height="h-8" width="w-full" />
        <SkeletonBlock height="h-8" width="w-full" />
      </div>
    );
  }

  if (error || !peers) {
    return <InlineError message={`Peer data unavailable: ${error ?? "no response"}`} onRetry={retry} />;
  }

  const isInsufficient = peers.verdict === "insufficient_data";
  const lowCoverage = isInsufficient || (peers.peer_coverage != null && peers.peer_coverage <= 0.5);
  const verdict = peers.verdict ? VERDICT_LABELS[peers.verdict] : null;
  const category = peers.event_category ?? getCachedCategory(anomalyId) ?? null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {category ? (
          <span className={`rounded border px-2 py-0.5 text-xs font-medium ${categoryClass(category)}`}>
            {category}
          </span>
        ) : (
          <span className="rounded border px-2 py-0.5 text-xs" style={{ borderColor: "var(--border-hairline)", color: "var(--text-muted)" }}>
            Event category unavailable
          </span>
        )}
        {verdict && <span className={`rounded border px-2 py-0.5 text-xs font-medium ${verdict.cls}`}>{verdict.text}</span>}
      </div>

      {lowCoverage && (
        <p className="text-xs text-warn">
          Only {peers.peer_count} of {peers.peer_universe} peers have data for {date}
          {peers.peer_coverage != null && ` (${Math.round(peers.peer_coverage * 100)}% coverage)`}.
        </p>
      )}
      {(isInsufficient || peers.verdict_basis) && (
        <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
          Basis: {peers.verdict_basis}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs tabular-nums" style={{ color: "var(--text-secondary)" }}>
        <span style={{ color: "var(--text-primary)" }} className="font-sans">{peers.sector_name}</span>
        <span>Sector {fmtPct(peers.sector_return_pct)}</span>
        <span>Nifty 50 {fmtPct(peers.market_return_pct)}</span>
        <span>Peer median {fmtPct(peers.peer_median_return_pct)}</span>
      </div>

      <div className="overflow-x-auto scroll-thin">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b text-left" style={{ borderColor: "var(--border-hairline)", color: "var(--text-muted)" }}>
              <th className="py-1.5 pr-3 font-medium">Symbol</th>
              <th className="py-1.5 pr-3 font-medium">Company</th>
              <th className="py-1.5 pr-3 text-right font-medium">Daily return</th>
              <th className="py-1.5 pr-3 text-right font-medium">Gap vs sector</th>
              <th className="py-1.5 text-right font-medium">Vol ratio</th>
            </tr>
          </thead>
          <tbody>
            {peers.peers.map((peer) => (
              <tr
                key={peer.symbol}
                className="border-b"
                style={{
                  borderColor: "var(--border-hairline)",
                  borderLeft: peer.is_subject ? "3px solid var(--accent-primary)" : undefined,
                }}
              >
                <td className="py-1.5 pr-3 pl-2 font-mono font-medium">{peer.symbol}</td>
                <td className="max-w-[160px] truncate py-1.5 pr-3" style={{ color: "var(--text-secondary)" }}>
                  {peer.company_name}
                </td>
                <td className={`py-1.5 pr-3 text-right font-mono tabular-nums ${signClass(peer.daily_return_pct)}`}>
                  {fmtPct(peer.daily_return_pct)}
                </td>
                <td className={`py-1.5 pr-3 text-right font-mono tabular-nums ${signClass(peer.relative_gap_pct)}`}>
                  {fmtPct(peer.relative_gap_pct)}
                </td>
                <td className="py-1.5 text-right font-mono tabular-nums">{fmtNum(peer.volume_ratio, "x")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
