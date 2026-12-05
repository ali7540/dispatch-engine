// A copilot tool: read-only, Zod-validated arguments, runs only on the read-only pool (ai-safety.md).
import type { Pool } from 'pg';
import { z } from 'zod';
import type { ToolSpec } from '../../../clients/llm/types.ts';

export interface ToolContext {
  /** The dispatch_copilot_ro pool: SELECT on copilot_* views only. */
  db: Pool;
  now: Date;
}

export interface CopilotTool<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  args: S;
  run(ctx: ToolContext, args: z.infer<S>): Promise<unknown>;
}

export const tool = <S extends z.ZodType>(t: CopilotTool<S>): CopilotTool<S> => t;

export const toolSpec = (t: CopilotTool): ToolSpec => {
  const { $schema: _ignored, ...parameters } = z.toJSONSchema(t.args) as Record<string, unknown>;
  return { name: t.name, description: t.description, parameters };
};

export const MAX_ROWS = 50; // ai-safety.md
const IST_OFFSET_MS = 5.5 * 3600_000;
/** Times are given in IST (the city's clock, what ops users read), e.g. 2026-12-01T19:40:00+05:30. */
export const iso = (d: Date | null | undefined) =>
  d ? new Date(d.getTime() + IST_OFFSET_MS).toISOString().replace('Z', '+05:30') : null;
export const minutesBetween = (a: Date | null, b: Date | null) =>
  a && b ? Math.round((b.getTime() - a.getTime()) / 60_000) : null;
export const secondsBetween = (a: Date | null, b: Date | null) =>
  a && b ? Math.round((b.getTime() - a.getTime()) / 1000) : null;
/** Start of the IST calendar day containing `d` (the city's "today"). */
export const istDayStart = (d: Date) =>
  new Date(Math.floor((d.getTime() + IST_OFFSET_MS) / 86_400_000) * 86_400_000 - IST_OFFSET_MS);
