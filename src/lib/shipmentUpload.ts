import { computeShipmentCost, allocateTotalCost, pathMetrics } from "./costs";
import { CsvTable } from "./csv";
import { Graph, nodeKey } from "./graph/graph";
import { firstDcId, resolveOriginalPath } from "./network";
import { SHIPMENT_STATUSES, ShipmentStatus, HOUR_MS } from "./types";

export const REQUIRED_COLUMNS = ["shipment_ref", "warehouse_code", "destination_code", "ordered_at", "weight_kg"];
export const OPTIONAL_COLUMNS = [
  "dc_code", "promised_at", "delivered_at", "status", "processing_hours", "dc_dwell_hours", "transit_hours", "total_cost",
];
export const MAX_WEIGHT_KG = 40_000;
export const MAX_ROWS = 20_000;

export interface UploadError {
  row: number; // 1-based data row (header excluded); 0 = file level
  field?: string;
  message: string;
}

export interface ParsedShipment {
  shipmentRef: string;
  warehouseId: number;
  dcId: number | null;
  destinationId: number;
  orderedAt: Date;
  promisedAt: Date;
  deliveredAt: Date | null;
  status: ShipmentStatus;
  weightKg: number;
  processingHours: number;
  dcDwellHours: number;
  transitHours: number | null;
  distanceKm: number;
  routeIds: number[];
  cost: { fuel: number; labor: number; toll: number; handling: number; surcharge: number; total: number } | null;
}

export interface UploadValidation {
  valid: ParsedShipment[];
  errors: UploadError[];
  warnings: string[];
  totalRows: number;
}

export interface UploadLookups {
  graph: Graph;
  warehouses: Map<string, number>;
  dcs: Map<string, number>;
  destinations: Map<string, number>;
  existingRefs: Set<string>;
}

const parseDate = (v: string): Date | null => {
  if (!v) return null;
  // Date-only strings are interpreted as UTC midnight; anything else must be ISO-8601.
  if (!/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(v)) return null;
  const iso = v.includes(" ") ? v.replace(" ", "T") : v;
  const withZone = /T/.test(iso) && !/(Z|[+-]\d{2}:?\d{2})$/.test(iso) ? `${iso}Z` : iso;
  const d = new Date(withZone);
  return Number.isNaN(d.getTime()) ? null : d;
};

