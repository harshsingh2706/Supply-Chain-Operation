import { z } from "zod";

const base = {
  code: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9_-]+$/, "Letters, digits, - and _ only").transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  city: z.string().trim().min(1).max(80),
  state: z.string().trim().min(1).max(32),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
};

export const warehouseSchema = z.object({
  ...base,
  storageCapacityUnits: z.coerce.number().int().positive(),
  dailyCapacityTonnes: z.coerce.number().positive(),
});
export const warehousePatchSchema = warehouseSchema.partial().refine((v) => Object.keys(v).length > 0, "No fields to update");

export const dcSchema = z.object({ ...base, dailyCapacityTonnes: z.coerce.number().positive() });
export const destinationSchema = z.object({ ...base });
