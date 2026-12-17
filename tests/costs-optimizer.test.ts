import { describe, expect, it } from "vitest";
import {
  MIN_BILLABLE_KG, SURCHARGE_CAP, allocateTotalCost, computeShipmentCost, lateSurchargeRate, pathMetrics,
} from "@/lib/costs";
import { Graph, GraphEdge, nodeKey } from "@/lib/graph/graph";
import { optimizeRoutes } from "@/lib/optimizer";
import { resolveOriginalPath } from "@/lib/network";
import { generateDataset } from "@/lib/synthetic";
import { syntheticContext } from "./helpers";

const edge = (id: number, mode: string, cost: number, hours: number, km = 100): GraphEdge => ({
  id, from: "x", to: "y", mode, distanceKm: km, costPerTonne: cost, transitHours: hours,
});

describe("cost calculations", () => {
  it("prices a shipment per tonne and splits components that sum to the total", () => {
    const c = computeShipmentCost([edge(1, "truck", 100, 10), edge(2, "rail", 50, 30)], 2000);
    expect(c.surcharge).toBe(0);
    expect(c.total).toBeCloseTo((100 + 50) * 2, 1);
    expect(c.fuel + c.labor + c.toll + c.handling + c.surcharge).toBeCloseTo(c.total, 1);
  });

  it("applies the minimum billable weight", () => {
    const c = computeShipmentCost([edge(1, "truck", 100, 1)], 10);
    expect(c.total).toBeCloseTo((100 * MIN_BILLABLE_KG) / 1000, 2);
  });

  it("adds a capped late surcharge", () => {
    expect(lateSurchargeRate(-5)).toBe(0);
    expect(lateSurchargeRate(10)).toBeCloseTo(0.1);
    expect(lateSurchargeRate(1000)).toBe(SURCHARGE_CAP);
    const base = computeShipmentCost([edge(1, "truck", 100, 1)], 1000);
    const late = computeShipmentCost([edge(1, "truck", 100, 1)], 1000, 10);
    expect(late.surcharge).toBeCloseTo(10, 1);
    expect(late.total - base.total).toBeCloseTo(10, 1);
  });

  it("allocates an externally supplied total across components", () => {
    const a = allocateTotalCost([edge(1, "express", 80, 5)], 1500, 777.77);
    expect(a.total).toBe(777.77);
    expect(a.fuel + a.labor + a.toll + a.handling).toBeCloseTo(777.77, 2);
  });

  it("aggregates path metrics", () => {
    expect(pathMetrics([edge(1, "truck", 10, 2, 50), edge(2, "truck", 5, 3, 70)])).toEqual({ distanceKm: 120, costPerTonne: 15, hours: 5, legs: 2 });
  });
});

/** W1 -> T1 direct express (expensive, fast) or via D1 by truck (cheap, slow). */
function tinyNetwork() {
  const g = new Graph();
  g.addNode({ key: "W:1", type: "warehouse", id: 1, code: "W1", name: "W1", lat: 40, lon: -80 });
  g.addNode({ key: "D:1", type: "dc", id: 1, code: "D1", name: "D1", lat: 40.5, lon: -85 });
  g.addNode({ key: "T:1", type: "destination", id: 1, code: "T1", name: "T1", lat: 41, lon: -90 });
  g.addNode({ key: "T:2", type: "destination", id: 2, code: "T2", name: "Island", lat: 10, lon: 10 });
  g.addEdge({ id: 1, from: "W:1", to: "T:1", mode: "express", distanceKm: 900, costPerTonne: 100, transitHours: 5 });
  g.addEdge({ id: 2, from: "W:1", to: "D:1", mode: "truck", distanceKm: 500, costPerTonne: 10, transitHours: 10 });
  g.addEdge({ id: 3, from: "D:1", to: "T:1", mode: "truck", distanceKm: 600, costPerTonne: 10, transitHours: 10 });
  return g;
}

describe("route optimization", () => {
  const ships = [
    { id: 1, warehouseId: 1, destinationId: 1, weightKg: 2000, routeIds: [1] },
    { id: 2, warehouseId: 1, destinationId: 1, weightKg: 3000, routeIds: [1] },
  ];

  it("computes exact savings from the rate card (cost objective)", () => {
    const r = optimizeRoutes(tinyNetwork(), ships, "cost");
    expect(r.lanes).toHaveLength(1);
    expect(r.lanes[0].rerouted).toBe(true);
    expect(r.lanes[0].optimized.label).toBe("W1 > D1 > T1");
    // 5 tonnes * ($100 - $20)
    expect(r.summary.currentCost).toBe(500);
    expect(r.summary.optimizedCost).toBe(100);
    expect(r.summary.costSavings).toBe(400);
    expect(r.summary.costSavingsPct).toBe(80);
    expect(r.summary.routeEfficiencyPct).toBe(20);
    // the cheaper route is slower: reported honestly as a negative reduction
    expect(r.summary.hoursReduction).toBe(-15);
    expect(r.summary.reroutedShipments).toBe(2);
  });

  it("keeps the current route when it is already optimal for the objective (time)", () => {
    const r = optimizeRoutes(tinyNetwork(), ships, "time");
    expect(r.lanes[0].rerouted).toBe(false);
    expect(r.summary.costSavings).toBe(0);
    expect(r.summary.reroutedLanes).toBe(0);
  });

  it("all three algorithms agree and cross-check passes", () => {
    for (const alg of ["dijkstra", "bellman-ford", "astar"] as const) {
      const r = optimizeRoutes(tinyNetwork(), ships, "cost", alg);
      expect(r.summary.costSavings).toBe(400);
      expect(r.algorithmComparison.every((a) => a.agreesWithSelected)).toBe(true);
    }
  });

  it("skips lanes with no alternative path when modes are excluded, and unknown routes", () => {
    const r = optimizeRoutes(tinyNetwork(), [...ships, { id: 3, warehouseId: 1, destinationId: 1, weightKg: 100, routeIds: [999] }], "cost", "dijkstra", { excludeModes: ["truck", "express"] });
    expect(r.lanes).toHaveLength(0);
    expect(r.skipped.map((s) => s.reason).sort()).toEqual(["No path found in network", "Recorded route is missing or inactive"]);
    expect(r.summary.costSavings).toBe(0);
  });

  it("handles an empty shipment list", () => {
    const r = optimizeRoutes(tinyNetwork(), [], "cost");
    expect(r.summary).toMatchObject({ lanes: 0, shipments: 0, costSavings: 0, costSavingsPct: 0, routeEfficiencyPct: 100 });
  });

  it("MST analysis flags the disconnected island destination", () => {
    const r = optimizeRoutes(tinyNetwork(), ships, "cost");
    expect(r.mst.spanning).toBe(false);
    expect(r.mst.components).toBe(2);
  });
});

