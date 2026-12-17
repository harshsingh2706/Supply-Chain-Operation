import { handle, json } from "@/lib/api";
import { buildCostAnalytics } from "@/lib/analytics";
import { loadContext } from "@/lib/data";
import { parseFilters } from "@/lib/filters";

export const dynamic = "force-dynamic";

export const GET = handle("/api/analytics/cost", async (req) => json(buildCostAnalytics(await loadContext(parseFilters(req.url)))));
