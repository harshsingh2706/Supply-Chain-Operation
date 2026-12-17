import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { shipments, transportationCosts } from "@/db/schema";
import { ApiError, handle, json, logger } from "@/lib/api";
import { parseCsvTable } from "@/lib/csv";
import { loadNetwork } from "@/lib/data";
import { validateShipmentTable } from "@/lib/shipmentUpload";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BYTES = 5 * 1024 * 1024;

/**
 * POST /api/shipments/upload  (multipart/form-data, field `file`)
 *   ?mode=strict (default) - reject the whole file if any row is invalid
 *   ?mode=partial          - import valid rows, report invalid ones
 *   ?dryRun=true           - validate only, write nothing
 * All writes happen in one database transaction.
 */
export const POST = handle("/api/shipments/upload", async (req) => {
  const url = new URL(req.url);
  const mode = url.searchParams.get("mode") === "partial" ? "partial" : "strict";
  const dryRun = url.searchParams.get("dryRun") === "true";

  let file: FormDataEntryValue | null = null;
  const ct = req.headers.get("content-type") ?? "";
  let text: string;
  if (ct.includes("multipart/form-data")) {
    const form = await req.formData().catch(() => {
      throw new ApiError(400, "Invalid multipart form data");
    });
    file = form.get("file");
    if (!(file instanceof File)) throw new ApiError(400, "Attach a CSV file in the `file` form field");
    if (file.size > MAX_BYTES) throw new ApiError(413, "File exceeds the 5 MB limit");
    text = await file.text();
  } else if (ct.includes("text/csv")) {
    text = await req.text();
    if (text.length > MAX_BYTES) throw new ApiError(413, "File exceeds the 5 MB limit");
  } else {
    throw new ApiError(415, "Send multipart/form-data with a `file` field, or text/csv");
  }

  let table;
  try {
    table = parseCsvTable(text);
  } catch (e) {
    throw new ApiError(400, (e as Error).message);
  }

  const net = await loadNetwork();
  const refs = table.records.map((r) => r.shipment_ref).filter(Boolean);
  const existing = refs.length
    ? await db.select({ ref: shipments.shipmentRef }).from(shipments).where(inArray(shipments.shipmentRef, refs.slice(0, 20000)))
    : [];

  const validation = validateShipmentTable(table, {
    graph: net.graph,
    warehouses: new Map(net.warehouses.map((w) => [w.code, w.id])),
    dcs: new Map(net.dcs.map((d) => [d.code, d.id])),
    destinations: new Map(net.destinations.map((d) => [d.code, d.id])),
    existingRefs: new Set(existing.map((e) => e.ref)),
  });

  const response = {
    totalRows: validation.totalRows,
    validRows: validation.valid.length,
    invalidRows: new Set(validation.errors.filter((e) => e.row > 0).map((e) => e.row)).size,
    errors: validation.errors.slice(0, 200),
    errorCount: validation.errors.length,
    warnings: validation.warnings,
    mode,
    dryRun,
  };

  const fileLevelError = validation.errors.some((e) => e.row === 0);
  if (fileLevelError || (mode === "strict" && validation.errors.length > 0)) {
    return json({ ...response, imported: 0, message: "Upload rejected - no rows were imported" }, { status: 422 });
  }
  if (dryRun || validation.valid.length === 0) {
    return json({ ...response, imported: 0, message: dryRun ? "Validation passed (dry run)" : "No valid rows to import" });
  }

  await db.transaction(async (tx) => {
    for (let i = 0; i < validation.valid.length; i += 400) {
      const part = validation.valid.slice(i, i + 400);
      const inserted = await tx
        .insert(shipments)
        .values(part.map(({ cost: _cost, ...s }) => s))
        .returning({ id: shipments.id, ref: shipments.shipmentRef });
      const idByRef = new Map(inserted.map((r) => [r.ref, r.id]));
      const costs = part
        .filter((p) => p.cost)
        .map((p) => ({
          shipmentId: idByRef.get(p.shipmentRef)!,
          fuelCost: p.cost!.fuel,
          laborCost: p.cost!.labor,
          tollCost: p.cost!.toll,
          handlingCost: p.cost!.handling,
          surchargeCost: p.cost!.surcharge,
          totalCost: p.cost!.total,
        }));
      if (costs.length) await tx.insert(transportationCosts).values(costs);
    }
  });
  logger.info(`Imported ${validation.valid.length} shipments from CSV (${mode})`);
  return json({ ...response, imported: validation.valid.length, message: `Imported ${validation.valid.length} shipments` }, { status: 201 });
});
