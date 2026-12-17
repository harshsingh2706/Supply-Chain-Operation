import { handle, json } from "@/lib/api";
import { buildSummary } from "@/lib/analytics";
import { loadContext } from "@/lib/data";
import { parseFilters } from "@/lib/filters";

export const dynamic = "force-dynamic";

export const GET = handle("/api/dashboard/summary", async (req) => {
  const ctx = await loadContext(parseFilters(req.url));
  return json(buildSummary(ctx));
});
