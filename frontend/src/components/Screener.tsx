/** Anomaly Screener: client-side filters, sorting and Clear Filters over the loaded anomalies. */

import { ArrowDown, ArrowUp } from "lucide-react";
import { useMemo, useState } from "react";
import type { EnrichedAnomaly } from "../types";
import {
  categoryClass,
  EVENT_CATEGORIES,
  fmtDate,
  fmtNum,
  fmtPct,
  shortSector,
  shortTicker,
  signClass,
  TIER_ORDER,
  tierClass,
} from "../utils";
import { DistributionChart } from "./DistributionChart";

interface Filters {
  from: string;
  to: string;
  symbol: string;
  sector: string;
  tier: string;
  category: string;
  minMove: string;
  minZ: string;
  minVol: string;
}

const EMPTY: Filters = {
  from: "",
  to: "",
  symbol: "",
  sector: "",
  tier: "",
  category: "",
  minMove: "",
  minZ: "",
  minVol: "",
};

type SortKey = "date" | "symbol" | "move" | "z" | "vol" | "tier" | "category";

const TIER_RANK: Record<string, number> = { "High Signal": 3, "Medium Signal": 2, "Sector Signal": 1 };

function sortValue(a: EnrichedAnomaly, key: SortKey): number | string {
  switch (key) {
    case "date":
      return a.date;
    case "symbol":
      return a.symbol;
    case "move":
      return Math.abs(a.price_change_pct);
    case "z":
      return Math.abs(a.price_z_score);
    case "vol":
      return a.volume_ratio;
    case "tier":
      return TIER_RANK[a.signal_tier] ?? 0;
    case "category":
      return a.event_category ?? "";
  }
}

interface Props {
  anomalies: EnrichedAnomaly[];
  selected: EnrichedAnomaly | null;
  categoriesLoaded: number;
  categoriesTotal: number;
  onOpen: (a: EnrichedAnomaly) => void;
}

const inputStyle = {
  backgroundColor: "var(--bg-inset)",
  borderColor: "var(--border-hairline)",
  color: "var(--text-primary)",
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-[11px]" style={{ color: "var(--text-muted)" }}>
      {label}
      {children}
    </label>
  );
}

