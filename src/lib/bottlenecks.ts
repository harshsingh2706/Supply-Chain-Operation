import { Graph } from "./graph/graph";
import { LaneResult } from "./optimizer";
import { haversineKm } from "./geo";
import { groupBy, mean, median, pct, round, sum, twoProportionZ, upperFence, welchZ } from "./stats";
import {
  DAY_MS,
  InventoryRecord,
  ShipmentRecord,
  isActiveShipment,
  isCompletedOrOverdue,
  isLate,
} from "./types";

export type BottleneckCategory =
  | "warehouse_processing"
  | "delivery_delay"
  | "high_cost_route"
  | "capacity"
  | "inventory_shortage"
  | "distribution_inefficiency";
export type Severity = "high" | "medium" | "low";

export interface Bottleneck {
  id: string;
  category: BottleneckCategory;
  entityType: "warehouse" | "distribution_center" | "destination" | "lane";
  entityCode: string;
  entityName: string;
  severity: Severity;
  metric: string;
  value: number;
  baseline: number;
  unit: string;
  /** Test statistic that triggered the flag (z-score, Tukey fence ratio, utilization, ...). */
  statistic: { name: string; value: number };
  explanation: string;
  recommendation: string;
}

export interface UtilizationRow {
  type: "warehouse" | "distribution_center";
  id: number;
  code: string;
  name: string;
  avgDailyTonnes: number;
  peakDailyTonnes: number;
  capacityTonnes: number;
  avgUtilizationPct: number;
  peakUtilizationPct: number;
  storageUtilizationPct: number | null;
}

export interface BottleneckReport {
  bottlenecks: Bottleneck[];
  utilization: UtilizationRow[];
  summary: {
    total: number;
    high: number;
    medium: number;
    low: number;
    byCategory: Record<BottleneckCategory, number>;
    sampleSize: number;
    methodology: string[];
  };
}

export interface BottleneckInput {
  graph: Graph;
  warehouses: { id: number; code: string; name: string; city: string; dailyCapacityTonnes: number; storageCapacityUnits: number }[];
  dcs: { id: number; code: string; name: string; dailyCapacityTonnes: number }[];
  destinations: { id: number; code: string; name: string; city: string }[];
  shipments: ShipmentRecord[];
  inventory: InventoryRecord[];
  /** Cost-objective optimization lanes (used to quantify high-cost routes). */
  lanes?: LaneResult[];
}

export const THRESHOLDS = {
  z: 3,
  minSamples: 20,
  processingUplift: 0.15,
  lateRatePointDiff: 5,
  capacityPeak: 0.85,
  capacityPeakHigh: 0.95,
  storage: 0.9,
  dwellUplift: 0.25,
  circuityMin: 2.0,
  circuityExcessKm: 900,
  minLaneShipments: 5,
};

