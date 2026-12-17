import { z } from "zod";
import { SHIPMENT_STATUSES } from "./types";

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date");
const emptyToUndef = (v: unknown) => (v === "" || v === null ? undefined : v);

export const filterSchema = z
  .object({
    from: z.preprocess(emptyToUndef, dateOnly.optional()),
    to: z.preprocess(emptyToUndef, dateOnly.optional()),
    warehouseId: z.preprocess(emptyToUndef, z.coerce.number().int().positive().optional()),
    destinationId: z.preprocess(emptyToUndef, z.coerce.number().int().positive().optional()),
    status: z.preprocess(emptyToUndef, z.enum(SHIPMENT_STATUSES as [string, ...string[]]).optional()),
  })
  .refine((f) => !f.from || !f.to || f.from <= f.to, { message: "`from` must be on or before `to`", path: ["from"] });

export type Filters = z.infer<typeof filterSchema>;

export function parseFilters(url: string | URL): Filters {
  const sp = (typeof url === "string" ? new URL(url) : url).searchParams;
  return filterSchema.parse({
    from: sp.get("from"),
    to: sp.get("to"),
    warehouseId: sp.get("warehouseId"),
    destinationId: sp.get("destinationId"),
    status: sp.get("status"),
  });
}
