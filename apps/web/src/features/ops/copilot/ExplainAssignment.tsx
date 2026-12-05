// "Explain assignment" on the ops order page (LLM_COPILOT §5): one call, only the decision tool.
import { useMutation } from '@tanstack/react-query';
import { Button } from '../../../components/index.ts';
import { api } from '../../../lib/api-client.ts';
import { AnswerView } from './AnswerView.tsx';
import { copilotErrorMessage } from './CopilotPanel.tsx';
import type { CopilotAnswer } from './types.ts';

export function ExplainAssignment({ orderId }: { orderId: string }) {
  const explain = useMutation({
    mutationFn: () => api.post<CopilotAnswer>(`/ops/copilot/explain-assignment/${orderId}`),
  });
  return (
    <section aria-label="Copilot explanation" className="grid gap-2">
      <div>
        <Button variant="secondary" busy={explain.isPending} onClick={() => explain.mutate()}>
          Explain assignment (copilot)
        </Button>
      </div>
      {explain.isError && (
        <p role="alert" className="text-sm text-red-700">
          {copilotErrorMessage(explain.error)}
        </p>
      )}
      {explain.data && (
        <div className="rounded-xl border border-line bg-surface p-4">
          <AnswerView answer={explain.data} />
        </div>
      )}
    </section>
  );
}
