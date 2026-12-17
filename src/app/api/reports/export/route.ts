import { z } from "zod";
import { handle, json } from "@/lib/api";
import { loadContext } from "@/lib/data";
import { parseFilters } from "@/lib/filters";
import { REPORT_SECTIONS, buildReport, reportToCsv, reportToPdf } from "@/lib/reports";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const q = z.object({
  format: z.enum(["csv", "pdf", "json"]).default("csv"),
  section: z.enum(REPORT_SECTIONS).default("all"),
});

/** GET /api/reports/export?format=csv|pdf|json&section=all|performance|cost|bottlenecks|optimization|recommendations + filters */
export const GET = handle("/api/reports/export", async (req) => {
  const url = new URL(req.url);
  const { format, section } = q.parse({
    format: url.searchParams.get("format") ?? undefined,
    section: url.searchParams.get("section") ?? undefined,
  });
  const report = buildReport(await loadContext(parseFilters(url)));
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "json") return json(report);
  if (format === "csv") {
    return new Response(reportToCsv(report, section), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="supply-chain-${section}-${stamp}.csv"`,
      },
    });
  }
  return new Response(new Uint8Array(reportToPdf(report, section)), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="supply-chain-${section}-${stamp}.pdf"`,
    },
  });
});
