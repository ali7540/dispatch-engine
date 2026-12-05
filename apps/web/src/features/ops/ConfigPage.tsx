// Dispatch config (T28): strategy + scoring weights. Saving creates a new version (audited, reason required);
// the engine uses it from its next dispatch attempt. Ranges come from the shared schema, so the form and the
// server validate the same limits.
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DISPATCH_STRATEGIES,
  WEIGHT_RANGES,
  type DispatchConfigView,
  type DispatchStrategy,
  type DispatchWeights,
} from '@de/shared';
import { Button, ErrorState, LoadingState } from '../../components/index.ts';
import { api, ApiError } from '../../lib/api-client.ts';
import { formatTime } from '../../lib/format.ts';
import { qk } from '../../lib/query-keys.ts';
import { TERM_LABELS } from './explain.ts';

type WeightKey = keyof typeof WEIGHT_RANGES;
const KEYS = Object.keys(WEIGHT_RANGES) as WeightKey[];

/** Pure: which weights are out of range (for inline errors before sending). */
export function invalidWeights(w: Record<WeightKey, number>): WeightKey[] {
  return KEYS.filter((k) => {
    const [min, max] = WEIGHT_RANGES[k];
    return !Number.isFinite(w[k]) || w[k] < min || w[k] > max;
  });
}

export function ConfigPage() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: qk.dispatchConfig,
    queryFn: () => api.get<DispatchConfigView>('/ops/config/dispatch'),
  });
  const [strategy, setStrategy] = useState<DispatchStrategy>('SMART');
  const [weights, setWeights] = useState<Record<WeightKey, number> | null>(null);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (q.data) {
      setStrategy(q.data.strategy);
      setWeights({ ...q.data.weights });
    }
  }, [q.data]);

  const save = useMutation({
    mutationFn: () =>
      api.put<DispatchConfigView>('/ops/config/dispatch', {
        strategy,
        weights: weights as DispatchWeights,
        reason: reason.trim(),
      }),
    onSuccess: (c) => {
      qc.setQueryData(qk.dispatchConfig, c);
      setReason('');
    },
  });

  if (q.isPending || !weights) return <LoadingState label="Loading dispatch config" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const bad = invalidWeights(weights);
  const canSave = bad.length === 0 && reason.trim().length >= 3;

  return (
    <section aria-labelledby="config-heading" className="grid max-w-3xl gap-4">
      <div>
        <h1 id="config-heading" className="text-2xl font-semibold">
          Dispatch config
        </h1>
        <p className="text-sm text-muted">
          Version {q.data.version}
          {q.data.updatedAt && ` · changed ${formatTime(q.data.updatedAt)} by ${q.data.updatedBy ?? 'unknown'}`}
          {q.data.reason && ` · “${q.data.reason}”`}
        </p>
      </div>
      <fieldset className="grid gap-2 rounded-xl border border-line bg-surface p-4">
        <legend className="px-1 font-medium">Strategy</legend>
        {DISPATCH_STRATEGIES.map((s) => (
          <label key={s} className="flex items-center gap-2 text-sm">
            <input type="radio" name="strategy" value={s} checked={strategy === s} onChange={() => setStrategy(s)} />
            <span className="font-medium">{s}</span>
            <span className="text-muted">
              {s === 'SMART' ? 'cost-based scoring with the weights below' : 'closest eligible rider (baseline)'}
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset
        disabled={strategy === 'NEAREST'}
        className="grid gap-3 rounded-xl border border-line bg-surface p-4 disabled:opacity-60 sm:grid-cols-2"
      >
        <legend className="px-1 font-medium">Weights (SMART)</legend>
        {KEYS.map((k) => {
          const [min, max] = WEIGHT_RANGES[k];
          const invalid = bad.includes(k);
          return (
            <label key={k} className="grid gap-1 text-sm">
              <span>
                {TERM_LABELS[k]}{' '}
                <span className="text-muted">
                  ({k}, {min}–{max})
                </span>
              </span>
              <input
                type="number"
                step="any"
                min={min}
                max={max}
                value={Number.isFinite(weights[k]) ? weights[k] : ''}
                aria-invalid={invalid}
                onChange={(e) => setWeights({ ...weights, [k]: e.target.valueAsNumber })}
                className={`rounded-lg border px-3 py-1.5 ${invalid ? 'border-red-500' : 'border-line'}`}
              />
              {invalid && (
                <span className="text-xs text-red-700">
                  Must be between {min} and {max}
                </span>
              )}
            </label>
          );
        })}
      </fieldset>
      <label className="grid gap-1 text-sm">
        <span>Reason for the change (required, saved in the audit log)</span>
        <input
          value={reason}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
          className="rounded-lg border border-line px-3 py-2"
        />
      </label>
      {save.isError && (
        <p role="alert" className="text-sm text-red-700">
          {save.error instanceof ApiError ? save.error.message : 'Could not save'}
        </p>
      )}
      {save.isSuccess && (
        <p role="status" className="text-sm text-emerald-700">
          Saved as version {save.data.version}. Dispatch uses it from the next attempt.
        </p>
      )}
      <div>
        <Button busy={save.isPending} disabled={!canSave} onClick={() => save.mutate()}>
          Save new version
        </Button>
      </div>
    </section>
  );
}
