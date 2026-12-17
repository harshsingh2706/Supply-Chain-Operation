"use client";

import Link from "next/link";
import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { COLORS, axisTick, tooltipStyle } from "@/components/chartTheme";
import { FilterBar, useFilters, withQs } from "@/components/filters";
import RouteMapLazy, { MapPath } from "@/components/RouteMapLazy";
import { Badge, Card, ErrorBlock, KpiCard, LoadingBlock, PageHeader, SeedPrompt } from "@/components/ui";
import type { NetworkPayload, Summary } from "@/lib/apiTypes";
import { hrs, num, pct, signed, usd, usdCompact } from "@/lib/format";
import { useApi } from "@/lib/useApi";

export default function OverviewPage() {
  const { qs, active } = useFilters();
  const { data, error, loading, reload } = useApi<Summary>(withQs("/api/dashboard/summary", qs));
  const net = useApi<NetworkPayload>("/api/routes");

  const paths = useMemo<MapPath[]>(() => {
    if (!data) return [];
    const out: MapPath[] = [];
    data.optimization.topLanes.slice(0, 5).forEach((l) => {
      const id = `${l.warehouseCode}-${l.destinationCode}`;
      out.push({ id: `o-${id}`, kind: "original", coords: l.current.nodes.map((n) => [n.lat, n.lon]), label: `Original ${l.current.label}` });
      out.push({ id: `p-${id}`, kind: "optimized", coords: l.optimized.nodes.map((n) => [n.lat, n.lon]), label: `Optimized ${l.optimized.label}` });
    });
    return out;
  }, [data]);

  return (
    <>
      <PageHeader title="Operations overview" description="Network-wide delivery performance, spend, utilization, bottlenecks and modelled savings. Every figure is computed from the shipments in the database." />
      <FilterBar />
      <div className="mt-5 space-y-5">
        {loading && !data && <LoadingBlock label="Computing dashboard metrics..." />}
        {error && <ErrorBlock message={error} onRetry={reload} />}
        {data?.empty && !active && <SeedPrompt onSeeded={reload} />}
        {data?.empty && active && <p className="rounded-lg border border-dashed border-slate-300 bg-white py-10 text-center text-sm text-slate-500">No shipments match the selected filters.</p>}
        {data && !data.empty && <Dashboard data={data} paths={paths} nodes={net.data?.nodes ?? []} />}
      </div>
    </>
  );
}

