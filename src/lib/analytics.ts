import { BottleneckReport, detectBottlenecks } from "./bottlenecks";
import type { AnalyticsContext } from "./data";
import { Algorithm, Objective } from "./graph/graph";
import { OptimizationResult, optimizeRoutes } from "./optimizer";
import { groupBy, mean, pct, round, sum } from "./stats";
import {
  DAY_MS,
  ShipmentRecord,
  isActiveShipment,
  isDelivered,
  isLateDelivered,
  leadTimeHours,
} from "./types";

/* ------------------------------ helpers ------------------------------ */

export function weekStart(d: Date): string {
  const day = d.getUTCDay(); // 0 = Sunday
  const diff = (day + 6) % 7; // days since Monday
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff)).toISOString().slice(0, 10);
}
export const monthKey = (d: Date): string => d.toISOString().slice(0, 7);

export interface DeliveryStats {
  shipments: number;
  delivered: number;
  onTime: number;
  onTimePct: number;
  avgLeadHours: number;
  avgProcessingHours: number;
  avgTransitHours: number;
  spend: number;
  tonnes: number;
}

export function deliveryStats(list: ShipmentRecord[]): DeliveryStats {
  const delivered = list.filter(isDelivered);
  const onTime = delivered.filter((s) => !isLateDelivered(s)).length;
  const active = list.filter(isActiveShipment);
  return {
    shipments: list.length,
    delivered: delivered.length,
    onTime,
    onTimePct: round(pct(onTime, delivered.length), 1),
    avgLeadHours: round(mean(delivered.map((s) => leadTimeHours(s)!)), 1),
    avgProcessingHours: round(mean(active.map((s) => s.processingHours)), 1),
    avgTransitHours: round(mean(delivered.map((s) => s.transitHours ?? 0)), 1),
    spend: round(sum(list.map((s) => s.totalCost)), 2),
    tonnes: round(sum(active.map((s) => s.weightKg / 1000)), 1),
  };
}

export function runOptimization(
  ctx: AnalyticsContext,
  objective: Objective = "cost",
  algorithm: Algorithm = "dijkstra",
  excludeModes: string[] = [],
): OptimizationResult {
  return optimizeRoutes(
    ctx.net.graph,
    ctx.shipments.filter(isActiveShipment).map((s) => ({
      id: s.id, warehouseId: s.warehouseId, destinationId: s.destinationId, weightKg: s.weightKg, routeIds: s.routeIds,
    })),
    objective,
    algorithm,
    { excludeModes },
  );
}

export function runBottlenecks(ctx: AnalyticsContext, opt?: OptimizationResult): BottleneckReport {
  const { net, filters } = ctx;
  const lanes = (opt ?? runOptimization(ctx, "cost")).lanes;
  return detectBottlenecks({
    graph: net.graph,
    warehouses: filters.warehouseId ? net.warehouses.filter((w) => w.id === filters.warehouseId) : net.warehouses,
    dcs: net.dcs,
    destinations: net.destinations,
    shipments: ctx.shipments,
    inventory: ctx.inventory,
    lanes,
  });
}

function warehouseComparison(ctx: AnalyticsContext, bn: BottleneckReport) {
  const util = new Map(bn.utilization.filter((u) => u.type === "warehouse").map((u) => [u.id, u]));
  const byW = groupBy(ctx.shipments, (s) => s.warehouseId);
  return ctx.net.warehouses
    .filter((w) => !ctx.filters.warehouseId || w.id === ctx.filters.warehouseId)
    .map((w) => {
      const list = byW.get(w.id) ?? [];
      const st = deliveryStats(list);
      const u = util.get(w.id);
      return {
        id: w.id,
        code: w.code,
        name: w.name,
        city: w.city,
        state: w.state,
        shipments: st.shipments,
        onTimePct: st.onTimePct,
        avgLeadHours: st.avgLeadHours,
        avgProcessingHours: st.avgProcessingHours,
        avgTransitHours: st.avgTransitHours,
        spend: st.spend,
        tonnes: st.tonnes,
        costPerTonne: st.tonnes > 0 ? round(st.spend / st.tonnes, 2) : 0,
        capacityTonnesPerDay: w.dailyCapacityTonnes,
        avgUtilizationPct: u?.avgUtilizationPct ?? 0,
        peakUtilizationPct: u?.peakUtilizationPct ?? 0,
        storageUtilizationPct: u?.storageUtilizationPct ?? null,
      };
    });
}

