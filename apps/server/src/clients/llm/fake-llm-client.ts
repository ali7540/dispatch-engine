// Scripted LLM for tests (testing.md: LLM is always fake outside `make eval`). Each step either returns a fixed
// response or computes one from the conversation so far (e.g. to quote a tool result back).
import { LlmUnavailableError, type ChatMessage, type LlmClient, type LlmResponse, type ToolSpec } from './types.ts';

export type ScriptStep = Partial<LlmResponse> | ((messages: ChatMessage[]) => Partial<LlmResponse>) | 'fail';

export class FakeLlmClient implements LlmClient {
  readonly model = 'fake-model';
  requests: { messages: ChatMessage[]; tools: ToolSpec[] }[] = [];
  private steps: ScriptStep[] = [];

  /** Queue the responses for the next turn(s), in order. */
  script(...steps: ScriptStep[]): this {
    this.steps.push(...steps);
    return this;
  }

  async chat(req: { messages: ChatMessage[]; tools: ToolSpec[] }): Promise<LlmResponse> {
    this.requests.push({ messages: structuredClone(req.messages), tools: req.tools });
    const step = this.steps.shift() ?? { content: 'I can only help with dispatch questions.' };
    if (step === 'fail') throw new LlmUnavailableError('scripted failure');
    const r = typeof step === 'function' ? step(req.messages) : step;
    return {
      content: r.content ?? null,
      toolCalls: r.toolCalls ?? [],
      usage: r.usage ?? { inputTokens: 100, outputTokens: 50 },
    };
  }
}
