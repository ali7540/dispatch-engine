// Ops copilot side panel (T34, LLM_COPILOT §5): a read-only assistant that answers from tool results only.
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button, Drawer } from '../../../components/index.ts';
import { api, ApiError } from '../../../lib/api-client.ts';
import { AnswerView } from './AnswerView.tsx';
import type { CopilotAnswer } from './types.ts';

type Turn = { question: string; answer: CopilotAnswer };

export function copilotErrorMessage(e: unknown): string {
  if (e instanceof ApiError && e.code === 'DEPENDENCY_UNAVAILABLE')
    return 'The copilot is unavailable right now (it may not be configured with an API key yet).';
  if (e instanceof ApiError) return e.message;
  return 'Something went wrong';
}

export function CopilotPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const conversationId = turns.at(-1)?.answer.conversationId;
  const ask = useMutation({
    mutationFn: (message: string) =>
      api.post<CopilotAnswer>('/ops/copilot/chat', { message, ...(conversationId ? { conversationId } : {}) }),
    onSuccess: (answer, message) => {
      setTurns((t) => [...t, { question: message, answer }]);
      setQuestion('');
    },
  });

  return (
    <Drawer open={open} title="Ops copilot" onClose={onClose}>
      <div className="grid gap-4">
        <p className="text-xs text-muted">
          Read-only: answers come only from dispatch data; suggested actions open a confirmation first.
        </p>
        <ol className="grid gap-4" aria-label="Conversation">
          {turns.map((t, i) => (
            <li key={i} className="grid gap-2">
              <p className="justify-self-end rounded-lg bg-brand-50 px-3 py-2 text-sm">{t.question}</p>
              <div className="rounded-lg border border-line p-3">
                <AnswerView answer={t.answer} />
              </div>
            </li>
          ))}
        </ol>
        {ask.isError && (
          <p role="alert" className="text-sm text-red-700">
            {copilotErrorMessage(ask.error)}
          </p>
        )}
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (question.trim()) ask.mutate(question.trim());
          }}
        >
          <label className="grid gap-1 text-sm">
            <span>Ask about orders, riders, zones, decisions or KPIs</span>
            <textarea
              value={question}
              maxLength={1000}
              onChange={(e) => setQuestion(e.target.value)}
              className="min-h-20 rounded-lg border border-line px-3 py-2"
              placeholder="Why was order … given to this rider?"
            />
          </label>
          <Button type="submit" busy={ask.isPending} disabled={!question.trim()}>
            Ask
          </Button>
        </form>
      </div>
    </Drawer>
  );
}
