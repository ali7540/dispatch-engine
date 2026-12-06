// Copilot turn (LLM_COPILOT §4): limits → LLM with whitelisted read-only tools (≤ 4 calls, ≤ 30 s) →
// PII redaction → action parsing → groundedness (one corrective retry) → persistence + metrics.
import { readFileSync } from 'node:fs';
import type { AppDeps } from '../../deps.ts';
import { LlmUnavailableError, type ChatMessage, type ToolCall } from '../../clients/llm/types.ts';
import { AppError, notFound } from '../../lib/errors.ts';
import { enforceLimit } from '../../lib/rate-limit.ts';
import { keys } from '../../redis/keys.ts';
import {
  checkGrounding,
  cleanInput,
  orderIdsIn,
  parseActions,
  redactPii,
  wrapToolResult,
  type SuggestedAction,
} from './guard.ts';
import * as repo from './repo.ts';
import { TOOL_BY_NAME, TOOLS } from './tools/registry.ts';
import { iso, toolSpec } from './tools/types.ts';

export const PROMPT_VERSION = 'system.v1';
const SYSTEM_PROMPT = readFileSync(new URL('./prompts/system.v1.md', import.meta.url), 'utf8');
export const MAX_TOOL_CALLS = 4;
const MAX_OUTPUT_TOKENS = 800;
const HISTORY_MESSAGES = 6;
export const COULD_NOT_VERIFY = "I couldn't verify that from the data I can access, so I won't guess.";

export interface Citation {
  toolCallId: string;
  tool: string;
  args: unknown;
  rows?: number;
}

export interface CopilotAnswer {
  conversationId: string;
  answer: string;
  citations: Citation[];
  suggestedActions: SuggestedAction[];
  usage: { inputTokens: number; outputTokens: number };
  latencyMs: number;
}

const unavailable = () => new AppError('DEPENDENCY_UNAVAILABLE', 'Copilot unavailable');
const rowsOf = (v: unknown): number | undefined => {
  if (!v || typeof v !== 'object') return undefined;
  const arr = Object.values(v).find(Array.isArray);
  return Array.isArray(arr) ? arr.length : 1;
};