function Dashboard({ data, paths, nodes }: { data: Summary; paths: MapPath[]; nodes: NetworkPayload["nodes"] }) {
  const k = data.kpis;
  const o = data.optimization.summary;
  const lanes = data.optimization.topLanes;
  const costBars = lanes.map((l) => ({ lane: `${l.warehouseCode.replace("W-", "")}>${l.destinationCode.replace("T-", "")}`, Current: l.currentCost, Optimized: l.optimizedCost }));

  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiCard label="Total shipments" value={num(k.totalShipments)} hint={`${num(k.deliveredShipments)} delivered · ${num(k.cancelled)} cancelled`} />
        <KpiCard label="Transportation spend" value={usd(k.totalSpend)} hint={`${usd(k.costPerTonne)} per tonne · ${usd(k.lateSurcharges)} late surcharges`} />
        <KpiCard label="Avg delivery time" value={hrs(k.avgDeliveryHours)} hint="Order to delivery, delivered shipments" />
        <KpiCard label="On-time delivery" value={pct(k.onTimePct)} tone={k.onTimePct >= 95 ? "good" : k.onTimePct >= 90 ? "default" : "warn"} hint={`${num(k.lateDelivered)} late deliveries`} />
        <KpiCard label="Warehouse utilization" value={pct(k.avgWarehouseUtilizationPct)} hint={`Peak week: ${pct(k.peakWarehouseUtilizationPct)} of throughput capacity`} tone={k.peakWarehouseUtilizationPct >= 95 ? "warn" : "default"} />
        <KpiCard label="Bottlenecks identified" value={num(k.bottleneckCount)} hint={`${num(k.highSeverityBottlenecks)} high severity`} tone={k.highSeverityBottlenecks > 0 ? "bad" : "good"} />
        <KpiCard label="Estimated savings" value={usd(k.estimatedSavings)} tone={k.estimatedSavings > 0 ? "good" : "default"} hint={`${pct(k.estimatedSavingsPct)} of modelled freight (cost-optimal routing)`} />
        <KpiCard label="Transit time effect" value={`${signed(-k.hoursReductionPct)}%`} tone={k.hoursReductionPct >= 0 ? "good" : "warn"} hint="Modelled change if cost-optimal routes are adopted" />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Delivery performance trend" subtitle="Weekly on-time rate and average order-to-delivery time">
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={data.trends} margin={{ left: -10, right: 8 }}>
              <CartesianGrid stroke={COLORS.grid} vertical={false} />
              <XAxis dataKey="week" tick={axisTick} tickFormatter={(w: string) => w.slice(5)} minTickGap={24} />
              <YAxis yAxisId="l" domain={[60, 100]} tick={axisTick} unit="%" />
              <YAxis yAxisId="r" orientation="right" tick={axisTick} unit="h" />
              <Tooltip {...tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Line yAxisId="l" type="monotone" dataKey="onTimePct" name="On-time %" stroke={COLORS.teal} strokeWidth={2} dot={false} connectNulls />
              <Line yAxisId="r" type="monotone" dataKey="avgLeadHours" name="Avg delivery (h)" stroke={COLORS.navy} strokeWidth={2} dot={false} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Weekly volume and spend" subtitle="Shipments ordered and transportation expenditure">
          <ResponsiveContainer width="100%" height={260}>
            <ComposedChart data={data.trends} margin={{ left: -4, right: 8 }}>
              <CartesianGrid stroke={COLORS.grid} vertical={false} />
              <XAxis dataKey="week" tick={axisTick} tickFormatter={(w: string) => w.slice(5)} minTickGap={24} />
              <YAxis yAxisId="l" tick={axisTick} />
              <YAxis yAxisId="r" orientation="right" tick={axisTick} tickFormatter={(v: number) => usdCompact(v)} />
              <Tooltip {...tooltipStyle} formatter={(v, n) => (n === "Spend" ? usd(Number(v)) : num(Number(v)))} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar yAxisId="l" dataKey="shipments" name="Shipments" fill={COLORS.slate} radius={[2, 2, 0, 0]} />
              <Line yAxisId="r" type="monotone" dataKey="spend" name="Spend" stroke={COLORS.navy} strokeWidth={2} dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </Card>

        <Card title="Warehouse performance" subtitle="Average processing and order-to-delivery hours">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={data.warehouses} margin={{ left: -10, right: 8 }}>
              <CartesianGrid stroke={COLORS.grid} vertical={false} />
              <XAxis dataKey="code" tick={axisTick} />
              <YAxis tick={axisTick} unit="h" />
              <Tooltip {...tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="avgProcessingHours" name="Processing (h)" fill={COLORS.blue} radius={[2, 2, 0, 0]} />
              <Bar dataKey="avgLeadHours" name="Order to delivery (h)" fill={COLORS.navy} radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Warehouse capacity utilization" subtitle="Average vs peak-week outbound throughput (85% = attention threshold)">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={data.warehouses} margin={{ left: -10, right: 8 }}>
              <CartesianGrid stroke={COLORS.grid} vertical={false} />
              <XAxis dataKey="code" tick={axisTick} />
              <YAxis tick={axisTick} unit="%" domain={[0, 110]} />
              <Tooltip {...tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <ReferenceLine y={85} stroke={COLORS.amber} strokeDasharray="4 4" />
              <Bar dataKey="avgUtilizationPct" name="Average %" fill={COLORS.slate} radius={[2, 2, 0, 0]} />
              <Bar dataKey="peakUtilizationPct" name="Peak week %" fill={COLORS.navy} radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Card>

        <Card title="Cost comparison: current vs optimized" subtitle={`Top rerouted lanes by savings · total ${usd(o.costSavings)} (${pct(o.costSavingsPct)}) across ${o.reroutedLanes} lanes`}>
          {costBars.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">Current routing is already cost-optimal.</p>
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={costBars} margin={{ left: 0, right: 8 }}>
                <CartesianGrid stroke={COLORS.grid} vertical={false} />
                <XAxis dataKey="lane" tick={axisTick} />
                <YAxis tick={axisTick} tickFormatter={(v: number) => usdCompact(v)} />
                <Tooltip {...tooltipStyle} formatter={(v) => usd(Number(v))} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="Current" fill={COLORS.red} radius={[2, 2, 0, 0]} />
                <Bar dataKey="Optimized" fill={COLORS.teal} radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </Card>
        <Card title="Top bottlenecks" subtitle="Highest severity findings" action={<Link href="/bottlenecks" className="text-xs font-medium text-blue-700 hover:underline">View all</Link>}>
          {data.topBottlenecks.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No bottlenecks detected.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.topBottlenecks.map((b) => (
                <li key={b.id} className="py-2.5">
                  <div className="flex items-center gap-2">
                    <Badge tone={b.severity}>{b.severity}</Badge>
                    <span className="text-sm font-medium text-slate-900">{b.entityCode}</span>
                    <span className="text-xs text-slate-500">{b.metric}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-slate-600">{b.explanation}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Geographic route map" subtitle="Dashed red = original routing, solid teal = cost-optimal routing for the five highest-saving lanes" action={<Link href="/routes" className="text-xs font-medium text-blue-700 hover:underline">Open route optimization</Link>}>
        <RouteMapLazy nodes={nodes} paths={paths} />
      </Card>
    </>
  );
}
