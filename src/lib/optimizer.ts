import { pathMetrics, tonnes, round2 } from "./costs";
import { findPath, minimumSpanningTree } from "./graph/algorithms";
import {
  ALGORITHMS,
  Algorithm,
  Graph,
  GraphEdge,
  Objective,
  nodeKey,
  objectiveWeight,
} from "./graph/graph";
import { pathLabel, pathNodeKeys } from "./network";
import { groupBy, sum } from "./stats";

export interface OptShipment {
  id: number;
  warehouseId: number;
  destinationId: number;
  weightKg: number;
  routeIds: number[];
}

export interface PathDetail {
  label: string;
  nodes: { key: string; code: string; name: string; type: string; lat: number; lon: number }[];
  edgeIds: number[];
  modes: string[];
  distanceKm: number;
  costPerTonne: number;
  hours: number;
}

export interface LaneResult {
  warehouseId: number;
  destinationId: number;
  warehouseCode: string;
  destinationCode: string;
  destinationName: string;
  shipmentCount: number;
  totalTonnes: number;
  current: PathDetail;
  optimized: PathDetail;
  rerouted: boolean;
  /** Totals over all shipments of the lane. */
  currentCost: number;
  optimizedCost: number;
  costSavings: number;
  /** Per-shipment modelled values. */
  currentHours: number;
  optimizedHours: number;
  currentKm: number;
  optimizedKm: number;
}

export interface OptimizationSummary {
  objective: Objective;
  algorithm: Algorithm;
  lanes: number;
  shipments: number;
  reroutedLanes: number;
  reroutedShipments: number;
  currentCost: number;
  optimizedCost: number;
  costSavings: number;
  costSavingsPct: number;
  /** Shipment-weighted averages of modelled transit hours / distance. */
  avgCurrentHours: number;
  avgOptimizedHours: number;
  hoursReduction: number;
  hoursReductionPct: number;
  avgCurrentKm: number;
  avgOptimizedKm: number;
  kmReductionPct: number;
  /** optimized objective total / current objective total (100% = already optimal). */
  routeEfficiencyPct: number;
}

export interface MstSummary {
  objective: Objective;
  edgeCount: number;
  totalWeight: number;
  networkTotalWeight: number;
  components: number;
  spanning: boolean;
  /** Links that are in neither the MST nor any current/optimized path (candidates for review). */
  underusedLinks: { id: number; label: string; mode: string }[];
  edges: { id: number; from: string; to: string; mode: string; weight: number }[];
}

export interface OptimizationResult {
  summary: OptimizationSummary;
  lanes: LaneResult[];
  excludedModes: string[];
  skipped: { warehouseId: number; destinationId: number; shipments: number; reason: string }[];
  mst: MstSummary;
  algorithmComparison: {
    algorithm: Algorithm;
    lanesSolved: number;
    nodesExplored: number;
    relaxations: number;
    agreesWithSelected: boolean;
  }[];
}

function detail(graph: Graph, edges: GraphEdge[]): PathDetail {
  const m = pathMetrics(edges);
  return {
    label: pathLabel(graph, edges),
    nodes: pathNodeKeys(edges).map((k) => {
      const n = graph.node(k);
      return { key: n.key, code: n.code, name: n.name, type: n.type, lat: n.lat, lon: n.lon };
    }),
    edgeIds: edges.map((e) => e.id),
    modes: edges.map((e) => e.mode),
    distanceKm: round2(m.distanceKm),
    costPerTonne: round2(m.costPerTonne),
    hours: round2(m.hours),
  };
}

const EPS = 1e-9;

