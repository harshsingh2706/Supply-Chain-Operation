"use client";

import { FormEvent, useState } from "react";
import { FilterBar, useFilters, withQs } from "@/components/filters";
import { Button, Card, Column, DataTable, ErrorBlock, LoadingBlock, PageHeader, ProgressBar, SeedPrompt, Tabs, inputCls } from "@/components/ui";
import { hrs, num, pct, usd } from "@/lib/format";
import { useApi } from "@/lib/useApi";

interface WarehouseMetric {
  id: number; code: string; name: string; city: string; state: string; shipments: number; onTimePct: number;
  avgLeadHours: number; avgProcessingHours: number; spend: number; costPerTonne: number; capacityTonnesPerDay: number;
  avgUtilizationPct: number; peakUtilizationPct: number; storageUtilizationPct: number | null;
}
interface NodeRowT { id: number; code: string; name: string; city: string; state: string; latitude: number; longitude: number; dailyCapacityTonnes?: number; storageCapacityUnits?: number }
interface Field { name: string; label: string; type?: "text" | "number"; step?: string }

const BASE_FIELDS: Field[] = [
  { name: "code", label: "Code (e.g. W-SEA)" }, { name: "name", label: "Name" }, { name: "city", label: "City" }, { name: "state", label: "State" },
  { name: "latitude", label: "Latitude", type: "number", step: "any" }, { name: "longitude", label: "Longitude", type: "number", step: "any" },
];
const FORMS: Record<string, Field[]> = {
  "/api/warehouses": [...BASE_FIELDS, { name: "storageCapacityUnits", label: "Storage capacity (units)", type: "number" }, { name: "dailyCapacityTonnes", label: "Daily capacity (t)", type: "number", step: "any" }],
  "/api/distribution-centers": [...BASE_FIELDS, { name: "dailyCapacityTonnes", label: "Daily capacity (t)", type: "number", step: "any" }],
  "/api/destinations": BASE_FIELDS,
};

function NodeForm({ endpoint, onCreated }: { endpoint: string; onCreated: () => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(values) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.details ? body.details.map((d: { path: string; message: string }) => `${d.path}: ${d.message}`).join("; ") : body.error);
      setValues({});
      onCreated();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {FORMS[endpoint].map((f) => (
        <label key={f.name} className="flex flex-col gap-1 text-xs font-medium text-slate-500">
          {f.label}
          <input required className={inputCls} type={f.type ?? "text"} step={f.step} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
        </label>
      ))}
      <div className="flex items-end"><Button type="submit" disabled={busy}>{busy ? "Saving..." : "Add"}</Button></div>
      {error && <p className="col-span-full text-xs text-red-700" role="alert">{error}</p>}
    </form>
  );
}

