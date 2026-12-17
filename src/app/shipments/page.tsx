"use client";

import { FormEvent, useState } from "react";
import { FilterBar, useFilters, withQs } from "@/components/filters";
import { Badge, Button, Card, Column, DataTable, ErrorBlock, LoadingBlock, PageHeader, SeedPrompt, inputCls } from "@/components/ui";
import { dateTime, hrs, num, usd2 } from "@/lib/format";
import { useApi } from "@/lib/useApi";

interface ShipmentItem {
  id: number; shipmentRef: string; warehouse: string; dc: string | null; destination: string; destinationCity: string; status: string;
  orderedAt: string; promisedAt: string; deliveredAt: string | null; weightKg: number; processingHours: number; distanceKm: number;
  cost: number | null; path: string; leadHours: number | null; onTime: boolean | null;
}
interface ShipmentsResponse { items: ShipmentItem[]; total: number; page: number; pageSize: number; pages: number }
interface UploadResponse {
  totalRows: number; validRows: number; invalidRows: number; imported: number; message: string;
  errors: { row: number; field?: string; message: string }[]; errorCount: number; warnings: string[];
}

const STATUS_TONE: Record<string, "good" | "info" | "high" | "low"> = { delivered: "good", in_transit: "info", delayed: "high", cancelled: "low" };

export default function ShipmentsPage() {
  const { qs } = useFilters();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("orderedAt");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const url = withQs(`/api/shipments?page=${page}&pageSize=25&sort=${sort}&dir=${dir}${q ? `&q=${encodeURIComponent(q)}` : ""}`, qs);
  const { data, error, loading, reload } = useApi<ShipmentsResponse>(url);

  const cols: Column<ShipmentItem>[] = [
    { key: "r", header: "Reference", render: (s) => <span className="font-medium">{s.shipmentRef}</span> },
    { key: "st", header: "Status", render: (s) => <Badge tone={STATUS_TONE[s.status] ?? "low"}>{s.status.replace("_", " ")}</Badge> },
    { key: "p", header: "Route", render: (s) => <span className="text-xs">{s.path}</span> },
    { key: "o", header: "Ordered", render: (s) => dateTime(s.orderedAt) },
    { key: "d", header: "Delivered", render: (s) => (s.deliveredAt ? <span>{dateTime(s.deliveredAt)} {s.onTime === false && <Badge tone="high">late</Badge>}</span> : "-") },
    { key: "l", header: "Lead time", align: "right", render: (s) => hrs(s.leadHours) },
    { key: "w", header: "Weight", align: "right", render: (s) => `${num(s.weightKg)} kg` },
    { key: "k", header: "Distance", align: "right", render: (s) => `${num(s.distanceKm, 0)} km` },
    { key: "c", header: "Cost", align: "right", render: (s) => usd2(s.cost) },
  ];

  return (
    <>
      <PageHeader title="Shipments" description="Track shipments, delivery times and transportation costs. Import additional shipments from CSV; every row is validated against the network before anything is written." />
      <FilterBar />
      <div className="mt-5 space-y-5">
        <Card
          title="Shipment records"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <input aria-label="Search by reference" placeholder="Search reference..." className={inputCls} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
              <select aria-label="Sort" className={inputCls} value={`${sort}:${dir}`} onChange={(e) => { const [s, d] = e.target.value.split(":"); setSort(s); setDir(d as "asc" | "desc"); setPage(1); }}>
                <option value="orderedAt:desc">Newest first</option>
                <option value="orderedAt:asc">Oldest first</option>
                <option value="cost:desc">Highest cost</option>
                <option value="weightKg:desc">Heaviest</option>
                <option value="processingHours:desc">Slowest processing</option>
              </select>
            </div>
          }
        >
          {loading && !data && <LoadingBlock />}
          {error && <ErrorBlock message={error} onRetry={reload} />}
          {data && data.total === 0 && !qs && !q && <SeedPrompt onSeeded={reload} />}
          {data && (data.total > 0 || qs || q) && (
            <>
              <DataTable columns={cols} rows={data.items} rowKey={(s) => s.id} emptyMessage="No shipments match the current filters." />
              <div className="mt-3 flex items-center justify-between text-xs text-slate-600">
                <span>{num(data.total)} shipments · page {data.page} of {data.pages}</span>
                <div className="flex gap-2">
                  <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
                  <Button variant="secondary" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</Button>
                </div>
              </div>
            </>
          )}
        </Card>
        <UploadPanel onImported={reload} />
      </div>
    </>
  );
}

function UploadPanel({ onImported }: { onImported: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"strict" | "partial">("strict");
  const [dryRun, setDryRun] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<UploadResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/shipments/upload?mode=${mode}&dryRun=${dryRun}`, { method: "POST", body: fd });
      const body = await res.json();
      if (!res.ok && !body.errors) throw new Error(body.error ?? "Upload failed");
      setResult(body);
      if (res.ok && body.imported > 0) onImported();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Import shipments from CSV" subtitle="Required columns: shipment_ref, warehouse_code, destination_code, ordered_at, weight_kg. Optional: dc_code, promised_at, delivered_at, status, processing_hours, dc_dwell_hours, transit_hours, total_cost.">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
          CSV file
          <input type="file" accept=".csv,text/csv" aria-label="CSV file" className="text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
          Invalid rows
          <select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value as "strict" | "partial")}>
            <option value="strict">Reject whole file</option>
            <option value="partial">Skip invalid rows</option>
          </select>
        </label>
        <label className="flex items-center gap-2 pb-1.5 text-sm text-slate-700">
          <input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} /> Validate only (dry run)
        </label>
        <Button type="submit" disabled={!file || busy}>{busy ? "Processing..." : dryRun ? "Validate" : "Import"}</Button>
        <a href="/api/shipments/template" className="pb-2 text-xs font-medium text-blue-700 hover:underline">Download template</a>
      </form>
      {error && <div className="mt-4"><ErrorBlock message={error} /></div>}
      {result && (
        <div className="mt-4 space-y-2 text-sm" role="status">
          <p className="font-medium text-slate-900">{result.message}</p>
          <p className="text-slate-600">{num(result.totalRows)} rows · {num(result.validRows)} valid · {num(result.invalidRows)} invalid · {num(result.imported)} imported</p>
          {result.warnings.map((w) => <p key={w} className="text-xs text-amber-800">{w}</p>)}
          {result.errors.length > 0 && (
            <ul className="max-h-48 overflow-auto rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800">
              {result.errors.slice(0, 50).map((er, i) => <li key={i}>{er.row > 0 ? `Row ${er.row}` : "File"}{er.field ? ` (${er.field})` : ""}: {er.message}</li>)}
              {result.errorCount > 50 && <li>... and {result.errorCount - 50} more</li>}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
