/**
 * Reproducible SYNTHETIC supply-chain dataset generator.
 *
 * No public dataset provides a connected warehouse -> distribution-center ->
 * destination network together with shipment-level cost, timing and inventory
 * data, so this module generates one deterministically (seeded PRNG).
 * Everything is clearly synthetic: real US city coordinates, but all volumes,
 * costs, delays and inventory levels are generated.
 *
 * Relationships that are enforced (so downstream analytics are meaningful):
 *  - every shipment path is a connected chain of routes in the network;
 *  - route price / transit time derive from distance and transport mode;
 *  - shipment cost = rate-card cost of its path (+ late surcharge);
 *  - delivery time = warehouse processing + DC dwell + (modelled transit x noise).
 * A few deliberate inefficiencies are planted (slow warehouse, congested DC,
 * legacy routing habits, an almost-full warehouse, low stock at one site) so
 * the bottleneck detector and optimizer have something real to find.
 */
import { computeShipmentCost, pathMetrics } from "./costs";
import { haversineKm } from "./geo";
import { dijkstra } from "./graph/algorithms";
import { Graph, nodeKey } from "./graph/graph";
import { NodeRow, RouteRow, buildGraph, firstDcId, resolveOriginalPath } from "./network";

export const SYNTHETIC_AS_OF = new Date("2025-07-01T00:00:00Z");
const START = new Date("2025-01-01T00:00:00Z");
const DAYS = 181;
const HOUR = 3600_000;

export interface SynNode extends NodeRow {
  city: string;
  state: string;
}
export interface SynWarehouse extends SynNode {
  storageCapacityUnits: number;
  dailyCapacityTonnes: number;
}
export interface SynDc extends SynNode {
  dailyCapacityTonnes: number;
}
export interface SynShipment {
  id: number;
  shipmentRef: string;
  warehouseId: number;
  dcId: number | null;
  destinationId: number;
  orderedAt: Date;
  promisedAt: Date;
  deliveredAt: Date | null;
  status: "delivered" | "in_transit" | "delayed" | "cancelled";
  weightKg: number;
  processingHours: number;
  dcDwellHours: number;
  transitHours: number | null;
  distanceKm: number;
  routeIds: number[];
}
export interface SynCost {
  shipmentId: number;
  fuelCost: number;
  laborCost: number;
  tollCost: number;
  handlingCost: number;
  surchargeCost: number;
  totalCost: number;
}
export interface SynInventory {
  warehouseId: number;
  sku: string;
  productName: string;
  quantity: number;
  reorderLevel: number;
  dailyDemand: number;
  leadTimeDays: number;
}
export interface SyntheticDataset {
  warehouses: SynWarehouse[];
  dcs: SynDc[];
  destinations: SynNode[];
  routes: RouteRow[];
  shipments: SynShipment[];
  costs: SynCost[];
  inventory: SynInventory[];
}

/* ------------------------------ PRNG ------------------------------ */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRandom(seed: number) {
  const u = mulberry32(seed);
  const normal = () => {
    const a = Math.max(u(), 1e-12);
    return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * u());
  };
  return {
    u,
    normal,
    lognormal: (median: number, sigma: number) => median * Math.exp(sigma * normal()),
    int: (lo: number, hi: number) => lo + Math.floor(u() * (hi - lo + 1)),
    pickWeighted: <T>(items: T[], weights: number[]): T => {
      const total = weights.reduce((a, b) => a + b, 0);
      let r = u() * total;
      for (let i = 0; i < items.length; i++) {
        r -= weights[i];
        if (r <= 0) return items[i];
      }
      return items[items.length - 1];
    },
  };
}

/* ------------------------------ Reference data ------------------------------ */

