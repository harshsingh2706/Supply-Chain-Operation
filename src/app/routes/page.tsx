"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import NetworkGraph from "@/components/NetworkGraph";
import RouteMapLazy, { MapPath } from "@/components/RouteMapLazy";
import { FilterBar, useFilters } from "@/components/filters";
import { Badge, Button, Card, Column, DataTable, ErrorBlock, KpiCard, LoadingBlock, PageHeader, inputCls } from "@/components/ui";
import type { LaneResult, NetworkPayload, OptimizationResult } from "@/lib/apiTypes";
import { hrs, num, pct, signed, usd } from "@/lib/format";
import { postJson, useApi } from "@/lib/useApi";

type Objective = "distance" | "cost" | "time";
type Algorithm = "dijkstra" | "bellman-ford" | "astar";
type RunResult = OptimizationResult & { runId: string | null; persisted: boolean };

const OBJ_LABEL: Record<Objective, string> = { distance: "Minimum distance", cost: "Minimum transportation cost", time: "Minimum delivery time" };
const ALG_LABEL: Record<Algorithm, string> = { dijkstra: "Dijkstra", "bellman-ford": "Bellman-Ford", astar: "A* (geographic heuristic)" };

export default function RoutesPage() {
  const { filters, active } = useFilters();
  const [objective, setObjective] = useState<Objective>("cost");
  const [algorithm, setAlgorithm] = useState<Algorithm>("dijkstra");
  const [excludeRail, setExcludeRail] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const net = useApi<NetworkPayload>("/api/routes");

  const run = useCallback(
    async (persist: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const f = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
        const res = await postJson<RunResult>("/api/routes/optimize", {
          objective, algorithm, persist, filters: f, excludeModes: excludeRail ? ["rail"] : [],
        });
        setResult(res);
        setSelected((cur) => (cur && res.lanes.some((l) => laneKey(l) === cur) ? cur : res.lanes[0] ? laneKey(res.lanes[0]) : null));
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [filters, objective, algorithm, excludeRail],
  );

  useEffect(() => {
    void run(false);
  }, [run]);

  const lane = result?.lanes.find((l) => laneKey(l) === selected) ?? null;
  const s = result?.summary;

  const columns: Column<LaneResult>[] = [
    { key: "lane", header: "Lane", render: (l) => <span className="font-medium">{l.warehouseCode} &gt; {l.destinationCode}</span> },
    { key: "n", header: "Ships", align: "right", render: (l) => num(l.shipmentCount) },
    { key: "cur", header: "Current path", render: (l) => <PathCell label={l.current.label} modes={l.current.modes} /> },
    { key: "opt", header: "Optimized path", render: (l) => (l.rerouted ? <PathCell label={l.optimized.label} modes={l.optimized.modes} /> : <Badge tone="good">already optimal</Badge>) },
    { key: "cc", header: "Current cost", align: "right", render: (l) => usd(l.currentCost) },
    { key: "oc", header: "Optimized cost", align: "right", render: (l) => usd(l.optimizedCost) },
    { key: "sv", header: "Savings", align: "right", render: (l) => <span className={l.costSavings > 0 ? "font-medium text-teal-700" : l.costSavings < 0 ? "text-red-700" : ""}>{usd(l.costSavings)}</span> },
    { key: "th", header: "Time", align: "right", render: (l) => <span className={l.optimizedHours < l.currentHours ? "text-teal-700" : l.optimizedHours > l.currentHours ? "text-amber-700" : ""}>{signed(l.optimizedHours - l.currentHours)} h</span> },
    { key: "km", header: "Distance", align: "right", render: (l) => `${signed(l.optimizedKm - l.currentKm, 0)} km` },
  ];

  const nodes = net.data?.nodes ?? [];
  const mapPaths = useMemo<MapPath[]>(() => {
    const out: MapPath[] = [];
    if (net.data) {
      for (const r of net.data.routes) out.push({ id: `n${r.id}`, kind: "network", coords: [[r.from.lat, r.from.lon], [r.to.lat, r.to.lon]] });
    }
    if (lane) {
      out.push({ id: "orig", kind: "original", coords: lane.current.nodes.map((n) => [n.lat, n.lon]), label: `Original: ${lane.current.label}` });
      if (lane.rerouted) out.push({ id: "opt", kind: "optimized", coords: lane.optimized.nodes.map((n) => [n.lat, n.lon]), label: `Optimized: ${lane.optimized.label}` });
    }
    return out;
  }, [net.data, lane]);

  return (
    <>
      <PageHeader title="Route optimization" description="The network is modelled as a weighted directed graph (warehouses, distribution centers, destinations; transportation links as edges). Each lane's current route is compared with the optimal path for the chosen objective." />
      <FilterBar hide={["status"]} />

      <Card className="mt-5" title="Optimization settings">
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Objective
            <select className={inputCls} value={objective} onChange={(e) => setObjective(e.target.value as Objective)}>
              {(Object.keys(OBJ_LABEL) as Objective[]).map((o) => <option key={o} value={o}>{OBJ_LABEL[o]}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Algorithm
            <select className={inputCls} value={algorithm} onChange={(e) => setAlgorithm(e.target.value as Algorithm)}>
              {(Object.keys(ALG_LABEL) as Algorithm[]).map((a) => <option key={a} value={a}>{ALG_LABEL[a]}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 pb-1.5 text-sm text-slate-700">
            <input type="checkbox" checked={excludeRail} onChange={(e) => setExcludeRail(e.target.checked)} />
            Exclude rail (slower) legs
          </label>
          <Button onClick={() => run(true)} disabled={loading} variant="secondary">Run &amp; save result</Button>
          {result?.persisted && <span className="pb-2 text-xs text-slate-500">Saved as run {result.runId?.slice(0, 8)}</span>}
        </div>
        <p className="mt-3 text-xs text-slate-500">Results refresh automatically when settings or filters change. &quot;Run &amp; save&quot; stores the lane results in the optimization_results table.</p>
      </Card>

      <div className="mt-5 space-y-5">
        {loading && !result && <LoadingBlock label="Running shortest-path optimization..." />}
        {error && <ErrorBlock message={error} onRetry={() => run(false)} />}
        {result && s && s.shipments === 0 && <p className="rounded-lg border border-dashed border-slate-300 bg-white py-10 text-center text-sm text-slate-500">{active ? "No shipments match the selected filters." : "No shipment data available. Load the sample dataset from the Overview page."}</p>}
        {result && s && s.shipments > 0 && (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <KpiCard label="Current freight cost" value={usd(s.currentCost)} hint="Rate card, current routes" />
              <KpiCard label="Optimized cost" value={usd(s.optimizedCost)} hint={`Objective: ${objective}`} />
              <KpiCard label="Cost difference" value={usd(s.costSavings)} tone={s.costSavings > 0 ? "good" : s.costSavings < 0 ? "warn" : "default"} hint={`${pct(s.costSavingsPct)} ${s.costSavings >= 0 ? "savings" : "increase"}`} />
              <KpiCard label="Delivery time" value={`${signed(-s.hoursReduction)} h`} tone={s.hoursReduction > 0 ? "good" : s.hoursReduction < 0 ? "warn" : "default"} hint={`${hrs(s.avgCurrentHours)} to ${hrs(s.avgOptimizedHours)} per shipment`} />
              <KpiCard label="Route efficiency" value={pct(s.routeEfficiencyPct)} hint="Optimal / current objective (100% = optimal)" />
              <KpiCard label="Lanes rerouted" value={`${s.reroutedLanes} / ${s.lanes}`} hint={`${num(s.reroutedShipments)} of ${num(s.shipments)} shipments`} />
            </div>

            {objective !== "cost" && s.costSavings < 0 && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
                Optimizing for {objective === "time" ? "delivery time" : "distance"} increases freight cost by {usd(-s.costSavings)} ({pct(-s.costSavingsPct)}). Faster/shorter paths use premium modes; compare against the cost objective before adopting.
              </p>
            )}
            {objective === "cost" && s.hoursReduction < 0 && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
                Cost-optimal routing lengthens average modelled transit by {hrs(-s.hoursReduction)} ({pct(-s.hoursReductionPct)}). Tick &quot;Exclude rail&quot; to see a plan that protects delivery times.
              </p>
            )}

            <Card title="Lane results" subtitle="Select a lane to see its original and optimized route on the diagram and map">
              <DataTable columns={columns} rows={result.lanes} rowKey={laneKey} selectedKey={selected} onRowClick={(l) => setSelected(laneKey(l))} />
            </Card>

            {lane && (
              <div className="grid gap-5 xl:grid-cols-2">
                <Card title={`Network graph: ${lane.warehouseCode} to ${lane.destinationName}`} subtitle="Faint lines: minimum spanning tree. Red dashed: original. Teal: optimized.">
                  <NetworkGraph nodes={nodes} mst={result.mst.edges.map((e) => ({ from: e.from, to: e.to }))} original={lane.current} optimized={lane.rerouted ? lane.optimized : undefined} />
                  <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                    <PathSummary title="Original" tone="text-red-700" p={lane.current} />
                    <PathSummary title="Optimized" tone="text-teal-700" p={lane.optimized} />
                  </dl>
                </Card>
                <Card title="Geographic view" subtitle="Grey: full network. Red dashed: original. Teal: optimized.">
                  <RouteMapLazy nodes={nodes} paths={mapPaths} height={440} />
                </Card>
              </div>
            )}

            <div className="grid gap-5 lg:grid-cols-2">
              <Card title="Algorithm cross-check" subtitle="Every lane is solved by all three algorithms; they must agree on the optimal objective value">
                <DataTable
                  columns={[
                    { key: "a", header: "Algorithm", render: (r) => ALG_LABEL[r.algorithm as Algorithm] },
                    { key: "s", header: "Lanes solved", align: "right", render: (r) => num(r.lanesSolved) },
                    { key: "e", header: "Nodes explored", align: "right", render: (r) => num(r.nodesExplored) },
                    { key: "r", header: "Relaxations", align: "right", render: (r) => num(r.relaxations) },
                    { key: "ok", header: "Agrees", render: (r) => <Badge tone={r.agreesWithSelected ? "good" : "high"}>{r.agreesWithSelected ? "yes" : "no"}</Badge> },
                  ]}
                  rows={result.algorithmComparison}
                  rowKey={(r) => r.algorithm}
                />
                <p className="mt-3 text-xs text-slate-500">Bellman-Ford &quot;nodes explored&quot; counts relaxation passes. A* explores fewer nodes than Dijkstra thanks to the great-circle heuristic.</p>
              </Card>
              <Card title="Minimum spanning tree analysis" subtitle={`Kruskal on the undirected network, weighted by ${objective}`}>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <Stat label="MST links" value={`${result.mst.edgeCount} of ${net.data?.stats.links ?? "-"}`} />
                  <Stat label="Connected" value={result.mst.spanning ? "Yes (single tree)" : `No (${result.mst.components} components)`} />
                  <Stat label={`MST total ${objective}`} value={num(result.mst.totalWeight, 0)} />
                  <Stat label={`Network total ${objective}`} value={num(result.mst.networkTotalWeight, 0)} />
                </dl>
                <p className="mt-3 text-sm text-slate-700">
                  {result.mst.underusedLinks.length} links are in neither the MST nor any current/optimized path.
                </p>
                {result.mst.underusedLinks.length > 0 && (
                  <p className="mt-1 max-h-24 overflow-auto text-xs text-slate-500">
                    {result.mst.underusedLinks.slice(0, 30).map((l) => `${l.label} (${l.mode})`).join(", ")}
                    {result.mst.underusedLinks.length > 30 ? " ..." : ""}
                  </p>
                )}
              </Card>
            </div>
            {result.skipped.length > 0 && (
              <p className="text-xs text-slate-500">{result.skipped.length} lane(s) skipped: {result.skipped.slice(0, 3).map((x) => x.reason).join("; ")}</p>
            )}
          </>
        )}
        <PathExplorer />
      </div>
    </>
  );
}

const laneKey = (l: LaneResult) => `${l.warehouseId}:${l.destinationId}:${l.current.edgeIds.join(",")}`;

function PathCell({ label, modes }: { label: string; modes: string[] }) {
  return (
    <div>
      <p className="text-xs text-slate-800">{label}</p>
      <p className="text-[11px] text-slate-500">{modes.join(" / ")}</p>
    </div>
  );
}

function PathSummary({ title, tone, p }: { title: string; tone: string; p: LaneResult["current"] }) {
  return (
    <div className="rounded-md border border-slate-200 p-3">
      <dt className={`text-xs font-semibold uppercase ${tone}`}>{title}</dt>
      <dd className="mt-1 text-xs text-slate-700">{p.label}</dd>
      <dd className="mt-1 text-xs text-slate-500">{num(p.distanceKm, 0)} km · {usd(p.costPerTonne)}/t · {hrs(p.hours)}</dd>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="font-medium text-slate-900">{value}</dd>
    </div>
  );
}

interface ShortestResponse {
  from: string;
  to: string;
  results: { algorithm: string; found: boolean; objectiveValue: number | null; path: string; modes: string[]; distanceKm: number; costPerTonne: number; hours: number; explored: number; relaxations: number }[];
}

function PathExplorer() {
  const net = useApi<NetworkPayload>("/api/routes");
  const [from, setFrom] = useState("W-ATL");
  const [to, setTo] = useState("T-SEA");
  const [objective, setObjective] = useState<Objective>("cost");
  const [url, setUrl] = useState<string | null>(null);
  const res = useApi<ShortestResponse>(url);
  const sources = net.data?.nodes.filter((n) => n.type === "warehouse" || n.type === "dc") ?? [];
  const targets = net.data?.nodes.filter((n) => n.type !== "warehouse") ?? [];

  return (
    <Card title="Path explorer" subtitle="Run all three algorithms on any origin/target pair and compare their search effort">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">From
          <select className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)}>{sources.map((n) => <option key={n.key} value={n.code}>{n.code}</option>)}</select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">To
          <select className={inputCls} value={to} onChange={(e) => setTo(e.target.value)}>{targets.map((n) => <option key={n.key} value={n.code}>{n.code}</option>)}</select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">Objective
          <select className={inputCls} value={objective} onChange={(e) => setObjective(e.target.value as Objective)}>{(Object.keys(OBJ_LABEL) as Objective[]).map((o) => <option key={o} value={o}>{o}</option>)}</select>
        </label>
        <Button onClick={() => setUrl(`/api/routes/shortest?from=${from}&to=${to}&objective=${objective}&t=${Date.now()}`)}>Find path</Button>
      </div>
      <div className="mt-4">
        {res.loading && <LoadingBlock />}
        {res.error && <ErrorBlock message={res.error} />}
        {res.data && (
          <DataTable
            columns={[
              { key: "a", header: "Algorithm", render: (r) => r.algorithm },
              { key: "p", header: "Path", render: (r) => (r.found ? <PathCell label={r.path} modes={r.modes} /> : <Badge tone="high">no path</Badge>) },
              { key: "v", header: objective, align: "right", render: (r) => num(r.objectiveValue, 1) },
              { key: "k", header: "km", align: "right", render: (r) => num(r.distanceKm, 0) },
              { key: "c", header: "$/t", align: "right", render: (r) => num(r.costPerTonne, 0) },
              { key: "h", header: "hours", align: "right", render: (r) => num(r.hours, 1) },
              { key: "e", header: "explored", align: "right", render: (r) => num(r.explored) },
            ]}
            rows={res.data.results}
            rowKey={(r) => r.algorithm}
          />
        )}
      </div>
    </Card>
  );
}
