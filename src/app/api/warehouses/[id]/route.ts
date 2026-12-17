import { eq } from "drizzle-orm";
import { db } from "@/db";
import { warehouses } from "@/db/schema";
import { ApiError, handle, json } from "@/lib/api";
import { warehousePatchSchema } from "@/lib/nodeSchemas";

export const dynamic = "force-dynamic";

async function idOf(ctx: { params: Promise<Record<string, string>> }): Promise<number> {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, "Invalid warehouse id");
  return id;
}

export const PATCH = handle("/api/warehouses/[id]", async (req, ctx) => {
  const id = await idOf(ctx);
  const body = warehousePatchSchema.parse(await req.json().catch(() => ({})));
  const [row] = await db.update(warehouses).set(body).where(eq(warehouses.id, id)).returning();
  if (!row) throw new ApiError(404, "Warehouse not found");
  return json(row);
});

export const DELETE = handle("/api/warehouses/[id]", async (_req, ctx) => {
  const id = await idOf(ctx);
  try {
    const [row] = await db.delete(warehouses).where(eq(warehouses.id, id)).returning();
    if (!row) throw new ApiError(404, "Warehouse not found");
    return json({ deleted: row.id });
  } catch (e) {
    const code = (e as { code?: string; cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
    if (code === "23503") throw new ApiError(409, "Warehouse has shipments and cannot be deleted");
    throw e;
  }
});
