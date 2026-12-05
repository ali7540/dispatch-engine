// "Why was this rider chosen?" computed in the browser from the stored cost terms (T27, DISPATCH_ENGINE §5.3).
// Every candidate's cost is the sum of its terms, lower wins, so comparing the winner with the runner-up
// term by term shows exactly which factors decided it.
import type { CandidateBreakdown, CostTerms, DispatchDecision } from '@de/shared';

export const TERM_LABELS: Record<keyof CostTerms, string> = {
  food: 'Food waiting',
  wait: 'Rider waiting',
  eta: 'Pickup travel',
  acc: 'Decline risk',
  stale: 'GPS age',
  load: 'Current load',
  batch: 'Batching',
  fair: 'Idle-time bonus',
};

const TERM_KEYS = Object.keys(TERM_LABELS) as (keyof CostTerms)[];

export interface TermDiff {
  term: keyof CostTerms;
  label: string;
  /** Runner-up minus winner: positive = this term favoured the winner. */
  advantage: number;
}

/** Per-term advantage of `winner` over `other`, biggest absolute difference first, zero differences dropped. */
export function termDiffs(winner: CandidateBreakdown, other: CandidateBreakdown): TermDiff[] {
  return TERM_KEYS.map((term) => ({
    term,
    label: TERM_LABELS[term],
    advantage: Math.round((other.terms[term] - winner.terms[term]) * 100) / 100,
  }))
    .filter((d) => d.advantage !== 0)
    .sort((a, b) => Math.abs(b.advantage) - Math.abs(a.advantage));
}

/** One or two plain sentences for the ops drawer. */
export function whyChosen(d: DispatchDecision): string {
  if (d.outcome === 'NO_CANDIDATES') return `No eligible rider within ${(d.radiusM / 1000).toFixed(1)} km.`;
  const winner = d.candidates.find((c) => c.riderId === d.chosenRiderId) ?? d.candidates[0];
  if (!winner) return 'No candidates recorded.';
  const name = winner.riderName || 'The chosen rider';
  const runnerUp = d.candidates.find((c) => c.riderId !== winner.riderId);
  if (!runnerUp) return `${name} was the only eligible rider (${d.candidatesConsidered} considered).`;
  if (d.strategy === 'NEAREST')
    return `${name} was the nearest rider (${Math.round(winner.distanceM)} m vs ${Math.round(runnerUp.distanceM)} m for ${runnerUp.riderName || 'the next rider'}).`;
  const margin = Math.round((runnerUp.cost - winner.cost) * 10) / 10;
  const diffs = termDiffs(winner, runnerUp);
  const pros = diffs.filter((x) => x.advantage > 0).slice(0, 2);
  const cons = diffs.filter((x) => x.advantage < 0).slice(0, 1);
  const because = pros.length
    ? ` mainly on ${pros.map((p) => `${p.label.toLowerCase()} (${p.advantage})`).join(' and ')}`
    : '';
  const despite = cons.length ? `, despite ${cons[0]!.label.toLowerCase()} (${cons[0]!.advantage})` : '';
  return `${name} beat ${runnerUp.riderName || 'the runner-up'} by ${margin} cost points${because}${despite}.`;
}
