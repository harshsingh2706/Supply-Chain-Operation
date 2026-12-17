// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilterProvider } from "@/components/filters";
import { DataTable, EmptyState, KpiCard } from "@/components/ui";
import { useApi } from "@/lib/useApi";

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/components/RouteMapLazy", () => ({ default: () => <div data-testid="route-map" /> }));

class RO { observe() {} unobserve() {} disconnect() {} }
(globalThis as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

const summary = {
  empty: false, filters: {}, dataPeriod: { from: "2025-01-01", to: "2025-06-30" },
  kpis: {
    totalShipments: 3000, activeShipments: 2952, deliveredShipments: 2923, lateDelivered: 178, inTransit: 29, overdueInTransit: 0, cancelled: 48,
    totalSpend: 2408026.35, lateSurcharges: 12911.29, costPerTonne: 352.23, avgDeliveryHours: 55.2, onTimePct: 93.9,
    avgWarehouseUtilizationPct: 54.5, peakWarehouseUtilizationPct: 97.1, bottleneckCount: 25, highSeverityBottlenecks: 13,
    estimatedSavings: 666305.43, estimatedSavingsPct: 27.8, hoursReductionPct: -43.2,
  },
  trends: [{ week: "2025-01-06", shipments: 100, onTimePct: 95, avgLeadHours: 52, spend: 80000 }],
  warehouses: [{ code: "W-ATL", avgProcessingHours: 7, avgLeadHours: 50, avgUtilizationPct: 56, peakUtilizationPct: 78 }],
  statusBreakdown: [],
  optimization: { summary: { costSavings: 666305.43, costSavingsPct: 27.8, reroutedLanes: 104 }, topLanes: [] },
  topBottlenecks: [{ id: "proc-W-CHI", severity: "high", entityCode: "W-CHI", metric: "Mean order-to-dispatch time", explanation: "W-CHI is slow." }],
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("UI primitives", () => {
  it("renders KPI cards, tables and empty states", () => {
    render(<><KpiCard label="On-time" value="93.9%" hint="hint" /><DataTable columns={[{ key: "a", header: "A", render: (r: { a: string }) => r.a }]} rows={[]} rowKey={(r) => r.a} emptyMessage="Nothing here" /><EmptyState title="No data" /></>);
    expect(screen.getByText("93.9%")).toBeTruthy();
    expect(screen.getByText("Nothing here")).toBeTruthy();
    expect(screen.getByTestId("empty-state").textContent).toContain("No data");
  });

  it("DataTable rows are clickable", () => {
    const onClick = vi.fn();
    render(<DataTable columns={[{ key: "a", header: "A", render: (r: { a: string }) => r.a }]} rows={[{ a: "row-1" }]} rowKey={(r) => r.a} onRowClick={onClick} />);
    fireEvent.click(screen.getByText("row-1"));
    expect(onClick).toHaveBeenCalledWith({ a: "row-1" });
  });
});

describe("useApi", () => {
  function Probe({ url }: { url: string }) {
    const { data, error, loading } = useApi<{ v: number }>(url);
    return <p>{loading ? "loading" : error ? `error:${error}` : `value:${data?.v}`}</p>;
  }
  it("moves from loading to data", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockImplementation(() => json({ v: 7 }));
    render(<Probe url="/api/x" />);
    expect(screen.getByText("loading")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("value:7")).toBeTruthy());
  });
  it("surfaces API error messages", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockImplementation(() => json({ error: "Validation failed" }, 400));
    render(<Probe url="/api/x" />);
    await waitFor(() => expect(screen.getByText("error:Validation failed")).toBeTruthy());
  });
});

