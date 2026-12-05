// One dispatch decision: the "why" summary and the top-10 candidates with their full cost breakdown (T27 AC2).
// Numbers are shown exactly as the API returns them, so they can be checked against the stored record.
import type { CostTerms, DispatchDecision } from '@de/shared';
import { Badge } from '../../components/index.ts';
import { formatTime } from '../../lib/format.ts';
import { TERM_LABELS, whyChosen } from './explain.ts';

const TERMS = Object.keys(TERM_LABELS) as (keyof CostTerms)[];

export function DecisionTable({ decision: d }: { decision: DispatchDecision }) {
  return (
    <section aria-label={`Dispatch attempt ${d.attemptNo}`} className="grid gap-2">
      <header className="flex flex-wrap items-center gap-2 text-sm">
        <h3 className="font-semibold">Attempt {d.attemptNo}</h3>
        <Badge tone="info">{d.strategy}</Badge>
        <Badge tone={d.outcome === 'OFFERED' ? 'success' : 'warning'}>{d.outcome}</Badge>
        <span className="text-muted">
          {formatTime(d.decidedAt)} · {d.candidatesConsidered} considered within {(d.radiusM / 1000).toFixed(1)} km ·{' '}
          {d.latencyMs.toFixed(1)} ms
        </span>
      </header>
      <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm" data-testid="why-chosen">
        {whyChosen(d)}
      </p>
      {d.candidates.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-right text-xs tabular-nums">
            <caption className="sr-only">Candidates for attempt {d.attemptNo}, lowest cost first</caption>
            <thead className="bg-canvas text-muted">
              <tr>
                <th scope="col" className="px-2 py-1 text-left">
                  #
                </th>
                <th scope="col" className="px-2 py-1 text-left">
                  Rider
                </th>
                <th scope="col" className="px-2 py-1">
                  Dist m
                </th>
                <th scope="col" className="px-2 py-1">
                  ETA s
                </th>
                <th scope="col" className="px-2 py-1">
                  P(accept)
                </th>
                {TERMS.map((t) => (
                  <th key={t} scope="col" className="px-2 py-1" title={TERM_LABELS[t]}>
                    {t}
                  </th>
                ))}
                <th scope="col" className="px-2 py-1">
                  Cost
                </th>
              </tr>
            </thead>
            <tbody>
              {d.candidates.map((c) => {
                const chosen = c.riderId === d.chosenRiderId;
                return (
                  <tr key={c.riderId} className={`border-t border-line ${chosen ? 'bg-emerald-50 font-semibold' : ''}`}>
                    <td className="px-2 py-1 text-left">{c.rank}</td>
                    <td className="px-2 py-1 text-left">
                      {c.riderName || c.riderId.slice(-6)} {chosen && <span className="sr-only">(chosen)</span>}
                      {chosen && <span aria-hidden> ✓</span>}
                    </td>
                    <td className="px-2 py-1">{Math.round(c.distanceM)}</td>
                    <td className="px-2 py-1">{Math.round(c.etaPickupSec)}</td>
                    <td className="px-2 py-1">{c.pAccept.toFixed(2)}</td>
                    {TERMS.map((t) => (
                      <td key={t} className="px-2 py-1">
                        {c.terms[t]}
                      </td>
                    ))}
                    <td className="px-2 py-1" data-testid={`cost-${c.rank}`}>
                      {c.cost}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