export function optimizeRoutes(
  graph: Graph,
  shipments: OptShipment[],
  objective: Objective,
  algorithm: Algorithm = "dijkstra",
  options: { excludeModes?: string[] } = {},
): OptimizationResult {
  const fullGraph = graph;
  const exclude = new Set(options.excludeModes ?? []);
  // Candidate network for the optimizer; current paths are always looked up in the full graph.
  const searchGraph = exclude.size > 0 ? graph.subgraph((e) => !exclude.has(e.mode)) : graph;
  const weight = objectiveWeight(objective);
  const objectiveOf = (edges: GraphEdge[]) => sum(edges.map(weight));

  const skipped: OptimizationResult["skipped"] = [];
  const lanesOut: LaneResult[] = [];
  const optimalCache = new Map<string, GraphEdge[] | null>();
  const solverStats: Record<Algorithm, { solved: number; explored: number; relax: number; agrees: boolean }> = {
    dijkstra: { solved: 0, explored: 0, relax: 0, agrees: true },
    "bellman-ford": { solved: 0, explored: 0, relax: 0, agrees: true },
    astar: { solved: 0, explored: 0, relax: 0, agrees: true },
  };

  const solveOptimal = (wk: string, tk: string): GraphEdge[] | null => {
    const key = `${wk}->${tk}`;
    if (optimalCache.has(key)) return optimalCache.get(key)!;
    const selected = findPath(searchGraph, algorithm, wk, tk, objective);
    for (const a of ALGORITHMS) {
      const r = a === algorithm ? selected : findPath(searchGraph, a, wk, tk, objective);
      const s = solverStats[a];
      s.explored += r.explored;
      s.relax += r.relaxations;
      if (r.found) s.solved++;
      const same = r.found === selected.found && (!r.found || Math.abs(r.cost - selected.cost) < 1e-6);
      if (!same) s.agrees = false;
    }
    const out = selected.found ? selected.edges : null;
    optimalCache.set(key, out);
    return out;
  };

  const groups = groupBy(shipments, (s) => `${s.warehouseId}|${s.destinationId}|${s.routeIds.join(",")}`);
  for (const [, group] of groups) {
    const { warehouseId, destinationId, routeIds } = group[0];
    const wk = nodeKey("warehouse", warehouseId);
    const tk = nodeKey("destination", destinationId);
    if (!graph.hasNode(wk) || !graph.hasNode(tk)) {
      skipped.push({ warehouseId, destinationId, shipments: group.length, reason: "Unknown warehouse or destination" });
      continue;
    }
    const currentEdges = routeIds.map((id) => fullGraph.edge(id));
    if (currentEdges.length === 0 || currentEdges.some((e) => !e)) {
      skipped.push({ warehouseId, destinationId, shipments: group.length, reason: "Recorded route is missing or inactive" });
      continue;
    }
    const cur = currentEdges as GraphEdge[];
    let opt = solveOptimal(wk, tk);
    if (!opt) {
      skipped.push({ warehouseId, destinationId, shipments: group.length, reason: "No path found in network" });
      continue;
    }
    // Never recommend something that is not strictly better on the chosen objective.
    if (objectiveOf(opt) >= objectiveOf(cur) - EPS) opt = cur;

    const t = sum(group.map((s) => tonnes(s.weightKg)));
    const cm = pathMetrics(cur);
    const om = pathMetrics(opt);
    const rerouted = opt !== cur && opt.map((e) => e.id).join() !== cur.map((e) => e.id).join();
    const wNode = graph.node(wk);
    const tNode = graph.node(tk);
    const currentCost = round2(cm.costPerTonne * t);
    const optimizedCost = round2(om.costPerTonne * t);
    lanesOut.push({
      warehouseId,
      destinationId,
      warehouseCode: wNode.code,
      destinationCode: tNode.code,
      destinationName: tNode.name,
      shipmentCount: group.length,
      totalTonnes: round2(t),
      current: detail(graph, cur),
      optimized: detail(graph, opt),
      rerouted,
      currentCost,
      optimizedCost,
      costSavings: round2(currentCost - optimizedCost),
      currentHours: round2(cm.hours),
      optimizedHours: round2(om.hours),
      currentKm: round2(cm.distanceKm),
      optimizedKm: round2(om.distanceKm),
    });
  }

  lanesOut.sort((a, b) => b.costSavings - a.costSavings || a.warehouseCode.localeCompare(b.warehouseCode));

  const n = sum(lanesOut.map((l) => l.shipmentCount));
  const wavg = (f: (l: LaneResult) => number) => (n === 0 ? 0 : sum(lanesOut.map((l) => f(l) * l.shipmentCount)) / n);
  const currentCost = round2(sum(lanesOut.map((l) => l.currentCost)));
  const optimizedCost = round2(sum(lanesOut.map((l) => l.optimizedCost)));
  const avgCurrentHours = wavg((l) => l.currentHours);
  const avgOptimizedHours = wavg((l) => l.optimizedHours);
  const avgCurrentKm = wavg((l) => l.currentKm);
  const avgOptimizedKm = wavg((l) => l.optimizedKm);
  const objTotals = (pick: "current" | "optimized") =>
    objective === "cost"
      ? sum(lanesOut.map((l) => (pick === "current" ? l.currentCost : l.optimizedCost)))
      : objective === "time"
        ? sum(lanesOut.map((l) => (pick === "current" ? l.currentHours : l.optimizedHours) * l.shipmentCount))
        : sum(lanesOut.map((l) => (pick === "current" ? l.currentKm : l.optimizedKm) * l.shipmentCount));
  const curObj = objTotals("current");
  const optObj = objTotals("optimized");

  const summary: OptimizationSummary = {
    objective,
    algorithm,
    lanes: lanesOut.length,
    shipments: n,
    reroutedLanes: lanesOut.filter((l) => l.rerouted).length,
    reroutedShipments: sum(lanesOut.filter((l) => l.rerouted).map((l) => l.shipmentCount)),
    currentCost,
    optimizedCost,
    costSavings: round2(currentCost - optimizedCost),
    costSavingsPct: currentCost > 0 ? round2(((currentCost - optimizedCost) / currentCost) * 100) : 0,
    avgCurrentHours: round2(avgCurrentHours),
    avgOptimizedHours: round2(avgOptimizedHours),
    hoursReduction: round2(avgCurrentHours - avgOptimizedHours),
    hoursReductionPct: avgCurrentHours > 0 ? round2(((avgCurrentHours - avgOptimizedHours) / avgCurrentHours) * 100) : 0,
    avgCurrentKm: round2(avgCurrentKm),
    avgOptimizedKm: round2(avgOptimizedKm),
    kmReductionPct: avgCurrentKm > 0 ? round2(((avgCurrentKm - avgOptimizedKm) / avgCurrentKm) * 100) : 0,
    routeEfficiencyPct: curObj > 0 ? round2((optObj / curObj) * 100) : 100,
  };

  // Minimum spanning tree analysis
  const mstRaw = minimumSpanningTree(searchGraph, weight);
  const used = new Set<number>();
  for (const l of lanesOut) {
    l.current.edgeIds.forEach((id) => used.add(id));
    l.optimized.edgeIds.forEach((id) => used.add(id));
  }
  const inMst = new Set(mstRaw.edges.map((e) => e.id));
  const underused = graph.edges
    .filter((e) => !used.has(e.id) && !inMst.has(e.id))
    .map((e) => ({
      id: e.id,
      label: `${graph.node(e.from).code} > ${graph.node(e.to).code}`,
      mode: e.mode,
    }));
  const mst: MstSummary = {
    objective,
    edgeCount: mstRaw.edges.length,
    totalWeight: round2(mstRaw.totalWeight),
    networkTotalWeight: round2(sum(graph.edges.map(weight))),
    components: mstRaw.components,
    spanning: mstRaw.spanning,
    underusedLinks: underused,
    edges: mstRaw.edges.map((e) => ({ id: e.id, from: e.from, to: e.to, mode: e.mode, weight: round2(weight(e)) })),
  };

  return {
    summary,
    lanes: lanesOut,
    skipped,
    excludedModes: [...exclude],
    mst,
    algorithmComparison: ALGORITHMS.map((a) => ({
      algorithm: a,
      lanesSolved: solverStats[a].solved,
      nodesExplored: solverStats[a].explored,
      relaxations: solverStats[a].relax,
      agreesWithSelected: solverStats[a].agrees,
    })),
  };
}
