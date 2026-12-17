import { haversineKm } from "../geo";
import { MinHeap } from "./heap";
import {
  Graph,
  GraphEdge,
  GraphNode,
  Objective,
  WeightFn,
  objectiveWeight,
  noTransitThroughDestinations,
} from "./graph";

export interface PathOptions {
  /** Whether freight may pass *through* a node (source and target are always allowed). */
  canTransit?: (node: GraphNode) => boolean;
}

export interface PathResult {
  found: boolean;
  source: string;
  target: string;
  /** Total weight of the path under the supplied weight function (Infinity if not found). */
  cost: number;
  nodes: string[];
  edges: GraphEdge[];
  /** Nodes settled / popped (Dijkstra, A*) or relaxation passes (Bellman-Ford). */
  explored: number;
  relaxations: number;
  negativeCycle?: boolean;
  algorithm: string;
}

const notFound = (source: string, target: string, algorithm: string, explored = 0, relaxations = 0): PathResult => ({
  found: false,
  source,
  target,
  cost: Infinity,
  nodes: [],
  edges: [],
  explored,
  relaxations,
  algorithm,
});

function assertNodes(graph: Graph, source: string, target: string): void {
  if (!graph.hasNode(source)) throw new Error(`Unknown source node ${source}`);
  if (!graph.hasNode(target)) throw new Error(`Unknown target node ${target}`);
}

function reconstruct(
  graph: Graph,
  source: string,
  target: string,
  prev: Map<string, GraphEdge>,
  cost: number,
  algorithm: string,
  explored: number,
  relaxations: number,
): PathResult {
  const edges: GraphEdge[] = [];
  let cur = target;
  while (cur !== source) {
    const e = prev.get(cur);
    if (!e) return notFound(source, target, algorithm, explored, relaxations);
    edges.push(e);
    cur = e.from;
  }
  edges.reverse();
  const nodes = [source, ...edges.map((e) => e.to)];
  return { found: true, source, target, cost, nodes, edges, explored, relaxations, algorithm };
}

/**
 * Dijkstra's algorithm with a binary heap (lazy deletion).
 * Time O((V + E) log V), space O(V). Requires non-negative weights.
 */
export function dijkstra(
  graph: Graph,
  source: string,
  target: string,
  weight: WeightFn,
  options: PathOptions = {},
): PathResult {
  assertNodes(graph, source, target);
  const canTransit = options.canTransit ?? (() => true);
  const dist = new Map<string, number>([[source, 0]]);
  const prev = new Map<string, GraphEdge>();
  const settled = new Set<string>();
  const heap = new MinHeap<string>();
  heap.push(source, 0);
  let relaxations = 0;

  while (heap.size > 0) {
    const { value: u, priority: d } = heap.pop()!;
    if (settled.has(u)) continue;
    settled.add(u);
    if (u === target) break;
    if (u !== source && !canTransit(graph.node(u))) continue;
    for (const e of graph.outgoing(u)) {
      const w = weight(e);
      if (w < 0 || Number.isNaN(w)) throw new Error(`Dijkstra requires non-negative weights (edge ${e.id} has ${w})`);
      const nd = d + w;
      if (nd < (dist.get(e.to) ?? Infinity)) {
        relaxations++;
        dist.set(e.to, nd);
        prev.set(e.to, e);
        heap.push(e.to, nd);
      }
    }
  }

  if (!settled.has(target)) return notFound(source, target, "dijkstra", settled.size, relaxations);
  return reconstruct(graph, source, target, prev, dist.get(target)!, "dijkstra", settled.size, relaxations);
}

/**
 * Bellman-Ford with early termination and negative-cycle detection.
 * Time O(V·E) worst case, space O(V). Supports negative edge weights.
 * If a negative cycle is reachable from the source, `negativeCycle` is true
 * and no shortest path is reported (it is undefined).
 */
export function bellmanFord(
  graph: Graph,
  source: string,
  target: string,
  weight: WeightFn,
  options: PathOptions = {},
): PathResult {
  assertNodes(graph, source, target);
  const canTransit = options.canTransit ?? (() => true);
  const dist = new Map<string, number>([[source, 0]]);
  const prev = new Map<string, GraphEdge>();
  const usable = graph.edges.filter((e) => e.from === source || canTransit(graph.node(e.from)));
  let relaxations = 0;
  let passes = 0;

  const relaxPass = (): boolean => {
    let changed = false;
    for (const e of usable) {
      const du = dist.get(e.from);
      if (du === undefined) continue;
      const nd = du + weight(e);
      if (nd < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, nd);
        prev.set(e.to, e);
        relaxations++;
        changed = true;
      }
    }
    return changed;
  };

  for (let i = 0; i < graph.nodeCount - 1; i++) {
    passes++;
    if (!relaxPass()) break;
  }

  // One more pass: any further improvement means a reachable negative cycle.
  for (const e of usable) {
    const du = dist.get(e.from);
    if (du !== undefined && du + weight(e) < (dist.get(e.to) ?? Infinity) - 1e-12) {
      return { ...notFound(source, target, "bellman-ford", passes, relaxations), negativeCycle: true };
    }
  }

  if (!dist.has(target)) return notFound(source, target, "bellman-ford", passes, relaxations);
  return reconstruct(graph, source, target, prev, dist.get(target)!, "bellman-ford", passes, relaxations);
}

