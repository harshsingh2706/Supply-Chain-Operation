"use client";

import { useState } from "react";
import { Badge, Button, Card, ErrorBlock, LoadingBlock, PageHeader, inputCls } from "@/components/ui";
import type { NetworkPayload } from "@/lib/apiTypes";
import { num } from "@/lib/format";
import { postJson, useApi } from "@/lib/useApi";

interface SeedResponse { shipments: number; routes: number; warehouses: number; distributionCenters: number; destinations: number }

export default function SettingsPage() {
  const health = useApi<{ ok: boolean }>("/api/health");
  const net = useApi<NetworkPayload>("/api/routes");
  const [seed, setSeed] = useState("42");
  const [count, setCount] = useState("3000");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SeedResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function regenerate() {
    if (!confirm("This replaces ALL existing data (including uploaded shipments) with the synthetic dataset. Continue?")) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await postJson<SeedResponse>("/api/seed", { seed: Number(seed), shipmentCount: Number(count) }));
      net.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Settings" description="System status, dataset management and API documentation." />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="System status">
          {health.loading ? <LoadingBlock /> : (
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">API / database</dt><dd><Badge tone={health.data?.ok ? "good" : "high"}>{health.data?.ok ? "healthy" : "unavailable"}</Badge></dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Network nodes</dt><dd>{num(net.data?.stats.nodes)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Transportation links</dt><dd>{num(net.data?.stats.links)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Network connectivity</dt><dd>{net.data ? (net.data.stats.connected ? "Fully connected" : `${net.data.stats.connectedComponents} components`) : "-"}</dd></div>
            </dl>
          )}
        </Card>
        <Card title="API documentation">
          <p className="text-sm text-slate-700">All endpoints are documented in an OpenAPI 3.0 document that can be loaded into Swagger UI or Postman.</p>
          <p className="mt-3 flex gap-4 text-sm"><a className="font-medium text-blue-700 hover:underline" href="/api/openapi" target="_blank" rel="noreferrer">OpenAPI JSON</a><a className="font-medium text-blue-700 hover:underline" href="/api/health" target="_blank" rel="noreferrer">/api/health</a></p>
        </Card>
        <Card title="Synthetic sample dataset" subtitle="Reproducible: the same seed always produces the same data" className="lg:col-span-2">
          <p className="mb-4 text-sm text-slate-700">No public dataset contains a connected warehouse-to-destination network with shipment-level costs, delays and inventory, so the demo data is generated (US city coordinates; synthetic volumes, costs and delays). It contains deliberately planted inefficiencies for the analytics to find.</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">Seed<input className={inputCls} type="number" value={seed} onChange={(e) => setSeed(e.target.value)} /></label>
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">Shipments<input className={inputCls} type="number" min={200} max={10000} value={count} onChange={(e) => setCount(e.target.value)} /></label>
            <Button variant="danger" onClick={regenerate} disabled={busy}>{busy ? "Generating..." : "Replace data with synthetic dataset"}</Button>
          </div>
          {error && <div className="mt-4"><ErrorBlock message={error} /></div>}
          {result && <p className="mt-4 text-sm text-teal-700" role="status">Loaded {num(result.shipments)} shipments, {num(result.routes)} routes, {num(result.warehouses)} warehouses, {num(result.distributionCenters)} DCs and {num(result.destinations)} destinations.</p>}
        </Card>
      </div>
    </>
  );
}