export function createCopilotService(deps: AppDeps) {
  const { db, redis, clock, metrics } = deps;
  // Settings are read per call (not captured), so a config change applies to the next question.
  const cfg = () => deps.settings;
  const log = deps.logger.child({ module: 'copilot' });

  async function enforceBudgets(userId: string): Promise<void> {
    const day = clock.now().toISOString().slice(0, 10);
    try {
      await enforceLimit(
        redis,
        clock,
        { bucket: 'copilot-min', limit: cfg().copilotUserPerMin, windowSec: 60 },
        userId,
      );
    } catch (err) {
      // Only the limiter's own verdict becomes a budget error; a Redis failure must stay a 500 (E021).
      if (!(err instanceof AppError) || err.code !== 'RATE_LIMITED') throw err;
      throw new AppError('COPILOT_BUDGET_EXCEEDED', `Copilot limit: ${cfg().copilotUserPerMin} questions per minute`);
    }
    const n = await redis.incr(keys.copilotUserDay(userId, day));
    if (n === 1) await redis.expire(keys.copilotUserDay(userId, day), 2 * 86_400);
    if (n > cfg().copilotUserDailyRequests)
      throw new AppError(
        'COPILOT_BUDGET_EXCEEDED',
        `Copilot limit: ${cfg().copilotUserDailyRequests} questions per day`,
      );
    const used = Number((await redis.get(keys.copilotTokens(day))) ?? 0);
    if (used >= cfg().llmDailyTokenBudget)
      throw new AppError('COPILOT_BUDGET_EXCEEDED', 'The copilot has used its token budget for today');
  }

  async function spendTokens(tokens: number): Promise<void> {
    const key = keys.copilotTokens(clock.now().toISOString().slice(0, 10));
    await redis.incrby(key, tokens);
    await redis.expire(key, 2 * 86_400);
  }

  /** Runs one tool call; errors become a tool result the model can read (never executed when invalid). */
  async function runTool(
    call: ToolCall,
    allowed: Set<string>,
    now: Date,
  ): Promise<{ text: string; citation: Citation }> {
    const tool = TOOL_BY_NAME.get(call.name);
    let args: unknown = null;
    let result: unknown;
    if (!tool || !allowed.has(call.name)) result = { error: `Unknown or unavailable tool "${call.name}"` };
    else {
      try {
        args = JSON.parse(call.arguments || '{}');
      } catch {
        args = null;
      }
      const parsed = tool.args.safeParse(args);
      if (!parsed.success)
        result = { error: `Invalid arguments: ${parsed.error.issues.map((i) => i.message).join('; ')}` };
      else {
        try {
          result = await tool.run({ db: deps.copilotDb!, now }, parsed.data);
        } catch (err) {
          log.warn({ err, tool: call.name }, 'copilot tool failed');
          result = { error: 'The data could not be loaded' };
        }
      }
    }
    const rows = rowsOf(result);
    return {
      text: wrapToolResult(call.name, call.id, result),
      citation: { toolCallId: call.id, tool: call.name, args, ...(rows !== undefined ? { rows } : {}) },
    };
  }

  async function turn(
    userId: string,
    input: { conversationId?: string | undefined; message: string },
    allowedTools: Set<string>,
  ): Promise<CopilotAnswer> {
    if (!cfg().copilotEnabled || !deps.llm || !deps.copilotDb) {
      metrics.copilotRequests.inc({ outcome: 'unavailable' });
      throw unavailable();
    }
    try {
      await enforceBudgets(userId);
    } catch (err) {
      metrics.copilotRequests.inc({ outcome: 'budget' });
      throw err;
    }
    const question = cleanInput(input.message);
    if (!question) throw new AppError('VALIDATION_ERROR', 'Ask a question');
    const now = clock.now();
    const started = Date.now();
    let conversationId = input.conversationId;
    if (conversationId) {
      if ((await repo.conversationOwner(db, conversationId)) !== userId) throw notFound('Conversation');
    } else conversationId = await repo.createConversation(db, userId, now);
    const history = (await repo.messages(db, conversationId)).slice(-HISTORY_MESSAGES);

    const messages: ChatMessage[] = [
      { role: 'system', content: `${SYSTEM_PROMPT}\nCurrent time: ${iso(now)}.` },
      ...history.map((h) => ({ role: h.role, content: h.content }) as ChatMessage),
      { role: 'user', content: question },
    ];
    const specs = TOOLS.filter((t) => allowedTools.has(t.name)).map(toolSpec);
    const toolTexts: string[] = [];
    const citations: Citation[] = [];
    const usage = { inputTokens: 0, outputTokens: 0 };
    const abort = AbortSignal.timeout(cfg().llmTimeoutMs);
    let toolCallsUsed = 0;

    const ask = async (): Promise<string> => {
      for (;;) {
        const res = await deps.llm!.chat({ messages, tools: specs, maxTokens: MAX_OUTPUT_TOKENS, signal: abort });
        usage.inputTokens += res.usage.inputTokens;
        usage.outputTokens += res.usage.outputTokens;
        if (res.toolCalls.length === 0) return res.content ?? '';
        messages.push({ role: 'assistant', content: res.content, toolCalls: res.toolCalls });
        for (const call of res.toolCalls) {
          let text: string;
          if (toolCallsUsed >= MAX_TOOL_CALLS)
            text = wrapToolResult(call.name, call.id, {
              error: `Tool call limit (${MAX_TOOL_CALLS}) reached; answer now`,
            });
          else {
            toolCallsUsed += 1;
            const r = await runTool(call, allowedTools, now);
            text = r.text;
            toolTexts.push(text);
            citations.push(r.citation);
          }
          messages.push({ role: 'tool', toolCallId: call.id, content: text });
        }
        if (toolCallsUsed >= MAX_TOOL_CALLS + 2) return ''; // the model ignores the limit: stop
      }
    };

    let outcome = 'ok';
    let answer: string;
    let actions: SuggestedAction[] = [];
    try {
      const first = await ask();
      let { text, actions: parsed } = parseActions(redactPii(first).text, orderIdsIn(toolTexts));
      let grounding = checkGrounding(text, toolTexts, question);
      if (!grounding.ok) {
        metrics.copilotGroundingFailures.inc();
        messages.push({ role: 'assistant', content: first });
        messages.push({
          role: 'user',
          content: `Your answer contained values that are not in the tool results: ${grounding.missing.join(', ')}. Answer again using only values from the tool results, or say you don't know.`,
        });
        const second = await ask();
        ({ text, actions: parsed } = parseActions(redactPii(second).text, orderIdsIn(toolTexts)));
        grounding = checkGrounding(text, toolTexts, question);
      }
      if (grounding.ok) {
        answer = text;
        actions = parsed;
      } else {
        metrics.copilotGroundingFailures.inc();
        outcome = 'ungrounded';
        answer = COULD_NOT_VERIFY;
      }
    } catch (err) {
      metrics.copilotRequests.inc({ outcome: 'unavailable' });
      if (err instanceof LlmUnavailableError || (err as Error).name === 'TimeoutError') throw unavailable();
      throw err;
    }

    const latencyMs = Date.now() - started;
    await spendTokens(usage.inputTokens + usage.outputTokens);
    await repo.addMessage(db, conversationId, { role: 'user', content: question }, now);
    await repo.addMessage(
      db,
      conversationId,
      {
        role: 'assistant',
        content: answer,
        toolCalls: citations,
        suggestedActions: actions,
        promptVersion: PROMPT_VERSION,
        model: deps.llm.model,
        outcome,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        latencyMs,
      },
      new Date(now.getTime() + 1),
    );
    metrics.copilotRequests.inc({ outcome });
    metrics.copilotLatency.observe(latencyMs / 1000);
    return { conversationId, answer, citations, suggestedActions: actions, usage, latencyMs };
  }

  return {
    chat: (userId: string, input: { conversationId?: string | undefined; message: string }) =>
      turn(userId, input, new Set(TOOLS.map((t) => t.name))),

    /** "Explain assignment" button: one fixed question, only the decision tool (API §8). */
    explainAssignment: (userId: string, orderId: string) =>
      turn(
        userId,
        {
          message: `Explain why order ${orderId} was assigned to its rider, comparing with the next candidates. Use get_dispatch_decision.`,
        },
        new Set(['get_dispatch_decision']),
      ),

    async conversation(userId: string, id: string) {
      if ((await repo.conversationOwner(db, id)) !== userId) throw notFound('Conversation');
      return {
        conversationId: id,
        messages: (await repo.messages(db, id)).map((m) => ({
          role: m.role,
          content: m.content,
          citations: m.tool_calls,
          suggestedActions: m.suggested_actions,
          at: m.created_at.toISOString(),
        })),
      };
    },
  };
}
