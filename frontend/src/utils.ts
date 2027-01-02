import type { AnomalyDetail } from './types';

export type Timeframe = 'latest' | '5d' | '20d' | 'custom';

export function fmtPct(v: number | null | undefined, decimals = 2): string {
  if (v == null) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(decimals)}%`;
}

export function fmtNum(v: number | null | undefined, suffix = '', decimals = 2): string {
  if (v == null) return '—';
  return `${v.toFixed(decimals)}${suffix}`;
}

export function filterAnomaliesByTimeframe(
  anomalies: AnomalyDetail[],
  timeframe: Timeframe,
  customStart?: string,
  customEnd?: string,
): AnomalyDetail[] {
  if (!anomalies.length) return [];
  const latestDate = anomalies.reduce((max, a) => a.date > max ? a.date : max, '');
  const daysBefore = (n: number) => {
    const d = new Date(`${latestDate}T00:00:00`);
    d.setDate(d.getDate() - (n - 1));
    return d.toISOString().slice(0, 10);
  };
  switch (timeframe) {
    case 'latest':  return anomalies.filter(a => a.date === latestDate);
    case '5d':      return anomalies.filter(a => a.date >= daysBefore(5));
    case '20d':     return anomalies.filter(a => a.date >= daysBefore(20));
    case 'custom':  return anomalies.filter(a =>
      (!customStart || a.date >= customStart) &&
      (!customEnd   || a.date <= customEnd));
  }
}