const sevOrder: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
const f1 = (n: number) => round(n, 1).toLocaleString("en-US");
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export function detectBottlenecks(input: BottleneckInput): BottleneckReport {
  const { graph, warehouses, dcs, destinations, inventory, lanes } = input;
  const active = input.shipments.filter(isActiveShipment);
  const out: Bottleneck[] = [];
  const T = THRESHOLDS;

  /* 1. Warehouse processing delays (Welch z-test, warehouse vs the rest) */
  for (const w of warehouses) {
    const a = active.filter((s) => s.warehouseId === w.id).map((s) => s.processingHours);
    const b = active.filter((s) => s.warehouseId !== w.id).map((s) => s.processingHours);
    if (a.length < T.minSamples || b.length < T.minSamples) continue;
    const z = welchZ(a, b);
    const ma = mean(a);
    const mb = mean(b);
    const uplift = mb > 0 ? ma / mb - 1 : 0;
    if (z >= T.z && uplift >= T.processingUplift) {
      const severity: Severity = z >= 8 || uplift >= 0.5 ? "high" : z >= 5 || uplift >= 0.3 ? "medium" : "low";
      out.push({
        id: `proc-${w.code}`,
        category: "warehouse_processing",
        entityType: "warehouse",
        entityCode: w.code,
        entityName: w.name,
        severity,
        metric: "Mean order-to-dispatch time",
        value: round(ma, 2),
        baseline: round(mb, 2),
        unit: "hours",
        statistic: { name: "Welch z", value: round(z, 1) },
        explanation: `${w.name} takes ${f1(ma)} h on average to process orders versus ${f1(mb)} h at all other warehouses (+${f1(uplift * 100)}%). A Welch z-test over ${a.length} vs ${b.length} shipments gives z = ${f1(z)} (threshold ${T.z}), so the gap is very unlikely to be noise.`,
        recommendation: `Audit pick/pack staffing and wave planning at ${w.code}. Closing half of the gap would remove ~${f1((ma - mb) / 2)} h from every order handled there.`,
      });
    }
  }

  /* 2. Delivery delays by destination (two-proportion z-test vs the rest) */
  const completed = active.filter(isCompletedOrOverdue);
  const lateTotal = completed.filter(isLate).length;
  for (const d of destinations) {
    const sub = completed.filter((s) => s.destinationId === d.id);
    const rest = completed.length - sub.length;
    if (sub.length < T.minSamples || rest < T.minSamples) continue;
    const lateSub = sub.filter(isLate).length;
    const lateRest = lateTotal - lateSub;
    const z = twoProportionZ(lateSub, sub.length, lateRest, rest);
    const rateSub = pct(lateSub, sub.length);
    const rateRest = pct(lateRest, rest);
    if (z >= T.z && rateSub - rateRest >= T.lateRatePointDiff) {
      const severity: Severity = z >= 7 || rateSub - rateRest >= 25 ? "high" : z >= 4.5 || rateSub - rateRest >= 12 ? "medium" : "low";
      const lateHrs = sub
        .filter((s) => s.deliveredAt && s.deliveredAt > s.promisedAt)
        .map((s) => (s.deliveredAt!.getTime() - s.promisedAt.getTime()) / 3600_000);
      out.push({
        id: `delay-${d.code}`,
        category: "delivery_delay",
        entityType: "destination",
        entityCode: d.code,
        entityName: d.name,
        severity,
        metric: "Late delivery rate",
        value: round(rateSub, 1),
        baseline: round(rateRest, 1),
        unit: "%",
        statistic: { name: "two-proportion z", value: round(z, 1) },
        explanation: `${lateSub} of ${sub.length} shipments to ${d.name} were late (${f1(rateSub)}%) versus ${f1(rateRest)}% for all other destinations. A two-proportion z-test gives z = ${f1(z)} (threshold ${T.z}).${lateHrs.length ? ` Late deliveries average ${f1(mean(lateHrs))} h past the promised time.` : ""}`,
        recommendation: `Review carrier transit commitments on lanes into ${d.code}; widen the promised-date buffer or add a faster mode until the cause is fixed.`,
      });
    }
  }

  /* 3. High-cost routes (Tukey fence on cost per tonne-km across lanes) */
  const laneGroups = groupBy(active.filter((s) => s.totalCost > 0), (s) => `${s.warehouseId}:${s.destinationId}`);
  const laneStats: { key: string; wId: number; tId: number; n: number; cost: number; metric: number }[] = [];
  for (const [key, g] of laneGroups) {
    if (g.length < T.minLaneShipments) continue;
    const tkm = sum(g.map((s) => (Math.max(s.weightKg, 100) / 1000) * s.distanceKm));
    if (tkm <= 0) continue;
    const cost = sum(g.map((s) => s.totalCost));
    laneStats.push({ key, wId: g[0].warehouseId, tId: g[0].destinationId, n: g.length, cost, metric: cost / tkm });
  }
  if (laneStats.length >= 4) {
    const metrics = laneStats.map((l) => l.metric);
    const fence = upperFence(metrics, 1.5);
    const med = median(metrics);
    for (const l of laneStats) {
      if (l.metric <= fence) continue;
      const w = warehouses.find((x) => x.id === l.wId)!;
      const t = destinations.find((x) => x.id === l.tId)!;
      const lane = lanes?.find((x) => x.warehouseId === l.wId && x.destinationId === l.tId);
      const ratio = l.metric / med;
      const severity: Severity = ratio >= 2 ? "high" : ratio >= 1.5 ? "medium" : "low";
      out.push({
        id: `cost-${w.code}-${t.code}`,
        category: "high_cost_route",
        entityType: "lane",
        entityCode: `${w.code} > ${t.code}`,
        entityName: `${w.city} to ${t.city}`,
        severity,
        metric: "Cost per tonne-km",
        value: round(l.metric, 3),
        baseline: round(med, 3),
        unit: "USD/t-km",
        statistic: { name: "x median (fence " + round(fence, 3) + ")", value: round(ratio, 2) },
        explanation: `Lane ${w.code} to ${t.code} costs $${l.metric.toFixed(3)} per tonne-km across ${l.n} shipments (${usd(l.cost)} total), ${f1(ratio)}x the lane median of $${med.toFixed(3)} and above the Tukey upper fence of $${fence.toFixed(3)} (Q3 + 1.5·IQR).${lane ? ` Current routing: ${lane.current.label} (${lane.current.modes.join("/")}).${lane.rerouted ? ` The cost-optimal path ${lane.optimized.label} would save ${usd(lane.costSavings)} on this lane's modelled freight.` : ""}` : ""}`,
        recommendation: lane?.rerouted
          ? `Move this lane to ${lane.optimized.label} (see Route Optimization).`
          : `Renegotiate rates or consolidate volume on this lane; no cheaper path exists in the current network.`,
      });
    }
  }

  /* 4. Capacity utilization */
  const times = active.map((s) => s.orderedAt.getTime());
  const t0 = times.length ? Math.min(...times) : 0;
  const t1 = times.length ? Math.max(...times) : 0;
  const periodDays = Math.max(1, Math.ceil((t1 - t0) / DAY_MS) + 1);
  const dailyTonnes = (filter: (s: ShipmentRecord) => boolean) => {
    const buckets = new Map<number, number>();
    let total = 0;
    for (const s of active) {
      if (!filter(s)) continue;
      const t = s.weightKg / 1000;
      total += t;
      const wk = Math.floor((s.orderedAt.getTime() - t0) / (7 * DAY_MS));
      buckets.set(wk, (buckets.get(wk) ?? 0) + t);
    }
    const peakWeek = buckets.size ? Math.max(...buckets.values()) : 0;
    return { avg: total / periodDays, peak: peakWeek / 7 };
  };
  const utilization: UtilizationRow[] = [];
  const invByWh = groupBy(inventory, (i) => i.warehouseId);
  for (const w of warehouses) {
    const { avg, peak } = dailyTonnes((s) => s.warehouseId === w.id);
    const units = sum((invByWh.get(w.id) ?? []).map((i) => i.quantity));
    const storage = w.storageCapacityUnits > 0 && invByWh.has(w.id) ? (units / w.storageCapacityUnits) * 100 : null;
    const row: UtilizationRow = {
      type: "warehouse", id: w.id, code: w.code, name: w.name,
      avgDailyTonnes: round(avg, 2), peakDailyTonnes: round(peak, 2), capacityTonnes: w.dailyCapacityTonnes,
      avgUtilizationPct: round(pct(avg, w.dailyCapacityTonnes), 1),
      peakUtilizationPct: round(pct(peak, w.dailyCapacityTonnes), 1),
      storageUtilizationPct: storage === null ? null : round(storage, 1),
    };
    utilization.push(row);
    if (active.length && row.peakUtilizationPct / 100 >= T.capacityPeak) {
      const high = row.peakUtilizationPct / 100 >= T.capacityPeakHigh;
      out.push({
        id: `cap-thr-${w.code}`, category: "capacity", entityType: "warehouse", entityCode: w.code, entityName: w.name,
        severity: high ? "high" : "medium", metric: "Peak-week throughput utilization",
        value: row.peakUtilizationPct, baseline: T.capacityPeak * 100, unit: "%",
        statistic: { name: "utilization", value: row.peakUtilizationPct },
        explanation: `${w.name} dispatched ${f1(peak)} t/day in its busiest week against a ${f1(w.dailyCapacityTonnes)} t/day capacity (${f1(row.peakUtilizationPct)}%, threshold ${T.capacityPeak * 100}%); the period average is ${f1(row.avgUtilizationPct)}%.`,
        recommendation: `Add outbound dock capacity or shift volume at ${w.code} to a less-loaded warehouse during peak weeks.`,
      });
    }
    if (storage !== null && storage / 100 >= T.storage) {
      out.push({
        id: `cap-sto-${w.code}`, category: "capacity", entityType: "warehouse", entityCode: w.code, entityName: w.name,
        severity: storage / 100 >= 0.95 ? "high" : "medium", metric: "Storage utilization",
        value: round(storage, 1), baseline: T.storage * 100, unit: "%",
        statistic: { name: "utilization", value: round(storage, 1) },
        explanation: `${w.name} holds ${units.toLocaleString("en-US")} units in a ${w.storageCapacityUnits.toLocaleString("en-US")}-unit facility (${f1(storage)}% full, threshold ${T.storage * 100}%). Above ~90% fill, put-away and picking productivity typically degrade.`,
        recommendation: `Rebalance slow-moving stock out of ${w.code} or lease overflow storage.`,
      });
    }
  }
  const dcThroughput = (dcId: number) => {
    const dcKey = `D:${dcId}`;
    return dailyTonnes((s) => s.routeIds.some((rid) => graph.edge(rid)?.to === dcKey));
  };
  for (const d of dcs) {
    const { avg, peak } = dcThroughput(d.id);
    const row: UtilizationRow = {
      type: "distribution_center", id: d.id, code: d.code, name: d.name,
      avgDailyTonnes: round(avg, 2), peakDailyTonnes: round(peak, 2), capacityTonnes: d.dailyCapacityTonnes,
      avgUtilizationPct: round(pct(avg, d.dailyCapacityTonnes), 1),
      peakUtilizationPct: round(pct(peak, d.dailyCapacityTonnes), 1),
      storageUtilizationPct: null,
    };
    utilization.push(row);
    if (active.length && row.peakUtilizationPct / 100 >= T.capacityPeak) {
      out.push({
        id: `cap-dc-${d.code}`, category: "capacity", entityType: "distribution_center", entityCode: d.code, entityName: d.name,
        severity: row.peakUtilizationPct / 100 >= T.capacityPeakHigh ? "high" : "medium",
        metric: "Peak-week throughput utilization", value: row.peakUtilizationPct, baseline: T.capacityPeak * 100, unit: "%",
        statistic: { name: "utilization", value: row.peakUtilizationPct },
        explanation: `${d.name} handled ${f1(peak)} t/day in its busiest week against ${f1(d.dailyCapacityTonnes)} t/day capacity (${f1(row.peakUtilizationPct)}%).`,
        recommendation: `Divert flows away from ${d.code} in peak weeks or add cross-dock capacity.`,
      });
    }
  }

  /* 5. Inventory shortages (days of cover below replenishment lead time) */
  for (const w of warehouses) {
    const items = invByWh.get(w.id) ?? [];
    if (items.length === 0) continue;
    const risky = items
      .map((i) => ({ i, cover: i.dailyDemand > 0 ? i.quantity / i.dailyDemand : Infinity }))
      .filter((x) => x.cover < x.i.leadTimeDays)
      .sort((a, b) => a.cover - b.cover);
    if (risky.length === 0) continue;
    const share = risky.length / items.length;
    const below = items.filter((i) => i.quantity <= i.reorderLevel).length;
    out.push({
      id: `inv-${w.code}`, category: "inventory_shortage", entityType: "warehouse", entityCode: w.code, entityName: w.name,
      severity: share >= 0.25 ? "high" : share >= 0.1 ? "medium" : "low",
      metric: "SKUs with cover below lead time", value: round(share * 100, 1), baseline: 0, unit: "% of SKUs",
      statistic: { name: "SKUs at risk", value: risky.length },
      explanation: `${risky.length} of ${items.length} SKUs at ${w.name} have fewer days of stock cover than their replenishment lead time, and ${below} ${below === 1 ? "is" : "are"} at or below the reorder level. Worst: ${risky.slice(0, 3).map((x) => `${x.i.sku} (${f1(x.cover)} d cover vs ${x.i.leadTimeDays} d lead time)`).join("; ")}.`,
      recommendation: `Expedite replenishment for the listed SKUs and raise safety stock for ${w.code}.`,
    });
  }

  /* 6. Distribution inefficiencies: DC dwell (Welch z) and lane circuity (Tukey) */
  const dcOfShipment = (s: ShipmentRecord): string | null => {
    const dcEdges = s.routeIds.map((rid) => graph.edge(rid)?.to).filter((k): k is string => !!k && k.startsWith("D:"));
    return dcEdges.length === 1 ? dcEdges[0] : null;
  };
  const singleDc = active
    .filter((s) => s.dcDwellHours > 0)
    .map((s) => ({ s, dc: dcOfShipment(s) }))
    .filter((x) => x.dc !== null);
  for (const d of dcs) {
    const a = singleDc.filter((x) => x.dc === `D:${d.id}`).map((x) => x.s.dcDwellHours);
    const others = singleDc.filter((x) => x.dc !== `D:${d.id}`).map((x) => x.s.dcDwellHours);
    if (a.length < T.minSamples || others.length < T.minSamples) continue;
    const z = welchZ(a, others);
    const ma = mean(a);
    const mo = mean(others);
    const uplift = mo > 0 ? ma / mo - 1 : 0;
    if (z >= T.z && uplift >= T.dwellUplift) {
      out.push({
        id: `dwell-${d.code}`, category: "distribution_inefficiency", entityType: "distribution_center",
        entityCode: d.code, entityName: d.name,
        severity: z >= 8 || uplift >= 0.75 ? "high" : z >= 5 ? "medium" : "low",
        metric: "Mean dwell time at DC", value: round(ma, 2), baseline: round(mo, 2), unit: "hours",
        statistic: { name: "Welch z", value: round(z, 1) },
        explanation: `Freight dwells ${f1(ma)} h at ${d.name} versus ${f1(mo)} h at other DCs (+${f1(uplift * 100)}%), measured on ${a.length} vs ${others.length} single-DC shipments (Welch z = ${f1(z)}, threshold ${T.z}).`,
        recommendation: `Investigate cross-dock labour and appointment scheduling at ${d.code}; routing less freight through it also lowers delivery time (see Route Optimization).`,
      });
    }
  }
  const laneCirc: { w: number; t: number; n: number; circuity: number; km: number; direct: number }[] = [];
  for (const [, g] of groupBy(active, (s) => `${s.warehouseId}:${s.destinationId}:${s.routeIds.join(",")}`)) {
    const wn = graph.nodes.get(`W:${g[0].warehouseId}`);
    const tn = graph.nodes.get(`T:${g[0].destinationId}`);
    if (!wn || !tn) continue;
    const direct = haversineKm(wn.lat, wn.lon, tn.lat, tn.lon);
    if (direct < 50) continue;
    laneCirc.push({ w: g[0].warehouseId, t: g[0].destinationId, n: g.length, circuity: g[0].distanceKm / direct, km: g[0].distanceKm, direct });
  }
  if (laneCirc.length >= 4) {
    const fence = upperFence(laneCirc.map((l) => l.circuity), 1.5);
    const med = median(laneCirc.map((l) => l.circuity));
    for (const l of laneCirc) {
      const excess = l.km - l.direct;
      if (l.circuity <= Math.max(fence, T.circuityMin) || excess < T.circuityExcessKm) continue;
      const w = warehouses.find((x) => x.id === l.w)!;
      const t = destinations.find((x) => x.id === l.t)!;
      out.push({
        id: `circ-${w.code}-${t.code}`, category: "distribution_inefficiency", entityType: "lane",
        entityCode: `${w.code} > ${t.code}`, entityName: `${w.city} to ${t.city}`,
        severity: excess >= 1500 ? "high" : excess >= 1000 ? "medium" : "low",
        metric: "Route circuity (path km / straight-line km)", value: round(l.circuity, 2), baseline: round(med, 2), unit: "ratio",
        statistic: { name: "circuity", value: round(l.circuity, 2) },
        explanation: `Freight from ${w.city} to ${t.city} travels ${f1(l.km)} km along its routed path for a ${f1(l.direct)} km straight-line distance (circuity ${l.circuity.toFixed(2)}, +${f1(excess)} km over straight-line; network median ${med.toFixed(2)}, Tukey fence ${fence.toFixed(2)}). It is detouring through a distribution hub that is not on the way (${l.n} shipments).`,
        recommendation: `Route ${w.code} > ${t.code} through a hub on the corridor or ship direct.`,
      });
    }
  }

  out.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity] || a.category.localeCompare(b.category) || a.id.localeCompare(b.id));

  const byCategory = {
    warehouse_processing: 0, delivery_delay: 0, high_cost_route: 0, capacity: 0, inventory_shortage: 0, distribution_inefficiency: 0,
  } as Record<BottleneckCategory, number>;
  for (const b of out) byCategory[b.category]++;

  return {
    bottlenecks: out,
    utilization,
    summary: {
      total: out.length,
      high: out.filter((b) => b.severity === "high").length,
      medium: out.filter((b) => b.severity === "medium").length,
      low: out.filter((b) => b.severity === "low").length,
      byCategory,
      sampleSize: active.length,
      methodology: [
        `Warehouse processing & DC dwell: Welch z-test of the entity's mean against all other entities, flagged at z >= ${T.z} and a material uplift.`,
        `Delivery delays: two-proportion z-test of the late-delivery rate by destination vs the rest, z >= ${T.z} and >= ${T.lateRatePointDiff} pp higher.`,
        "High-cost routes: Tukey upper fence (Q3 + 1.5 x IQR) on cost per tonne-km across lanes.",
        `Capacity: peak-week throughput >= ${T.capacityPeak * 100}% of daily capacity or storage fill >= ${T.storage * 100}%.`,
        "Inventory: days of cover (quantity / daily demand) below replenishment lead time.",
        `Distribution inefficiency: route circuity above max(Tukey fence, ${T.circuityMin}) and at least ${T.circuityExcessKm} km of excess distance.`,
      ],
    },
  };
}
