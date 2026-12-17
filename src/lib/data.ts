import { and, asc, eq, gte, lt, sql, SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  destinations,
  distributionCenters,
  inventory,
  routes,
  shipments,
  transportationCosts,
  warehouses,
} from "@/db/schema";
import type { Filters } from "./filters";
import { Graph } from "./graph/graph";
import { RouteRow, buildGraph } from "./network";
import { DAY_MS, InventoryRecord, ShipmentRecord, ShipmentStatus } from "./types";

export type WarehouseRow = typeof warehouses.$inferSelect;
export type DcRow = typeof distributionCenters.$inferSelect;
export type DestinationRow = typeof destinations.$inferSelect;

export interface Network {
  warehouses: WarehouseRow[];
  dcs: DcRow[];
  destinations: DestinationRow[];
  routes: RouteRow[];
  graph: Graph;
}

export interface AnalyticsContext {
  filters: Filters;
  net: Network;
  shipments: ShipmentRecord[];
  inventory: InventoryRecord[];
}

export async function loadNetwork(): Promise<Network> {
  const [w, d, t, r] = await Promise.all([
    db.select().from(warehouses).orderBy(asc(warehouses.id)),
    db.select().from(distributionCenters).orderBy(asc(distributionCenters.id)),
    db.select().from(destinations).orderBy(asc(destinations.id)),
    db.select().from(routes).orderBy(asc(routes.id)),
  ]);
  const routeRows: RouteRow[] = r;
  const graph = buildGraph({ warehouses: w, dcs: d, destinations: t, routes: routeRows });
  return { warehouses: w, dcs: d, destinations: t, routes: routeRows, graph };
}

export function shipmentWhere(f: Filters): SQL | undefined {
  const conds: SQL[] = [];
  if (f.from) conds.push(gte(shipments.orderedAt, new Date(`${f.from}T00:00:00Z`)));
  if (f.to) conds.push(lt(shipments.orderedAt, new Date(new Date(`${f.to}T00:00:00Z`).getTime() + DAY_MS)));
  if (f.warehouseId) conds.push(eq(shipments.warehouseId, f.warehouseId));
  if (f.destinationId) conds.push(eq(shipments.destinationId, f.destinationId));
  if (f.status) conds.push(eq(shipments.status, f.status));
  return conds.length ? and(...conds) : undefined;
}

const cost = (col: Parameters<typeof sql>[1]) => sql<number>`coalesce(${col}, 0)`;

export async function loadShipments(f: Filters): Promise<ShipmentRecord[]> {
  const rows = await db
    .select({
      id: shipments.id,
      shipmentRef: shipments.shipmentRef,
      warehouseId: shipments.warehouseId,
      dcId: shipments.dcId,
      destinationId: shipments.destinationId,
      orderedAt: shipments.orderedAt,
      promisedAt: shipments.promisedAt,
      deliveredAt: shipments.deliveredAt,
      status: shipments.status,
      weightKg: shipments.weightKg,
      processingHours: shipments.processingHours,
      dcDwellHours: shipments.dcDwellHours,
      transitHours: shipments.transitHours,
      distanceKm: shipments.distanceKm,
      routeIds: shipments.routeIds,
      totalCost: cost(transportationCosts.totalCost),
      fuelCost: cost(transportationCosts.fuelCost),
      laborCost: cost(transportationCosts.laborCost),
      tollCost: cost(transportationCosts.tollCost),
      handlingCost: cost(transportationCosts.handlingCost),
      surchargeCost: cost(transportationCosts.surchargeCost),
    })
    .from(shipments)
    .leftJoin(transportationCosts, eq(transportationCosts.shipmentId, shipments.id))
    .where(shipmentWhere(f))
    .orderBy(asc(shipments.orderedAt), asc(shipments.id));
  return rows.map((r) => ({
    ...r,
    status: r.status as ShipmentStatus,
    totalCost: Number(r.totalCost),
    fuelCost: Number(r.fuelCost),
    laborCost: Number(r.laborCost),
    tollCost: Number(r.tollCost),
    handlingCost: Number(r.handlingCost),
    surchargeCost: Number(r.surchargeCost),
  }));
}

export async function loadInventory(f: Filters): Promise<InventoryRecord[]> {
  return db
    .select()
    .from(inventory)
    .where(f.warehouseId ? eq(inventory.warehouseId, f.warehouseId) : undefined)
    .orderBy(asc(inventory.warehouseId), asc(inventory.sku));
}

export async function loadContext(filters: Filters): Promise<AnalyticsContext> {
  const [net, ships, inv] = await Promise.all([loadNetwork(), loadShipments(filters), loadInventory(filters)]);
  return { filters, net, shipments: ships, inventory: inv };
}
