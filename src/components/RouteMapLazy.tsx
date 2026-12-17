"use client";

import dynamic from "next/dynamic";

const RouteMapLazy = dynamic(() => import("./RouteMap"), {
  ssr: false,
  loading: () => <div className="flex h-[420px] items-center justify-center rounded-md border border-slate-200 text-sm text-slate-500">Loading map...</div>,
});

export default RouteMapLazy;
export type { MapNode, MapPath } from "./RouteMap";
