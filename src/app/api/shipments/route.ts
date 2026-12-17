import { and, asc, count, desc, eq, ilike, SQL } from "drizzle-orm";
import { db } from "@/db";
import { destinations, distributionCenters, shipments, transportationCosts, warehouses } from "@/db/schema";
import { handle, json } from "@/lib/api";
import { loadNetwork, shipmentWhere } from "@/lib/data";
import { parseFilters } from "@/lib/filters";
import { pathLabel } from "@/lib/network";

export const dynamic = "force-dynamic";

const SORTS = {
  orderedAt: shipments.orderedAt,
  status: shipments.status,
  weightKg: shipments.weightKg,
  cost: transportationCosts.totalCost,
  processingHours: shipments.processingHours,
} as const;

/** GET /api/shipments?page=1&pageSize=25&q=SHP-&sort=orderedAt&dir=desc&from=&to=&warehouseId=&destinationId=&status= */
export const GET = handle("/api/shipments", async (req) => {
  const url = new URL(req.url);
  const filters = parseFilters(url);
  const page = Math.max(1, Number(url.searchParams.get("page") ?? 1) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(url.searchParams.get("pageSize") ?? 25) || 25));
  const q = (url.searchParams.get("q") ?? "").trim();
  const sortKey = (url.searchParams.get("sort") ?? "orderedAt") as keyof typeof SORTS;
  const dir = url.searchParams.get("dir") === "asc" ? asc : desc;

  const conds: SQL[] = [];
  const base = shipmentWhere(filters);
  if (base) conds.push(base);
  if (q) conds.push(ilike(shipments.shipmentRef, `%${q.replace(/[%_]/g, "\\$&")}%`));
  const where = conds.length ? and(...conds) : undefined;

  const [net, [{ total }], rows] = await Promise.all([
    loadNetwork(),
    db.select({ total: count() }).from(shipments).where(where),
    db
      .select({
        id: shipments.id,
        shipmentRef: shipments.shipmentRef,
        warehouse: warehouses.code,
        dc: distributionCenters.code,
        destination: destinations.code,
        destinationCity: destinations.city,
        status: shipments.status,
        orderedAt: shipments.orderedAt,
        promisedAt: shipments.promisedAt,
        deliveredAt: shipments.deliveredAt,
        weightKg: shipments.weightKg,
        processingHours: shipments.processingHours,
        transitHours: shipments.transitHours,
        distanceKm: shipments.distanceKm,
        routeIds: shipments.routeIds,
        cost: transportationCosts.totalCost,
      })
      .from(shipments)
      .innerJoin(warehouses, eq(warehouses.id, shipments.warehouseId))
      .innerJoin(destinations, eq(destinations.id, shipments.destinationId))
      .leftJoin(distributionCenters, eq(distributionCenters.id, shipments.dcId))
      .leftJoin(transportationCosts, eq(transportationCosts.shipmentId, shipments.id))
      .where(where)
      .orderBy(dir(SORTS[sortKey] ?? shipments.orderedAt), desc(shipments.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
  ]);

  const items = rows.map((r) => {
    const edges = r.routeIds.map((id) => net.graph.edge(id)).filter((e): e is NonNullable<typeof e> => !!e);
    const leadHours = r.deliveredAt ? (r.deliveredAt.getTime() - r.orderedAt.getTime()) / 3600_000 : null;
    return {
      ...r,
      path: pathLabel(net.graph, edges),
      leadHours: leadHours === null ? null : Math.round(leadHours * 10) / 10,
      onTime: r.deliveredAt ? r.deliveredAt <= r.promisedAt : null,
    };
  });
  return json({ items, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) });
});
