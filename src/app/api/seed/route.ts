import { z } from "zod";
import { handle, json } from "@/lib/api";
import { seedDatabase } from "@/lib/seed";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({
  seed: z.coerce.number().int().min(0).max(2 ** 31).optional(),
  shipmentCount: z.coerce.number().int().min(200).max(10000).optional(),
});

/** POST /api/seed - replaces all data with the reproducible SYNTHETIC dataset. */
export const POST = handle("/api/seed", async (req) => {
  const body = schema.parse(await req.json().catch(() => ({})));
  const result = await seedDatabase(body);
  return json({ ok: true, synthetic: true, ...result });
});
