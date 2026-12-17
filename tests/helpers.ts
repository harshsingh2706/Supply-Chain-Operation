import { buildGraph } from "@/lib/network";
import { generateDataset, SyntheticDataset } from "@/lib/synthetic";
import { InventoryRecord, ShipmentRecord } from "@/lib/types";

let cache: { ds: SyntheticDataset; graph: ReturnType<typeof buildGraph>; shipments: ShipmentRecord[]; inventory: InventoryRecord[] } | null = null;

/** The seeded synthetic dataset as in-memory records (no database). */
export function syntheticContext() {
  if (cache) return cache;
  const ds = generateDataset({ seed: 42, shipmentCount: 3000 });
  const graph = buildGraph({ warehouses: ds.warehouses, dcs: ds.dcs, destinations: ds.destinations, routes: ds.routes });
  const costs = new Map(ds.costs.map((c) => [c.shipmentId, c]));
  const shipments: ShipmentRecord[] = ds.shipments.map((s) => {
    const c = costs.get(s.id);
    return {
      ...s,
      totalCost: c?.totalCost ?? 0,
      fuelCost: c?.fuelCost ?? 0,
      laborCost: c?.laborCost ?? 0,
      tollCost: c?.tollCost ?? 0,
      handlingCost: c?.handlingCost ?? 0,
      surchargeCost: c?.surchargeCost ?? 0,
    };
  });
  const inventory = ds.inventory.map((i, n) => ({ id: n + 1, ...i }));
  cache = { ds, graph, shipments, inventory };
  return cache;
}
