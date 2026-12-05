// Conversation storage (main app pool; the copilot role cannot see these tables).
import { many, one, type Queryable } from '../../db/pool.ts';
import { uuidv7 } from '../../lib/ids.ts';

export async function conversationOwner(db: Queryable, id: string): Promise<string | null> {
  return (
    (await one<{ user_id: string }>(db, `SELECT user_id FROM copilot_conversations WHERE id = $1`, [id]))?.user_id ??
    null
  );
}

export async function createConversation(db: Queryable, userId: string, at: Date): Promise<string> {
  const id = uuidv7(at.getTime());
  await db.query(`INSERT INTO copilot_conversations (id, user_id, created_at) VALUES ($1, $2, $3)`, [id, userId, at]);
  return id;
}

export interface StoredMessage {
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: unknown[];
  suggestedActions?: unknown[];
  promptVersion?: string;
  model?: string;
  outcome?: string;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
}

export async function addMessage(db: Queryable, conversationId: string, m: StoredMessage, at: Date): Promise<void> {
  await db.query(
    `INSERT INTO copilot_messages (id, conversation_id, role, content, tool_calls, suggested_actions, prompt_version, model,
       outcome, input_tokens, output_tokens, latency_ms, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      uuidv7(at.getTime()),
      conversationId,
      m.role,
      m.content,
      JSON.stringify(m.toolCalls ?? []),
      JSON.stringify(m.suggestedActions ?? []),
      m.promptVersion ?? null,
      m.model ?? null,
      m.outcome ?? null,
      m.inputTokens ?? 0,
      m.outputTokens ?? 0,
      m.latencyMs ?? 0,
      at,
    ],
  );
}

export async function messages(db: Queryable, conversationId: string, limit = 50) {
  return many<{
    role: 'user' | 'assistant';
    content: string;
    tool_calls: unknown[];
    suggested_actions: unknown[];
    created_at: Date;
  }>(
    db,
    `SELECT role, content, tool_calls, suggested_actions, created_at FROM copilot_messages
      WHERE conversation_id = $1 ORDER BY created_at, id LIMIT $2`,
    [conversationId, limit],
  );
}