describe("pages (integration with mocked API)", () => {
  function mockApi(routes: Record<string, unknown>) {
    (fetch as ReturnType<typeof vi.fn>).mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      const key = Object.keys(routes).find((k) => url.startsWith(k));
      return key ? json(routes[key]) : json({ error: "not mocked" }, 404);
    });
  }

  it("Overview shows KPIs computed by the API and bottlenecks", async () => {
    mockApi({
      "/api/dashboard/summary": summary,
      "/api/routes": { nodes: [], routes: [], stats: {} },
      "/api/warehouses": { warehouses: [{ id: 1, code: "W-ATL", city: "Atlanta" }] },
      "/api/destinations": { destinations: [] },
    });
    const { default: OverviewPage } = await import("@/app/page");
    render(<FilterProvider><OverviewPage /></FilterProvider>);
    await waitFor(() => expect(screen.getByText("3,000")).toBeTruthy());
    expect(screen.getByText("93.9%")).toBeTruthy();
    expect(screen.getByText("$666,305")).toBeTruthy();
    expect(screen.getByText("W-CHI")).toBeTruthy();
    expect(screen.getAllByTestId("kpi-card")).toHaveLength(8);
  });

  it("Overview shows an error state with retry, and the seed prompt for an empty database", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockImplementation((input: RequestInfo | URL) => (String(input).startsWith("/api/dashboard") ? json({ error: "Database down" }, 500) : json({ warehouses: [], destinations: [], nodes: [] })));
    const { default: OverviewPage } = await import("@/app/page");
    const view = render(<FilterProvider><OverviewPage /></FilterProvider>);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Database down"));
    view.unmount();

    mockApi({ "/api/dashboard/summary": { ...summary, empty: true }, "/api/routes": { nodes: [] }, "/api/warehouses": { warehouses: [] }, "/api/destinations": { destinations: [] } });
    render(<FilterProvider><OverviewPage /></FilterProvider>);
    await waitFor(() => expect(screen.getByText("Load synthetic sample dataset")).toBeTruthy());
  });

  it("Bottlenecks page filters findings by category", async () => {
    const mk = (id: string, category: string, severity: string) => ({ id, category, severity, entityType: "warehouse", entityCode: id, entityName: id, metric: "m", value: 1, baseline: 1, unit: "h", statistic: { name: "z", value: 4 }, explanation: `why ${id}`, recommendation: "do it" });
    mockApi({
      "/api/analytics/bottlenecks": {
        bottlenecks: [mk("AAA", "warehouse_processing", "high"), mk("BBB", "capacity", "medium")],
        utilization: [],
        summary: { total: 2, high: 1, medium: 1, low: 0, sampleSize: 10, methodology: ["m1"], byCategory: { warehouse_processing: 1, delivery_delay: 0, high_cost_route: 0, capacity: 1, inventory_shortage: 0, distribution_inefficiency: 0 } },
      },
      "/api/warehouses": { warehouses: [] },
      "/api/destinations": { destinations: [] },
    });
    const { default: Page } = await import("@/app/bottlenecks/page");
    render(<FilterProvider><Page /></FilterProvider>);
    await waitFor(() => expect(screen.getByText("why AAA")).toBeTruthy());
    expect(screen.getByText("why BBB")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Capacity utilization \(1\)/ }));
    expect(screen.queryByText("why AAA")).toBeNull();
    expect(screen.getByText("why BBB")).toBeTruthy();
  });

  it("Shipments page validates a CSV upload and shows row errors", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/shipments/upload")) {
        expect(init?.method).toBe("POST");
        return json({ totalRows: 2, validRows: 1, invalidRows: 1, imported: 0, message: "Upload rejected - no rows were imported", errors: [{ row: 2, field: "warehouse_code", message: 'Unknown warehouse "W-XXX"' }], errorCount: 1, warnings: [] }, 422);
      }
      if (url.startsWith("/api/shipments")) return json({ items: [], total: 1, page: 1, pageSize: 25, pages: 1 });
      return json({ warehouses: [], destinations: [] });
    });
    const { default: Page } = await import("@/app/shipments/page");
    render(<FilterProvider><Page /></FilterProvider>);
    const input = (await screen.findByLabelText("CSV file")) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "bad.csv", { type: "text/csv" })] } });
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));
    await waitFor(() => expect(screen.getByText(/Unknown warehouse "W-XXX"/)).toBeTruthy());
    expect(screen.getByText(/Row 2 \(warehouse_code\)/)).toBeTruthy();
  });
});