function weeklyTrend(list: ShipmentRecord[]) {
  const weeks = groupBy(list, (s) => weekStart(s.orderedAt));
  return [...weeks.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, g]) => {
      const st = deliveryStats(g);
      return {
        week,
        shipments: st.shipments,
        onTimePct: st.delivered > 0 ? st.onTimePct : null,
        avgLeadHours: st.delivered > 0 ? st.avgLeadHours : null,
        spend: st.spend,
      };
    });
}

/* ------------------------------ dashboard summary ------------------------------ */

export function buildSummary(ctx: AnalyticsContext) {
  const list = ctx.shipments;
  const st = deliveryStats(list);
  const opt = runOptimization(ctx, "cost");
  const bn = runBottlenecks(ctx, opt);
  const wh = warehouseComparison(ctx, bn);
  const statusBreakdown = ["delivered", "in_transit", "delayed", "cancelled"].map((status) => ({
    status,
    count: list.filter((s) => s.status === status).length,
  }));
  const times = list.map((s) => s.orderedAt.getTime());
  const whUtil = bn.utilization.filter((u) => u.type === "warehouse");
  const active = list.filter(isActiveShipment);
  const totalTonnes = sum(active.map((s) => s.weightKg / 1000));

  return {
    empty: list.length === 0,
    filters: ctx.filters,
    dataPeriod: list.length
      ? { from: new Date(Math.min(...times)).toISOString().slice(0, 10), to: new Date(Math.max(...times)).toISOString().slice(0, 10) }
      : null,
    kpis: {
      totalShipments: list.length,
      activeShipments: active.length,
      deliveredShipments: st.delivered,
      lateDelivered: st.delivered - st.onTime,
      inTransit: statusBreakdown.find((s) => s.status === "in_transit")!.count,
      overdueInTransit: statusBreakdown.find((s) => s.status === "delayed")!.count,
      cancelled: statusBreakdown.find((s) => s.status === "cancelled")!.count,
      totalSpend: st.spend,
      lateSurcharges: round(sum(list.map((s) => s.surchargeCost)), 2),
      costPerTonne: totalTonnes > 0 ? round(st.spend / totalTonnes, 2) : 0,
      avgDeliveryHours: st.avgLeadHours,
      onTimePct: st.onTimePct,
      avgWarehouseUtilizationPct: round(mean(whUtil.map((u) => u.avgUtilizationPct)), 1),
      peakWarehouseUtilizationPct: whUtil.length ? Math.max(...whUtil.map((u) => u.peakUtilizationPct)) : 0,
      bottleneckCount: bn.summary.total,
      highSeverityBottlenecks: bn.summary.high,
      estimatedSavings: opt.summary.costSavings,
      estimatedSavingsPct: opt.summary.costSavingsPct,
      hoursReductionPct: opt.summary.hoursReductionPct,
    },
    trends: weeklyTrend(list),
    warehouses: wh,
    statusBreakdown,
    optimization: { summary: opt.summary, topLanes: opt.lanes.filter((l) => l.rerouted).slice(0, 8) },
    topBottlenecks: bn.bottlenecks.slice(0, 5),
  };
}

/* ------------------------------ performance ------------------------------ */

export function buildPerformance(ctx: AnalyticsContext) {
  const list = ctx.shipments;
  const overall = deliveryStats(list);
  const bn = runBottlenecks(ctx);
  const dests = groupBy(list, (s) => s.destinationId);
  const byDestination = ctx.net.destinations
    .map((d) => {
      const g = dests.get(d.id) ?? [];
      const st = deliveryStats(g);
      const lateRate = round(100 - st.onTimePct, 1);
      return { id: d.id, code: d.code, city: d.city, state: d.state, ...st, lateRatePct: st.delivered ? lateRate : null };
    })
    .filter((d) => d.shipments > 0)
    .sort((a, b) => (b.lateRatePct ?? -1) - (a.lateRatePct ?? -1));
  const bins = [0, 24, 48, 72, 96, 120, 144];
  const lead = list.filter(isDelivered).map((s) => leadTimeHours(s)!);
  const histogram = bins.map((lo, i) => {
    const hi = bins[i + 1] ?? Infinity;
    return {
      label: hi === Infinity ? `${lo}h+` : `${lo}-${hi}h`,
      count: lead.filter((h) => h >= lo && h < hi).length,
    };
  });
  const byDc = ctx.net.dcs.map((d) => {
    const g = list.filter((s) => s.dcId === d.id && s.dcDwellHours > 0);
    return { id: d.id, code: d.code, name: d.name, shipments: g.length, avgDwellHours: round(mean(g.map((s) => s.dcDwellHours)), 1) };
  });
  return {
    overall,
    weekly: weeklyTrend(list),
    byWarehouse: warehouseComparison(ctx, bn),
    byDestination,
    byDistributionCenter: byDc,
    leadTimeHistogram: histogram,
    statusBreakdown: ["delivered", "in_transit", "delayed", "cancelled"].map((status) => ({
      status,
      count: list.filter((s) => s.status === status).length,
    })),
  };
}