export function Screener({ anomalies, selected, categoriesLoaded, categoriesTotal, onOpen }: Props) {
  const [f, setF] = useState<Filters>(EMPTY);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "date", dir: -1 });
  const set = (patch: Partial<Filters>) => setF((prev) => ({ ...prev, ...patch }));
  const active = JSON.stringify(f) !== JSON.stringify(EMPTY);

  const symbols = useMemo(() => Array.from(new Set(anomalies.map((a) => a.symbol))).sort(), [anomalies]);
  const sectors = useMemo(
    () => Array.from(new Set(anomalies.map((a) => a.sector_name).filter((s): s is string => !!s))).sort(),
    [anomalies]
  );

  const rows = useMemo(() => {
    const num = (v: string) => (v.trim() === "" ? null : Number(v));
    const minMove = num(f.minMove);
    const minZ = num(f.minZ);
    const minVol = num(f.minVol);
    const out = anomalies.filter(
      (a) =>
        (!f.from || a.date >= f.from) &&
        (!f.to || a.date <= f.to) &&
        (!f.symbol || a.symbol === f.symbol) &&
        (!f.sector || a.sector_name === f.sector) &&
        (!f.tier || a.signal_tier === f.tier) &&
        (!f.category || a.event_category === f.category) &&
        (minMove == null || Number.isNaN(minMove) || Math.abs(a.price_change_pct) >= minMove) &&
        (minZ == null || Number.isNaN(minZ) || Math.abs(a.price_z_score) >= minZ) &&
        (minVol == null || Number.isNaN(minVol) || a.volume_ratio >= minVol)
    );
    return out.sort((x, y) => {
      const vx = sortValue(x, sort.key);
      const vy = sortValue(y, sort.key);
      const cmp = vx < vy ? -1 : vx > vy ? 1 : 0;
      return cmp * sort.dir || x.id - y.id;
    });
  }, [anomalies, f, sort]);

  const header = (key: SortKey, label: string, align = "text-left") => (
    <th className={`px-3 py-2.5 ${align}`}>
      <button
        onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : -1 }))}
        className="inline-flex items-center gap-1 font-medium hover:text-[color:var(--text-primary)]"
      >
        {label}
        {sort.key === key && (sort.dir === 1 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
      </button>
    </th>
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Anomaly screener</h1>
        <p className="mt-1 text-xs" style={{ color: "var(--text-secondary)" }}>
          Filters run on the {anomalies.length} most recent anomalies returned by the API.
          {categoriesTotal > 0 &&
            ` Event categories loaded for ${categoriesLoaded} of ${categoriesTotal}.`}
        </p>
      </div>

      <section
        style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" }}
        className="rounded-xl border p-4"
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-5">
          <Field label="From date">
            <input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} style={inputStyle} className="rounded-md border px-2 py-1.5 text-xs" />
          </Field>
          <Field label="To date">
            <input type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} style={inputStyle} className="rounded-md border px-2 py-1.5 text-xs" />
          </Field>
          <Field label="Stock">
            <select value={f.symbol} onChange={(e) => set({ symbol: e.target.value })} style={inputStyle} className="rounded-md border px-2 py-1.5 text-xs">
              <option value="">All stocks</option>
              {symbols.map((s) => (
                <option key={s} value={s}>
                  {shortTicker(s)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Sector">
            <select value={f.sector} onChange={(e) => set({ sector: e.target.value })} style={inputStyle} className="rounded-md border px-2 py-1.5 text-xs">
              <option value="">All sectors</option>
              {sectors.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Signal tier">
            <select value={f.tier} onChange={(e) => set({ tier: e.target.value })} style={inputStyle} className="rounded-md border px-2 py-1.5 text-xs">
              <option value="">All tiers</option>
              {TIER_ORDER.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Event category">
            <select value={f.category} onChange={(e) => set({ category: e.target.value })} style={inputStyle} className="rounded-md border px-2 py-1.5 text-xs">
              <option value="">All categories</option>
              {EVENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Min |price move| %">
            <input type="number" min="0" step="0.5" value={f.minMove} onChange={(e) => set({ minMove: e.target.value })} style={inputStyle} className="rounded-md border px-2 py-1.5 text-xs" />
          </Field>
          <Field label="Min |Z-score|">
            <input type="number" min="0" step="0.5" value={f.minZ} onChange={(e) => set({ minZ: e.target.value })} style={inputStyle} className="rounded-md border px-2 py-1.5 text-xs" />
          </Field>
          <Field label="Min volume ratio (x)">
            <input type="number" min="0" step="0.5" value={f.minVol} onChange={(e) => set({ minVol: e.target.value })} style={inputStyle} className="rounded-md border px-2 py-1.5 text-xs" />
          </Field>
          <div className="flex items-end">
            <button
              onClick={() => setF(EMPTY)}
              disabled={!active}
              style={{ borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
              className="w-full rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-[color:var(--bg-hover)] disabled:opacity-40"
            >
              Clear filters
            </button>
          </div>
        </div>
        <p className="mt-3 text-[11px]" style={{ color: "var(--text-muted)" }}>
          Showing {rows.length} of {anomalies.length}
        </p>
      </section>

      <section
        style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" }}
        className="overflow-hidden rounded-xl border"
      >
        {rows.length === 0 ? (
          <div className="p-8 text-center text-xs" style={{ color: "var(--text-muted)" }}>
            {anomalies.length === 0 ? "No anomalies detected." : "No anomalies match these filters."}
            {active && (
              <button onClick={() => setF(EMPTY)} className="ml-2 underline">
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full text-xs">
              <thead style={{ color: "var(--text-secondary)", borderColor: "var(--border-hairline)" }} className="border-b text-[11px]">
                <tr>
                  {header("date", "Date")}
                  {header("symbol", "Stock")}
                  <th className="px-3 py-2.5 text-left font-medium">Sector</th>
                  {header("move", "Move", "text-right")}
                  {header("z", "Z-score", "text-right")}
                  {header("vol", "Volume", "text-right")}
                  {header("tier", "Signal")}
                  {header("category", "Category")}
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr
                    key={a.id}
                    onClick={() => onOpen(a)}
                    style={{ borderColor: "var(--border-hairline)" }}
                    className={`cursor-pointer border-b last:border-b-0 hover:bg-[color:var(--bg-hover)] ${
                      selected?.id === a.id ? "bg-[color:var(--bg-hover)]" : ""
                    }`}
                  >
                    <td className="px-3 py-2.5 font-mono">{fmtDate(a.date)}</td>
                    <td className="px-3 py-2.5 font-semibold">{shortTicker(a.symbol)}</td>
                    <td className="px-3 py-2.5" style={{ color: "var(--text-secondary)" }}>
                      {shortSector(a.sector_name)}
                    </td>
                    <td className={`px-3 py-2.5 text-right font-mono ${signClass(a.price_change_pct)}`}>{fmtPct(a.price_change_pct)}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{fmtNum(a.price_z_score)}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{fmtNum(a.volume_ratio, "x")}</td>
                    <td className="px-3 py-2.5">
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] ${tierClass(a.signal_tier)}`}>{a.signal_tier}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] ${categoryClass(a.event_category)}`}>
                        {a.event_category ?? "—"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <DistributionChart anomalies={rows} selected={selected} />
    </div>
  );
}
