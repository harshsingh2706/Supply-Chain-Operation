"use client";

import "leaflet/dist/leaflet.css";
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip } from "react-leaflet";

export interface MapNode {
  code: string;
  type: string;
  lat: number;
  lon: number;
  name?: string;
}

export interface MapPath {
  id: string;
  kind: "network" | "original" | "optimized";
  coords: [number, number][];
  label?: string;
}

const NODE_STYLE: Record<string, { color: string; radius: number; label: string }> = {
  warehouse: { color: "#0f1d3a", radius: 8, label: "Warehouse" },
  dc: { color: "#d97706", radius: 6, label: "Distribution center" },
  destination: { color: "#64748b", radius: 4, label: "Destination" },
};

const PATH_STYLE: Record<MapPath["kind"], { color: string; weight: number; opacity: number; dashArray?: string }> = {
  network: { color: "#cbd5e1", weight: 1, opacity: 0.8 },
  original: { color: "#b91c1c", weight: 2.5, opacity: 0.85, dashArray: "6 6" },
  optimized: { color: "#0f766e", weight: 3, opacity: 0.95 },
};

export default function RouteMap({ nodes, paths, height = 420 }: { nodes: MapNode[]; paths: MapPath[]; height?: number }) {
  return (
    <div>
      <div style={{ height }} className="overflow-hidden rounded-md border border-slate-200">
        <MapContainer center={[38.5, -96]} zoom={4} scrollWheelZoom={false} style={{ height: "100%", width: "100%", background: "#f1f5f9" }}>
          <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png" />
          {[...paths].sort((a, b) => (a.kind === "network" ? -1 : b.kind === "network" ? 1 : 0)).map((p) => (
            <Polyline key={p.id} positions={p.coords} pathOptions={PATH_STYLE[p.kind]}>
              {p.label && <Tooltip sticky>{p.label}</Tooltip>}
            </Polyline>
          ))}
          {nodes.map((n) => {
            const s = NODE_STYLE[n.type] ?? NODE_STYLE.destination;
            return (
              <CircleMarker key={`${n.type}-${n.code}`} center={[n.lat, n.lon]} radius={s.radius} pathOptions={{ color: "#ffffff", weight: 1.5, fillColor: s.color, fillOpacity: 1 }}>
                <Tooltip>{n.name ? `${n.code} - ${n.name}` : n.code} ({s.label})</Tooltip>
              </CircleMarker>
            );
          })}
        </MapContainer>
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600" aria-label="Map legend">
        {Object.values(NODE_STYLE).map((s) => (
          <li key={s.label} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />
            {s.label}
          </li>
        ))}
        {paths.some((p) => p.kind === "original") && (
          <li className="flex items-center gap-1.5"><span className="inline-block h-0 w-5 border-t-2 border-dashed border-red-700" />Original route</li>
        )}
        {paths.some((p) => p.kind === "optimized") && (
          <li className="flex items-center gap-1.5"><span className="inline-block h-0 w-5 border-t-2 border-teal-700" />Optimized route</li>
        )}
      </ul>
    </div>
  );
}