/* ------------------------------ cost analytics ------------------------------ */

export function buildCostAnalytics(ctx: AnalyticsContext) {
  const list = ctx.shipments.filter((s) => s.totalCost > 0);
  const opt = runOptimization(ctx, "cost");
  const total = sum(list.map((s) => s.totalCost));
  const tonnes = sum(list.map((s) => s.weightKg / 1000));
  const components = [
    { name: "Fuel", value: round(sum(list.map((s) => s.fuelCost)), 2) },
    { name: "Labor", value: round(sum(list.map((s) => s.laborCost)), 2) },
    { name: "Tolls", value: round(sum(list.map((s) => s.tollCost)), 2) },
    { name: "Handling", value: round(sum(list.map((s) => s.handlingCost)), 2) },
    { name: "Late surcharges", value: round(sum(list.map((s) => s.surchargeCost)), 2) },
  ];
  const monthly = [...groupBy(list, (s) => monthKey(s.orderedAt)).entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, g]) => ({
      month,
      spend: round(sum(g.map((s) => s.totalCost)), 2),
      shipments: g.length,
      costPerTonne: round(sum(g.map((s) => s.totalCost)) / Math.max(1e-9, sum(g.map((s) => s.weightKg / 1000))), 2),
    }));

  const lanesByWarehouse = groupBy(opt.lanes, (l) => l.warehouseId);
  const byWarehouse = ctx.net.warehouses
    .filter((w) => !ctx.filters.warehouseId || w.id === ctx.filters.warehouseId)
    .map((w) => {
      const g = list.filter((s) => s.warehouseId === w.id);
      const lanes = lanesByWarehouse.get(w.id) ?? [];
      const cur = sum(lanes.map((l) => l.currentCost));
      const best = sum(lanes.map((l) => l.optimizedCost));
      return {
        code: w.code,
        name: w.name,
        spend: round(sum(g.map((s) => s.totalCost)), 2),
        modelledCurrentFreight: round(cur, 2),
        modelledOptimizedFreight: round(best, 2),
        savings: round(cur - best, 2),
        savingsPct: cur > 0 ? round(((cur - best) / cur) * 100, 1) : 0,
      };
    })
    .filter((w) => w.spend > 0);

  const laneSpend = [...groupBy(list, (s) => `${s.warehouseId}:${s.destinationId}`).entries()]
    .map(([key, g]) => {
      const lane = opt.lanes.find((l) => `${l.warehouseId}:${l.destinationId}` === key);
      const t = sum(g.map((s) => s.weightKg / 1000));
      return {
        lane: lane ? `${lane.warehouseCode} > ${lane.destinationCode}` : key,
        shipments: g.length,
        spend: round(sum(g.map((s) => s.totalCost)), 2),
        costPerTonne: t > 0 ? round(sum(g.map((s) => s.totalCost)) / t, 2) : 0,
        currentPath: lane?.current.label ?? "",
        optimizedPath: lane?.optimized.label ?? "",
        potentialSavings: lane?.costSavings ?? 0,
      };
    })
    .sort((a, b) => b.spend - a.spend)
    .slice(0, 15);

  const direct = list.filter((s) => s.dcId === null);
  const viaDc = list.filter((s) => s.dcId !== null);
  const pattern = (name: string, g: ShipmentRecord[]) => {
    const t = sum(g.map((s) => s.weightKg / 1000));
    return { name, shipments: g.length, spend: round(sum(g.map((s) => s.totalCost)), 2), costPerTonne: t > 0 ? round(sum(g.map((s) => s.totalCost)) / t, 2) : 0 };
  };

  return {
    totals: {
      spend: round(total, 2),
      shipments: list.length,
      tonnes: round(tonnes, 1),
      costPerTonne: tonnes > 0 ? round(total / tonnes, 2) : 0,
      avgCostPerShipment: list.length ? round(total / list.length, 2) : 0,
    },
    components,
    monthly,
    byWarehouse,
    topLanes: laneSpend,
    routingPattern: [pattern("Direct (no DC)", direct), pattern("Via distribution center", viaDc)].filter((p) => p.shipments > 0),
    optimization: {
      summary: opt.summary,
      note:
        "Savings compare the rate-card freight cost of each lane's current route against the cheapest path found by Dijkstra, applied to the same shipments. Late-delivery surcharges are excluded from the comparison.",
      lanes: opt.lanes.slice(0, 15),
    },
  };
}
