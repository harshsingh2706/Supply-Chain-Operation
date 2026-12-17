"use client";

import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { COLORS, PIE_COLORS, axisTick, tooltipStyle } from "@/components/chartTheme";
import { FilterBar, useFilters, withQs } from "@/components/filters";
import { Card, DataTable, ErrorBlock, KpiCard, LoadingBlock, PageHeader, SeedPrompt } from "@/components/ui";
import type { CostAnalytics } from "@/lib/apiTypes";
import { hrs, num, pct, usd, usd2, usdCompact } from "@/lib/format";
import { useApi } from "@/lib/useApi";

export default function CostsPage() {
  const { qs } = useFilters();
  const { data, error, loading, reload } = useApi<CostAnalytics>(withQs("/api/analytics/cost", qs));
  const s = data?.optimization.summary;

  return (
    <>
      <PageHeader title="Cost analytics" description="Where transportation money goes, and how much of it the network could save. Savings are computed by re-pricing the same shipments on the cheapest paths found by the graph algorithms; nothing is assumed." />
      <FilterBar />
      <div className="mt-5 space-y-5">
        {loading && !data && <LoadingBlock />}
        {error && <ErrorBlock message={error} onRetry={reload} />}
        {data && data.totals.shipments === 0 && <SeedPrompt onSeeded={reload} />}
        {data && s && data.totals.shipments > 0 && (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <KpiCard label="Total spend" value={usd(data.totals.spend)} hint={`${num(data.totals.shipments)} costed shipments`} />
              <KpiCard label="Cost per tonne" value={usd2(data.totals.costPerTonne)} />
              <KpiCard label="Avg per shipment" value={usd2(data.totals.avgCostPerShipment)} />
              <KpiCard label="Potential savings" value={usd(s.costSavings)} tone={s.costSavings > 0 ? "good" : "default"} hint={`${pct(s.costSavingsPct)} of modelled freight`} />
              <KpiCard label="Delivery time effect" value={`${s.hoursReduction >= 0 ? "-" : "+"}${num(Math.abs(s.hoursReduction), 1)} h`} tone={s.hoursReduction >= 0 ? "good" : "warn"} hint={`${hrs(s.avgCurrentHours)} to ${hrs(s.avgOptimizedHours)} modelled transit`} />
            </div>

            <div className="grid gap-5 lg:grid-cols-3">
              <Card title="Cost components" className="lg:col-span-1">
                <ResponsiveContainer width="100%" height={250}>
                  <PieChart>
                    <Pie data={data.components} dataKey="value" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={1}>
                      {data.components.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                    </Pie>
                    <Tooltip {...tooltipStyle} formatter={(v) => usd(Number(v))} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                  </PieChart>
                </ResponsiveContainer>
              </Card>
              <Card title="Monthly spend and cost per tonne" className="lg:col-span-2">
                <ResponsiveContainer width="100%" height={250}>
                  <LineChart data={data.monthly} margin={{ left: -4, right: 8 }}>
                    <CartesianGrid stroke={COLORS.grid} vertical={false} />
                    <XAxis dataKey="month" tick={axisTick} />
                    <YAxis yAxisId="l" tick={axisTick} tickFormatter={(v: number) => usdCompact(v)} />
                    <YAxis yAxisId="r" orientation="right" tick={axisTick} tickFormatter={(v: number) => `$${v}`} />
                    <Tooltip {...tooltipStyle} formatter={(v) => usd(Number(v))} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line yAxisId="l" dataKey="spend" name="Spend" stroke={COLORS.navy} strokeWidth={2} />
                    <Line yAxisId="r" dataKey="costPerTonne" name="Cost per tonne" stroke={COLORS.teal} strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </Card>
            </div>

            <Card title="Current vs optimized freight by warehouse" subtitle="Modelled rate-card cost of the same shipments on current routes vs cost-optimal routes (late surcharges excluded)">
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={data.byWarehouse} margin={{ left: 0, right: 8 }}>
                  <CartesianGrid stroke={COLORS.grid} vertical={false} />
                  <XAxis dataKey="code" tick={axisTick} />
                  <YAxis tick={axisTick} tickFormatter={(v: number) => usdCompact(v)} />
                  <Tooltip {...tooltipStyle} formatter={(v) => usd(Number(v))} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="modelledCurrentFreight" name="Current routes" fill={COLORS.red} radius={[2, 2, 0, 0]} />
                  <Bar dataKey="modelledOptimizedFreight" name="Optimized routes" fill={COLORS.teal} radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </Card>

            <div className="grid gap-5 lg:grid-cols-3">
              <Card title="Routing pattern" className="lg:col-span-1">
                <DataTable
                  columns={[
                    { key: "n", header: "Pattern", render: (r) => r.name },
                    { key: "s", header: "Shipments", align: "right", render: (r) => num(r.shipments) },
                    { key: "t", header: "$/tonne", align: "right", render: (r) => usd2(r.costPerTonne) },
                  ]}
                  rows={data.routingPattern}
                  rowKey={(r) => r.name}
                />
              </Card>
              <Card title="Highest-spend lanes" subtitle="With the modelled saving from cost-optimal routing" className="lg:col-span-2">
                <DataTable
                  columns={[
                    { key: "l", header: "Lane", render: (r) => <span className="font-medium">{r.lane}</span> },
                    { key: "s", header: "Ships", align: "right", render: (r) => num(r.shipments) },
                    { key: "sp", header: "Spend", align: "right", render: (r) => usd(r.spend) },
                    { key: "t", header: "$/t", align: "right", render: (r) => usd(r.costPerTonne) },
                    { key: "c", header: "Current path", render: (r) => <span className="text-xs">{r.currentPath}</span> },
                    { key: "o", header: "Optimized path", render: (r) => <span className="text-xs">{r.optimizedPath === r.currentPath ? "same" : r.optimizedPath}</span> },
                    { key: "sv", header: "Saving", align: "right", render: (r) => <span className={r.potentialSavings > 0 ? "text-teal-700" : ""}>{usd(r.potentialSavings)}</span> },
                  ]}
                  rows={data.topLanes}
                  rowKey={(r) => r.lane}
                />
              </Card>
            </div>
            <p className="text-xs text-slate-500">{data.optimization.note}</p>
          </>
        )}
      </div>
    </>
  );
}
