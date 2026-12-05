// Copilot guardrails (LLM_COPILOT §4, ai-safety.md), all pure so they are unit-tested exhaustively:
//   input cleaning · <data> wrapping with escaping · groundedness · suggested-action parsing · PII redaction.
import { z } from 'zod';

export const MAX_INPUT_CHARS = 1000;
const MAX_TEXT_FIELD = 200;

// Control characters except tab/newline; bidi overrides that can hide text from a human reviewer.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/g;

export function cleanInput(message: string): string {
  return message.replace(CONTROL, '').trim().slice(0, MAX_INPUT_CHARS);
}

/** Deep copy with every string truncated, control characters removed and `<`, `>` escaped. */
export function sanitizeData(value: unknown): unknown {
  if (typeof value === 'string')
    return value.replace(CONTROL, '').slice(0, MAX_TEXT_FIELD).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
  if (Array.isArray(value)) return value.map(sanitizeData);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sanitizeData(v)]));
  return value;
}

/**
 * Tool output as the model sees it. Text inside <data> is untrusted (restaurant names, order notes); because
 * `<` and `>` are escaped inside, the data can never close the tag or open a fake one.
 */
export function wrapToolResult(tool: string, callId: string, value: unknown): string {
  return `<data tool="${tool}" call="${callId}">${JSON.stringify(sanitizeData(value))}</data>`;
}

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;

/** "1,240" → "1240", "05" → "5", "9.50" → "9.5". */
const normalize = (n: string) => String(Number(n.replaceAll(',', '')));
const digitCount = (n: string) => n.replace(/\D/g, '').length;

function numbersIn(text: string): Set<string> {
  return new Set((text.replace(UUID, ' ').match(NUMBER) ?? []).map(normalize));
}

export interface GroundingResult {
  ok: boolean;
  /** Values in the answer that no tool result (or the question) contains. */
  missing: string[];
}

/**
 * Every UUID and every number with ≥ 2 digits in the answer must appear in this turn's tool results (or in the
 * user's own question). Everything else is treated as made up (LLM_COPILOT §4 step 5a).
 */
export function checkGrounding(answer: string, toolTexts: string[], question: string): GroundingResult {
  const source = [...toolTexts, question].join('\n');
  const uuids = new Set((source.match(UUID) ?? []).map((u) => u.toLowerCase()));
  const numbers = numbersIn(source);
  const missing: string[] = [];
  for (const u of answer.match(UUID) ?? []) if (!uuids.has(u.toLowerCase())) missing.push(u);
  for (const raw of answer.replace(UUID, ' ').match(NUMBER) ?? [])
    if (digitCount(raw) >= 2 && !numbers.has(normalize(raw))) missing.push(raw);
  return { ok: missing.length === 0, missing: [...new Set(missing)] };
}

export const SUGGESTED_ACTION_TYPES = ['RETRY_DISPATCH', 'REASSIGN', 'OPEN_ORDER'] as const;
const Action = z.strictObject({
  type: z.enum(SUGGESTED_ACTION_TYPES),
  orderId: z.uuid(),
  label: z.string().trim().min(1).max(60),
});
export type SuggestedAction = z.infer<typeof Action>;

const ACTION_BLOCK = /```json\s*([\s\S]*?)```\s*$/;

/**
 * Splits the answer into text and suggested actions. Actions come from a trailing ```json block, either an array or
 * {"suggestedActions": [...]}. Each must be valid and reference an order id seen in this turn's tool results;
 * anything else is dropped (never executed — the user runs actions through the normal audited endpoints).
 */
export function parseActions(answer: string, seenOrderIds: Set<string>): { text: string; actions: SuggestedAction[] } {
  const m = answer.match(ACTION_BLOCK);
  if (!m) return { text: answer.trim(), actions: [] };
  const text = answer.slice(0, m.index).trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(m[1]!);
  } catch {
    return { text, actions: [] };
  }
  const list = Array.isArray(parsed) ? parsed : (parsed as { suggestedActions?: unknown })?.suggestedActions;
  if (!Array.isArray(list)) return { text, actions: [] };
  const actions = list
    .map((a) => Action.safeParse(a))
    .flatMap((r) => (r.success && seenOrderIds.has(r.data.orderId.toLowerCase()) ? [r.data] : []))
    .slice(0, 3);
  return { text, actions };
}

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const PHONE = /(?:\+91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g;

/** Removes anything that looks like an email or an Indian phone number (LLM_COPILOT §4 step 5c). */
export function redactPii(text: string): { text: string; redacted: boolean } {
  const out = text.replace(EMAIL, '[redacted]').replace(PHONE, '[redacted]');
  return { text: out, redacted: out !== text };
}

/** Order ids that appear in tool results (lower-case). */
export function orderIdsIn(toolTexts: string[]): Set<string> {
  return new Set(toolTexts.flatMap((t) => (t.match(UUID) ?? []).map((u) => u.toLowerCase())));
}
