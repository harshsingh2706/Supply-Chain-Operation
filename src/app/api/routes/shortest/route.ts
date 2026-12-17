import { z } from "zod";
import { ApiError, handle, json } from "@/lib/api";
import { pathMetrics } from "@/lib/costs";
import { loadNetwork } from "@/lib/data";
import { findPath } from "@/lib/graph/algorithms";
import { ALGORITHMS, OBJECTIVES } from "@/lib/graph/graph";
import { pathLabel, pathNodeKeys } from "@/lib/network";

export const dynamic = "force-dynamic";

const q = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  objective: z.enum(OBJECTIVES as [string, ...string[]]).default("cost"),
});

/** GET /api/routes/shortest?from=W-ATL&to=T-SEA&objective=cost - runs all three algorithms on one pair. */
export const GET = handle("/api/routes/shortest", async (req) => {
  const sp = new URL(req.url).searchParams;
  const params = q.parse({ from: sp.get("from"), to: sp.get("to"), objective: sp.get("objective") ?? undefined });
  const net = await loadNetwork();
  const g = net.graph;
  const find = (code: string) => [...g.nodes.values()].find((n) => n.code === code.toUpperCase());
  const a = find(params.from);
  const b = find(params.to);
  if (!a) throw new ApiError(404, `Unknown node code ${params.from}`);
  if (!b) throw new ApiError(404, `Unknown node code ${params.to}`);
  const results = ALGORITHMS.map((alg) => {
    const r = findPath(g, alg, a.key, b.key, params.objective as never);
    const m = pathMetrics(r.edges);
    return {
      algorithm: alg,
      found: r.found,
      negativeCycle: r.negativeCycle ?? false,
      objectiveValue: r.found ? Math.round(r.cost * 100) / 100 : null,
      path: pathLabel(g, r.edges),
      nodes: pathNodeKeys(r.edges).map((k) => {
        const n = g.node(k);
        return { code: n.code, type: n.type, lat: n.lat, lon: n.lon };
      }),
      modes: r.edges.map((e) => e.mode),
      distanceKm: Math.round(m.distanceKm * 10) / 10,
      costPerTonne: Math.round(m.costPerTonne * 100) / 100,
      hours: Math.round(m.hours * 10) / 10,
      explored: r.explored,
      relaxations: r.relaxations,
    };
  });
  return json({ from: a.code, to: b.code, objective: params.objective, results });
});
