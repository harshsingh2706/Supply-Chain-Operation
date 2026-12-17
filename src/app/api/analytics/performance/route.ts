import { handle, json } from "@/lib/api";
import { buildPerformance } from "@/lib/analytics";
import { loadContext } from "@/lib/data";
import { parseFilters } from "@/lib/filters";

export const dynamic = "force-dynamic";

export const GET = handle("/api/analytics/performance", async (req) => json(buildPerformance(await loadContext(parseFilters(req.url)))));
