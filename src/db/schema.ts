import { relations, sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

/* ------------------------------------------------------------------ */
/* Network nodes                                                       */
/* ------------------------------------------------------------------ */

export const warehouses = pgTable("warehouses", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 24 }).notNull().unique(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  state: varchar("state", { length: 32 }).notNull(),
  latitude: doublePrecision("latitude").notNull(),
  longitude: doublePrecision("longitude").notNull(),
  /** Storage capacity in inventory units. */
  storageCapacityUnits: integer("storage_capacity_units").notNull(),
  /** Outbound throughput capacity in tonnes/day. */
  dailyCapacityTonnes: doublePrecision("daily_capacity_tonnes").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const distributionCenters = pgTable("distribution_centers", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 24 }).notNull().unique(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  state: varchar("state", { length: 32 }).notNull(),
  latitude: doublePrecision("latitude").notNull(),
  longitude: doublePrecision("longitude").notNull(),
  dailyCapacityTonnes: doublePrecision("daily_capacity_tonnes").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const destinations = pgTable("destinations", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 24 }).notNull().unique(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  state: varchar("state", { length: 32 }).notNull(),
  latitude: doublePrecision("latitude").notNull(),
  longitude: doublePrecision("longitude").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/* ------------------------------------------------------------------ */
/* Transportation connections (directed edges of the network graph)    */
/* ------------------------------------------------------------------ */

export const routes = pgTable(
  "routes",
  {
    id: serial("id").primaryKey(),
    // Exactly one origin and exactly one target is set (see check constraints).
    fromWarehouseId: integer("from_warehouse_id").references(() => warehouses.id, { onDelete: "cascade" }),
    fromDcId: integer("from_dc_id").references(() => distributionCenters.id, { onDelete: "cascade" }),
    toDcId: integer("to_dc_id").references(() => distributionCenters.id, { onDelete: "cascade" }),
    toDestinationId: integer("to_destination_id").references(() => destinations.id, { onDelete: "cascade" }),
    mode: varchar("mode", { length: 16 }).notNull().default("truck"),
    distanceKm: doublePrecision("distance_km").notNull(),
    /** Rate-card linehaul + terminal handling cost in USD per tonne. */
    costPerTonne: doublePrecision("cost_per_tonne").notNull(),
    /** Modelled transit time including terminal handling, in hours. */
    transitHours: doublePrecision("transit_hours").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("routes_from_wh_idx").on(t.fromWarehouseId),
    index("routes_from_dc_idx").on(t.fromDcId),
    index("routes_to_dc_idx").on(t.toDcId),
    index("routes_to_dest_idx").on(t.toDestinationId),
    check("routes_one_origin", sql`(${t.fromWarehouseId} is not null)::int + (${t.fromDcId} is not null)::int = 1`),
    check("routes_one_target", sql`(${t.toDcId} is not null)::int + (${t.toDestinationId} is not null)::int = 1`),
    check("routes_positive", sql`${t.distanceKm} > 0 and ${t.costPerTonne} >= 0 and ${t.transitHours} > 0`),
  ],
);

/* ------------------------------------------------------------------ */
/* Shipments & costs                                                   */
/* ------------------------------------------------------------------ */

export const shipments = pgTable(
  "shipments",
  {
    id: serial("id").primaryKey(),
    shipmentRef: varchar("shipment_ref", { length: 48 }).notNull().unique(),
    warehouseId: integer("warehouse_id")
      .notNull()
      .references(() => warehouses.id, { onDelete: "restrict" }),
    /** First distribution center on the path (null for direct shipments). */
    dcId: integer("dc_id").references(() => distributionCenters.id, { onDelete: "set null" }),
    destinationId: integer("destination_id")
      .notNull()
      .references(() => destinations.id, { onDelete: "restrict" }),
    orderedAt: timestamp("ordered_at").notNull(),
    promisedAt: timestamp("promised_at").notNull(),
    deliveredAt: timestamp("delivered_at"),
    /** delivered | in_transit | delayed | cancelled */
    status: varchar("status", { length: 16 }).notNull(),
    weightKg: doublePrecision("weight_kg").notNull(),
    /** Hours between order and dispatch at the warehouse. */
    processingHours: doublePrecision("processing_hours").notNull(),
    /** Hours spent dwelling at distribution centers. */
    dcDwellHours: doublePrecision("dc_dwell_hours").notNull().default(0),
    /** Actual in-transit hours (excluding warehouse processing and DC dwell). */
    transitHours: doublePrecision("transit_hours"),
    distanceKm: doublePrecision("distance_km").notNull(),
    /** Ordered list of routes.id actually used by the shipment. */
    routeIds: integer("route_ids").array().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("shipments_ordered_idx").on(t.orderedAt),
    index("shipments_warehouse_idx").on(t.warehouseId),
    index("shipments_destination_idx").on(t.destinationId),
    index("shipments_dc_idx").on(t.dcId),
    index("shipments_status_idx").on(t.status),
    check("shipments_status_chk", sql`${t.status} in ('delivered','in_transit','delayed','cancelled')`),
    check("shipments_weight_chk", sql`${t.weightKg} > 0`),
  ],
);

export const transportationCosts = pgTable(
  "transportation_costs",
  {
    id: serial("id").primaryKey(),
    shipmentId: integer("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade" }),
    fuelCost: doublePrecision("fuel_cost").notNull(),
    laborCost: doublePrecision("labor_cost").notNull(),
    tollCost: doublePrecision("toll_cost").notNull(),
    handlingCost: doublePrecision("handling_cost").notNull(),
    /** Late-delivery / detention surcharges. */
    surchargeCost: doublePrecision("surcharge_cost").notNull().default(0),
    totalCost: doublePrecision("total_cost").notNull(),
    currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  },
  (t) => [
    unique("transportation_costs_shipment_uq").on(t.shipmentId),
    check("transportation_costs_total_chk", sql`${t.totalCost} >= 0`),
  ],
);

