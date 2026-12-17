import { buildCostAnalytics, buildPerformance, buildSummary, runBottlenecks, runOptimization } from "./analytics";
import type { AnalyticsContext } from "./data";
import { toCsv } from "./csv";
import { PdfLine, renderPdf } from "./pdf";
import { round } from "./stats";

export interface Recommendation {
  priority: "high" | "medium" | "low";
  title: string;
  detail: string;
  /** Quantified impact computed from the data, if applicable. */
  impact: string | null;
}

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export function buildReport(ctx: AnalyticsContext) {
  const summary = buildSummary(ctx);
  const performance = buildPerformance(ctx);
  const cost = buildCostAnalytics(ctx);
  const optCost = runOptimization(ctx, "cost");
  const optTime = runOptimization(ctx, "time");
  const optDist = runOptimization(ctx, "distance");
  const optCostNoRail = runOptimization(ctx, "cost", "dijkstra", ["rail"]);
  const bottlenecks = runBottlenecks(ctx, optCost);

  const recs: Recommendation[] = [];
  const sc = optCost.summary;
  if (sc.costSavings > 0) {
    recs.push({
      priority: "high",
      title: "Adopt cost-optimal routing on rerouted lanes",
      detail: `Re-routing ${sc.reroutedLanes} of ${sc.lanes} lanes (${sc.reroutedShipments} of ${sc.shipments} shipments) onto the cheapest path found by Dijkstra lowers modelled freight cost from ${usd(sc.currentCost)} to ${usd(sc.optimizedCost)}.`,
      impact: `${usd(sc.costSavings)} (${sc.costSavingsPct}%) over the analysed period; average modelled transit ${sc.avgCurrentHours} h -> ${sc.avgOptimizedHours} h (${sc.hoursReductionPct >= 0 ? "-" : "+"}${Math.abs(sc.hoursReductionPct)}%)`,
    });
    for (const l of optCost.lanes.filter((x) => x.rerouted).slice(0, 3)) {
      recs.push({
        priority: "medium",
        title: `Reroute ${l.warehouseCode} > ${l.destinationCode}`,
        detail: `Move ${l.shipmentCount} shipments from ${l.current.label} (${l.current.modes.join("/")}) to ${l.optimized.label} (${l.optimized.modes.join("/")}). Distance ${l.currentKm} km -> ${l.optimizedKm} km; modelled transit ${l.currentHours} h -> ${l.optimizedHours} h.`,
        impact: `${usd(l.costSavings)} saved on this lane`,
      });
    }
  } else {
    recs.push({
      priority: "low",
      title: "Current routing is already cost-optimal",
      detail: "No lane in the selected data has a cheaper path in the network.",
      impact: null,
    });
  }
  const sn = optCostNoRail.summary;
  if (sc.hoursReduction < 0 && sn.costSavings > 0) {
    recs.push({
      priority: "high",
      title: "Service-protected cost plan (exclude slow rail legs)",
      detail: `The unconstrained cost-optimal plan lengthens average modelled transit by ${Math.abs(sc.hoursReduction)} h because it prefers rail. Excluding rail still saves ${usd(sn.costSavings)} (${sn.costSavingsPct}%) with average transit ${sn.avgCurrentHours} h -> ${sn.avgOptimizedHours} h (${sn.hoursReduction >= 0 ? "-" : "+"}${Math.abs(sn.hoursReductionPct)}%).`,
      impact: `${usd(sn.costSavings)} (${sn.costSavingsPct}%) without rail`,
    });
  }
  const st = optTime.summary;
  if (st.hoursReduction > 0) {
    recs.push({
      priority: "medium",
      title: "Use a time-optimised plan for service-critical lanes",
      detail: `A fastest-path plan (Dijkstra on transit time) reduces average modelled transit from ${st.avgCurrentHours} h to ${st.avgOptimizedHours} h across ${st.reroutedLanes} lanes, but changes freight cost by ${usd(st.optimizedCost - st.currentCost)} (${st.currentCost > 0 ? round(((st.optimizedCost - st.currentCost) / st.currentCost) * 100, 1) : 0}%) versus today.`,
      impact: `-${st.hoursReduction} h per shipment (${st.hoursReductionPct}%)`,
    });
  }
  for (const b of bottlenecks.bottlenecks.filter((x) => x.severity === "high").slice(0, 5)) {
    recs.push({ priority: "high", title: `${b.entityCode}: ${b.metric.toLowerCase()}`, detail: `${b.explanation} ${b.recommendation}`, impact: null });
  }
  const underused = optCost.mst.underusedLinks.length;
  if (underused > 0) {
    recs.push({
      priority: "low",
      title: "Review under-used network links",
      detail: `${underused} of ${ctx.net.graph.edgeCount} links are neither part of the cost-minimum spanning tree nor used by any current or optimal path. They add contract and maintenance overhead without carrying freight in this dataset.`,
      impact: null,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    filters: ctx.filters,
    dataset: { shipments: ctx.shipments.length, period: summary.dataPeriod },
    kpis: summary.kpis,
    performance,
    cost,
    bottlenecks,
    optimization: {
      cost: optCost.summary,
      costNoRail: optCostNoRail.summary,
      time: optTime.summary,
      distance: optDist.summary,
      lanes: optCost.lanes,
      mst: { ...optCost.mst, edges: undefined },
      algorithmComparison: optCost.algorithmComparison,
    },
    recommendations: recs,
  };
}

export type Report = ReturnType<typeof buildReport>;
export const REPORT_SECTIONS = ["all", "performance", "cost", "bottlenecks", "optimization", "recommendations"] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

/* ------------------------------ CSV ------------------------------ */

export function reportToCsv(r: Report, section: ReportSection): string {
  const parts: string[] = [];
  const add = (title: string, headers: string[], rows: unknown[][]) => {
    parts.push(toCsv([`# ${title}`], []).trimEnd());
    parts.push(toCsv(headers, rows).trimEnd());
    parts.push("");
  };
  const want = (s: ReportSection) => section === "all" || section === s;

  if (want("performance")) {
    const k = r.kpis;
    add("Operational performance - KPIs", ["metric", "value"], [
      ["total_shipments", k.totalShipments], ["delivered", k.deliveredShipments], ["on_time_pct", k.onTimePct],
      ["avg_delivery_hours", k.avgDeliveryHours], ["avg_warehouse_utilization_pct", k.avgWarehouseUtilizationPct],
      ["peak_warehouse_utilization_pct", k.peakWarehouseUtilizationPct],
    ]);
    add("Operational performance - by warehouse",
      ["code", "shipments", "on_time_pct", "avg_lead_hours", "avg_processing_hours", "avg_transit_hours", "spend_usd", "avg_utilization_pct", "peak_utilization_pct"],
      r.performance.byWarehouse.map((w) => [w.code, w.shipments, w.onTimePct, w.avgLeadHours, w.avgProcessingHours, w.avgTransitHours, w.spend, w.avgUtilizationPct, w.peakUtilizationPct]));
    add("Operational performance - weekly trend", ["week_start", "shipments", "on_time_pct", "avg_lead_hours", "spend_usd"],
      r.performance.weekly.map((w) => [w.week, w.shipments, w.onTimePct, w.avgLeadHours, w.spend]));
  }
  if (want("cost")) {
    add("Cost analysis - totals", ["metric", "value"], Object.entries(r.cost.totals));
    add("Cost analysis - components", ["component", "usd"], r.cost.components.map((c) => [c.name, c.value]));
    add("Cost analysis - monthly", ["month", "spend_usd", "shipments", "cost_per_tonne"], r.cost.monthly.map((m) => [m.month, m.spend, m.shipments, m.costPerTonne]));
    add("Cost analysis - top lanes by spend", ["lane", "shipments", "spend_usd", "cost_per_tonne", "current_path", "optimized_path", "potential_savings_usd"],
      r.cost.topLanes.map((l) => [l.lane, l.shipments, l.spend, l.costPerTonne, l.currentPath, l.optimizedPath, l.potentialSavings]));
  }
  if (want("bottlenecks")) {
    add("Bottleneck analysis", ["severity", "category", "entity", "metric", "value", "baseline", "unit", "statistic", "explanation", "recommendation"],
      r.bottlenecks.bottlenecks.map((b) => [b.severity, b.category, b.entityCode, b.metric, b.value, b.baseline, b.unit, `${b.statistic.name}=${b.statistic.value}`, b.explanation, b.recommendation]));
    add("Capacity utilization", ["type", "code", "avg_daily_tonnes", "peak_daily_tonnes", "capacity_tonnes", "avg_util_pct", "peak_util_pct", "storage_util_pct"],
      r.bottlenecks.utilization.map((u) => [u.type, u.code, u.avgDailyTonnes, u.peakDailyTonnes, u.capacityTonnes, u.avgUtilizationPct, u.peakUtilizationPct, u.storageUtilizationPct]));
  }
  if (want("optimization")) {
    for (const [name, s] of Object.entries({ cost: r.optimization.cost, time: r.optimization.time, distance: r.optimization.distance })) {
      add(`Route optimization summary - objective ${name}`, ["metric", "value"], Object.entries(s));
    }
    add("Route optimization - lanes (cost objective)",
      ["warehouse", "destination", "shipments", "current_path", "optimized_path", "rerouted", "current_cost_usd", "optimized_cost_usd", "savings_usd", "current_hours", "optimized_hours", "current_km", "optimized_km"],
      r.optimization.lanes.map((l) => [l.warehouseCode, l.destinationCode, l.shipmentCount, l.current.label, l.optimized.label, l.rerouted, l.currentCost, l.optimizedCost, l.costSavings, l.currentHours, l.optimizedHours, l.currentKm, l.optimizedKm]));
  }
  if (want("recommendations")) {
    add("Improvement recommendations", ["priority", "title", "detail", "impact"], r.recommendations.map((x) => [x.priority, x.title, x.detail, x.impact]));
  }
  return parts.join("\r\n") + "\r\n";
}

/* ------------------------------ PDF ------------------------------ */

const WIDTH = 100;
function wrap(text: string, width = WIDTH, indent = ""): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > width - indent.length) {
      lines.push(indent + cur.trim());
      cur = w;
    } else cur += " " + w;
  }
  if (cur.trim()) lines.push(indent + cur.trim());
  return lines;
}
function table(headers: string[], rows: (string | number | null)[][], widths: number[]): string[] {
  const fmt = (cells: (string | number | null)[]) =>
    cells.map((c, i) => String(c ?? "-").slice(0, widths[i]).padEnd(widths[i])).join(" ").trimEnd();
  return [fmt(headers), "-".repeat(Math.min(WIDTH, widths.reduce((a, b) => a + b + 1, -1))), ...rows.map(fmt)];
}

