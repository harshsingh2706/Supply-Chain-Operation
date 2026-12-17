import type { buildCostAnalytics, buildPerformance, buildSummary } from "./analytics";
import type { buildReport } from "./reports";

export type Summary = ReturnType<typeof buildSummary>;
export type Performance = ReturnType<typeof buildPerformance>;
export type CostAnalytics = ReturnType<typeof buildCostAnalytics>;
export type ReportData = ReturnType<typeof buildReport>;
export type { BottleneckReport, Bottleneck } from "./bottlenecks";
export type { LaneResult, OptimizationResult, PathDetail } from "./optimizer";

export interface NetworkPayload {
  nodes: { key: string; type: "warehouse" | "dc" | "destination"; code: string; name: string; lat: number; lon: number }[];
  routes: {
    id: number;
    mode: string;
    from: { key: string; code: string; type: string; lat: number; lon: number };
    to: { key: string; code: string; type: string; lat: number; lon: number };
    distanceKm: number;
    costPerTonne: number;
    transitHours: number;
  }[];
  stats: { nodes: number; links: number; connectedComponents: number; connected: boolean };
}
