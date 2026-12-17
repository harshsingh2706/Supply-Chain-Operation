"use client";

export interface GraphViewNode {
  key: string;
  code: string;
  type: "warehouse" | "dc" | "destination";
  lon: number;
}
export interface GraphViewPath {
  nodes: { key: string }[];
}

const COL_X = { warehouse: 90, dc: 400, destination: 710 } as const;
const W = 110;
const H = 20;
const ROW = 26;

/**
 * Layered diagram of the supply chain graph (warehouses | DCs | destinations).
 * Faint lines = minimum spanning tree links, red dashed = original path, teal = optimized path.
 */
export default function NetworkGraph({ nodes, mst, original, optimized }: {
  nodes: GraphViewNode[];
  mst: { from: string; to: string }[];
  original?: GraphViewPath;
  optimized?: GraphViewPath;
}) {
  const pos = new Map<string, { x: number; y: number }>();
  (["warehouse", "dc", "destination"] as const).forEach((type) => {
    const col = nodes.filter((n) => n.type === type).sort((a, b) => a.lon - b.lon);
    const total = Math.max(col.length, 1) * ROW;
    const maxRows = Math.max(...(["warehouse", "dc", "destination"] as const).map((t) => nodes.filter((n) => n.type === t).length), 1);
    const offset = ((maxRows * ROW) - total) / 2;
    col.forEach((n, i) => pos.set(n.key, { x: COL_X[type], y: 24 + offset + i * ROW + ROW / 2 }));
  });
  const height = Math.max(...(["warehouse", "dc", "destination"] as const).map((t) => nodes.filter((n) => n.type === t).length), 1) * ROW + 48;

  const curve = (a: string, b: string) => {
    const p = pos.get(a);
    const q = pos.get(b);
    if (!p || !q) return null;
    if (p.x === q.x) {
      const bulge = 70;
      return `M ${p.x + W / 2} ${p.y} C ${p.x + W / 2 + bulge} ${p.y}, ${q.x + W / 2 + bulge} ${q.y}, ${q.x + W / 2} ${q.y}`;
    }
    const [l, r] = p.x < q.x ? [p, q] : [q, p];
    const x1 = l.x + W / 2;
    const x2 = r.x - W / 2;
    const mid = (x1 + x2) / 2;
    return `M ${x1} ${l.y} C ${mid} ${l.y}, ${mid} ${r.y}, ${x2} ${r.y}`;
  };
  const pathD = (p?: GraphViewPath) =>
    p ? p.nodes.slice(0, -1).map((n, i) => curve(n.key, p.nodes[i + 1].key)).filter(Boolean) as string[] : [];
  const inPath = new Set([...(original?.nodes ?? []), ...(optimized?.nodes ?? [])].map((n) => n.key));
  const hasSel = inPath.size > 0;

  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 800 ${height}`} className="w-full min-w-[640px]" role="img" aria-label="Supply chain network graph">
        {(["warehouse", "dc", "destination"] as const).map((t) => (
          <text key={t} x={COL_X[t]} y={14} textAnchor="middle" className="fill-slate-500 text-[11px] font-medium uppercase">
            {t === "dc" ? "Distribution centers" : t === "warehouse" ? "Warehouses" : "Destinations"}
          </text>
        ))}
        {mst.map((e, i) => {
          const d = curve(e.from, e.to);
          return d ? <path key={`m${i}`} d={d} fill="none" stroke="#e2e8f0" strokeWidth={1} /> : null;
        })}
        {pathD(original).map((d, i) => <path key={`o${i}`} d={d} fill="none" stroke="#b91c1c" strokeWidth={2.5} strokeDasharray="6 5" />)}
        {pathD(optimized).map((d, i) => <path key={`p${i}`} d={d} fill="none" stroke="#0f766e" strokeWidth={3} />)}
        {nodes.map((n) => {
          const p = pos.get(n.key)!;
          const on = !hasSel || inPath.has(n.key);
          const fill = n.type === "warehouse" ? "#0f1d3a" : n.type === "dc" ? "#fef3c7" : "#f1f5f9";
          const txt = n.type === "warehouse" ? "#ffffff" : "#0f172a";
          return (
            <g key={n.key} opacity={on ? 1 : 0.35}>
              <rect x={p.x - W / 2} y={p.y - H / 2} width={W} height={H} rx={4} fill={fill} stroke={n.type === "dc" ? "#d97706" : "#94a3b8"} strokeWidth={1} />
              <text x={p.x} y={p.y + 4} textAnchor="middle" fill={txt} className="text-[11px] font-medium">{n.code}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
