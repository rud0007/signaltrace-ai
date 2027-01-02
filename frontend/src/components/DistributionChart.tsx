/** Histogram of price move % or Z-score over the loaded anomalies; highlights the selected one. */

import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { AnomalyDetail } from "../types";

type Metric = "price_change_pct" | "price_z_score";

const METRICS: { key: Metric; label: string; unit: string }[] = [
  { key: "price_change_pct", label: "Return %", unit: "%" },
  { key: "price_z_score", label: "Z-score", unit: "" },
];

const BIN_COUNT = 10;

interface Props {
  anomalies: AnomalyDetail[];
  selected: AnomalyDetail | null;
}

export function DistributionChart({ anomalies, selected }: Props) {
  const [metric, setMetric] = useState<Metric>("price_change_pct");
  const meta = METRICS.find((m) => m.key === metric)!;

  const { bins, selectedValue } = useMemo(() => {
    const values = anomalies.map((a) => a[metric]).filter((v) => Number.isFinite(v));
    if (values.length === 0) return { bins: [], selectedValue: null as number | null };
    const min = Math.min(...values);
    const max = Math.max(...values);
    const width = (max - min) / BIN_COUNT || 1;
    const idx = (v: number) => Math.min(BIN_COUNT - 1, Math.max(0, Math.floor((v - min) / width)));
    const sel = selected && Number.isFinite(selected[metric]) ? selected[metric] : null;
    const selIdx = sel == null ? -1 : idx(sel);
    const out = Array.from({ length: BIN_COUNT }, (_, i) => ({
      label: `${(min + i * width).toFixed(1)}`,
      range: `${(min + i * width).toFixed(2)} to ${(min + (i + 1) * width).toFixed(2)}`,
      count: 0,
      hasSelected: i === selIdx,
    }));
    values.forEach((v) => {
      out[idx(v)].count += 1;
    });
    return { bins: out, selectedValue: sel };
  }, [anomalies, selected, metric]);

  return (
    <section
      style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" }}
      className="rounded-xl border p-4"
    >
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Distribution of {meta.label}</h2>
          <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
            {anomalies.length} loaded anomalies in {BIN_COUNT} equal-width bins
            {selectedValue != null && ` · selected anomaly ${selectedValue.toFixed(2)}${meta.unit} highlighted`}
          </p>
        </div>
        <div className="flex gap-1">
          {METRICS.map((m) => (
            <button
              key={m.key}
              onClick={() => setMetric(m.key)}
              style={
                metric === m.key
                  ? { backgroundColor: "var(--accent-primary)", color: "var(--accent-primary-text)" }
                  : { borderColor: "var(--border-hairline)", color: "var(--text-secondary)" }
              }
              className="rounded-md border border-transparent px-2.5 py-1 text-xs font-medium"
            >
              {m.label}
            </button>
          ))}
        </div>
      </header>
      {bins.length === 0 ? (
        <p className="py-10 text-center text-xs" style={{ color: "var(--text-muted)" }}>
          No anomalies to plot.
        </p>
      ) : (
        <div className="h-52 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={bins} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
              <XAxis dataKey="label" tick={{ fill: "var(--chart-axis)", fontSize: 10 }} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fill: "var(--chart-axis)", fontSize: 10 }} axisLine={false} tickLine={false} />
              <Tooltip
                cursor={{ fill: "var(--bg-hover)" }}
                contentStyle={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border-strong)",
                  borderRadius: 8,
                  fontSize: 12,
                  color: "var(--text-primary)",
                }}
                formatter={(value) => [`${value}`, "Anomalies"]}
                labelFormatter={(_, payload) => (payload?.[0]?.payload as { range?: string } | undefined)?.range ?? ""}
              />
              <Bar dataKey="count" radius={[3, 3, 0, 0]}>
                {bins.map((b, i) => (
                  <Cell key={i} fill={b.hasSelected ? "#e0a23a" : "#20b8cd"} fillOpacity={b.hasSelected ? 1 : 0.7} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
