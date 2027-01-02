import React, { useEffect, useState } from 'react';
import { api } from '../api';
import type { PeersResponse } from '../types';
import { fmtPct, fmtNum } from '../utils';
import { SkeletonBlock } from './SkeletonBlock';

interface PeerBreakdownProps {
  anomalyId: number;
  date: string;
}

export function PeerBreakdown({ anomalyId, date }: PeerBreakdownProps): React.ReactElement {
  const [peers, setPeers] = useState<PeersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    setPeers(null);

    api.getAnomalyPeers(anomalyId)
      .then((data) => {
        setPeers(data);
      })
      .catch(() => {
        setError('Peer data unavailable');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [anomalyId]);

  // Loading state — 3 skeleton rows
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

  // Error state — non-fatal, no retry
  if (error || peers === null) {
    return (
      <p className="text-xs text-slate-500 italic">
        Peer data unavailable for this anomaly.
      </p>
    );
  }

  const {
    verdict,
    sector_name,
    sector_return_pct,
    market_return_pct,
    peer_median_return_pct,
    peer_count,
    peer_universe,
    peer_coverage,
    peers: peerList,
  } = peers;

  const isInsufficient = verdict === 'insufficient_data';
  const showCoverageWarning =
    peer_coverage !== null && peer_coverage !== undefined && peer_coverage < 0.5;

  return (
    <div className="space-y-3">
      {/* Verdict badge */}
      {!isInsufficient && verdict !== null && (
        <div className="flex items-center gap-2">
          {verdict === 'company_specific' && (
            <span className="inline-flex items-center rounded px-2 py-0.5 text-xs font-medium bg-[#14B8A6]/10 text-[#14B8A6] border border-[#14B8A6]/30">
              Company-Specific
            </span>
          )}
          {verdict === 'sector_wide' && (
            <span className="inline-flex items-center rounded px-2 py-0.5 text-xs font-medium bg-[#F59E0B]/10 text-[#F59E0B] border border-[#F59E0B]/30">
              Sector-Wide
            </span>
          )}
          {verdict !== 'company_specific' && verdict !== 'sector_wide' && (
            <span className="inline-flex items-center rounded px-2 py-0.5 text-xs font-medium bg-slate-500/10 text-slate-400 border border-slate-500/30">
              —
            </span>
          )}
        </div>
      )}

      {/* Coverage warning */}
      {showCoverageWarning && (
        <p className="text-xs text-[#F59E0B]">
          Only {peer_count} of {peer_universe} peers have data for {date}
        </p>
      )}

      {/* Header stats */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400 font-mono tabular-nums">
        <span className="font-sans text-slate-300">{sector_name}</span>
        <span>Sector {fmtPct(sector_return_pct)}</span>
        <span>Nifty 50 {fmtPct(market_return_pct)}</span>
        <span>Peer median {fmtPct(peer_median_return_pct)}</span>
      </div>

      {/* Empty state */}
      {peer_count === 0 ? (
        <p className="text-xs text-slate-500">
          No peer data available for this sector on {date}
        </p>
      ) : (
        /* Peer table */
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-white/[0.07] text-slate-500 text-left">
                <th className="py-1.5 pr-3 font-medium">Symbol</th>
                <th className="py-1.5 pr-3 font-medium">Company</th>
                <th className="py-1.5 pr-3 font-medium text-right tabular-nums">Daily Return %</th>
                <th className="py-1.5 pr-3 font-medium text-right tabular-nums">Gap %</th>
                <th className="py-1.5 font-medium text-right tabular-nums">Vol Ratio</th>
              </tr>
            </thead>
            <tbody>
              {peerList.map((peer, idx) => (
                <tr
                  key={peer.symbol}
                  className={[
                    'border-b border-white/[0.04]',
                    idx % 2 === 0 ? 'bg-transparent' : 'bg-white/[0.015]',
                    peer.is_subject ? 'border-l-4 border-[#14B8A6]' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <td className={`py-1.5 pr-3 font-mono font-medium ${peer.is_subject ? 'text-[#14B8A6]' : 'text-slate-200'}`}>
                    {peer.symbol}
                  </td>
                  <td className="py-1.5 pr-3 text-slate-400 max-w-[160px] truncate">
                    {peer.company_name}
                  </td>
                  <td className={`py-1.5 pr-3 text-right font-mono tabular-nums ${
                    peer.daily_return_pct == null
                      ? 'text-slate-500'
                      : peer.daily_return_pct >= 0
                      ? 'text-[#10B981]'
                      : 'text-[#FB7185]'
                  }`}>
                    {fmtPct(peer.daily_return_pct)}
                  </td>
                  <td className={`py-1.5 pr-3 text-right font-mono tabular-nums ${
                    peer.relative_gap_pct == null
                      ? 'text-slate-500'
                      : peer.relative_gap_pct >= 0
                      ? 'text-[#10B981]'
                      : 'text-[#FB7185]'
                  }`}>
                    {fmtPct(peer.relative_gap_pct)}
                  </td>
                  <td className="py-1.5 text-right font-mono tabular-nums text-slate-300">
                    {fmtNum(peer.volume_ratio, 'x')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
