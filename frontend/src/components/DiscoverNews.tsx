/** Discover: real articles from the evidence endpoint (company-specific + market context). */

import { ExternalLink } from "lucide-react";
import type { DiscoverCard } from "../hooks";
import { fmtDateTime, shortTicker } from "../utils";
import { InlineError } from "./InlineError";
import { SkeletonBlock } from "./SkeletonBlock";

interface Props {
  cards: DiscoverCard[] | undefined;
  loading: boolean;
  error?: string;
  onRetry: () => void;
  onOpenAnomaly: (anomalyId: number) => void;
}

const tag = "rounded border px-1.5 py-0.5 text-[10px] font-medium";

export function DiscoverNews({ cards, loading, error, onRetry, onOpenAnomaly }: Props) {
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold">Discover</h2>
      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <SkeletonBlock key={i} height="h-32" width="w-full" className="rounded-xl" />
          ))}
        </div>
      ) : error ? (
        <InlineError message={error} onRetry={onRetry} />
      ) : !cards || cards.length === 0 ? (
        <p
          className="rounded-xl border p-6 text-center text-xs"
          style={{ borderColor: "var(--border-hairline)", color: "var(--text-muted)" }}
        >
          No articles are stored for the latest anomalies.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {cards.slice(0, 8).map((c) => (
            <article
              key={c.key}
              style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" }}
              className="flex flex-col gap-2 rounded-xl border p-4"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`${tag} ${
                    c.kind === "direct"
                      ? "border-[#20b8cd]/40 text-[#20b8cd]"
                      : "border-[#5b9bd5]/40 text-[#5b9bd5]"
                  }`}
                >
                  {c.kind === "direct" ? "Company" : "Market context"}
                </span>
                <button
                  onClick={() => onOpenAnomaly(c.anomalyId)}
                  className={`${tag} font-mono hover:bg-[color:var(--bg-hover)]`}
                  style={{ borderColor: "var(--border-strong)", color: "var(--text-secondary)" }}
                  title="Open the related anomaly"
                >
                  {shortTicker(c.symbol)}
                </button>
                {c.item.sentiment && (
                  <span className={`${tag}`} style={{ borderColor: "var(--border-hairline)", color: "var(--text-secondary)" }}>
                    {c.item.sentiment}
                  </span>
                )}
                {c.item.is_demo && (
                  <span className={tag} style={{ borderColor: "var(--border-hairline)", color: "var(--text-muted)" }}>
                    Demo
                  </span>
                )}
              </div>
              <h3 className="text-[13px] font-semibold leading-snug">{c.item.title}</h3>
              <div className="mt-auto space-y-1 text-[11px]" style={{ color: "var(--text-muted)" }}>
                <div>
                  {c.item.source ?? "Unknown source"} · Published {fmtDateTime(c.item.timestamp)}
                </div>
                {c.item.url ? (
                  <a
                    href={c.item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[#20b8cd] hover:underline"
                  >
                    Open source article <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span>No link provided</span>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
