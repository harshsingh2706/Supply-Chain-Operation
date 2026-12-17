import { describe, expect, it } from "vitest";
import { parseCsv, parseCsvTable, toCsv } from "@/lib/csv";
import { SAMPLE_UPLOAD_CSV, validateShipmentTable } from "@/lib/shipmentUpload";
import { syntheticContext } from "./helpers";

describe("CSV parser", () => {
  it("handles quotes, escaped quotes, CRLF, embedded newlines and BOM", () => {
    const rows = parseCsv('\uFEFFa,b,c\r\n1,"x,y","he said ""hi"""\r\n"multi\nline",2,3\r\n');
    expect(rows).toEqual([["a", "b", "c"], ["1", "x,y", 'he said "hi"'], ["multi\nline", "2", "3"]]);
  });
  it("skips blank lines and fails on unterminated quotes", () => {
    expect(parseCsv("a,b\n\n1,2\n")).toHaveLength(2);
    expect(() => parseCsv('a,b\n"oops,1')).toThrow(/unterminated/);
    expect(parseCsv("")).toEqual([]);
  });
  it("normalises headers", () => {
    const t = parseCsvTable("Shipment Ref, Weight-KG\nA,10\n");
    expect(t.headers).toEqual(["shipment_ref", "weight_kg"]);
    expect(t.records[0]).toEqual({ shipment_ref: "A", weight_kg: "10" });
  });
  it("round-trips and neutralises formula injection", () => {
    const out = toCsv(["a", "b"], [["=cmd()", 'x"y'], [-5, null]]);
    expect(out).toContain("'=cmd()");
    expect(out).toContain('"x""y"');
    expect(out).toContain("-5,");
  });
});

describe("shipment upload validation", () => {
  const { ds, graph } = syntheticContext();
  const lookups = (existing: string[] = []) => ({
    graph,
    warehouses: new Map(ds.warehouses.map((w) => [w.code, w.id])),
    dcs: new Map(ds.dcs.map((d) => [d.code, d.id])),
    destinations: new Map(ds.destinations.map((d) => [d.code, d.id])),
    existingRefs: new Set(existing),
  });
  const asOf = new Date("2025-07-01T00:00:00Z");
  const header = "shipment_ref,warehouse_code,dc_code,destination_code,ordered_at,weight_kg,delivered_at,status,processing_hours,total_cost\n";
  const run = (body: string, existing: string[] = []) => validateShipmentTable(parseCsvTable(header + body), lookups(existing), asOf);

  it("accepts the bundled sample file", () => {
    const v = validateShipmentTable(parseCsvTable(SAMPLE_UPLOAD_CSV), lookups(), asOf);
    expect(v.errors).toEqual([]);
    expect(v.valid).toHaveLength(3);
  });

  it("derives path, cost, promise date and status from the network", () => {
    const v = run("A1,W-ATL,DC-MEM,T-HOU,2025-06-02T09:00:00Z,2400,2025-06-04T07:00:00Z,delivered,8,\n");
    expect(v.errors).toEqual([]);
    const s = v.valid[0];
    expect(s.routeIds).toHaveLength(2);
    expect(s.status).toBe("delivered");
    expect(s.cost!.total).toBeGreaterThan(0);
    expect(s.promisedAt.getTime()).toBeGreaterThan(s.orderedAt.getTime());
    expect(s.transitHours).toBeGreaterThan(0);
  });

  it("uses a supplied total_cost and splits it into components", () => {
    const v = run("A1,W-ATL,,T-MIA,2025-06-02,1000,,,5,1234.56\n");
    expect(v.valid[0].cost!.total).toBe(1234.56);
    const c = v.valid[0].cost!;
    expect(c.fuel + c.labor + c.toll + c.handling).toBeCloseTo(1234.56, 2);
  });

  it("reports row-level errors for every kind of invalid input", () => {
    const v = run(
      [
        ",W-ATL,,T-HOU,2025-06-02,100,,,,",
        "B,W-NOPE,,T-HOU,2025-06-02,100,,,,",
        "C,W-ATL,DC-NOPE,T-HOU,2025-06-02,100,,,,",
        "D,W-ATL,,T-NOPE,2025-06-02,100,,,,",
        "E,W-ATL,,T-HOU,not-a-date,100,,,,",
        "F,W-ATL,,T-HOU,2025-06-02,-5,,,,",
        "G,W-ATL,,T-HOU,2025-06-02,99999999,,,,",
        "H,W-ATL,,T-HOU,2025-06-02,100,2025-06-01,delivered,,",
        "I,W-ATL,,T-HOU,2025-06-02,100,,bogus,,",
        "J,W-ATL,,T-HOU,2025-06-02,100,,delivered,,",
        "K,W-ATL,,T-HOU,2025-06-02,100,,,-3,",
        "EXISTING,W-ATL,,T-HOU,2025-06-02,100,,,,",
        "OK,W-ATL,,T-HOU,2025-06-02,100,,,,",
        "OK,W-ATL,,T-HOU,2025-06-02,100,,,,",
      ].join("\n") + "\n",
      ["EXISTING"],
    );
    const fields = v.errors.map((e) => `${e.row}:${e.field}`);
    expect(fields).toEqual(expect.arrayContaining([
      "1:shipment_ref", "2:warehouse_code", "3:dc_code", "4:destination_code", "5:ordered_at", "6:weight_kg", "7:weight_kg",
      "8:delivered_at", "9:status", "10:delivered_at", "11:processing_hours", "12:shipment_ref", "14:shipment_ref",
    ]));
    expect(v.valid.map((s) => s.shipmentRef)).toEqual(["OK"]);
  });

  it("rejects files with missing required columns, no rows, or unknown columns (warning)", () => {
    expect(validateShipmentTable(parseCsvTable("shipment_ref,weight_kg\nA,1\n"), lookups()).errors[0].message).toMatch(/Missing required/);
    expect(validateShipmentTable(parseCsvTable(header), lookups()).errors[0].message).toMatch(/no data rows/);
    const w = validateShipmentTable(parseCsvTable(header.trim() + ",extra_col\nA,W-ATL,,T-HOU,2025-06-02,100,,,,,x\n"), lookups(), asOf);
    expect(w.warnings.join()).toMatch(/extra_col/);
    expect(w.valid).toHaveLength(1);
  });

  it("rejects routes that cannot be connected in the network", () => {
    // Remove every edge out of the warehouse: no route possible.
    const g = graph.subgraph((e) => e.from !== "W:1");
    const v = validateShipmentTable(parseCsvTable(header + "A,W-ATL,,T-HOU,2025-06-02,100,,,,\n"), { ...lookups(), graph: g }, asOf);
    expect(v.errors[0].message).toMatch(/No connected route/);
  });
});
