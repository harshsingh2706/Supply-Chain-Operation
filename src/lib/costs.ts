import type { GraphEdge } from "./graph/graph";

/**
 * Cost model
 * ----------
 * Each route (edge) carries a rate-card price in USD per tonne that already
 * includes linehaul and terminal handling. A shipment's linehaul cost is
 * Σ edge.costPerTonne × tonnes, split into cost components using a
 * mode-specific profile. Late deliveries add a surcharge (1% of linehaul per
 * late hour, capped at 25%). Everything is derived – nothing is random.
 */

export const MODE_COST_SPLIT: Record<string, { fuel: number; labor: number; toll: number; handling: number }> = {
  truck: { fuel: 0.42, labor: 0.33, toll: 0.1, handling: 0.15 },
  rail: { fuel: 0.3, labor: 0.2, toll: 0.05, handling: 0.45 },
  express: { fuel: 0.45, labor: 0.3, toll: 0.05, handling: 0.2 },
};
const DEFAULT_SPLIT = MODE_COST_SPLIT.truck;

export const MIN_BILLABLE_KG = 100;
export const SURCHARGE_PER_LATE_HOUR = 0.01;
export const SURCHARGE_CAP = 0.25;

export interface CostBreakdown {
  fuel: number;
  labor: number;
  toll: number;
  handling: number;
  surcharge: number;
  total: number;
}

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export const tonnes = (weightKg: number): number => Math.max(weightKg, MIN_BILLABLE_KG) / 1000;

export interface PathMetrics {
  distanceKm: number;
  /** USD per tonne, rate card (no surcharges). */
  costPerTonne: number;
  hours: number;
  legs: number;
}

export function pathMetrics(edges: GraphEdge[]): PathMetrics {
  let distanceKm = 0;
  let costPerTonne = 0;
  let hours = 0;
  for (const e of edges) {
    distanceKm += e.distanceKm;
    costPerTonne += e.costPerTonne;
    hours += e.transitHours;
  }
  return { distanceKm, costPerTonne, hours, legs: edges.length };
}

export function lateSurchargeRate(lateHours: number): number {
  if (lateHours <= 0) return 0;
  return Math.min(SURCHARGE_CAP, SURCHARGE_PER_LATE_HOUR * lateHours);
}

/** Rate-card cost of moving `weightKg` along `edges` (components rounded to cents). */
export function computeShipmentCost(edges: GraphEdge[], weightKg: number, lateHours = 0): CostBreakdown {
  const t = tonnes(weightKg);
  let fuel = 0;
  let labor = 0;
  let toll = 0;
  let handling = 0;
  let linehaul = 0;
  for (const e of edges) {
    const split = MODE_COST_SPLIT[e.mode] ?? DEFAULT_SPLIT;
    const c = e.costPerTonne * t;
    linehaul += c;
    fuel += c * split.fuel;
    labor += c * split.labor;
    toll += c * split.toll;
    handling += c * split.handling;
  }
  const surcharge = linehaul * lateSurchargeRate(lateHours);
  const parts = {
    fuel: round2(fuel),
    labor: round2(labor),
    toll: round2(toll),
    handling: round2(handling),
    surcharge: round2(surcharge),
  };
  return { ...parts, total: round2(parts.fuel + parts.labor + parts.toll + parts.handling + parts.surcharge) };
}

/** Split an externally supplied total cost into components using the path's mode mix. */
export function allocateTotalCost(edges: GraphEdge[], weightKg: number, total: number): CostBreakdown {
  const base = computeShipmentCost(edges, weightKg, 0);
  const baseTotal = base.total;
  if (baseTotal <= 0) {
    return { fuel: round2(total), labor: 0, toll: 0, handling: 0, surcharge: 0, total: round2(total) };
  }
  const f = total / baseTotal;
  const fuel = round2(base.fuel * f);
  const labor = round2(base.labor * f);
  const toll = round2(base.toll * f);
  const handling = round2(total - fuel - labor - toll);
  return { fuel, labor, toll, handling, surcharge: 0, total: round2(total) };
}