const parseNum = (v: string): number | null => {
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Default promise policy (same formula as the synthetic generator): 14 h order handling + 1.15 x modelled transit + 5 h per DC + 10 h buffer. */
export function defaultPromisedAt(orderedAt: Date, modelledHours: number, dcCount: number): Date {
  return new Date(orderedAt.getTime() + (14 + modelledHours * 1.15 + dcCount * 5 + 10) * HOUR_MS);
}

export function validateShipmentTable(table: CsvTable, lookups: UploadLookups, asOf: Date = new Date()): UploadValidation {
  const errors: UploadError[] = [];
  const warnings: string[] = [];
  const valid: ParsedShipment[] = [];

  const missing = REQUIRED_COLUMNS.filter((c) => !table.headers.includes(c));
  if (missing.length) {
    errors.push({ row: 0, message: `Missing required column(s): ${missing.join(", ")}` });
    return { valid, errors, warnings, totalRows: table.records.length };
  }
  const unknown = table.headers.filter((h) => ![...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS].includes(h));
  if (unknown.length) warnings.push(`Ignored unknown column(s): ${unknown.join(", ")}`);
  if (table.records.length === 0) {
    errors.push({ row: 0, message: "File contains a header but no data rows" });
    return { valid, errors, warnings, totalRows: 0 };
  }
  if (table.records.length > MAX_ROWS) {
    errors.push({ row: 0, message: `Too many rows (${table.records.length}); the limit is ${MAX_ROWS}` });
    return { valid, errors, warnings, totalRows: table.records.length };
  }

  const seenRefs = new Set<string>();
  let missingProcessing = 0;

  table.records.forEach((rec, idx) => {
    const row = idx + 1;
    const rowErrors: UploadError[] = [];
    const err = (field: string, message: string) => rowErrors.push({ row, field, message });

    const ref = rec.shipment_ref;
    if (!ref) err("shipment_ref", "Required");
    else if (ref.length > 48) err("shipment_ref", "Longer than 48 characters");
    else if (seenRefs.has(ref)) err("shipment_ref", `Duplicate reference "${ref}" within file`);
    else if (lookups.existingRefs.has(ref)) err("shipment_ref", `Reference "${ref}" already exists in the database`);

    const wId = lookups.warehouses.get(rec.warehouse_code);
    if (wId === undefined) err("warehouse_code", `Unknown warehouse "${rec.warehouse_code}"`);
    const tId = lookups.destinations.get(rec.destination_code);
    if (tId === undefined) err("destination_code", `Unknown destination "${rec.destination_code}"`);
    let dcId: number | null = null;
    if (rec.dc_code) {
      const found = lookups.dcs.get(rec.dc_code);
      if (found === undefined) err("dc_code", `Unknown distribution center "${rec.dc_code}"`);
      else dcId = found;
    }

    const orderedAt = parseDate(rec.ordered_at);
    if (!orderedAt) err("ordered_at", `Invalid date "${rec.ordered_at}" (use ISO-8601, e.g. 2025-03-14 or 2025-03-14T09:30:00Z)`);
    const weightKg = parseNum(rec.weight_kg);
    if (weightKg === null || weightKg <= 0) err("weight_kg", "Must be a positive number");
    else if (weightKg > MAX_WEIGHT_KG) err("weight_kg", `Exceeds maximum shipment weight of ${MAX_WEIGHT_KG} kg`);

    let deliveredAt: Date | null = null;
    if (rec.delivered_at) {
      deliveredAt = parseDate(rec.delivered_at);
      if (!deliveredAt) err("delivered_at", `Invalid date "${rec.delivered_at}"`);
      else if (orderedAt && deliveredAt < orderedAt) err("delivered_at", "Delivered before it was ordered");
    }
    let promisedAtInput: Date | null = null;
    if (rec.promised_at) {
      promisedAtInput = parseDate(rec.promised_at);
      if (!promisedAtInput) err("promised_at", `Invalid date "${rec.promised_at}"`);
      else if (orderedAt && promisedAtInput < orderedAt) err("promised_at", "Promised before it was ordered");
    }

    let status: ShipmentStatus | null = null;
    if (rec.status) {
      const s = rec.status.toLowerCase();
      if (!(SHIPMENT_STATUSES as string[]).includes(s)) err("status", `Must be one of ${SHIPMENT_STATUSES.join(", ")}`);
      else status = s as ShipmentStatus;
    }
    if (status === "delivered" && !deliveredAt && !rec.delivered_at) err("delivered_at", "Required when status is delivered");
    if (deliveredAt && status && status !== "delivered") err("status", "A delivered_at value requires status delivered");

    const num = (field: string, max: number): number | null => {
      const raw = rec[field];
      if (!raw) return null;
      const n = parseNum(raw);
      if (n === null || n < 0) {
        err(field, "Must be a non-negative number");
        return null;
      }
      if (n > max) {
        err(field, `Unreasonably large (> ${max})`);
        return null;
      }
      return n;
    };
    const processingHours = num("processing_hours", 24 * 60);
    const dcDwellHours = num("dc_dwell_hours", 24 * 60);
    const transitHours = num("transit_hours", 24 * 90);
    const totalCost = num("total_cost", 10_000_000);

    if (rowErrors.length === 0) {
      const wKey = nodeKey("warehouse", wId!);
      const tKey = nodeKey("destination", tId!);
      const edges = resolveOriginalPath(lookups.graph, wKey, dcId !== null ? nodeKey("dc", dcId) : null, tKey);
      if (!edges || edges.length === 0) {
        err("destination_code", `No connected route from ${rec.warehouse_code}${rec.dc_code ? ` via ${rec.dc_code}` : ""} to ${rec.destination_code}`);
      } else {
        const m = pathMetrics(edges);
        const dcCount = edges.filter((e) => lookups.graph.node(e.to).type === "dc").length;
        const promisedAt = promisedAtInput ?? defaultPromisedAt(orderedAt!, m.hours, dcCount);
        const finalStatus: ShipmentStatus =
          status ?? (deliveredAt ? "delivered" : asOf > promisedAt ? "delayed" : "in_transit");
        const delivered = finalStatus === "delivered" ? deliveredAt : null;
        if (processingHours === null) missingProcessing++;
        const proc = processingHours ?? 0;
        const dwell = dcDwellHours ?? 0;
        let transit = transitHours;
        if (transit === null && delivered) {
          transit = Math.max(0, (delivered.getTime() - orderedAt!.getTime()) / HOUR_MS - proc - dwell);
        }
        let cost: ParsedShipment["cost"] = null;
        if (finalStatus !== "cancelled") {
          const endTime = delivered ?? asOf;
          const lateHours = Math.max(0, (endTime.getTime() - promisedAt.getTime()) / HOUR_MS);
          cost =
            totalCost !== null
              ? allocateTotalCost(edges, weightKg!, totalCost)
              : computeShipmentCost(edges, weightKg!, finalStatus === "in_transit" ? 0 : lateHours);
        }
        seenRefs.add(ref);
        valid.push({
          shipmentRef: ref,
          warehouseId: wId!,
          dcId: dcId ?? firstDcId(lookups.graph, edges),
          destinationId: tId!,
          orderedAt: orderedAt!,
          promisedAt,
          deliveredAt: delivered,
          status: finalStatus,
          weightKg: weightKg!,
          processingHours: Math.round(proc * 10) / 10,
          dcDwellHours: Math.round(dwell * 10) / 10,
          transitHours: delivered && transit !== null ? Math.round(transit * 10) / 10 : null,
          distanceKm: Math.round(m.distanceKm * 10) / 10,
          routeIds: edges.map((e) => e.id),
          cost,
        });
      }
    }
    errors.push(...rowErrors);
  });

  if (missingProcessing > 0) {
    warnings.push(`${missingProcessing} row(s) had no processing_hours; 0 was stored, which understates warehouse processing time.`);
  }
  return { valid, errors, warnings, totalRows: table.records.length };
}

export const SAMPLE_UPLOAD_CSV =
  "shipment_ref,warehouse_code,dc_code,destination_code,ordered_at,promised_at,delivered_at,status,weight_kg,processing_hours,dc_dwell_hours,transit_hours,total_cost\r\n" +
  "DEMO-0001,W-ATL,DC-MEM,T-HOU,2025-06-02T09:00:00Z,,2025-06-04T07:00:00Z,delivered,2400,8,3.5,28,\r\n" +
  "DEMO-0002,W-CHI,DC-CMH,T-MSP,2025-06-03T10:30:00Z,,,in_transit,1500,14,,,\r\n" +
  "DEMO-0003,W-LAX,,T-LAS,2025-06-04,,2025-06-05T10:00:00Z,delivered,900,9,0,6,\r\n";
