export type NodeType = "warehouse" | "dc" | "destination";
export type Objective = "distance" | "cost" | "time";
export type Algorithm = "dijkstra" | "bellman-ford" | "astar";

export const OBJECTIVES: Objective[] = ["distance", "cost", "time"];
export const ALGORITHMS: Algorithm[] = ["dijkstra", "bellman-ford", "astar"];

export interface GraphNode {
  /** Unique key, e.g. "W:3", "D:1", "T:7". */
  key: string;
  type: NodeType;
  id: number;
  code: string;
  name: string;
  lat: number;
  lon: number;
}

export interface GraphEdge {
  id: number;
  from: string;
  to: string;
  mode: string;
  distanceKm: number;
  costPerTonne: number;
  transitHours: number;
}

export type WeightFn = (edge: GraphEdge) => number;

export function objectiveWeight(objective: Objective): WeightFn {
  switch (objective) {
    case "distance":
      return (e) => e.distanceKm;
    case "cost":
      return (e) => e.costPerTonne;
    case "time":
      return (e) => e.transitHours;
  }
}

export const nodeKey = (type: NodeType, id: number): string =>
  `${type === "warehouse" ? "W" : type === "dc" ? "D" : "T"}:${id}`;

/**
 * Directed multigraph (parallel edges allowed, e.g. truck + rail between the
 * same two nodes). Adjacency lists give O(V + E) space.
 */
export class Graph {
  readonly nodes = new Map<string, GraphNode>();
  readonly edges: GraphEdge[] = [];
  private readonly out = new Map<string, GraphEdge[]>();
  private readonly byId = new Map<number, GraphEdge>();

  addNode(node: GraphNode): void {
    if (this.nodes.has(node.key)) throw new Error(`Duplicate node ${node.key}`);
    this.nodes.set(node.key, node);
    this.out.set(node.key, []);
  }

  addEdge(edge: GraphEdge): void {
    if (!this.nodes.has(edge.from)) throw new Error(`Edge ${edge.id}: unknown node ${edge.from}`);
    if (!this.nodes.has(edge.to)) throw new Error(`Edge ${edge.id}: unknown node ${edge.to}`);
    if (this.byId.has(edge.id)) throw new Error(`Duplicate edge id ${edge.id}`);
    this.edges.push(edge);
    this.byId.set(edge.id, edge);
    this.out.get(edge.from)!.push(edge);
  }

  hasNode(key: string): boolean {
    return this.nodes.has(key);
  }

  node(key: string): GraphNode {
    const n = this.nodes.get(key);
    if (!n) throw new Error(`Unknown node ${key}`);
    return n;
  }

  edge(id: number): GraphEdge | undefined {
    return this.byId.get(id);
  }

  outgoing(key: string): GraphEdge[] {
    return this.out.get(key) ?? [];
  }

  /** New graph with the same nodes and only the edges accepted by `keep` (edge ids preserved). */
  subgraph(keep: (e: GraphEdge) => boolean): Graph {
    const g = new Graph();
    for (const n of this.nodes.values()) g.addNode(n);
    for (const e of this.edges) if (keep(e)) g.addEdge(e);
    return g;
  }

  get nodeCount(): number {
    return this.nodes.size;
  }

  get edgeCount(): number {
    return this.edges.length;
  }
}

/** Destinations are delivery end-points: freight cannot be routed *through* them. */
export const noTransitThroughDestinations = (node: GraphNode): boolean => node.type !== "destination";
