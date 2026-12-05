// The ONLY file that imports the `openai` SDK (ai-safety.md). Works with any OpenAI-compatible Chat Completions
// API: Gemini (default), Groq, OpenRouter, Ollama, OpenAI — base URL, key and model come from settings.
import OpenAI from 'openai';
import { LlmUnavailableError, type ChatMessage, type LlmClient, type LlmResponse, type ToolSpec } from './types.ts';

export class OpenAiCompatibleLlmClient implements LlmClient {
  private readonly client: OpenAI;

  constructor(opts: { baseUrl: string; apiKey: string; readonly model: string; timeoutMs: number }) {
    this.model = opts.model;
    this.client = new OpenAI({ baseURL: opts.baseUrl, apiKey: opts.apiKey, timeout: opts.timeoutMs, maxRetries: 1 });
  }

  readonly model: string;

  async chat(req: {
    messages: ChatMessage[];
    tools: ToolSpec[];
    maxTokens: number;
    signal: AbortSignal;
  }): Promise<LlmResponse> {
    try {
      const res = await this.client.chat.completions.create(
        {
          model: this.model,
          max_tokens: req.maxTokens,
          temperature: 0.1,
          messages: req.messages.map((m) => {
            if (m.role === 'tool') return { role: 'tool' as const, tool_call_id: m.toolCallId, content: m.content };
            if (m.role === 'assistant')
              return {
                role: 'assistant' as const,
                content: m.content,
                ...(m.toolCalls?.length
                  ? {
                      tool_calls: m.toolCalls.map((c) => ({
                        id: c.id,
                        type: 'function' as const,
                        function: { name: c.name, arguments: c.arguments },
                      })),
                    }
                  : {}),
              };
            return { role: m.role, content: m.content };
          }),
          ...(req.tools.length
            ? {
                tools: req.tools.map((t) => ({
                  type: 'function' as const,
                  function: { name: t.name, description: t.description, parameters: t.parameters },
                })),
              }
            : {}),
        },
        { signal: req.signal },
      );
      const choice = res.choices[0]?.message;
      return {
        content: choice?.content ?? null,
        toolCalls: (choice?.tool_calls ?? []).flatMap((c) =>
          c.type === 'function' ? [{ id: c.id, name: c.function.name, arguments: c.function.arguments }] : [],
        ),
        usage: { inputTokens: res.usage?.prompt_tokens ?? 0, outputTokens: res.usage?.completion_tokens ?? 0 },
      };
    } catch (err) {
      // Never include the key or request body in the error (ai-safety.md: never log the API key).
      throw new LlmUnavailableError(`LLM call failed: ${(err as Error).name}`);
    }
  }
}