/* ------------------------------------------------------------------ */
/* Inventory                                                           */
/* ------------------------------------------------------------------ */

export const inventory = pgTable(
  "inventory",
  {
    id: serial("id").primaryKey(),
    warehouseId: integer("warehouse_id")
      .notNull()
      .references(() => warehouses.id, { onDelete: "cascade" }),
    sku: varchar("sku", { length: 32 }).notNull(),
    productName: text("product_name").notNull(),
    quantity: integer("quantity").notNull(),
    reorderLevel: integer("reorder_level").notNull(),
    dailyDemand: doublePrecision("daily_demand").notNull(),
    leadTimeDays: integer("lead_time_days").notNull(),
  },
  (t) => [
    unique("inventory_wh_sku_uq").on(t.warehouseId, t.sku),
    index("inventory_wh_idx").on(t.warehouseId),
    check("inventory_qty_chk", sql`${t.quantity} >= 0`),
  ],
);

/* ------------------------------------------------------------------ */
/* Optimization results (one row per lane per optimization run)        */
/* ------------------------------------------------------------------ */

export const optimizationResults = pgTable(
  "optimization_results",
  {
    id: serial("id").primaryKey(),
    runId: uuid("run_id").notNull(),
    objective: varchar("objective", { length: 16 }).notNull(),
    algorithm: varchar("algorithm", { length: 16 }).notNull(),
    warehouseId: integer("warehouse_id")
      .notNull()
      .references(() => warehouses.id, { onDelete: "cascade" }),
    destinationId: integer("destination_id")
      .notNull()
      .references(() => destinations.id, { onDelete: "cascade" }),
    currentPath: text("current_path").notNull(),
    optimizedPath: text("optimized_path").notNull(),
    shipmentCount: integer("shipment_count").notNull(),
    totalTonnes: doublePrecision("total_tonnes").notNull(),
    currentCost: doublePrecision("current_cost").notNull(),
    optimizedCost: doublePrecision("optimized_cost").notNull(),
    currentHours: doublePrecision("current_hours").notNull(),
    optimizedHours: doublePrecision("optimized_hours").notNull(),
    currentKm: doublePrecision("current_km").notNull(),
    optimizedKm: doublePrecision("optimized_km").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("opt_run_idx").on(t.runId),
    index("opt_created_idx").on(t.createdAt),
  ],
);

/* ------------------------------------------------------------------ */
/* Relations                                                           */
/* ------------------------------------------------------------------ */

export const warehouseRelations = relations(warehouses, ({ many }) => ({
  shipments: many(shipments),
  inventory: many(inventory),
  routes: many(routes),
}));

export const shipmentRelations = relations(shipments, ({ one }) => ({
  warehouse: one(warehouses, { fields: [shipments.warehouseId], references: [warehouses.id] }),
  distributionCenter: one(distributionCenters, { fields: [shipments.dcId], references: [distributionCenters.id] }),
  destination: one(destinations, { fields: [shipments.destinationId], references: [destinations.id] }),
  cost: one(transportationCosts, { fields: [shipments.id], references: [transportationCosts.shipmentId] }),
}));

export const inventoryRelations = relations(inventory, ({ one }) => ({
  warehouse: one(warehouses, { fields: [inventory.warehouseId], references: [warehouses.id] }),
}));

export const routeRelations = relations(routes, ({ one }) => ({
  fromWarehouse: one(warehouses, { fields: [routes.fromWarehouseId], references: [warehouses.id] }),
  fromDc: one(distributionCenters, { fields: [routes.fromDcId], references: [distributionCenters.id] }),
}));
