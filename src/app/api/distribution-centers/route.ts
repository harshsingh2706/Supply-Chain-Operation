import { asc } from "drizzle-orm";
import { db } from "@/db";
import { distributionCenters } from "@/db/schema";
import { ApiError, handle, json } from "@/lib/api";
import { dcSchema } from "@/lib/nodeSchemas";

export const dynamic = "force-dynamic";

export const GET = handle("/api/distribution-centers", async () =>
  json({ distributionCenters: await db.select().from(distributionCenters).orderBy(asc(distributionCenters.id)) }),
);

export const POST = handle("/api/distribution-centers", async (req) => {
  const body = dcSchema.parse(await req.json().catch(() => ({})));
  try {
    const [row] = await db.insert(distributionCenters).values(body).returning();
    return json(row, { status: 201 });
  } catch (e) {
    const code = (e as { code?: string; cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
    if (code === "23505") throw new ApiError(409, `Distribution center code ${body.code} already exists`);
    throw e;
  }
});
