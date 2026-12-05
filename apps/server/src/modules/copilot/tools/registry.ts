// The whitelist (LLM_COPILOT §2). Anything not listed here is refused, never executed.
import { getDispatchDecision } from './dispatch.ts';
import { getOrder, listLateOrders, listOffersForOrder } from './orders.ts';
import type { CopilotTool } from './types.ts';
import { getDemandForecast, getKpis, getRiderSummary, getZoneStats } from './zones.ts';

export const TOOLS: readonly CopilotTool[] = [
  getOrder,
  getDispatchDecision,
  listOffersForOrder,
  listLateOrders,
  getZoneStats,
  getRiderSummary,
  getDemandForecast,
  getKpis,
] as CopilotTool[];

export const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));