/**
 * Admissible & consistent heuristic factory for geographic networks.
 * h(n) = k * haversine(n, target) where k = min over edges of weight / haversine(edge).
 * By the triangle inequality on the sphere, any path costs >= k * haversine(source, target).
 */
export function geoHeuristic(graph: Graph, weight: WeightFn, target: string): (node: string) => number {
  let k = Infinity;
  for (const e of graph.edges) {
    const a = graph.node(e.from);
    const b = graph.node(e.to);
    const h = haversineKm(a.lat, a.lon, b.lat, b.lon);
    if (h > 1e-6) k = Math.min(k, weight(e) / h);
  }
  if (!Number.isFinite(k) || k < 0) k = 0;
  const t = graph.node(target);
  return (key) => {
    const n = graph.node(key);
    return k * haversineKm(n.lat, n.lon, t.lat, t.lon);
  };
}

/**
 * A* search. Time O(E log V) in the best case, O(b^d) worst case; with a
 * consistent heuristic it never expands more nodes than Dijkstra. Space O(V).
 */
export function aStar(
  graph: Graph,
  source: string,
  target: string,
  weight: WeightFn,
  options: PathOptions & { heuristic?: (node: string) => number } = {},
): PathResult {
  assertNodes(graph, source, target);
  const canTransit = options.canTransit ?? (() => true);
  const h = options.heuristic ?? geoHeuristic(graph, weight, target);
  const g = new Map<string, number>([[source, 0]]);
  const prev = new Map<string, GraphEdge>();
  const closed = new Set<string>();
  const heap = new MinHeap<string>();
  heap.push(source, h(source));
  let explored = 0;
  let relaxations = 0;

  while (heap.size > 0) {
    const { value: u } = heap.pop()!;
    if (closed.has(u)) continue;
    closed.add(u);
    explored++;
    if (u === target) break;
    if (u !== source && !canTransit(graph.node(u))) continue;
    const gu = g.get(u)!;
    for (const e of graph.outgoing(u)) {
      const w = weight(e);
      if (w < 0 || Number.isNaN(w)) throw new Error(`A* requires non-negative weights (edge ${e.id} has ${w})`);
      const ng = gu + w;
      if (ng < (g.get(e.to) ?? Infinity)) {
        relaxations++;
        g.set(e.to, ng);
        prev.set(e.to, e);
        closed.delete(e.to); // re-open if a better path is found (safe for inconsistent h)
        heap.push(e.to, ng + h(e.to));
      }
    }
  }

  if (!closed.has(target)) return notFound(source, target, "astar", explored, relaxations);
  return reconstruct(graph, source, target, prev, g.get(target)!, "astar", explored, relaxations);
}

export interface MstResult {
  edges: GraphEdge[];
  totalWeight: number;
  /** Number of connected components (treating edges as undirected). */
  components: number;
  /** True when the graph is connected, i.e. a single spanning tree exists. */
  spanning: boolean;
}

/**
 * Kruskal's minimum spanning tree / forest over the undirected view of the graph.
 * Time O(E log E), space O(V + E). On disconnected graphs it returns a minimum
 * spanning *forest* (one tree per component).
 */
export function minimumSpanningTree(graph: Graph, weight: WeightFn): MstResult {
  const parent = new Map<string, string>();
  const rank = new Map<string, number>();
  for (const key of graph.nodes.keys()) {
    parent.set(key, key);
    rank.set(key, 0);
  }
  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    while (parent.get(x) !== root) {
      const next = parent.get(x)!;
      parent.set(x, root);
      x = next;
    }
    return root;
  };

  const sorted = [...graph.edges].sort((a, b) => weight(a) - weight(b) || a.id - b.id);
  const chosen: GraphEdge[] = [];
  let total = 0;
  let components = graph.nodeCount;
  for (const e of sorted) {
    if (e.from === e.to) continue;
    const ra = find(e.from);
    const rb = find(e.to);
    if (ra === rb) continue;
    const rka = rank.get(ra)!;
    const rkb = rank.get(rb)!;
    if (rka < rkb) parent.set(ra, rb);
    else if (rka > rkb) parent.set(rb, ra);
    else {
      parent.set(rb, ra);
      rank.set(ra, rka + 1);
    }
    chosen.push(e);
    total += weight(e);
    components--;
  }
  return { edges: chosen, totalWeight: total, components, spanning: components <= 1 };
}

/* ------------------------------------------------------------------ */
/* Convenience wrappers for the supply-chain network                    */
/* ------------------------------------------------------------------ */

export function findPath(
  graph: Graph,
  algorithm: "dijkstra" | "bellman-ford" | "astar",
  source: string,
  target: string,
  objective: Objective,
): PathResult {
  const weight = objectiveWeight(objective);
  const options = { canTransit: noTransitThroughDestinations };
  switch (algorithm) {
    case "dijkstra":
      return dijkstra(graph, source, target, weight, options);
    case "bellman-ford":
      return bellmanFord(graph, source, target, weight, options);
    case "astar":
      return aStar(graph, source, target, weight, options);
  }
}
