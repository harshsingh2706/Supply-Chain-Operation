import { handle, json } from "@/lib/api";
import { runBottlenecks } from "@/lib/analytics";
import { loadContext } from "@/lib/data";
import { parseFilters } from "@/lib/filters";

export const dynamic = "force-dynamic";

export const GET = handle("/api/analytics/bottlenecks", async (req) => json(runBottlenecks(await loadContext(parseFilters(req.url)))));
