import { desc, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { optimizationResults } from "@/db/schema";
import { handle, json, logger } from "@/lib/api";
import { runOptimization } from "@/lib/analytics";
import { loadContext } from "@/lib/data";
import { filterSchema } from "@/lib/filters";
import { ALGORITHMS, OBJECTIVES } from "@/lib/graph/graph";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const bodySchema = z.object({
  objective: z.enum(OBJECTIVES as [string, ...string[]]).default("cost"),
  algorithm: z.enum(ALGORITHMS as [string, ...string[]]).default("dijkstra"),
  filters: z.preprocess((v) => v ?? {}, filterSchema).default({}),
  excludeModes: z.array(z.enum(["truck", "rail", "express"])).default([]),
  persist: z.boolean().default(true),
});

/**
 * POST /api/routes/optimize
 * body: { objective: "distance"|"cost"|"time", algorithm: "dijkstra"|"bellman-ford"|"astar", filters?: {...}, excludeModes?: ("truck"|"rail"|"express")[], persist?: boolean }
 */
export const POST = handle("/api/routes/optimize", async (req) => {
  const body = bodySchema.parse(await req.json().catch(() => ({})));
  const ctx = await loadContext(body.filters);
  const result = runOptimization(ctx, body.objective as never, body.algorithm as never, body.excludeModes);

  let runId: string | null = null;
  if (body.persist && result.lanes.length > 0) {
    runId = crypto.randomUUID();
    await db.transaction(async (tx) => {
      await tx.insert(optimizationResults).values(
        result.lanes.map((l) => ({
          runId: runId!,
          objective: body.objective,
          algorithm: body.algorithm,
          warehouseId: l.warehouseId,
          destinationId: l.destinationId,
          currentPath: l.current.label,
          optimizedPath: l.optimized.label,
          shipmentCount: l.shipmentCount,
          totalTonnes: l.totalTonnes,
          currentCost: l.currentCost,
          optimizedCost: l.optimizedCost,
          currentHours: l.currentHours,
          optimizedHours: l.optimizedHours,
          currentKm: l.currentKm,
          optimizedKm: l.optimizedKm,
        })),
      );
    });
    logger.info(`Persisted optimization run ${runId} (${result.lanes.length} lanes)`);
  }
  return json({ runId, persisted: runId !== null, ...result });
});

/** GET /api/routes/optimize - history of persisted optimization runs. */
export const GET = handle("/api/routes/optimize", async () => {
  const runs = await db
    .select({
      runId: optimizationResults.runId,
      objective: optimizationResults.objective,
      algorithm: optimizationResults.algorithm,
      createdAt: sql<Date>`min(${optimizationResults.createdAt})`,
      lanes: sql<number>`count(*)::int`,
      currentCost: sql<number>`sum(${optimizationResults.currentCost})`,
      optimizedCost: sql<number>`sum(${optimizationResults.optimizedCost})`,
    })
    .from(optimizationResults)
    .groupBy(optimizationResults.runId, optimizationResults.objective, optimizationResults.algorithm)
    .orderBy(desc(sql`min(${optimizationResults.createdAt})`))
    .limit(10);
  return json({
    runs: runs.map((r) => ({
      ...r,
      currentCost: Number(r.currentCost),
      optimizedCost: Number(r.optimizedCost),
      savings: Number(r.currentCost) - Number(r.optimizedCost),
    })),
  });
});
