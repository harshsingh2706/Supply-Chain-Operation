import { handle, json } from "@/lib/api";
import { minimumSpanningTree } from "@/lib/graph/algorithms";
import { loadNetwork } from "@/lib/data";

export const dynamic = "force-dynamic";

/** GET /api/routes - the network: nodes (warehouses, DCs, destinations) and transportation links. */
export const GET = handle("/api/routes", async () => {
  const net = await loadNetwork();
  const g = net.graph;
  const nodes = [...g.nodes.values()];
  const routes = g.edges.map((e) => {
    const a = g.node(e.from);
    const b = g.node(e.to);
    return {
      id: e.id,
      mode: e.mode,
      from: { key: a.key, code: a.code, type: a.type, lat: a.lat, lon: a.lon },
      to: { key: b.key, code: b.code, type: b.type, lat: b.lat, lon: b.lon },
      distanceKm: e.distanceKm,
      costPerTonne: e.costPerTonne,
      transitHours: e.transitHours,
    };
  });
  const mst = minimumSpanningTree(g, (e) => e.distanceKm);
  return json({
    nodes,
    routes,
    stats: {
      nodes: g.nodeCount,
      links: g.edgeCount,
      connectedComponents: mst.components,
      connected: mst.spanning,
    },
  });
});
