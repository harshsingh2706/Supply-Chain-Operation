import { describe, expect, it } from "vitest";
import { aStar, bellmanFord, dijkstra, findPath, minimumSpanningTree } from "@/lib/graph/algorithms";
import { Graph, GraphEdge, NodeType, noTransitThroughDestinations } from "@/lib/graph/graph";
import { MinHeap } from "@/lib/graph/heap";
import { mulberry32 } from "@/lib/synthetic";

type E = [string, string, number];

/** Builds a graph whose nodes are placed on a small lat/lon grid so A* has coordinates. */
function make(nodeIds: string[], edges: E[], types: Record<string, NodeType> = {}): Graph {
  const g = new Graph();
  nodeIds.forEach((id, i) =>
    g.addNode({ key: id, type: types[id] ?? "dc", id: i + 1, code: id, name: id, lat: 30 + (i % 5) * 0.5, lon: -90 + Math.floor(i / 5) * 0.5 }),
  );
  edges.forEach(([from, to, w], i) =>
    g.addEdge({ id: i + 1, from, to, mode: "truck", distanceKm: w, costPerTonne: w, transitHours: w }),
  );
  return g;
}
const w = (e: GraphEdge) => e.distanceKm;

describe("MinHeap", () => {
  it("pops in priority order", () => {
    const h = new MinHeap<string>();
    [5, 1, 4, 2, 3, 0].forEach((p) => h.push(`p${p}`, p));
    const out: number[] = [];
    while (h.size) out.push(h.pop()!.priority);
    expect(out).toEqual([0, 1, 2, 3, 4, 5]);
    expect(h.pop()).toBeUndefined();
  });
});

describe("dijkstra", () => {
  const g = make(["A", "B", "C", "D", "E"], [["A", "B", 4], ["A", "C", 1], ["C", "B", 2], ["B", "D", 5], ["C", "D", 8], ["D", "E", 3]]);

  it("finds the shortest path and cost", () => {
    const r = dijkstra(g, "A", "E", w);
    expect(r.found).toBe(true);
    expect(r.cost).toBe(11);
    expect(r.nodes).toEqual(["A", "C", "B", "D", "E"]);
    expect(r.edges).toHaveLength(4);
  });

  it("returns a zero-cost path when source equals target", () => {
    const r = dijkstra(g, "A", "A", w);
    expect(r.found).toBe(true);
    expect(r.cost).toBe(0);
    expect(r.edges).toHaveLength(0);
  });

  it("reports unreachable targets (disconnected graph)", () => {
    const d = make(["A", "B", "X", "Y"], [["A", "B", 1], ["X", "Y", 1]]);
    const r = dijkstra(d, "A", "Y", w);
    expect(r.found).toBe(false);
    expect(r.cost).toBe(Infinity);
    expect(r.nodes).toEqual([]);
  });

  it("respects edge direction", () => {
    const d = make(["A", "B"], [["A", "B", 1]]);
    expect(dijkstra(d, "B", "A", w).found).toBe(false);
  });

  it("throws on unknown nodes and negative weights", () => {
    expect(() => dijkstra(g, "A", "ZZ", w)).toThrow(/Unknown target/);
    expect(() => dijkstra(g, "ZZ", "A", w)).toThrow(/Unknown source/);
    const neg = make(["A", "B"], [["A", "B", -2]]);
    expect(() => dijkstra(neg, "A", "B", w)).toThrow(/non-negative/);
  });

  it("chooses the cheapest of parallel edges", () => {
    const d = new Graph();
    ["A", "B"].forEach((k, i) => d.addNode({ key: k, type: "dc", id: i, code: k, name: k, lat: 0, lon: i }));
    d.addEdge({ id: 1, from: "A", to: "B", mode: "express", distanceKm: 10, costPerTonne: 90, transitHours: 2 });
    d.addEdge({ id: 2, from: "A", to: "B", mode: "truck", distanceKm: 12, costPerTonne: 30, transitHours: 9 });
    expect(dijkstra(d, "A", "B", (e) => e.costPerTonne).edges[0].mode).toBe("truck");
    expect(dijkstra(d, "A", "B", (e) => e.transitHours).edges[0].mode).toBe("express");
  });

  it("never routes freight through a destination node", () => {
    const d = make(["W", "T1", "T2"], [["W", "T1", 1], ["T1", "T2", 1], ["W", "T2", 10]], { W: "warehouse", T1: "destination", T2: "destination" });
    expect(dijkstra(d, "W", "T2", w).cost).toBe(2); // unrestricted
    const r = dijkstra(d, "W", "T2", w, { canTransit: noTransitThroughDestinations });
    expect(r.cost).toBe(10);
    expect(r.nodes).toEqual(["W", "T2"]);
  });
});