const WAREHOUSES = [
  { code: "W-ATL", name: "Atlanta Fulfillment Center", city: "Atlanta", state: "GA", lat: 33.749, lon: -84.388, share: 0.26, util: 0.78, proc: 7 },
  { code: "W-DAL", name: "Dallas Fulfillment Center", city: "Dallas", state: "TX", lat: 32.7767, lon: -96.797, share: 0.2, util: 0.82, proc: 8 },
  { code: "W-CHI", name: "Chicago Fulfillment Center", city: "Chicago", state: "IL", lat: 41.8781, lon: -87.6298, share: 0.22, util: 0.72, proc: 15 },
  { code: "W-LAX", name: "Los Angeles Fulfillment Center", city: "Los Angeles", state: "CA", lat: 34.0522, lon: -118.2437, share: 0.17, util: 0.97, proc: 9.5 },
  { code: "W-EWR", name: "Newark Fulfillment Center", city: "Newark", state: "NJ", lat: 40.7357, lon: -74.1724, share: 0.15, util: 0.88, proc: 7.5 },
];

const DCS = [
  { code: "DC-MEM", name: "Memphis Distribution Center", city: "Memphis", state: "TN", lat: 35.1495, lon: -90.049, dwell: 3.5, util: 0.7 },
  { code: "DC-DEN", name: "Denver Distribution Center", city: "Denver", state: "CO", lat: 39.7392, lon: -104.9903, dwell: 4, util: 0.6 },
  { code: "DC-CMH", name: "Columbus Distribution Center", city: "Columbus", state: "OH", lat: 39.9612, lon: -82.9988, dwell: 11, util: 0.93 },
  { code: "DC-MCI", name: "Kansas City Distribution Center", city: "Kansas City", state: "MO", lat: 39.0997, lon: -94.5786, dwell: 3.2, util: 0.55 },
  { code: "DC-PHX", name: "Phoenix Distribution Center", city: "Phoenix", state: "AZ", lat: 33.4484, lon: -112.074, dwell: 4.5, util: 0.65 },
];

/** Legacy routing habit: the hub each warehouse historically sends via-DC freight to. */
const HABIT_HUB: Record<string, string> = {
  "W-ATL": "DC-MEM",
  "W-DAL": "DC-MEM",
  "W-CHI": "DC-CMH",
  "W-LAX": "DC-DEN",
  "W-EWR": "DC-CMH",
};

const DESTINATIONS: { code: string; city: string; state: string; lat: number; lon: number; w: number; congestion?: number }[] = [
  { code: "T-SEA", city: "Seattle", state: "WA", lat: 47.6062, lon: -122.3321, w: 4, congestion: 1.25 },
  { code: "T-PDX", city: "Portland", state: "OR", lat: 45.5152, lon: -122.6784, w: 2 },
  { code: "T-SFO", city: "San Francisco", state: "CA", lat: 37.7749, lon: -122.4194, w: 4 },
  { code: "T-SAN", city: "San Diego", state: "CA", lat: 32.7157, lon: -117.1611, w: 2.5 },
  { code: "T-LAS", city: "Las Vegas", state: "NV", lat: 36.1699, lon: -115.1398, w: 2 },
  { code: "T-SLC", city: "Salt Lake City", state: "UT", lat: 40.7608, lon: -111.891, w: 1.5 },
  { code: "T-ABQ", city: "Albuquerque", state: "NM", lat: 35.0844, lon: -106.6504, w: 1 },
  { code: "T-HOU", city: "Houston", state: "TX", lat: 29.7604, lon: -95.3698, w: 4 },
  { code: "T-SAT", city: "San Antonio", state: "TX", lat: 29.4241, lon: -98.4936, w: 2 },
  { code: "T-OKC", city: "Oklahoma City", state: "OK", lat: 35.4676, lon: -97.5164, w: 1.5 },
  { code: "T-MSP", city: "Minneapolis", state: "MN", lat: 44.9778, lon: -93.265, w: 2.5 },
  { code: "T-STL", city: "St. Louis", state: "MO", lat: 38.627, lon: -90.1994, w: 2 },
  { code: "T-BNA", city: "Nashville", state: "TN", lat: 36.1627, lon: -86.7816, w: 2 },
  { code: "T-CLT", city: "Charlotte", state: "NC", lat: 35.2271, lon: -80.8431, w: 2.5 },
  { code: "T-MIA", city: "Miami", state: "FL", lat: 25.7617, lon: -80.1918, w: 3.5 },
  { code: "T-MCO", city: "Orlando", state: "FL", lat: 28.5383, lon: -81.3792, w: 2.5 },
  { code: "T-DTW", city: "Detroit", state: "MI", lat: 42.3314, lon: -83.0458, w: 3 },
  { code: "T-PIT", city: "Pittsburgh", state: "PA", lat: 40.4406, lon: -79.9959, w: 1.5 },
  { code: "T-BOS", city: "Boston", state: "MA", lat: 42.3601, lon: -71.0589, w: 3.5, congestion: 1.3 },
  { code: "T-PHL", city: "Philadelphia", state: "PA", lat: 39.9526, lon: -75.1652, w: 3 },
  { code: "T-DCA", city: "Washington", state: "DC", lat: 38.9072, lon: -77.0369, w: 3 },
  { code: "T-IND", city: "Indianapolis", state: "IN", lat: 39.7684, lon: -86.1581, w: 2 },
  { code: "T-MSY", city: "New Orleans", state: "LA", lat: 29.9511, lon: -90.0715, w: 1.5 },
  { code: "T-OMA", city: "Omaha", state: "NE", lat: 41.2565, lon: -95.9345, w: 1 },
];

