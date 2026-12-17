export type ShipmentStatus = "delivered" | "in_transit" | "delayed" | "cancelled";

export const SHIPMENT_STATUSES: ShipmentStatus[] = ["delivered", "in_transit", "delayed", "cancelled"];

/** A shipment joined with its cost record, as used by all analytics. */
export interface ShipmentRecord {
  id: number;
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
  totalCost: number;
  fuelCost: number;
  laborCost: number;
  tollCost: number;
  handlingCost: number;
  surchargeCost: number;
}

export interface InventoryRecord {
  id: number;
  warehouseId: number;
  sku: string;
  productName: string;
  quantity: number;
  reorderLevel: number;
  dailyDemand: number;
  leadTimeDays: number;
}

export const HOUR_MS = 3600_000;
export const DAY_MS = 24 * HOUR_MS;

/** Order-to-delivery lead time in hours (delivered shipments only). */
export const leadTimeHours = (s: ShipmentRecord): number | null =>
  s.status === "delivered" && s.deliveredAt ? (s.deliveredAt.getTime() - s.orderedAt.getTime()) / HOUR_MS : null;

export const isDelivered = (s: ShipmentRecord): boolean => s.status === "delivered" && s.deliveredAt !== null;

/** Delivered after the promised time. */
export const isLateDelivered = (s: ShipmentRecord): boolean =>
  isDelivered(s) && s.deliveredAt!.getTime() > s.promisedAt.getTime();

/** Completed or overdue shipments: used for late-rate statistics. */
export const isCompletedOrOverdue = (s: ShipmentRecord): boolean => isDelivered(s) || s.status === "delayed";

export const isLate = (s: ShipmentRecord): boolean => isLateDelivered(s) || s.status === "delayed";

export const isActiveShipment = (s: ShipmentRecord): boolean => s.status !== "cancelled";
