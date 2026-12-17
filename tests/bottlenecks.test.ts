import { describe, expect, it } from "vitest";
import { detectBottlenecks } from "@/lib/bottlenecks";
import { optimizeRoutes } from "@/lib/optimizer";
import { mean, median, quantile, stdDev, twoProportionZ, upperFence, welchZ } from "@/lib/stats";
import { Graph } from "@/lib/graph/graph";
import { mulberry32 } from "@/lib/synthetic";
import { ShipmentRecord } from "@/lib/types";
import { syntheticContext } from "./helpers";

describe("statistics helpers", () => {
  it("computes mean, sd and quantiles", () => {
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    expect(stdDev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138, 3);
    expect(quantile([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(median([5, 1, 3])).toBe(3);
    expect(upperFence([1, 2, 3, 4, 100])).toBeLessThan(100);
    expect(mean([])).toBe(0);
  });
  it("computes z statistics with sane edge cases", () => {
    expect(welchZ([10, 11, 12, 10, 11], [1, 2, 1, 2, 1])).toBeGreaterThan(10);
    expect(welchZ([1], [1, 2])).toBe(0);
    expect(twoProportionZ(60, 100, 5, 100)).toBeGreaterThan(8);
    expect(twoProportionZ(0, 0, 1, 2)).toBe(0);
    expect(twoProportionZ(0, 10, 0, 10)).toBe(0);
  });
});

function tinyGraph() {
  const g = new Graph();
  g.addNode({ key: "W:1", type: "warehouse", id: 1, code: "W1", name: "Slow WH", lat: 40, lon: -80 });
  g.addNode({ key: "W:2", type: "warehouse", id: 2, code: "W2", name: "Fast WH", lat: 41, lon: -81 });
  g.addNode({ key: "T:1", type: "destination", id: 1, code: "T1", name: "Dest 1", lat: 42, lon: -85 });
  g.addEdge({ id: 1, from: "W:1", to: "T:1", mode: "truck", distanceKm: 500, costPerTonne: 50, transitHours: 10 });
  g.addEdge({ id: 2, from: "W:2", to: "T:1", mode: "truck", distanceKm: 500, costPerTonne: 50, transitHours: 10 });
  return g;
}

let seq = 0;
function ship(over: Partial<ShipmentRecord>): ShipmentRecord {
  const t = new Date("2025-03-01T08:00:00Z");
  return {
    id: ++seq, shipmentRef: `S${seq}`, warehouseId: 1, dcId: null, destinationId: 1, orderedAt: t,
    promisedAt: new Date(t.getTime() + 48 * 3600_000), deliveredAt: new Date(t.getTime() + 40 * 3600_000),
    status: "delivered", weightKg: 1000, processingHours: 5, dcDwellHours: 0, transitHours: 10, distanceKm: 500,
    routeIds: [1], totalCost: 50, fuelCost: 20, laborCost: 15, tollCost: 5, handlingCost: 10, surchargeCost: 0, ...over,
  };
}
const base = {
  warehouses: [
    { id: 1, code: "W1", name: "Slow WH", city: "A", dailyCapacityTonnes: 100, storageCapacityUnits: 1000 },
    { id: 2, code: "W2", name: "Fast WH", city: "B", dailyCapacityTonnes: 100, storageCapacityUnits: 1000 },
  ],
  dcs: [],
  destinations: [{ id: 1, code: "T1", name: "Dest 1", city: "C" }],
};

describe("bottleneck detection (controlled data)", () => {
  const rnd = mulberry32(3);
  const jitter = (m: number) => m + (rnd() - 0.5) * 2;

  it("returns nothing for empty data", () => {
    const r = detectBottlenecks({ ...base, graph: tinyGraph(), shipments: [], inventory: [] });
    expect(r.bottlenecks).toEqual([]);
    expect(r.summary.total).toBe(0);
  });

  it("flags a slow warehouse and explains it with a z-score", () => {
    const shipments = [
      ...Array.from({ length: 60 }, () => ship({ warehouseId: 1, processingHours: jitter(20) })),
      ...Array.from({ length: 60 }, () => ship({ warehouseId: 2, processingHours: jitter(5), routeIds: [2] })),
    ];
    const r = detectBottlenecks({ ...base, graph: tinyGraph(), shipments, inventory: [] });
    const f = r.bottlenecks.find((b) => b.category === "warehouse_processing")!;
    expect(f).toBeDefined();
    expect(f.entityCode).toBe("W1");
    expect(f.severity).toBe("high");
    expect(f.statistic.value).toBeGreaterThan(3);
    expect(f.explanation).toMatch(/Welch z-test/);
    expect(r.bottlenecks.filter((b) => b.category === "warehouse_processing")).toHaveLength(1);
  });

  it("does not flag warehouses with statistically equal processing times", () => {
    const shipments = [
      ...Array.from({ length: 60 }, () => ship({ warehouseId: 1, processingHours: jitter(8) })),
      ...Array.from({ length: 60 }, () => ship({ warehouseId: 2, processingHours: jitter(8), routeIds: [2] })),
    ];
    const r = detectBottlenecks({ ...base, graph: tinyGraph(), shipments, inventory: [] });
    expect(r.bottlenecks.filter((b) => b.category === "warehouse_processing")).toHaveLength(0);
  });

  it("flags a destination with a significantly higher late rate", () => {
    const t0 = new Date("2025-03-01T08:00:00Z");
    const late = (dest: number) => ship({ destinationId: dest, deliveredAt: new Date(t0.getTime() + 80 * 3600_000) });
    const dests = [...base.destinations, { id: 2, code: "T2", name: "Dest 2", city: "D" }];
    const shipments = [
      ...Array.from({ length: 50 }, (_, i) => (i < 30 ? late(1) : ship({ destinationId: 1 }))),
      ...Array.from({ length: 200 }, (_, i) => (i < 6 ? late(2) : ship({ destinationId: 2 }))),
    ];
    const r = detectBottlenecks({ ...base, destinations: dests, graph: tinyGraph(), shipments, inventory: [] });
    const f = r.bottlenecks.find((b) => b.category === "delivery_delay")!;
    expect(f.entityCode).toBe("T1");
    expect(f.value).toBe(60);
  });

  it("flags inventory with less cover than lead time, and storage nearly full", () => {
    const inventory = [
      { id: 1, warehouseId: 1, sku: "A", productName: "A", quantity: 10, reorderLevel: 100, dailyDemand: 10, leadTimeDays: 7 },
      { id: 2, warehouseId: 1, sku: "B", productName: "B", quantity: 970, reorderLevel: 50, dailyDemand: 10, leadTimeDays: 7 },
      { id: 3, warehouseId: 2, sku: "C", productName: "C", quantity: 500, reorderLevel: 50, dailyDemand: 10, leadTimeDays: 7 },
    ];
    const r = detectBottlenecks({ ...base, graph: tinyGraph(), shipments: [ship({})], inventory });
    const inv = r.bottlenecks.filter((b) => b.category === "inventory_shortage");
    expect(inv).toHaveLength(1);
    expect(inv[0].entityCode).toBe("W1");
    expect(inv[0].explanation).toMatch(/A \(1 d cover vs 7 d lead time\)/);
    const cap = r.bottlenecks.find((b) => b.category === "capacity" && b.id === "cap-sto-W1")!;
    expect(cap.value).toBe(98);
    expect(cap.severity).toBe("high");
  });

  it("flags throughput above capacity", () => {
    const shipments = Array.from({ length: 80 }, () => ship({ weightKg: 10_000 })); // 800 t in one week = 114 t/day vs 100 t/day capacity
    const r = detectBottlenecks({ ...base, graph: tinyGraph(), shipments, inventory: [] });
    expect(r.bottlenecks.some((b) => b.id === "cap-thr-W1" && b.severity === "high")).toBe(true);
    const util = r.utilization.find((u) => u.code === "W1")!;
    expect(util.peakUtilizationPct).toBeGreaterThan(100);
  });
});

describe("bottleneck detection (synthetic dataset with planted issues)", () => {
  const { graph, ds, shipments, inventory } = syntheticContext();
  const lanes = optimizeRoutes(graph, shipments.filter((s) => s.status !== "cancelled"), "cost").lanes;
  const r = detectBottlenecks({ graph, warehouses: ds.warehouses, dcs: ds.dcs, destinations: ds.destinations, shipments, inventory, lanes });
  const ids = new Set(r.bottlenecks.map((b) => b.id));

  it("finds the planted problems", () => {
    expect(ids.has("proc-W-CHI")).toBe(true); // slow warehouse
    expect(ids.has("dwell-DC-CMH")).toBe(true); // congested DC
    expect(ids.has("delay-T-BOS")).toBe(true); // congested destination
    expect(ids.has("delay-T-SEA")).toBe(true);
    expect(ids.has("inv-W-DAL")).toBe(true); // shortages
    expect(ids.has("cap-sto-W-LAX")).toBe(true); // nearly-full warehouse
  });

  it("does not flag healthy entities", () => {
    expect(ids.has("proc-W-ATL")).toBe(false);
    expect(ids.has("proc-W-DAL")).toBe(false);
    expect(ids.has("dwell-DC-MCI")).toBe(false);
    expect(ids.has("delay-T-HOU")).toBe(false);
  });

  it("every finding carries an explanation, recommendation and a consistent summary", () => {
    for (const b of r.bottlenecks) {
      expect(b.explanation.length).toBeGreaterThan(20);
      expect(b.recommendation.length).toBeGreaterThan(10);
    }
    expect(r.summary.total).toBe(r.bottlenecks.length);
    expect(r.summary.high + r.summary.medium + r.summary.low).toBe(r.summary.total);
    expect(Object.values(r.summary.byCategory).reduce((a, b) => a + b, 0)).toBe(r.summary.total);
    // sorted by severity
    const order = { high: 0, medium: 1, low: 2 };
    for (let i = 1; i < r.bottlenecks.length; i++) expect(order[r.bottlenecks[i].severity]).toBeGreaterThanOrEqual(order[r.bottlenecks[i - 1].severity]);
  });
});