export function reportToPdf(r: Report, section: ReportSection): Buffer {
  const L: PdfLine[] = [];
  const h1 = (t: string) => L.push({ text: t, bold: true, size: 16, gapBefore: 4 });
  const h2 = (t: string) => L.push({ text: t, bold: true, size: 11, gapBefore: 12 });
  const p = (t: string, bold = false) => wrap(t).forEach((x) => L.push({ text: x, bold }));
  const tbl = (lines: string[]) => lines.forEach((x, i) => L.push({ text: x, bold: i === 0, size: 8 }));
  const want = (s: ReportSection) => section === "all" || section === s;
  const k = r.kpis;

  h1("Supply Chain & Operations Report");
  p(`Generated ${r.generatedAt}. Data period: ${r.dataset.period ? `${r.dataset.period.from} to ${r.dataset.period.to}` : "no data"}; ${r.dataset.shipments} shipments.`);
  p("All figures are computed from the database. Savings are modelled on the rate card for the same shipments.");

  if (r.dataset.shipments === 0) {
    p("No shipments match the selected filters.", true);
    return renderPdf(L, "Supply Chain & Operations");
  }

  if (want("performance")) {
    h2("1. Operational performance");
    tbl(table(["Metric", "Value"], [
      ["Total shipments", k.totalShipments], ["Delivered", k.deliveredShipments], ["On-time delivery %", k.onTimePct],
      ["Avg delivery time (h)", k.avgDeliveryHours], ["Avg warehouse utilization %", k.avgWarehouseUtilizationPct],
      ["Total spend (USD)", k.totalSpend.toLocaleString("en-US")],
    ], [34, 20]));
    L.push({ text: "", size: 6 });
    tbl(table(["Warehouse", "Ship", "OnTime%", "Lead h", "Proc h", "Util%", "Peak%", "Spend USD"],
      r.performance.byWarehouse.map((w) => [w.code, w.shipments, w.onTimePct, w.avgLeadHours, w.avgProcessingHours, w.avgUtilizationPct, w.peakUtilizationPct, Math.round(w.spend).toLocaleString("en-US")]),
      [12, 6, 8, 8, 8, 7, 7, 14]));
  }
  if (want("cost")) {
    h2("2. Cost analysis");
    tbl(table(["Component", "USD"], r.cost.components.map((c) => [c.name, Math.round(c.value).toLocaleString("en-US")]), [24, 16]));
    L.push({ text: "", size: 6 });
    tbl(table(["Lane", "Ship", "Spend USD", "$/t", "Savings USD"],
      r.cost.topLanes.slice(0, 12).map((l) => [l.lane, l.shipments, Math.round(l.spend).toLocaleString("en-US"), l.costPerTonne, Math.round(l.potentialSavings).toLocaleString("en-US")]),
      [22, 6, 14, 9, 14]));
  }
  if (want("bottlenecks")) {
    h2(`3. Bottleneck analysis (${r.bottlenecks.summary.total} found, ${r.bottlenecks.summary.high} high severity)`);
    for (const b of r.bottlenecks.bottlenecks.slice(0, 14)) {
      L.push({ text: `[${b.severity.toUpperCase()}] ${b.entityCode} - ${b.metric}`, bold: true, gapBefore: 4 });
      wrap(b.explanation, WIDTH - 2, "  ").forEach((x) => L.push({ text: x }));
    }
  }
  if (want("optimization")) {
    h2("4. Route optimization results");
    const rows = (["cost", "time", "distance"] as const).map((o) => {
      const s = r.optimization[o];
      return [o, s.reroutedLanes + "/" + s.lanes, Math.round(s.costSavings).toLocaleString("en-US"), s.costSavingsPct, s.hoursReductionPct, s.kmReductionPct, s.routeEfficiencyPct];
    });
    tbl(table(["Objective", "Rerouted", "Savings USD", "Cost %", "Time %", "Dist %", "Effic %"], rows, [10, 10, 13, 8, 8, 8, 8]));
    L.push({ text: "", size: 6 });
    tbl(table(["Lane", "Current path", "Optimized path", "Saved USD"],
      r.optimization.lanes.filter((l) => l.rerouted).slice(0, 12).map((l) => [`${l.warehouseCode}>${l.destinationCode}`, l.current.label, l.optimized.label, Math.round(l.costSavings)]),
      [14, 30, 36, 10]));
  }
  if (want("recommendations")) {
    h2("5. Improvement recommendations");
    for (const rec of r.recommendations) {
      L.push({ text: `[${rec.priority.toUpperCase()}] ${rec.title}`, bold: true, gapBefore: 4 });
      wrap(rec.detail, WIDTH - 2, "  ").forEach((x) => L.push({ text: x }));
      if (rec.impact) wrap(`Impact: ${rec.impact}`, WIDTH - 2, "  ").forEach((x) => L.push({ text: x, bold: true }));
    }
  }
  return renderPdf(L, "Supply Chain & Operations");
}