const PRODUCTS = [
  "Industrial fasteners", "Packaging film", "Pallet racking parts", "LED lighting modules",
  "Hydraulic hoses", "Bearings (assorted)", "Cleaning supplies", "Corrugated cartons",
  "Safety equipment", "Electrical cable", "Power tools", "Lubricants (drums)",
];

/* ------------------------------ Route rate card ------------------------------ */

type Mode = "truck" | "rail" | "express";

function rateCard(mode: Mode, havKm: number) {
  const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
  switch (mode) {
    case "truck": {
      const d = havKm * 1.22;
      return { distanceKm: round(d), costPerTonne: round(0.11 * d + 18, 2), transitHours: round(d / 72 + 2.5) };
    }
    case "rail": {
      const d = havKm * 1.3;
      return { distanceKm: round(d), costPerTonne: round(0.072 * d + 28, 2), transitHours: round(d / 45 + 12) };
    }
    case "express": {
      const d = havKm * 1.15;
      return { distanceKm: round(d), costPerTonne: round(0.19 * d + 45, 2), transitHours: round(d / 88 + 1.5) };
    }
  }
}

/* ------------------------------ Generator ------------------------------ */

export function generateDataset(options: { seed?: number; shipmentCount?: number } = {}): SyntheticDataset {
  const seed = options.seed ?? 42;
  const shipmentCount = options.shipmentCount ?? 3000;
  const rnd = makeRandom(seed);

  const warehouses: SynWarehouse[] = WAREHOUSES.map((w, i) => ({
    id: i + 1, code: w.code, name: w.name, city: w.city, state: w.state, latitude: w.lat, longitude: w.lon,
    storageCapacityUnits: 0, dailyCapacityTonnes: 0,
  }));
  const dcs: SynDc[] = DCS.map((d, i) => ({
    id: i + 1, code: d.code, name: d.name, city: d.city, state: d.state, latitude: d.lat, longitude: d.lon, dailyCapacityTonnes: 0,
  }));
  const destinations: SynNode[] = DESTINATIONS.map((d, i) => ({
    id: i + 1, code: d.code, name: `${d.city} Delivery Zone`, city: d.city, state: d.state, latitude: d.lat, longitude: d.lon,
  }));

  /* ---- routes ---- */
  const routes: RouteRow[] = [];
  const seen = new Set<string>();
  const addRoute = (
    from: { w?: number; dc?: number },
    to: { dc?: number; t?: number },
    mode: Mode,
    a: { latitude: number; longitude: number },
    b: { latitude: number; longitude: number },
  ) => {
    const k = `${from.w ?? ""}|${from.dc ?? ""}|${to.dc ?? ""}|${to.t ?? ""}|${mode}`;
    if (seen.has(k)) return;
    seen.add(k);
    const hav = haversineKm(a.latitude, a.longitude, b.latitude, b.longitude);
    routes.push({
      id: routes.length + 1,
      fromWarehouseId: from.w ?? null,
      fromDcId: from.dc ?? null,
      toDcId: to.dc ?? null,
      toDestinationId: to.t ?? null,
      mode,
      ...rateCard(mode, hav),
      isActive: true,
    });
  };
  const hav = (a: SynNode, b: SynNode) => haversineKm(a.latitude, a.longitude, b.latitude, b.longitude);

  for (const w of warehouses) {
    const ranked = [...dcs].sort((x, y) => hav(w, x) - hav(w, y));
    ranked.forEach((dc, idx) => {
      const h = hav(w, dc);
      if (h <= 2300 || idx < 3) addRoute({ w: w.id }, { dc: dc.id }, "truck", w, dc);
      if (h > 700 && h <= 3000) addRoute({ w: w.id }, { dc: dc.id }, "rail", w, dc);
    });
    for (const t of destinations) {
      const h = hav(w, t);
      if (h <= 900) addRoute({ w: w.id }, { t: t.id }, "truck", w, t);
      if (h <= 3200) addRoute({ w: w.id }, { t: t.id }, "express", w, t);
    }
  }
  for (const a of dcs) {
    for (const b of dcs) {
      if (a.id === b.id) continue;
      const h = hav(a, b);
      if (h <= 1800) addRoute({ dc: a.id }, { dc: b.id }, "truck", a, b);
      if (h > 700 && h <= 3000) addRoute({ dc: a.id }, { dc: b.id }, "rail", a, b);
    }
  }
  for (const t of destinations) {
    const ranked = [...dcs].sort((x, y) => hav(t, x) - hav(t, y));
    ranked.forEach((dc, idx) => {
      if (idx < 3 || hav(t, dc) <= 400) addRoute({ dc: dc.id }, { t: t.id }, "truck", dc, t);
    });
  }

  const graph: Graph = buildGraph({ warehouses, dcs, destinations, routes });

  /* ---- legacy routing plan per lane ---- */
  const dcByCode = new Map(dcs.map((d) => [d.code, d]));
  const laneHub = new Map<string, number | null>(); // "w:t" -> dc id | null (direct)
  const laneEdges = new Map<string, ReturnType<typeof resolveOriginalPath>>();
  for (const w of warehouses) {
    for (const t of destinations) {
      const wk = nodeKey("warehouse", w.id);
      const tk = nodeKey("destination", t.id);
      const direct = resolveOriginalPath(graph, wk, null, tk);
      const hasDirectEdge = !!direct && direct.length === 1;
      const habit = dcByCode.get(HABIT_HUB[w.code])!;
      const smartCandidates = dcs
        .filter(
          (dc) =>
            graph.outgoing(wk).some((e) => e.to === nodeKey("dc", dc.id)) &&
            graph.outgoing(nodeKey("dc", dc.id)).some((e) => e.to === tk),
        )
        .sort((x, y) => hav(w, x) + hav(x, t) - (hav(w, y) + hav(y, t)));
      const r = rnd.u();
      let hub: number | null;
      if (hasDirectEdge && r < 0.3) hub = null;
      else if (r < 0.55) hub = habit.id;
      else hub = smartCandidates[0]?.id ?? habit.id;
      let edges = resolveOriginalPath(graph, wk, hub != null ? nodeKey("dc", hub) : null, tk);
      if (!edges) {
        hub = null;
        edges = direct;
      }
      laneHub.set(`${w.id}:${t.id}`, hub);
      laneEdges.set(`${w.id}:${t.id}`, edges);
    }
  }

  /* ---- shipments ---- */
  const dcMeta = new Map(dcs.map((d, i) => [d.id, DCS[i]]));
  const whMeta = new Map(warehouses.map((w, i) => [w.id, WAREHOUSES[i]]));
  const tMeta = new Map(destinations.map((t, i) => [t.id, DESTINATIONS[i]]));

  const draft: Omit<SynShipment, "id" | "shipmentRef">[] = [];
  const costDrafts: (Omit<SynCost, "shipmentId"> | null)[] = [];

  while (draft.length < shipmentCount) {
    // order day: weekday-heavy, growing volume
    const day = rnd.int(0, DAYS - 1);
    const date = new Date(START.getTime() + day * 24 * HOUR);
    const dow = date.getUTCDay();
    const accept = ((dow === 0 || dow === 6 ? 0.35 : 1) * (1 + (0.25 * day) / DAYS)) / 1.25;
    if (rnd.u() > accept) continue;
    const orderedAt = new Date(date.getTime() + (6 + rnd.u() * 14) * HOUR);

    const w = rnd.pickWeighted(warehouses, WAREHOUSES.map((x) => x.share));
    const t = rnd.pickWeighted(destinations, DESTINATIONS.map((x) => x.w));
    const lane = `${w.id}:${t.id}`;
    const edges = laneEdges.get(lane);
    if (!edges || edges.length === 0) continue;
    const hubId = laneHub.get(lane) ?? null;
    const metrics = pathMetrics(edges);

    const weightKg = Math.round(Math.min(22000, Math.max(150, rnd.lognormal(1800, 0.7))));
    const wm = whMeta.get(w.id)!;
    const processingHours = Math.max(1, wm.proc * (1 + 0.28 * rnd.normal()) + (weightKg / 1000) * 0.3);

    // DC dwell for every DC node on the path
    const nodes = [edges[0].from, ...edges.map((e) => e.to)].map((k) => graph.node(k));
    let dcDwell = 0;
    let dcCount = 0;
    for (const n of nodes) {
      if (n.type === "dc") {
        dcCount++;
        dcDwell += Math.max(0.5, dcMeta.get(n.id)!.dwell * (1 + 0.3 * rnd.normal()));
      }
    }

    const month = date.getUTCMonth();
    let transitFactor = Math.exp(0.1 * rnd.normal());
    transitFactor *= tMeta.get(t.id)!.congestion ?? 1;
    if (month === 1) transitFactor *= 1.12; // winter weather
    if (rnd.u() < 0.04) transitFactor *= 1.3 + rnd.u() * 0.4; // incidents
    const transitHours = metrics.hours * transitFactor;

    const promisedAt = new Date(orderedAt.getTime() + (14 + metrics.hours * 1.15 + dcCount * 5 + 10) * HOUR);
    const totalHours = processingHours + dcDwell + transitHours;
    let deliveredAt: Date | null = new Date(orderedAt.getTime() + totalHours * HOUR);

    let status: SynShipment["status"] = "delivered";
    let transit: number | null = round1(transitHours);
    let lateHours = Math.max(0, (deliveredAt.getTime() - promisedAt.getTime()) / HOUR);
    const cancelled = rnd.u() < 0.015;
    if (cancelled) {
      status = "cancelled";
      deliveredAt = null;
      transit = null;
      lateHours = 0;
    } else if (deliveredAt.getTime() > SYNTHETIC_AS_OF.getTime()) {
      status = promisedAt.getTime() < SYNTHETIC_AS_OF.getTime() ? "delayed" : "in_transit";
      lateHours = Math.max(0, (SYNTHETIC_AS_OF.getTime() - promisedAt.getTime()) / HOUR);
      deliveredAt = null;
      transit = null;
    }

    draft.push({
      warehouseId: w.id,
      dcId: firstDcId(graph, edges) ?? hubId,
      destinationId: t.id,
      orderedAt,
      promisedAt,
      deliveredAt,
      status,
      weightKg,
      processingHours: round1(processingHours),
      dcDwellHours: round1(dcDwell),
      transitHours: transit,
      distanceKm: round1(metrics.distanceKm),
      routeIds: edges.map((e) => e.id),
    });
    if (status !== "cancelled") {
      const c = computeShipmentCost(edges, weightKg, lateHours);
      costDrafts.push({
        fuelCost: c.fuel, laborCost: c.labor, tollCost: c.toll, handlingCost: c.handling,
        surchargeCost: c.surcharge, totalCost: c.total,
      });
    } else {
      costDrafts.push(null);
    }
  }

  // sort chronologically and assign ids
  const order = draft.map((_, i) => i).sort((a, b) => draft[a].orderedAt.getTime() - draft[b].orderedAt.getTime());
  const shipments: SynShipment[] = [];
  const costs: SynCost[] = [];
  order.forEach((idx, n) => {
    const id = n + 1;
    const d = draft[idx];
    shipments.push({ ...d, id, shipmentRef: `SHP-2025-${String(id).padStart(6, "0")}` });
    const c = costDrafts[idx];
    if (c) costs.push({ shipmentId: id, ...c });
  });

  /* ---- capacities derived from simulated peak-week volumes ---- */
  const activeShips = shipments.filter((s) => s.status !== "cancelled");
  const t0 = Math.min(...activeShips.map((s) => s.orderedAt.getTime()));
  const peakDaily = (pred: (s: SynShipment) => boolean) => {
    const buckets = new Map<number, number>();
    for (const s of activeShips) {
      if (!pred(s)) continue;
      const wk = Math.floor((s.orderedAt.getTime() - t0) / (7 * 24 * HOUR));
      buckets.set(wk, (buckets.get(wk) ?? 0) + s.weightKg / 1000);
    }
    return Math.max(0, ...buckets.values()) / 7;
  };
  const routeById = new Map(routes.map((r) => [r.id, r]));
  for (const w of warehouses) {
    w.dailyCapacityTonnes = round1(peakDaily((s) => s.warehouseId === w.id) / whMeta.get(w.id)!.util);
  }
  for (const d of dcs) {
    d.dailyCapacityTonnes = round1(
      peakDaily((s) => s.routeIds.some((rid) => routeById.get(rid)?.toDcId === d.id)) / dcMeta.get(d.id)!.util,
    );
  }

  /* ---- inventory ---- */
  const inventory: SynInventory[] = [];
  for (const w of warehouses) {
    let units = 0;
    PRODUCTS.forEach((name, i) => {
      const dailyDemand = Math.round(20 + rnd.u() * 380);
      const leadTimeDays = rnd.int(5, 14);
      let coverDays = rnd.lognormal(26, 0.3);
      if (w.code === "W-DAL" && i % 3 === 0) coverDays = 2 + rnd.u() * 4; // planted shortage
      const quantity = Math.round(dailyDemand * coverDays);
      const reorderLevel = Math.round(dailyDemand * leadTimeDays * 1.25);
      units += quantity;
      inventory.push({
        warehouseId: w.id, sku: `SKU-${w.code.slice(2)}-${String(i + 1).padStart(3, "0")}`,
        productName: name, quantity, reorderLevel, dailyDemand, leadTimeDays,
      });
    });
    const targetStorageUtil = w.code === "W-LAX" ? 0.96 : w.code === "W-EWR" ? 0.88 : 0.55 + rnd.u() * 0.2;
    w.storageCapacityUnits = Math.round(units / targetStorageUtil);
  }

  return { warehouses, dcs, destinations, routes, shipments, costs, inventory };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Re-exported helper so tests can recompute the shortest legacy path of a lane. */
export function shortestDistancePath(graph: Graph, from: string, to: string) {
  return dijkstra(graph, from, to, (e) => e.distanceKm);
}
