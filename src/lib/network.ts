import { dijkstra } from "./graph/algorithms";
import { Graph, GraphEdge, nodeKey, noTransitThroughDestinations } from "./graph/graph";

export interface NodeRow {
  id: number;
  code: string;
  name: string;
  latitude: number;
  longitude: number;
}

export interface RouteRow {
  id: number;
  fromWarehouseId: number | null;
  fromDcId: number | null;
  toDcId: number | null;
  toDestinationId: number | null;
  mode: string;
  distanceKm: number;
  costPerTonne: number;
  transitHours: number;
  isActive: boolean;
}

export const routeFromKey = (r: RouteRow): string =>
  r.fromWarehouseId != null ? nodeKey("warehouse", r.fromWarehouseId) : nodeKey("dc", r.fromDcId!);

export const routeToKey = (r: RouteRow): string =>
  r.toDcId != null ? nodeKey("dc", r.toDcId) : nodeKey("destination", r.toDestinationId!);

export function buildGraph(input: {
  warehouses: NodeRow[];
  dcs: NodeRow[];
  destinations: NodeRow[];
  routes: RouteRow[];
}): Graph {
  const g = new Graph();
  const add = (rows: NodeRow[], type: "warehouse" | "dc" | "destination") => {
    for (const r of rows) {
      g.addNode({ key: nodeKey(type, r.id), type, id: r.id, code: r.code, name: r.name, lat: r.latitude, lon: r.longitude });
    }
  };
  add(input.warehouses, "warehouse");
  add(input.dcs, "dc");
  add(input.destinations, "destination");
  for (const r of input.routes) {
    if (!r.isActive) continue;
    g.addEdge({
      id: r.id,
      from: routeFromKey(r),
      to: routeToKey(r),
      mode: r.mode,
      distanceKm: r.distanceKm,
      costPerTonne: r.costPerTonne,
      transitHours: r.transitHours,
    });
  }
  return g;
}

const MODE_PREFERENCE_VIA_DC = ["truck", "rail", "express"];

function pickEdge(edges: GraphEdge[], mode: "fastest" | "truck-first"): GraphEdge | undefined {
  if (edges.length === 0) return undefined;
  if (mode === "fastest") return [...edges].sort((a, b) => a.transitHours - b.transitHours || a.id - b.id)[0];
  return [...edges].sort((a, b) => {
    const pa = MODE_PREFERENCE_VIA_DC.indexOf(a.mode);
    const pb = MODE_PREFERENCE_VIA_DC.indexOf(b.mode);
    return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb) || a.id - b.id;
  })[0];
}

/**
 * Reconstructs the *current* (legacy) path of a shipment from its recorded
 * waypoints: warehouse -> [distribution center] -> destination.
 *  - Direct shipments (no DC) use the fastest direct connection (dedicated/express).
 *  - Via-DC legs use the standard truck-first mode preference.
 *  - If a leg has no direct connection it is bridged with the shortest-distance
 *    path (Dijkstra), so the result is always a connected route or `null`.
 */
export function resolveOriginalPath(
  graph: Graph,
  warehouseKey: string,
  dcKey: string | null,
  destinationKey: string,
): GraphEdge[] | null {
  const waypoints = dcKey ? [warehouseKey, dcKey, destinationKey] : [warehouseKey, destinationKey];
  const result: GraphEdge[] = [];
  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    if (!graph.hasNode(a) || !graph.hasNode(b)) return null;
    const direct = graph.outgoing(a).filter((e) => e.to === b);
    const picked = pickEdge(direct, dcKey ? "truck-first" : "fastest");
    if (picked) {
      result.push(picked);
      continue;
    }
    const bridged = dijkstra(graph, a, b, (e) => e.distanceKm, { canTransit: noTransitThroughDestinations });
    if (!bridged.found) return null;
    result.push(...bridged.edges);
  }
  return result;
}

export function pathLabel(graph: Graph, edges: GraphEdge[]): string {
  if (edges.length === 0) return "";
  const nodes = [edges[0].from, ...edges.map((e) => e.to)];
  return nodes.map((k) => graph.node(k).code).join(" > ");
}

export function pathNodeKeys(edges: GraphEdge[]): string[] {
  if (edges.length === 0) return [];
  return [edges[0].from, ...edges.map((e) => e.to)];
}

/** First distribution-center on a path, if any. */
export function firstDcId(graph: Graph, edges: GraphEdge[]): number | null {
  for (const key of pathNodeKeys(edges)) {
    const n = graph.node(key);
    if (n.type === "dc") return n.id;
  }
  return null;
}
