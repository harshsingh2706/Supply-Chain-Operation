"use client";

import { createContext, ReactNode, useContext, useMemo, useState } from "react";
import { useApi } from "@/lib/useApi";
import { inputCls } from "./ui";

export interface FilterState {
  from: string;
  to: string;
  warehouseId: string;
  destinationId: string;
  status: string;
}

const EMPTY: FilterState = { from: "", to: "", warehouseId: "", destinationId: "", status: "" };

interface Ctx {
  filters: FilterState;
  setFilters: (f: FilterState) => void;
  /** Query string (without leading "?") built from the non-empty filters. */
  qs: string;
  active: boolean;
}

const FilterContext = createContext<Ctx>({ filters: EMPTY, setFilters: () => {}, qs: "", active: false });

export const useFilters = () => useContext(FilterContext);

export function FilterProvider({ children }: { children: ReactNode }) {
  const [filters, setFilters] = useState<FilterState>(EMPTY);
  const value = useMemo(() => {
    const sp = new URLSearchParams();
    (Object.keys(filters) as (keyof FilterState)[]).forEach((k) => filters[k] && sp.set(k, filters[k]));
    return { filters, setFilters, qs: sp.toString(), active: sp.size > 0 };
  }, [filters]);
  return <FilterContext.Provider value={value}>{children}</FilterContext.Provider>;
}

/** Appends the active filter query string to an API path. */
export const withQs = (path: string, qs: string) => (qs ? `${path}${path.includes("?") ? "&" : "?"}${qs}` : path);

const STATUSES = ["delivered", "in_transit", "delayed", "cancelled"];

export function FilterBar({ hide = [] as (keyof FilterState)[] }) {
  const { filters, setFilters, active } = useFilters();
  const wh = useApi<{ warehouses: { id: number; code: string; city: string }[] }>("/api/warehouses");
  const de = useApi<{ destinations: { id: number; code: string; city: string }[] }>("/api/destinations");
  const set = (k: keyof FilterState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setFilters({ ...filters, [k]: e.target.value });
  const label = "flex flex-col gap-1 text-xs font-medium text-slate-500";
  const show = (k: keyof FilterState) => !hide.includes(k);

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3" aria-label="Filters">
      {show("from") && (
        <label className={label}>
          From
          <input type="date" className={inputCls} value={filters.from} onChange={set("from")} />
        </label>
      )}
      {show("to") && (
        <label className={label}>
          To
          <input type="date" className={inputCls} value={filters.to} onChange={set("to")} />
        </label>
      )}
      {show("warehouseId") && (
        <label className={label}>
          Warehouse
          <select className={inputCls} value={filters.warehouseId} onChange={set("warehouseId")}>
            <option value="">All warehouses</option>
            {wh.data?.warehouses.map((w) => (
              <option key={w.id} value={w.id}>{w.code} - {w.city}</option>
            ))}
          </select>
        </label>
      )}
      {show("destinationId") && (
        <label className={label}>
          Destination
          <select className={inputCls} value={filters.destinationId} onChange={set("destinationId")}>
            <option value="">All destinations</option>
            {de.data?.destinations.map((d) => (
              <option key={d.id} value={d.id}>{d.code} - {d.city}</option>
            ))}
          </select>
        </label>
      )}
      {show("status") && (
        <label className={label}>
          Status
          <select className={inputCls} value={filters.status} onChange={set("status")}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>{s.replace("_", " ")}</option>
            ))}
          </select>
        </label>
      )}
      {active && (
        <button onClick={() => setFilters(EMPTY)} className="pb-1.5 text-xs font-medium text-slate-600 underline underline-offset-2 hover:text-slate-900">
          Clear filters
        </button>
      )}
    </div>
  );
}
