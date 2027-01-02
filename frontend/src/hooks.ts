/**
 * Small data hooks. All loading/error state is derived from the result of the
 * latest request, so effects never set state synchronously.
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { api } from "./api";
import type {
  AnomalyDetail,
  EnrichedAnomaly,
  EvidenceItem,
  StockSummary,
} from "./types";
import { tsMillis } from "./utils";

export interface AsyncState<T> {
  data: T | undefined;
  error: string | undefined;
  loading: boolean;
  retry: () => void;
}

/** Runs `fn` whenever `key` (or a retry) changes. `key === null` disables it. */
export function useAsync<T>(fn: () => Promise<T>, key: string | null): AsyncState<T> {
  const [token, setToken] = useState(0);
  const [result, setResult] = useState<{ k: string; data?: T; error?: string } | null>(null);
  const k = `${key}#${token}`;

  useEffect(() => {
    if (key === null) return;
    let live = true;
    fn().then(
      (data) => live && setResult({ k, data }),
      (err: unknown) =>
        live && setResult({ k, error: err instanceof Error ? err.message : "Request failed" })
    );
    return () => {
      live = false;
    };
    // `fn` is intentionally excluded: `key` identifies its inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k]);

  const settled = result !== null && result.k === k;
  return {
    data: settled ? result.data : undefined,
    error: settled ? result.error : undefined,
    loading: key !== null && !settled,
    retry: () => setToken((t) => t + 1),
  };
}

// ---------------------------------------------------------------------------
// 4-way event category (only exposed by GET /api/anomalies/{id}/peers)
// ---------------------------------------------------------------------------

const categoryCache = new Map<number, string | null>();
const categoryListeners = new Set<() => void>();
let categoryStoreVersion = 0;

/** Shared app-wide store: any component that learns an anomaly's category records it here. */
export function cacheEventCategory(id: number, category: string | null): void {
  if (categoryCache.has(id) && categoryCache.get(id) === category) return;
  categoryCache.set(id, category);
  categoryStoreVersion += 1;
  categoryListeners.forEach((l) => l());
}

export function getCachedCategory(id: number): string | null | undefined {
  return categoryCache.get(id);
}

/** True once the category lookup for this anomaly finished (value may still be null). */
export function hasCachedCategory(id: number): boolean {
  return categoryCache.has(id);
}

/** Re-renders the caller whenever the shared category store changes. */
export function useCategoryVersion(): number {
  return useSyncExternalStore(
    (listener) => {
      categoryListeners.add(listener);
      return () => categoryListeners.delete(listener);
    },
    () => categoryStoreVersion
  );
}

export function useEventCategories(targets: AnomalyDetail[]): { version: number; loaded: number; total: number } {
  const version = useCategoryVersion();
  const idKey = targets.map((a) => a.id).join(",");

  useEffect(() => {
    let live = true;
    const todo = idKey
      ? idKey.split(",").map(Number).filter((id) => !categoryCache.has(id))
      : [];
    let next = 0;
    const worker = async () => {
      while (live && next < todo.length) {
        const id = todo[next++];
        try {
          const peers = await api.getAnomalyPeers(id);
          cacheEventCategory(id, peers.event_category ?? null);
        } catch {
          // not cached, so a later mount can retry
        }
      }
    };
    for (let i = 0; i < Math.min(6, todo.length); i += 1) void worker();
    return () => {
      live = false;
    };
  }, [idKey]);

  const loaded = targets.filter((a) => categoryCache.has(a.id)).length;
  return { version, loaded, total: targets.length };
}

/** Joins anomalies with stock sector and any loaded event category. */
export function useEnrichedAnomalies(
  anomalies: AnomalyDetail[],
  stocks: StockSummary[],
  categoryVersion: number
): EnrichedAnomaly[] {
  return useMemo(() => {
    const sectorBySymbol = new Map(stocks.map((s) => [s.symbol, s.sector_name]));
    return anomalies.map((a) => ({
      ...a,
      sector_name: sectorBySymbol.get(a.symbol) ?? null,
      event_category: categoryCache.get(a.id) ?? null,
    }));
    // categoryVersion changes when the cache gains entries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anomalies, stocks, categoryVersion]);
}

// ---------------------------------------------------------------------------
// Discover: real news from the evidence endpoint of the latest anomalies
// ---------------------------------------------------------------------------

export interface DiscoverCard {
  key: string;
  item: EvidenceItem;
  kind: "direct" | "market_context";
  symbol: string;
  anomalyId: number;
  anomalyDate: string;
}

export function useDiscoverNews(anomalies: AnomalyDetail[], limit = 6) {
  const targets = anomalies.slice(0, limit);
  const key = targets.length ? targets.map((a) => a.id).join(",") : null;
  return useAsync<DiscoverCard[]>(async () => {
    const settled = await Promise.allSettled(targets.map((a) => api.getAnomalyEvidence(a.id)));
    if (settled.every((s) => s.status === "rejected")) {
      throw new Error("Could not load news evidence");
    }
    const seen = new Set<string>();
    const cards: DiscoverCard[] = [];
    settled.forEach((res, i) => {
      if (res.status !== "fulfilled") return;
      const a = targets[i];
      const push = (item: EvidenceItem, kind: DiscoverCard["kind"]) => {
        if (item.event_type !== "news") return;
        const dedupe = item.url || item.title;
        if (seen.has(dedupe)) return;
        seen.add(dedupe);
        cards.push({
          key: `${a.id}-${dedupe}`,
          item,
          kind,
          symbol: a.symbol,
          anomalyId: a.id,
          anomalyDate: a.date,
        });
      };
      res.value.events.forEach((e) => push(e, "direct"));
      res.value.market_context.forEach((e) => push(e, "market_context"));
    });
    return cards.sort((x, y) => tsMillis(y.item.timestamp) - tsMillis(x.item.timestamp));
  }, key);
}

// ---------------------------------------------------------------------------
// Sector sparklines: sector index closes from the stock history endpoint
// ---------------------------------------------------------------------------

export function useSectorSparks(stocks: StockSummary[]) {
  const firstBySector = useMemo(() => {
    const m = new Map<string, string>();
    stocks.forEach((s) => {
      if (!m.has(s.sector_name)) m.set(s.sector_name, s.symbol);
    });
    return m;
  }, [stocks]);
  const key = firstBySector.size ? Array.from(firstBySector.values()).join(",") : null;
  return useAsync<Record<string, number[]>>(async () => {
    const entries = await Promise.all(
      Array.from(firstBySector.entries()).map(async ([sector, symbol]) => {
        try {
          const hist = await api.getStockHistory(symbol, 30);
          const closes = hist
            .map((p) => p.sector_close)
            .filter((v): v is number => v != null);
          return [sector, closes] as const;
        } catch {
          return [sector, [] as number[]] as const;
        }
      })
    );
    return Object.fromEntries(entries);
  }, key);
}