describe("bellmanFord", () => {
  it("matches Dijkstra on non-negative graphs", () => {
    const g = make(["A", "B", "C", "D"], [["A", "B", 7], ["A", "C", 2], ["C", "B", 3], ["B", "D", 1]]);
    const bf = bellmanFord(g, "A", "D", w);
    expect(bf.cost).toBe(dijkstra(g, "A", "D", w).cost);
    expect(bf.nodes).toEqual(["A", "C", "B", "D"]);
  });

  it("handles negative edge weights", () => {
    const g = make(["A", "B", "C"], [["A", "B", 4], ["A", "C", 5], ["C", "B", -3]]);
    const r = bellmanFord(g, "A", "B", w);
    expect(r.found).toBe(true);
    expect(r.cost).toBe(2);
    expect(r.nodes).toEqual(["A", "C", "B"]);
    expect(r.negativeCycle).toBeUndefined();
  });

  it("detects a reachable negative cycle", () => {
    const g = make(["A", "B", "C", "D"], [["A", "B", 1], ["B", "C", -3], ["C", "B", 1], ["C", "D", 1]]);
    const r = bellmanFord(g, "A", "D", w);
    expect(r.negativeCycle).toBe(true);
    expect(r.found).toBe(false);
  });

  it("ignores negative cycles that are unreachable from the source", () => {
    const g = make(["A", "B", "X", "Y"], [["A", "B", 2], ["X", "Y", -5], ["Y", "X", 1]]);
    const r = bellmanFord(g, "A", "B", w);
    expect(r.found).toBe(true);
    expect(r.cost).toBe(2);
  });

  it("reports unreachable targets", () => {
    const g = make(["A", "B", "C"], [["A", "B", 1]]);
    expect(bellmanFord(g, "A", "C", w).found).toBe(false);
  });
});

describe("aStar", () => {
  it("finds the same optimum as Dijkstra on random graphs", () => {
    const rnd = mulberry32(7);
    for (let trial = 0; trial < 40; trial++) {
      const n = 12;
      const ids = Array.from({ length: n }, (_, i) => `N${i}`);
      const edges: E[] = [];
      for (let i = 0; i < n * 3; i++) {
        const a = Math.floor(rnd() * n);
        const b = Math.floor(rnd() * n);
        if (a !== b) edges.push([ids[a], ids[b], 1 + Math.floor(rnd() * 20)]);
      }
      const g = make(ids, edges);
      const s = ids[Math.floor(rnd() * n)];
      const t = ids[Math.floor(rnd() * n)];
      const d = dijkstra(g, s, t, w);
      const a = aStar(g, s, t, w);
      const b = bellmanFord(g, s, t, w);
      expect(a.found).toBe(d.found);
      expect(b.found).toBe(d.found);
      if (d.found) {
        expect(a.cost).toBeCloseTo(d.cost, 9);
        expect(b.cost).toBeCloseTo(d.cost, 9);
      }
    }
  });

  it("accepts a custom heuristic and handles disconnected graphs", () => {
    const g = make(["A", "B", "C"], [["A", "B", 3]]);
    expect(aStar(g, "A", "B", w, { heuristic: () => 0 }).cost).toBe(3);
    expect(aStar(g, "A", "C", w).found).toBe(false);
  });

  it("throws on negative weights", () => {
    const g = make(["A", "B"], [["A", "B", -1]]);
    expect(() => aStar(g, "A", "B", w)).toThrow(/non-negative/);
  });
});

describe("minimumSpanningTree", () => {
  it("computes the MST weight of a connected graph", () => {
    const g = make(["A", "B", "C", "D"], [["A", "B", 1], ["B", "C", 2], ["A", "C", 3], ["C", "D", 4], ["B", "D", 7]]);
    const m = minimumSpanningTree(g, w);
    expect(m.totalWeight).toBe(7);
    expect(m.edges).toHaveLength(3);
    expect(m.spanning).toBe(true);
    expect(m.components).toBe(1);
  });

  it("returns a spanning forest for disconnected graphs", () => {
    const g = make(["A", "B", "C", "D", "E"], [["A", "B", 2], ["C", "D", 5]]);
    const m = minimumSpanningTree(g, w);
    expect(m.components).toBe(3);
    expect(m.spanning).toBe(false);
    expect(m.edges).toHaveLength(2);
    expect(m.totalWeight).toBe(7);
  });

  it("handles empty graphs, single nodes, self loops and parallel edges", () => {
    expect(minimumSpanningTree(new Graph(), w)).toMatchObject({ totalWeight: 0, components: 0, spanning: true });
    expect(minimumSpanningTree(make(["A"], []), w)).toMatchObject({ totalWeight: 0, components: 1, spanning: true });
    const g = make(["A", "B"], [["A", "A", 1], ["A", "B", 9], ["B", "A", 4]]);
    const m = minimumSpanningTree(g, w);
    expect(m.totalWeight).toBe(4);
    expect(m.edges).toHaveLength(1);
  });
});

describe("findPath wrapper", () => {
  it("dispatches to each algorithm by name", () => {
    const g = make(["A", "B"], [["A", "B", 5]]);
    for (const a of ["dijkstra", "bellman-ford", "astar"] as const) {
      const r = findPath(g, a, "A", "B", "distance");
      expect(r.found).toBe(true);
      expect(r.algorithm).toBe(a);
      expect(r.cost).toBe(5);
    }
  });
});
