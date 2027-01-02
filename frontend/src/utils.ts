/** Shared formatting + classification helpers. All of them treat null as "unavailable". */

export function fmtPct(v: number | null | undefined, decimals = 2): string {
  if (v == null) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(decimals)}%`;
}

export function fmtNum(v: number | null | undefined, suffix = "", decimals = 2): string {
  if (v == null) return "—";
  return `${v.toFixed(decimals)}${suffix}`;
}

/** Text colour class for a signed value; null is neutral, never green/red. */
export function signClass(v: number | null | undefined): string {
  if (v == null) return "text-[color:var(--text-muted)]";
  if (v > 0) return "text-up";
  if (v < 0) return "text-down";
  return "text-[color:var(--text-secondary)]";
}

/** Tile background: -3% red to +3% green; null is neutral gray. */
export function returnTileColor(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "var(--tile-null)";
  const t = Math.max(-1, Math.min(1, v / 3));
  const alpha = 0.18 + Math.abs(t) * 0.62;
  return t >= 0
    ? `rgba(52, 182, 127, ${alpha.toFixed(2)})`
    : `rgba(229, 99, 92, ${alpha.toFixed(2)})`;
}

// ---------------------------------------------------------------------------
// Signal tier + event category
// ---------------------------------------------------------------------------

export type TierKey = "high" | "medium" | "sector" | "other";

/** Backend tiers are exactly "High Signal", "Sector Signal", "Medium Signal". */
export function tierKey(tier: string | null | undefined): TierKey {
  const t = (tier ?? "").toLowerCase();
  if (t.startsWith("high")) return "high";
  if (t.startsWith("medium")) return "medium";
  if (t.startsWith("sector")) return "sector";
  return "other";
}

const TIER_CLASSES: Record<TierKey, string> = {
  high: "border-[#e5635c]/40 bg-[#e5635c]/10 text-[#e5635c]",
  medium: "border-[#e0a23a]/40 bg-[#e0a23a]/10 text-[#e0a23a]",
  sector: "border-[#5b9bd5]/40 bg-[#5b9bd5]/10 text-[#5b9bd5]",
  other: "border-[color:var(--border-strong)] text-[color:var(--text-secondary)]",
};

export function tierClass(tier: string | null | undefined): string {
  return TIER_CLASSES[tierKey(tier)];
}

export const TIER_ORDER = ["High Signal", "Medium Signal", "Sector Signal"];

export const EVENT_CATEGORIES = [
  "Company-specific",
  "Sector-wide",
  "Market-wide",
  "Mixed / unconfirmed",
] as const;

export function categoryClass(cat: string | null | undefined): string {
  switch (cat) {
    case "Company-specific":
      return "border-[#20b8cd]/40 bg-[#20b8cd]/10 text-[#20b8cd]";
    case "Sector-wide":
      return "border-[#e0a23a]/40 bg-[#e0a23a]/10 text-[#e0a23a]";
    case "Market-wide":
      return "border-[#5b9bd5]/40 bg-[#5b9bd5]/10 text-[#5b9bd5]";
    default:
      return "border-[color:var(--border-strong)] text-[color:var(--text-secondary)]";
  }
}

// ---------------------------------------------------------------------------
// Dates and times
// ---------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-03-10" -> "10 Mar 2026". Pure string math, no timezone shifts. */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

function hhmm(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  }).format(d);
}

/**
 * Full timestamp with timezone: "10 Mar 2026, 15:29 IST (09:59 UTC)".
 * Date-only values are shown without a time. Timestamps without an offset are
 * read as UTC, matching the backend's conservative rule.
 */
export function fmtDateTime(ts: string | null | undefined): string {
  if (!ts) return "—";
  const text = ts.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return `${fmtDate(text)} (time not provided)`;
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(text);
  const d = new Date(hasZone ? text : `${text}Z`);
  if (Number.isNaN(d.getTime())) return text;
  const ist = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d); // YYYY-MM-DD
  return `${fmtDate(ist)}, ${hhmm(d, "Asia/Kolkata")} IST (${hhmm(d, "UTC")} UTC)`;
}

/** Epoch ms for sorting; unparseable values sort last. */
export function tsMillis(ts: string | null | undefined): number {
  if (!ts) return Number.NEGATIVE_INFINITY;
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(ts.trim());
  const ms = new Date(/^\d{4}-\d{2}-\d{2}$/.test(ts.trim()) ? `${ts.trim()}T00:00:00Z` : hasZone ? ts : `${ts}Z`).getTime();
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

export function shortTicker(symbol: string): string {
  return symbol.replace(/\.NS$/, "");
}

export function shortSector(name: string | null | undefined): string {
  return (name ?? "").replace(/^Nifty\s+/, "") || "—";
}
