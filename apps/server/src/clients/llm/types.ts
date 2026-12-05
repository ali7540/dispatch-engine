// Provider-agnostic chat-with-tools contract (LLM_COPILOT §1, ADR-0009). The copilot depends only on this.
export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON string from the model; validated with Zod before any tool runs. */
  arguments: string;
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the arguments (generated from the tool's Zod schema). */
  parameters: Record<string, unknown>;
}

export interface LlmResponse {
  content: string | null;
  toolCalls: ToolCall[];
  usage: { inputTokens: number; outputTokens: number };
}

export interface LlmClient {
  readonly model: string;
  chat(req: {
    messages: ChatMessage[];
    tools: ToolSpec[];
    maxTokens: number;
    signal: AbortSignal;
  }): Promise<LlmResponse>;
}

/** The provider failed (network, 5xx, timeout, bad key). The API answers 503 DEPENDENCY_UNAVAILABLE. */
export class LlmUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmUnavailableError';
  }
}