describe("synthetic network optimization", () => {
  const { graph, shipments } = syntheticContext();
  const input = shipments.filter((s) => s.status !== "cancelled").map((s) => ({ id: s.id, warehouseId: s.warehouseId, destinationId: s.destinationId, weightKg: s.weightKg, routeIds: s.routeIds }));

  it("is connected and every shipment path is a valid chain of routes", () => {
    for (const s of shipments) {
      const edges = s.routeIds.map((id) => graph.edge(id)!);
      expect(edges.every(Boolean)).toBe(true);
      expect(edges[0].from).toBe(nodeKey("warehouse", s.warehouseId));
      expect(edges[edges.length - 1].to).toBe(nodeKey("destination", s.destinationId));
      for (let i = 1; i < edges.length; i++) expect(edges[i].from).toBe(edges[i - 1].to);
    }
  });

  it("produces calculated, internally consistent savings for every objective", () => {
    for (const objective of ["cost", "time", "distance"] as const) {
      const r = optimizeRoutes(graph, input, objective);
      expect(r.skipped).toHaveLength(0);
      expect(r.algorithmComparison.every((a) => a.agreesWithSelected)).toBe(true);
      const sumCur = r.lanes.reduce((a, l) => a + l.currentCost, 0);
      const sumOpt = r.lanes.reduce((a, l) => a + l.optimizedCost, 0);
      expect(r.summary.currentCost).toBeCloseTo(sumCur, 1);
      expect(r.summary.costSavings).toBeCloseTo(sumCur - sumOpt, 1);
      for (const l of r.lanes) {
        // never worse than the current route on the chosen objective
        if (objective === "cost") expect(l.optimizedCost).toBeLessThanOrEqual(l.currentCost + 0.01);
        if (objective === "time") expect(l.optimizedHours).toBeLessThanOrEqual(l.currentHours + 0.01);
        if (objective === "distance") expect(l.optimizedKm).toBeLessThanOrEqual(l.currentKm + 0.01);
      }
    }
    const cost = optimizeRoutes(graph, input, "cost");
    expect(cost.summary.costSavings).toBeGreaterThan(0);
    expect(cost.summary.currentCost).toBeCloseTo(shipments.filter((s) => s.status !== "cancelled").reduce((a, s) => a + computeShipmentCost(s.routeIds.map((id) => graph.edge(id)!), s.weightKg).total, 0), -1);
  });

  it("A* explores no more nodes than Dijkstra overall", () => {
    const r = optimizeRoutes(graph, input, "distance");
    const d = r.algorithmComparison.find((a) => a.algorithm === "dijkstra")!;
    const a = r.algorithmComparison.find((x) => x.algorithm === "astar")!;
    expect(a.nodesExplored).toBeLessThanOrEqual(d.nodesExplored);
  });

  it("generation is deterministic for a given seed", () => {
    const a = generateDataset({ seed: 5, shipmentCount: 300 });
    const b = generateDataset({ seed: 5, shipmentCount: 300 });
    const c = generateDataset({ seed: 6, shipmentCount: 300 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(a.shipments)).not.toBe(JSON.stringify(c.shipments));
  });

  it("recorded shipment costs equal the rate-card cost of their path (+ surcharge)", () => {
    for (const s of shipments.filter((x) => x.status === "delivered").slice(0, 200)) {
      const base = computeShipmentCost(s.routeIds.map((id) => graph.edge(id)!), s.weightKg, 0).total;
      expect(s.totalCost - s.surchargeCost).toBeCloseTo(base, 1);
    }
  });

  it("resolveOriginalPath resolves waypoints, returns null when unreachable or unknown", () => {
    const g = tinyNetwork();
    expect(resolveOriginalPath(g, "W:1", null, "T:1")!.map((e) => e.id)).toEqual([1]);
    expect(resolveOriginalPath(g, "W:1", "D:1", "T:1")!.map((e) => e.id)).toEqual([2, 3]);
    expect(resolveOriginalPath(g, "W:1", null, "T:2")).toBeNull();
    expect(resolveOriginalPath(g, "W:9", null, "T:1")).toBeNull();
  });
});
