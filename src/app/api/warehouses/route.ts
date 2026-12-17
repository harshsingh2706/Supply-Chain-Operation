import { asc } from "drizzle-orm";
import { db } from "@/db";
import { warehouses } from "@/db/schema";
import { ApiError, handle, json } from "@/lib/api";
import { buildPerformance } from "@/lib/analytics";
import { loadContext } from "@/lib/data";
import { parseFilters } from "@/lib/filters";
import { warehouseSchema } from "@/lib/nodeSchemas";

export const dynamic = "force-dynamic";

/** GET /api/warehouses[?metrics=true&from=&to=&status=...] */
export const GET = handle("/api/warehouses", async (req) => {
  const url = new URL(req.url);
  if (url.searchParams.get("metrics") !== "true") {
    return json({ warehouses: await db.select().from(warehouses).orderBy(asc(warehouses.id)) });
  }
  const ctx = await loadContext(parseFilters(url));
  const perf = buildPerformance(ctx);
  return json({ warehouses: perf.byWarehouse, distributionCenters: perf.byDistributionCenter });
});

export const POST = handle("/api/warehouses", async (req) => {
  const body = warehouseSchema.parse(await req.json().catch(() => {
    throw new ApiError(400, "Request body must be valid JSON");
  }));
  try {
    const [row] = await db.insert(warehouses).values(body).returning();
    return json(row, { status: 201 });
  } catch (e) {
    if ((e as { code?: string; cause?: { code?: string } }).cause?.code === "23505" || (e as { code?: string }).code === "23505") {
      throw new ApiError(409, `Warehouse code ${body.code} already exists`);
    }
    throw e;
  }
});
