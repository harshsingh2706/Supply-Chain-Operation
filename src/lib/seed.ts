import { sql } from "drizzle-orm";
import { db } from "@/db";
import {
  destinations,
  distributionCenters,
  inventory,
  optimizationResults,
  routes,
  shipments,
  transportationCosts,
  warehouses,
} from "@/db/schema";
import { logger } from "./api";
import { generateDataset } from "./synthetic";

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export interface SeedResult {
  warehouses: number;
  distributionCenters: number;
  destinations: number;
  routes: number;
  shipments: number;
  inventory: number;
}

/** Replaces all data with the reproducible synthetic dataset (single transaction). */
export async function seedDatabase(options: { seed?: number; shipmentCount?: number } = {}): Promise<SeedResult> {
  const ds = generateDataset(options);
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`truncate table optimization_results, transportation_costs, shipments, inventory, routes, destinations, distribution_centers, warehouses restart identity cascade`,
    );
    await tx.insert(warehouses).values(
      ds.warehouses.map((w) => ({
        id: w.id, code: w.code, name: w.name, city: w.city, state: w.state, latitude: w.latitude, longitude: w.longitude,
        storageCapacityUnits: w.storageCapacityUnits, dailyCapacityTonnes: w.dailyCapacityTonnes,
      })),
    );
    await tx.insert(distributionCenters).values(
      ds.dcs.map((d) => ({
        id: d.id, code: d.code, name: d.name, city: d.city, state: d.state, latitude: d.latitude, longitude: d.longitude,
        dailyCapacityTonnes: d.dailyCapacityTonnes,
      })),
    );
    await tx.insert(destinations).values(
      ds.destinations.map((d) => ({
        id: d.id, code: d.code, name: d.name, city: d.city, state: d.state, latitude: d.latitude, longitude: d.longitude,
      })),
    );
    await tx.insert(routes).values(ds.routes);
    for (const part of chunks(ds.shipments, 500)) await tx.insert(shipments).values(part);
    for (const part of chunks(ds.costs, 500)) await tx.insert(transportationCosts).values(part);
    await tx.insert(inventory).values(ds.inventory);
    // keep serial sequences ahead of the explicitly inserted ids
    for (const table of ["warehouses", "distribution_centers", "destinations", "routes", "shipments"]) {
      await tx.execute(sql.raw(`select setval(pg_get_serial_sequence('${table}', 'id'), (select coalesce(max(id), 1) from ${table}))`));
    }
  });
  logger.info(`Seeded synthetic dataset: ${ds.shipments.length} shipments, ${ds.routes.length} routes`);
  void optimizationResults;
  return {
    warehouses: ds.warehouses.length,
    distributionCenters: ds.dcs.length,
    destinations: ds.destinations.length,
    routes: ds.routes.length,
    shipments: ds.shipments.length,
    inventory: ds.inventory.length,
  };
}
