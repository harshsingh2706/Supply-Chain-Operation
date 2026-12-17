"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { COLORS, axisTick, tooltipStyle } from "@/components/chartTheme";
import { FilterBar, useFilters, withQs } from "@/components/filters";
import { Badge, Card, ErrorBlock, KpiCard, LoadingBlock, PageHeader, SeedPrompt } from "@/components/ui";
import type { BottleneckReport } from "@/lib/apiTypes";
import { num } from "@/lib/format";
import { useApi } from "@/lib/useApi";

const CATEGORY_LABEL: Record<string, string> = {
  warehouse_processing: "Warehouse processing",
  delivery_delay: "Delivery delays",
  high_cost_route: "High-cost routes",
  capacity: "Capacity utilization",
  inventory_shortage: "Inventory shortages",
  distribution_inefficiency: "Distribution inefficiency",
};

export default function BottlenecksPage() {
  const { qs } = useFilters();
  const { data, error, loading, reload } = useApi<BottleneckReport>(withQs("/api/analytics/bottlenecks", qs));
  const [cat, setCat] = useState("all");
  const list = data?.bottlenecks.filter((b) => cat === "all" || b.category === cat) ?? [];

  return (
    <>
      <PageHeader title="Bottleneck analysis" description="Statistical detection of operational constraints. Each finding states the metric, the baseline it was tested against, the test statistic that triggered it, and why it matters." />
      <FilterBar hide={["status"]} />
      <div className="mt-5 space-y-5">
        {loading && !data && <LoadingBlock label="Running statistical tests..." />}
        {error && <ErrorBlock message={error} onRetry={reload} />}
        {data && data.summary.sampleSize === 0 && <SeedPrompt onSeeded={reload} />}
        {data && data.summary.sampleSize > 0 && (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <KpiCard label="Bottlenecks" value={num(data.summary.total)} hint={`${num(data.summary.sampleSize)} shipments analysed`} />
              <KpiCard label="High severity" value={num(data.summary.high)} tone={data.summary.high > 0 ? "bad" : "good"} />
              <KpiCard label="Medium severity" value={num(data.summary.medium)} tone={data.summary.medium > 0 ? "warn" : "default"} />
              <KpiCard label="Low severity" value={num(data.summary.low)} />
            </div>

            <Card title="Capacity utilization" subtitle="Peak-week outbound throughput vs daily capacity (85% attention threshold)">
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={data.utilization} margin={{ left: -10, right: 8 }}>
                  <CartesianGrid stroke={COLORS.grid} vertical={false} />
                  <XAxis dataKey="code" tick={axisTick} />
                  <YAxis tick={axisTick} unit="%" domain={[0, 110]} />
                  <Tooltip {...tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <ReferenceLine y={85} stroke={COLORS.amber} strokeDasharray="4 4" />
                  <Bar dataKey="avgUtilizationPct" name="Average %" fill={COLORS.slate} radius={[2, 2, 0, 0]} />
                  <Bar dataKey="peakUtilizationPct" name="Peak week %" fill={COLORS.navy} radius={[2, 2, 0, 0]} />
                  <Bar dataKey="storageUtilizationPct" name="Storage fill %" fill={COLORS.blue} radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </Card>

            <div className="flex flex-wrap gap-2" role="group" aria-label="Category filter">
              {["all", ...Object.keys(CATEGORY_LABEL)].map((c) => {
                const count = c === "all" ? data.summary.total : data.summary.byCategory[c as keyof typeof data.summary.byCategory];
                return (
                  <button key={c} onClick={() => setCat(c)} aria-pressed={cat === c} className={`rounded-full border px-3 py-1 text-xs font-medium ${cat === c ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
                    {c === "all" ? "All" : CATEGORY_LABEL[c]} ({count})
                  </button>
                );
              })}
            </div>

            {list.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 bg-white py-10 text-center text-sm text-slate-500">No bottlenecks in this category.</p>}
            <ul className="space-y-3">
              {list.map((b) => (
                <li key={b.id} className="rounded-lg border border-slate-200 bg-white p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={b.severity}>{b.severity}</Badge>
                    <span className="text-sm font-semibold text-slate-900">{b.entityCode}</span>
                    <span className="text-sm text-slate-500">{b.entityName}</span>
                    <span className="ml-auto text-xs text-slate-500">{CATEGORY_LABEL[b.category]}</span>
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-3 text-sm md:max-w-xl">
                    <div><p className="text-xs text-slate-500">{b.metric}</p><p className="font-semibold tabular-nums">{num(b.value, 2)} <span className="text-xs font-normal text-slate-500">{b.unit}</span></p></div>
                    <div><p className="text-xs text-slate-500">Baseline</p><p className="font-semibold tabular-nums">{num(b.baseline, 2)}</p></div>
                    <div><p className="text-xs text-slate-500">{b.statistic.name}</p><p className="font-semibold tabular-nums">{num(b.statistic.value, 1)}</p></div>
                  </div>
                  <p className="mt-3 text-sm text-slate-700"><span className="font-medium text-slate-900">Why detected: </span>{b.explanation}</p>
                  <p className="mt-1.5 text-sm text-slate-700"><span className="font-medium text-slate-900">Recommended action: </span>{b.recommendation}</p>
                </li>
              ))}
            </ul>

            <Card title="Methodology">
              <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">{data.summary.methodology.map((m) => <li key={m}>{m}</li>)}</ul>
            </Card>
          </>
        )}
      </div>
    </>
  );
}
