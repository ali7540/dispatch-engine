// One copilot answer: sanitized markdown, the sources it used, and suggested actions. Actions that change
// something (retry, reassign) ALWAYS open a confirm dialog that calls the normal audited endpoint; nothing runs
// on a single click (T34 AC4). The copilot itself never executes actions.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { Button } from '../../../components/index.ts';
import { SafeMarkdown } from '../../../components/SafeMarkdown.tsx';
import { api, ApiError } from '../../../lib/api-client.ts';
import { ReasonDialog } from '../ReasonDialog.tsx';
import type { CopilotAnswer, SuggestedAction } from './types.ts';

const ENDPOINT = { RETRY_DISPATCH: 'retry-dispatch', REASSIGN: 'reassign' } as const;

export function AnswerView({ answer }: { answer: CopilotAnswer }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [pending, setPending] = useState<SuggestedAction | null>(null);
  const run = useMutation({
    mutationFn: ({ action, reason }: { action: SuggestedAction; reason: string }) =>
      api.post(`/ops/orders/${action.orderId}/${ENDPOINT[action.type as keyof typeof ENDPOINT]}`, { reason }),
    onSuccess: () => {
      setPending(null);
      void qc.invalidateQueries({ queryKey: ['ops'] });
    },
  });

  return (
    <div className="grid gap-2">
      <SafeMarkdown text={answer.answer} />
      {answer.citations.length > 0 && (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer">Sources ({answer.citations.length})</summary>
          <ul className="mt-1 grid gap-1">
            {answer.citations.map((c) => (
              <li key={c.toolCallId} className="font-mono">
                {c.tool}({JSON.stringify(c.args)})
                {c.rows !== undefined ? ` → ${c.rows} row${c.rows === 1 ? '' : 's'}` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
      {answer.suggestedActions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {answer.suggestedActions.map((a) => (
            <Button
              key={`${a.type}-${a.orderId}`}
              variant="secondary"
              onClick={() => (a.type === 'OPEN_ORDER' ? navigate(`/ops/orders/${a.orderId}`) : setPending(a))}
            >
              {a.label}
            </Button>
          ))}
        </div>
      )}
      <ReasonDialog
        open={pending !== null}
        title={pending ? `${pending.label}: order #${pending.orderId.slice(-6).toUpperCase()}` : ''}
        confirmLabel={pending?.type === 'REASSIGN' ? 'Reassign' : 'Retry'}
        busy={run.isPending}
        error={run.error ? (run.error instanceof ApiError ? run.error.message : 'Action failed') : null}
        onConfirm={(reason) => pending && run.mutate({ action: pending, reason })}
        onClose={() => {
          setPending(null);
          run.reset();
        }}
      />
    </div>
  );
}
