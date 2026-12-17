export const dynamic = "force-static";

const filterParams = ["from", "to", "warehouseId", "destinationId", "status"].map((name) => ({
  name,
  in: "query",
  required: false,
  schema: { type: name.endsWith("Id") ? "integer" : "string", ...(name === "status" ? { enum: ["delivered", "in_transit", "delayed", "cancelled"] } : {}) },
  description: name === "from" || name === "to" ? "YYYY-MM-DD (order date)" : undefined,
}));

const ok = { "200": { description: "OK" }, "400": { description: "Validation error" }, "500": { description: "Server error" } };

/** GET /api/openapi - OpenAPI 3.0 description of the REST API. */
export function GET() {
  return Response.json({
    openapi: "3.0.3",
    info: {
      title: "Supply Chain & Operations API",
      version: "1.0.0",
      description: "Warehouse / distribution analytics, graph-based route optimization, bottleneck detection and reporting.",
    },
    paths: {
      "/api/health": { get: { summary: "Health check (verifies database connectivity)", responses: { "200": { description: "{ ok: true }" }, "500": { description: "Database unavailable" } } } },
      "/api/dashboard/summary": { get: { summary: "KPIs, trends, warehouse comparison, optimization savings", parameters: filterParams, responses: ok } },
      "/api/warehouses": {
        get: { summary: "List warehouses (add ?metrics=true for performance metrics)", parameters: [{ name: "metrics", in: "query", schema: { type: "boolean" } }, ...filterParams], responses: ok },
        post: { summary: "Create warehouse", responses: { "201": { description: "Created" }, "400": { description: "Validation error" }, "409": { description: "Duplicate code" } } },
      },
      "/api/warehouses/{id}": {
        patch: { summary: "Update warehouse", responses: { "200": { description: "OK" }, "404": { description: "Not found" } } },
        delete: { summary: "Delete warehouse (409 if it has shipments)", responses: { "200": { description: "Deleted" }, "404": { description: "Not found" }, "409": { description: "Has shipments" } } },
      },
      "/api/distribution-centers": { get: { summary: "List distribution centers", responses: ok }, post: { summary: "Create distribution center", responses: { "201": { description: "Created" } } } },
      "/api/destinations": { get: { summary: "List delivery destinations", responses: ok }, post: { summary: "Create destination", responses: { "201": { description: "Created" } } } },
      "/api/shipments": { get: { summary: "Paginated shipments (page, pageSize<=200, q, sort, dir + filters)", parameters: filterParams, responses: ok } },
      "/api/shipments/upload": {
        post: {
          summary: "Import shipments from CSV (multipart `file`, or text/csv body). ?mode=strict|partial&dryRun=true|false",
          responses: { "201": { description: "Imported" }, "200": { description: "Dry run / nothing to import" }, "415": { description: "Unsupported content type" }, "422": { description: "Validation failed; nothing imported" } },
        },
      },
      "/api/shipments/template": { get: { summary: "Example upload CSV", responses: { "200": { description: "text/csv" } } } },
      "/api/routes": { get: { summary: "Network nodes and transportation links", responses: ok } },
      "/api/routes/optimize": {
        post: { summary: "Optimize routes. Body: { objective: distance|cost|time, algorithm: dijkstra|bellman-ford|astar, filters, excludeModes, persist }", responses: ok },
        get: { summary: "History of persisted optimization runs", responses: ok },
      },
      "/api/routes/shortest": { get: { summary: "Run all three algorithms for one origin/target pair", parameters: [{ name: "from", in: "query", required: true, schema: { type: "string" } }, { name: "to", in: "query", required: true, schema: { type: "string" } }, { name: "objective", in: "query", schema: { type: "string", enum: ["distance", "cost", "time"] } }], responses: { ...ok, "404": { description: "Unknown node" } } } },
      "/api/analytics/cost": { get: { summary: "Cost breakdown and optimization savings", parameters: filterParams, responses: ok } },
      "/api/analytics/bottlenecks": { get: { summary: "Statistically detected bottlenecks with explanations", parameters: filterParams, responses: ok } },
      "/api/analytics/performance": { get: { summary: "Delivery performance by week, warehouse, destination, DC", parameters: filterParams, responses: ok } },
      "/api/reports/export": { get: { summary: "Export report. format=csv|pdf|json, section=all|performance|cost|bottlenecks|optimization|recommendations", parameters: filterParams, responses: ok } },
      "/api/seed": { post: { summary: "Replace all data with the reproducible synthetic dataset. Body: { seed?, shipmentCount? }", responses: ok } },
    },
  });
}