export default function WarehousesPage() {
  const { qs } = useFilters();
  const [tab, setTab] = useState<"warehouses" | "dcs" | "destinations">("warehouses");
  const metrics = useApi<{ warehouses: WarehouseMetric[]; distributionCenters: { id: number; code: string; avgDwellHours: number; shipments: number }[] }>(withQs("/api/warehouses?metrics=true", qs));
  const dcs = useApi<{ distributionCenters: NodeRowT[] }>("/api/distribution-centers");
  const dest = useApi<{ destinations: NodeRowT[] }>("/api/destinations");
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const reloadAll = () => { metrics.reload(); dcs.reload(); dest.reload(); };

  const whCols: Column<WarehouseMetric>[] = [
    { key: "c", header: "Warehouse", render: (w) => <div><p className="font-medium">{w.code}</p><p className="text-xs text-slate-500">{w.city}, {w.state}</p></div> },
    { key: "s", header: "Shipments", align: "right", render: (w) => num(w.shipments) },
    { key: "o", header: "On-time", align: "right", render: (w) => pct(w.onTimePct) },
    { key: "p", header: "Processing", align: "right", render: (w) => hrs(w.avgProcessingHours) },
    { key: "l", header: "Order to delivery", align: "right", render: (w) => hrs(w.avgLeadHours) },
    { key: "sp", header: "Spend", align: "right", render: (w) => usd(w.spend) },
    { key: "u", header: "Throughput (peak / avg)", className: "min-w-40", render: (w) => <div><ProgressBar value={w.peakUtilizationPct} /><p className="mt-1 text-xs text-slate-500">{pct(w.peakUtilizationPct, 0)} peak · {pct(w.avgUtilizationPct, 0)} avg · cap {num(w.capacityTonnesPerDay, 0)} t/day</p></div> },
    { key: "st", header: "Storage fill", className: "min-w-32", render: (w) => (w.storageUtilizationPct == null ? "-" : <div><ProgressBar value={w.storageUtilizationPct} warnAt={90} /><p className="mt-1 text-xs text-slate-500">{pct(w.storageUtilizationPct, 0)}</p></div>) },
    { key: "d", header: "", render: (w) => <button className="text-xs text-red-700 hover:underline" onClick={async () => {
      if (!confirm(`Delete warehouse ${w.code}?`)) return;
      const res = await fetch(`/api/warehouses/${w.id}`, { method: "DELETE" });
      const body = await res.json();
      setDeleteError(res.ok ? null : body.error);
      if (res.ok) reloadAll();
    }}>Delete</button> },
  ];
  const nodeCols = (kind: "dc" | "dest"): Column<NodeRowT>[] => [
    { key: "c", header: "Code", render: (n) => <span className="font-medium">{n.code}</span> },
    { key: "n", header: "Name", render: (n) => n.name },
    { key: "l", header: "Location", render: (n) => `${n.city}, ${n.state}` },
    { key: "g", header: "Coordinates", render: (n) => <span className="text-xs text-slate-500">{n.latitude.toFixed(3)}, {n.longitude.toFixed(3)}</span> },
    ...(kind === "dc"
      ? [
          { key: "cap", header: "Capacity (t/day)", align: "right" as const, render: (n: NodeRowT) => num(n.dailyCapacityTonnes, 0) },
          { key: "dw", header: "Avg dwell", align: "right" as const, render: (n: NodeRowT) => hrs(metrics.data?.distributionCenters.find((d) => d.id === n.id)?.avgDwellHours) },
        ]
      : []),
  ];

  const empty = metrics.data && metrics.data.warehouses.length === 0 && dcs.data?.distributionCenters.length === 0;

  return (
    <>
      <PageHeader title="Network facilities" description="Manage warehouses, distribution centers and delivery destinations, and compare warehouse performance." />
      <FilterBar hide={["destinationId", "status"]} />
      <div className="mt-5 space-y-5">
        <Tabs tabs={[{ id: "warehouses", label: "Warehouses" }, { id: "dcs", label: "Distribution centers" }, { id: "destinations", label: "Destinations" }]} value={tab} onChange={setTab} />
        {(metrics.loading && !metrics.data) && <LoadingBlock />}
        {metrics.error && <ErrorBlock message={metrics.error} onRetry={metrics.reload} />}
        {empty && <SeedPrompt onSeeded={reloadAll} />}
        {tab === "warehouses" && metrics.data && !empty && (
          <>
            <Card title={`Warehouses (${metrics.data.warehouses.length})`}>
              {deleteError && <p className="mb-3 text-sm text-red-700" role="alert">{deleteError}</p>}
              <DataTable columns={whCols} rows={metrics.data.warehouses} rowKey={(w) => w.id} />
            </Card>
            <Card title="Add warehouse"><NodeForm endpoint="/api/warehouses" onCreated={reloadAll} /></Card>
          </>
        )}
        {tab === "dcs" && dcs.data && (
          <>
            <Card title={`Distribution centers (${dcs.data.distributionCenters.length})`}><DataTable columns={nodeCols("dc")} rows={dcs.data.distributionCenters} rowKey={(n) => n.id} /></Card>
            <Card title="Add distribution center"><NodeForm endpoint="/api/distribution-centers" onCreated={reloadAll} /></Card>
          </>
        )}
        {tab === "destinations" && dest.data && (
          <>
            <Card title={`Delivery destinations (${dest.data.destinations.length})`}><DataTable columns={nodeCols("dest")} rows={dest.data.destinations} rowKey={(n) => n.id} /></Card>
            <Card title="Add destination"><NodeForm endpoint="/api/destinations" onCreated={reloadAll} /></Card>
          </>
        )}
        <p className="text-xs text-slate-500">New facilities are not connected to the network until transportation routes are added; unconnected nodes are reported as separate components by the graph analysis.</p>
      </div>
    </>
  );
}
