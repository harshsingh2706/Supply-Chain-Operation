import { asc } from "drizzle-orm";
import { db } from "@/db";
import { destinations } from "@/db/schema";
import { ApiError, handle, json } from "@/lib/api";
import { destinationSchema } from "@/lib/nodeSchemas";

export const dynamic = "force-dynamic";

export const GET = handle("/api/destinations", async () =>
  json({ destinations: await db.select().from(destinations).orderBy(asc(destinations.id)) }),
);

export const POST = handle("/api/destinations", async (req) => {
  const body = destinationSchema.parse(await req.json().catch(() => ({})));
  try {
    const [row] = await db.insert(destinations).values(body).returning();
    return json(row, { status: 201 });
  } catch (e) {
    const code = (e as { code?: string; cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
    if (code === "23505") throw new ApiError(409, `Destination code ${body.code} already exists`);
    throw e;
  }
});
