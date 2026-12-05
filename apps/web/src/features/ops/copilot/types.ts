// Response shape of the copilot endpoints (API §8).
export interface SuggestedAction {
  type: 'RETRY_DISPATCH' | 'REASSIGN' | 'OPEN_ORDER';
  orderId: string;
  label: string;
}

export interface CopilotAnswer {
  conversationId: string;
  answer: string;
  citations: { toolCallId: string; tool: string; args: unknown; rows?: number }[];
  suggestedActions: SuggestedAction[];
  usage: { inputTokens: number; outputTokens: number };
  latencyMs: number;
}
