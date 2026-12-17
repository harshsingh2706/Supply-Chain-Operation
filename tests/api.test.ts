import { count, eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/db";
import { optimizationResults, routes, shipments, transportationCosts, warehouses } from "@/db/schema";
import { seedDatabase } from "@/lib/seed";
import { GET as healthGET } from "@/app/api/health/route";
import { GET as summaryGET } from "@/app/api/dashboard/summary/route";
import { GET as warehousesGET, POST as warehousesPOST } from "@/app/api/warehouses/route";
import { DELETE as warehouseDELETE, PATCH as warehousePATCH } from "@/app/api/warehouses/[id]/route";
import { GET as shipmentsGET } from "@/app/api/shipments/route";
import { POST as uploadPOST } from "@/app/api/shipments/upload/route";
import { GET as routesGET } from "@/app/api/routes/route";
import { GET as optimizeGET, POST as optimizePOST } from "@/app/api/routes/optimize/route";
import { GET as shortestGET } from "@/app/api/routes/shortest/route";
import { GET as costGET } from "@/app/api/analytics/cost/route";
import { GET as bottlenecksGET } from "@/app/api/analytics/bottlenecks/route";
import { GET as performanceGET } from "@/app/api/analytics/performance/route";
import { GET as exportGET } from "@/app/api/reports/export/route";
import { GET as openapiGET } from "@/app/api/openapi/route";
import { POST as seedPOST } from "@/app/api/seed/route";

const ctx = { params: Promise.resolve({}) };
const call = <T extends (req: Request, c: typeof ctx) => Promise<Response>>(h: T, path: string, init?: RequestInit) =>
  h(new Request(`http://localhost${path}`, init), ctx);
const postJson = (h: Parameters<typeof call>[0], path: string, body: unknown) =>
  call(h, path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

function csvUpload(csv: string, query = "") {
  const fd = new FormData();
  fd.append("file", new File([csv], "upload.csv", { type: "text/csv" }));
  return call(uploadPOST, `/api/shipments/upload${query}`, { method: "POST", body: fd });
}
const HEADER = "shipment_ref,warehouse_code,dc_code,destination_code,ordered_at,weight_kg,delivered_at,status,processing_hours\n";
const shipmentCount = async () => (await db.select({ n: count() }).from(shipments))[0].n;

beforeAll(async () => {
  await seedDatabase({ seed: 11, shipmentCount: 800 });
});

describe("database", () => {
  it("seeds normalized data with foreign keys and consistent costs", async () => {
    const [s] = await db.select({ n: count() }).from(shipments);
    const [c] = await db.select({ n: count() }).from(transportationCosts);
    expect(s.n).toBe(800);
    expect(c.n).toBeGreaterThan(700); // all but cancelled shipments have a cost row
    const orphan = await db.execute(sql`select count(*)::int as n from shipments s left join warehouses w on w.id = s.warehouse_id where w.id is null`);
    expect(orphan.rows[0].n).toBe(0);
    const idx = await db.execute(sql`select count(*)::int as n from pg_indexes where tablename = 'shipments'`);
    expect(Number(idx.rows[0].n)).toBeGreaterThanOrEqual(5);
  });

  it("enforces constraints (check, unique, foreign key)", async () => {
    await expect(db.insert(routes).values({ fromWarehouseId: 1, fromDcId: 1, toDcId: 2, mode: "truck", distanceKm: 1, costPerTonne: 1, transitHours: 1 })).rejects.toThrow();
    await expect(db.insert(routes).values({ fromWarehouseId: 1, mode: "truck", distanceKm: 1, costPerTonne: 1, transitHours: 1 })).rejects.toThrow(); // no target
    await expect(db.insert(shipments).values({
      shipmentRef: "FK-FAIL", warehouseId: 9999, destinationId: 1, orderedAt: new Date(), promisedAt: new Date(), status: "delivered",
      weightKg: 1, processingHours: 1, distanceKm: 1, routeIds: [1],
    })).rejects.toThrow();
    const [first] = await db.select({ ref: shipments.shipmentRef }).from(shipments).limit(1);
    await expect(db.insert(shipments).values({
      shipmentRef: first.ref, warehouseId: 1, destinationId: 1, orderedAt: new Date(), promisedAt: new Date(), status: "delivered",
      weightKg: 1, processingHours: 1, distanceKm: 1, routeIds: [1],
    })).rejects.toThrow();
  });

  it("rolls transactions back on failure", async () => {
    const before = await shipmentCount();
    await expect(
      db.transaction(async (tx) => {
        await tx.insert(shipments).values({
          shipmentRef: "TX-ROLLBACK", warehouseId: 1, destinationId: 1, orderedAt: new Date(), promisedAt: new Date(), status: "in_transit",
          weightKg: 100, processingHours: 1, distanceKm: 1, routeIds: [1],
        });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await shipmentCount()).toBe(before);
  });
});

describe("GET /api/health", () => {
  it("reports ok when the database is reachable", async () => {
    const res = await healthGET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe("GET /api/dashboard/summary", () => {
  it("derives every KPI from the database", async () => {
    const body = await (await call(summaryGET, "/api/dashboard/summary")).json();
    const [{ n }] = await db.select({ n: count() }).from(shipments);
    const spend = await db.execute(sql`select round(sum(total_cost)::numeric, 2)::float8 as s from transportation_costs`);
    expect(body.kpis.totalShipments).toBe(n);
    expect(body.kpis.totalSpend).toBeCloseTo(Number(spend.rows[0].s), 1);
    const onTime = await db.execute(sql`select count(*) filter (where delivered_at <= promised_at)::float8 / count(*)::float8 * 100 as p from shipments where status = 'delivered'`);
    expect(body.kpis.onTimePct).toBeCloseTo(Number(onTime.rows[0].p), 0);
    expect(body.kpis.estimatedSavings).toBeGreaterThan(0);
    expect(body.trends.length).toBeGreaterThan(10);
    expect(body.warehouses).toHaveLength(5);
  });

  it("applies filters", async () => {
    const all = await (await call(summaryGET, "/api/dashboard/summary")).json();
    const one = await (await call(summaryGET, "/api/dashboard/summary?warehouseId=1&status=delivered&from=2025-02-01&to=2025-03-31")).json();
    expect(one.kpis.totalShipments).toBeLessThan(all.kpis.totalShipments);
    expect(one.kpis.totalShipments).toBeGreaterThan(0);
    expect(one.statusBreakdown.find((s: { status: string }) => s.status === "delivered").count).toBe(one.kpis.totalShipments);
  });

  it("returns an empty-state payload when filters match nothing", async () => {
    const body = await (await call(summaryGET, "/api/dashboard/summary?from=2030-01-01")).json();
    expect(body.empty).toBe(true);
    expect(body.kpis.totalShipments).toBe(0);
    expect(body.kpis.onTimePct).toBe(0);
  });

  it("validates query parameters", async () => {
    expect((await call(summaryGET, "/api/dashboard/summary?from=garbage")).status).toBe(400);
    expect((await call(summaryGET, "/api/dashboard/summary?status=lost")).status).toBe(400);
    expect((await call(summaryGET, "/api/dashboard/summary?from=2025-05-01&to=2025-04-01")).status).toBe(400);
  });
});

describe("warehouses API", () => {
  const payload = { code: "w-test", name: "Test Warehouse", city: "Reno", state: "NV", latitude: 39.5, longitude: -119.8, storageCapacityUnits: 1000, dailyCapacityTonnes: 50 };

  it("lists warehouses, with optional metrics", async () => {
    expect((await (await call(warehousesGET, "/api/warehouses")).json()).warehouses).toHaveLength(5);
    const m = await (await call(warehousesGET, "/api/warehouses?metrics=true")).json();
    expect(m.warehouses[0]).toHaveProperty("onTimePct");
    expect(m.distributionCenters).toHaveLength(5);
  });

  it("creates, updates and deletes a warehouse with validation and conflict handling", async () => {
    const created = await postJson(warehousesPOST, "/api/warehouses", payload);
    expect(created.status).toBe(201);
    const row = await created.json();
    expect(row.code).toBe("W-TEST");

    expect((await postJson(warehousesPOST, "/api/warehouses", payload)).status).toBe(409);
    expect((await postJson(warehousesPOST, "/api/warehouses", { ...payload, code: "W-BAD", latitude: 123 })).status).toBe(400);
    expect((await call(warehousesPOST, "/api/warehouses", { method: "POST", body: "not json" })).status).toBe(400);

    const idCtx = { params: Promise.resolve({ id: String(row.id) }) };
    const patched = await warehousePATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify({ name: "Renamed" }) }), idCtx);
    expect((await patched.json()).name).toBe("Renamed");
    expect((await warehousePATCH(new Request("http://x", { method: "PATCH", body: "{}" }), idCtx)).status).toBe(400);
    expect((await warehousePATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify({ name: "Zed" }) }), { params: Promise.resolve({ id: "99999" }) })).status).toBe(404);

    expect((await warehouseDELETE(new Request("http://x", { method: "DELETE" }), idCtx)).status).toBe(200);
    expect((await db.select().from(warehouses).where(eq(warehouses.id, row.id))).length).toBe(0);
    // warehouse 1 has shipments -> restricted
    expect((await warehouseDELETE(new Request("http://x", { method: "DELETE" }), { params: Promise.resolve({ id: "1" }) })).status).toBe(409);
    expect((await warehouseDELETE(new Request("http://x", { method: "DELETE" }), { params: Promise.resolve({ id: "abc" }) })).status).toBe(400);
  });
});

describe("GET /api/shipments", () => {
  it("paginates, filters and searches", async () => {
    const p1 = await (await call(shipmentsGET, "/api/shipments?pageSize=10&page=1")).json();
    expect(p1.items).toHaveLength(10);
    expect(p1.total).toBeGreaterThanOrEqual(800);
    expect(p1.items[0].path).toContain(" > ");
    const p2 = await (await call(shipmentsGET, "/api/shipments?pageSize=10&page=2")).json();
    expect(p2.items[0].id).not.toBe(p1.items[0].id);

    const cancelled = await (await call(shipmentsGET, "/api/shipments?status=cancelled&pageSize=200")).json();
    expect(cancelled.items.every((s: { status: string }) => s.status === "cancelled")).toBe(true);

    const found = await (await call(shipmentsGET, `/api/shipments?q=${encodeURIComponent(p1.items[0].shipmentRef)}`)).json();
    expect(found.total).toBe(1);
    expect((await call(shipmentsGET, "/api/shipments?q=ZZZ-NOPE")).status).toBe(200);
    expect((await (await call(shipmentsGET, "/api/shipments?q=ZZZ-NOPE")).json()).items).toEqual([]);
  });
});

describe("POST /api/shipments/upload", () => {
  it("imports valid rows transactionally with computed costs", async () => {
    const before = await shipmentCount();
    const res = await csvUpload(HEADER + "UP-OK-1,W-ATL,DC-MEM,T-HOU,2025-06-10,1200,2025-06-12T10:00:00Z,delivered,8\nUP-OK-2,W-LAX,,T-LAS,2025-06-10,900,,,6\n");
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.imported).toBe(2);
    expect(await shipmentCount()).toBe(before + 2);
    const cost = await db.execute(sql`select c.total_cost from transportation_costs c join shipments s on s.id = c.shipment_id where s.shipment_ref = 'UP-OK-1'`);
    expect(Number(cost.rows[0].total_cost)).toBeGreaterThan(0);
  });

  it("rejects the whole file in strict mode when any row is invalid", async () => {
    const before = await shipmentCount();
    const res = await csvUpload(HEADER + "UP-S-1,W-ATL,,T-HOU,2025-06-10,1200,,,1\nUP-S-2,W-NOPE,,T-HOU,2025-06-10,1200,,,1\n");
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.imported).toBe(0);
    expect(body.errors[0]).toMatchObject({ row: 2, field: "warehouse_code" });
    expect(await shipmentCount()).toBe(before);
  });

  it("imports only valid rows in partial mode", async () => {
    const before = await shipmentCount();
    const res = await csvUpload(HEADER + "UP-P-1,W-ATL,,T-HOU,2025-06-10,1200,,,1\nUP-P-2,W-NOPE,,T-HOU,2025-06-10,1200,,,1\n", "?mode=partial");
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ imported: 1, invalidRows: 1 });
    expect(await shipmentCount()).toBe(before + 1);
  });

  it("supports dry runs, duplicate detection and file-level errors", async () => {
    const before = await shipmentCount();
    const dry = await csvUpload(HEADER + "UP-D-1,W-ATL,,T-HOU,2025-06-10,1200,,,1\n", "?dryRun=true");
    expect((await dry.json()).imported).toBe(0);
    expect(await shipmentCount()).toBe(before);

    const dup = await csvUpload(HEADER + "UP-OK-1,W-ATL,,T-HOU,2025-06-10,1200,,,1\n");
    expect(dup.status).toBe(422);
    expect((await dup.json()).errors[0].message).toMatch(/already exists/);

    const missing = await csvUpload("shipment_ref,weight_kg\nA,1\n");
    expect(missing.status).toBe(422);
    expect((await missing.json()).errors[0].message).toMatch(/Missing required/);
  });

  it("rejects unsupported content types, missing files and malformed CSV", async () => {
    expect((await call(uploadPOST, "/api/shipments/upload", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(415);
    expect((await call(uploadPOST, "/api/shipments/upload", { method: "POST", body: new FormData() })).status).toBe(400);
    expect((await call(uploadPOST, "/api/shipments/upload", { method: "POST", headers: { "content-type": "text/csv" }, body: 'a,b\n"unterminated' })).status).toBe(400);
  });

  it("uploaded shipments flow into the dashboard", async () => {
    const body = await (await call(summaryGET, "/api/dashboard/summary")).json();
    expect(body.kpis.totalShipments).toBe(await shipmentCount());
  });
});

describe("routes API", () => {
  it("returns a connected network", async () => {
    const body = await (await call(routesGET, "/api/routes")).json();
    expect(body.stats).toMatchObject({ nodes: 34, connected: true, connectedComponents: 1 });
    expect(body.routes.length).toBe(body.stats.links);
  });

  it("optimizes, persists and reports savings consistent with stored rows", async () => {
    const res = await postJson(optimizePOST, "/api/routes/optimize", { objective: "cost", algorithm: "dijkstra" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.persisted).toBe(true);
    expect(body.summary.costSavings).toBeGreaterThan(0);
    expect(body.algorithmComparison.every((a: { agreesWithSelected: boolean }) => a.agreesWithSelected)).toBe(true);
    const rows = await db.select().from(optimizationResults).where(eq(optimizationResults.runId, body.runId));
    expect(rows).toHaveLength(body.lanes.length);
    const stored = rows.reduce((a, r) => a + (r.currentCost - r.optimizedCost), 0);
    expect(stored).toBeCloseTo(body.summary.costSavings, 1);

    const hist = await (await call(optimizeGET, "/api/routes/optimize")).json();
    expect(hist.runs[0].runId).toBe(body.runId);
    expect(hist.runs[0].savings).toBeCloseTo(body.summary.costSavings, 1);
  });

  it("does not persist when persist=false, supports modes exclusion and every algorithm", async () => {
    const [{ n: before }] = await db.select({ n: count() }).from(optimizationResults);
    for (const algorithm of ["dijkstra", "bellman-ford", "astar"]) {
      const r = await (await postJson(optimizePOST, "/api/routes/optimize", { objective: "time", algorithm, persist: false })).json();
      expect(r.runId).toBeNull();
      expect(r.summary.hoursReduction).toBeGreaterThan(0);
    }
    const noRail = await (await postJson(optimizePOST, "/api/routes/optimize", { objective: "cost", persist: false, excludeModes: ["rail"] })).json();
    const rail = await (await postJson(optimizePOST, "/api/routes/optimize", { objective: "cost", persist: false })).json();
    expect(noRail.summary.costSavings).toBeLessThanOrEqual(rail.summary.costSavings);
    expect(noRail.excludedModes).toEqual(["rail"]);
    const [{ n: after }] = await db.select({ n: count() }).from(optimizationResults);
    expect(after).toBe(before);
  });

  it("validates optimization requests", async () => {
    expect((await postJson(optimizePOST, "/api/routes/optimize", { objective: "speed" })).status).toBe(400);
    expect((await postJson(optimizePOST, "/api/routes/optimize", { algorithm: "magic" })).status).toBe(400);
    expect((await postJson(optimizePOST, "/api/routes/optimize", { filters: { warehouseId: "x" } })).status).toBe(400);
    const empty = await (await postJson(optimizePOST, "/api/routes/optimize", { filters: { from: "2031-01-01" } })).json();
    expect(empty.lanes).toEqual([]);
    expect(empty.persisted).toBe(false);
  });

  it("finds valid shortest paths with all three algorithms agreeing", async () => {
    for (const objective of ["distance", "cost", "time"]) {
      const body = await (await call(shortestGET, `/api/routes/shortest?from=W-LAX&to=T-BOS&objective=${objective}`)).json();
      expect(body.results).toHaveLength(3);
      const vals = body.results.map((r: { objectiveValue: number }) => r.objectiveValue);
      expect(new Set(vals).size).toBe(1);
      expect(body.results[0].path.startsWith("W-LAX")).toBe(true);
      expect(body.results[0].path.endsWith("T-BOS")).toBe(true);
    }
    expect((await call(shortestGET, "/api/routes/shortest?from=W-LAX&to=NOPE")).status).toBe(404);
    expect((await call(shortestGET, "/api/routes/shortest?from=W-LAX")).status).toBe(400);
    // warehouses are not reachable from anywhere -> no path
    const none = await (await call(shortestGET, "/api/routes/shortest?from=T-BOS&to=W-LAX")).json();
    expect(none.results.every((r: { found: boolean }) => !r.found)).toBe(true);
  });
});

describe("analytics API", () => {
  it("cost analytics", async () => {
    const b = await (await call(costGET, "/api/analytics/cost")).json();
    expect(b.totals.spend).toBeGreaterThan(0);
    expect(b.components.reduce((a: number, c: { value: number }) => a + c.value, 0)).toBeCloseTo(b.totals.spend, 0);
    expect(b.optimization.summary.costSavings).toBeGreaterThan(0);
    expect(b.byWarehouse.length).toBeGreaterThan(0);
  });
  it("bottleneck analytics", async () => {
    const b = await (await call(bottlenecksGET, "/api/analytics/bottlenecks")).json();
    expect(b.summary.total).toBe(b.bottlenecks.length);
    expect(b.utilization.length).toBe(10);
    expect((await call(bottlenecksGET, "/api/analytics/bottlenecks?warehouseId=abc")).status).toBe(400);
  });
  it("performance analytics", async () => {
    const b = await (await call(performanceGET, "/api/analytics/performance")).json();
    expect(b.overall.delivered).toBeGreaterThan(0);
    expect(b.leadTimeHistogram.reduce((a: number, h: { count: number }) => a + h.count, 0)).toBe(b.overall.delivered);
    expect(b.byWarehouse).toHaveLength(5);
  });
});

describe("GET /api/reports/export", () => {
  it("exports CSV sections", async () => {
    const res = await call(exportGET, "/api/reports/export?format=csv&section=cost");
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    const text = await res.text();
    expect(text).toContain("# Cost analysis - totals");
    expect(text).not.toContain("# Bottleneck analysis");
    const all = await (await call(exportGET, "/api/reports/export?format=csv")).text();
    for (const h of ["Operational performance", "Cost analysis", "Bottleneck analysis", "Route optimization", "Improvement recommendations"]) expect(all).toContain(h);
  });
  it("exports a valid PDF", async () => {
    const res = await call(exportGET, "/api/reports/export?format=pdf");
    expect(res.headers.get("content-type")).toBe("application/pdf");
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buf.toString("latin1")).toContain("%%EOF");
    expect(buf.toString("latin1")).toContain("Supply Chain & Operations Report");
  });
  it("exports JSON with data-driven recommendations and honours filters/validation", async () => {
    const r = await (await call(exportGET, "/api/reports/export?format=json&warehouseId=2")).json();
    expect(r.recommendations.length).toBeGreaterThan(0);
    expect(r.recommendations[0].detail).toMatch(/\$[\d,]+/);
    expect(r.filters.warehouseId).toBe(2);
    expect((await call(exportGET, "/api/reports/export?format=xlsx")).status).toBe(400);
    const empty = await call(exportGET, "/api/reports/export?format=pdf&from=2031-01-01");
    expect(empty.status).toBe(200);
    expect(Buffer.from(await empty.arrayBuffer()).toString("latin1")).toContain("No shipments match");
  });
});

describe("misc endpoints", () => {
  it("serves an OpenAPI document covering the required endpoints", async () => {
    const doc = await openapiGET().json();
    for (const p of ["/api/health", "/api/dashboard/summary", "/api/warehouses", "/api/shipments", "/api/shipments/upload", "/api/routes", "/api/routes/optimize", "/api/analytics/cost", "/api/analytics/bottlenecks", "/api/analytics/performance", "/api/reports/export"]) {
      expect(doc.paths).toHaveProperty([p]);
    }
  });
  it("re-seeding is idempotent and resets uploaded data", async () => {
    const res = await postJson(seedPOST, "/api/seed", { seed: 11, shipmentCount: 800 });
    expect((await res.json()).shipments).toBe(800);
    expect(await shipmentCount()).toBe(800);
    expect((await postJson(seedPOST, "/api/seed", { shipmentCount: 5 })).status).toBe(400);
    await pool.end();
  });
});
