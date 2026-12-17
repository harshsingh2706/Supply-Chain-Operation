"use client";

import { useState } from "react";
import { FilterBar, useFilters, withQs } from "@/components/filters";
import { Badge, Card, ErrorBlock, KpiCard, LoadingBlock, PageHeader, SeedPrompt, inputCls } from "@/components/ui";
import type { ReportData } from "@/lib/apiTypes";
import { hrs, num, pct, usd } from "@/lib/format";
import { useApi } from "@/lib/useApi";

const SECTIONS = [
  { id: "all", label: "Full report" },
  { id: "performance", label: "Operational performance" },
  { id: "cost", label: "Cost analysis" },
  { id: "bottlenecks", label: "Bottleneck analysis" },
  { id: "optimization", label: "Route optimization" },
  { id: "recommendations", label: "Recommendations" },
];

export default function ReportsPage() {
  const { qs } = useFilters();
  const [section, setSection] = useState("all");
  const { data, error, loading, reload } = useApi<ReportData>(withQs("/api/reports/export?format=json", qs));
  const link = (format: string) => withQs(`/api/reports/export?format=${format}&section=${section}`, qs);
  const btn = "inline-flex items-center rounded-md px-3.5 py-2 text-sm font-medium";

  return (
    <>
      <PageHeader title="Reports" description="Generate operational, cost, bottleneck and optimization reports from live data and export them as CSV or PDF. Active filters apply to the export." />
      <FilterBar />
      <Card className="mt-5" title="Export">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Section
            <select className={inputCls} value={section} onChange={(e) => setSection(e.target.value)}>
              {SECTIONS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
          <a href={link("csv")} className={`${btn} bg-slate-900 text-white hover:bg-slate-700`} download>Download CSV</a>
          <a href={link("pdf")} className={`${btn} bg-slate-900 text-white hover:bg-slate-700`} download>Download PDF</a>
          <a href={link("json")} className={`${btn} border border-slate-300 bg-white text-slate-800 hover:bg-slate-50`} target="_blank" rel="noreferrer">View JSON</a>
        </div>
      </Card>

      <div className="mt-5 space-y-5">
        {loading && !data && <LoadingBlock label="Building report..." />}
        {error && <ErrorBlock message={error} onRetry={reload} />}
        {data && data.dataset.shipments === 0 && <SeedPrompt onSeeded={reload} />}
        {data && data.dataset.shipments > 0 && (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <KpiCard label="Shipments" value={num(data.kpis.totalShipments)} hint={data.dataset.period ? `${data.dataset.period.from} to ${data.dataset.period.to}` : undefined} />
              <KpiCard label="On-time delivery" value={pct(data.kpis.onTimePct)} />
              <KpiCard label="Avg delivery time" value={hrs(data.kpis.avgDeliveryHours)} />
              <KpiCard label="Modelled savings" value={usd(data.optimization.cost.costSavings)} tone="good" hint={`${pct(data.optimization.cost.costSavingsPct)} of freight`} />
            </div>
            <Card title="Improvement recommendations" subtitle="Generated from computed optimization and bottleneck results">
              <ol className="space-y-4">
                {data.recommendations.map((r, i) => (
                  <li key={i} className="border-b border-slate-100 pb-4 last:border-0 last:pb-0">
                    <div className="flex items-center gap-2"><Badge tone={r.priority}>{r.priority}</Badge><p className="text-sm font-semibold text-slate-900">{r.title}</p></div>
                    <p className="mt-1.5 text-sm text-slate-700">{r.detail}</p>
                    {r.impact && <p className="mt-1 text-sm font-medium text-teal-700">Impact: {r.impact}</p>}
                  </li>
                ))}
              </ol>
            </Card>
          </>
        )}
      </div>
    </>
  );
}
