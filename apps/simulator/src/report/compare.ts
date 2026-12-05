// Runs strategy variants over the same seeds and summarises them with paired bootstrap CIs (T20, EVAL.md §4).
// Paired = for each seed, (candidate − baseline) on identical demand; the CI is over those differences.
import type { DispatchStrategy } from '@de/shared';
import { runSimulation, type SimMetrics, type SimResult } from '../offline/simulation.ts';
import type { Scenario } from '../world/scenarios.ts';
import { bootstrapCI, mean } from './stats.ts';

export interface Variant {
  label: string;
  strategy: DispatchStrategy;
  batching?: boolean;
}

export const STRATEGY_VARIANTS: Variant[] = [
  { label: 'NEAREST', strategy: 'NEAREST' },
  { label: 'SMART', strategy: 'SMART' },
];
export const BATCHING_VARIANTS: Variant[] = [
  { label: 'SMART', strategy: 'SMART' },
  { label: 'SMART+batching', strategy: 'SMART', batching: true },
];

/** Metrics shown in reports, with which direction is better. */
export const REPORTED: { key: keyof SimMetrics; label: string; better: 'lower' | 'higher' }[] = [
  { key: 'deliveryP50Min', label: 'Delivery time p50 (min)', better: 'lower' },
  { key: 'deliveryP90Min', label: 'Delivery time p90 (min)', better: 'lower' },
  { key: 'failedPct', label: 'Late or undelivered (%)', better: 'lower' },
  { key: 'avgRiderWaitSec', label: 'Rider wait at restaurant (s)', better: 'lower' },
  { key: 'avgFoodWaitSec', label: 'Food waiting for rider (s)', better: 'lower' },
  { key: 'everUnassignable', label: 'Orders ever UNASSIGNABLE', better: 'lower' },
  { key: 'offersPerOrder', label: 'Offers per assigned order', better: 'lower' },
  { key: 'offerAcceptance', label: 'Offer acceptance rate', better: 'higher' },
  { key: 'utilizationPct', label: 'Rider utilisation (%)', better: 'lower' },
  { key: 'batchedPct', label: 'Batched deliveries (%)', better: 'higher' },
];

export interface ComparisonRow {
  key: keyof SimMetrics;
  label: string;
  baseline: number;
  candidate: number;
  diff: number;
  ci: [number, number];
  /** 'better' | 'worse' when the CI excludes 0, else 'no significant difference'. */
  verdict: 'better' | 'worse' | 'n.s.';
}

export interface ScenarioComparison {
  scenario: Scenario;
  seeds: number[];
  baseline: Variant;
  candidate: Variant;
  runs: SimResult[];
  rows: ComparisonRow[];
  maxWallMs: number;
  violations: string[];
}

export function compareScenario(
  scenario: Scenario,
  seeds: number[],
  variants: [Variant, Variant],
  onRun?: (r: SimResult) => void,
): ScenarioComparison {
  const [baseline, candidate] = variants;
  const runs: SimResult[] = [];
  const by = new Map<string, SimResult>();
  for (const seed of seeds)
    for (const v of variants) {
      const r = runSimulation({ scenario, strategy: v.strategy, seed, batching: v.batching ?? false });
      runs.push(r);
      by.set(`${v.label}#${seed}`, r);
      onRun?.(r);
    }
  const rows = REPORTED.map(({ key, label, better }): ComparisonRow => {
    const b = seeds.map((s) => by.get(`${baseline.label}#${s}`)!.metrics[key]);
    const c = seeds.map((s) => by.get(`${candidate.label}#${s}`)!.metrics[key]);
    const diffs = seeds.map((_, i) => c[i]! - b[i]!);
    const ci = bootstrapCI(diffs, 4000, 1);
    const significant = ci[0] > 0 || ci[1] < 0;
    const improved = better === 'lower' ? ci[1] < 0 : ci[0] > 0;
    return {
      key,
      label,
      baseline: mean(b),
      candidate: mean(c),
      diff: mean(diffs),
      ci,
      verdict: !significant ? 'n.s.' : improved ? 'better' : 'worse',
    };
  });
  return {
    scenario,
    seeds,
    baseline,
    candidate,
    runs,
    rows,
    maxWallMs: Math.max(...runs.map((r) => r.wallMs)),
    violations: runs.flatMap((r) => r.invariantViolations),
  };
}

const fmt = (x: number) => (Number.isNaN(x) ? '—' : Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(2));
const signed = (x: number) => (x > 0 ? '+' : '') + fmt(x);

export function toMarkdown(c: ScenarioComparison, generatedAt: string): string {
  const { scenario, baseline, candidate } = c;
  const lines = [
    `# ${candidate.label} vs ${baseline.label} — scenario \`${scenario.name}\``,
    '',
    `Generated ${generatedAt} by \`npm run compare -w @de/simulator\`. Offline discrete-event simulation (docs/SIMULATOR.md).`,
    '',
    `- Scenario: ${scenario.description}; ${scenario.riders} riders; ${scenario.startLocal} IST for ${scenario.durationMin} min, first ${scenario.warmupMin} min excluded as warm-up.`,
    `- Seeds: ${c.seeds.join(', ')} (same demand for both variants per seed — a paired comparison).`,
    `- Δ = ${candidate.label} − ${baseline.label}, averaged over seeds; 95% CI by bootstrap over the per-seed differences.`,
    `- Invariant violations across all runs: **${c.violations.length}**. Slowest single run: ${(c.maxWallMs / 1000).toFixed(1)} s.`,
    '',
    `| Metric | ${baseline.label} | ${candidate.label} | Δ | 95% CI | Verdict |`,
    '|---|---:|---:|---:|---|---|',
    ...c.rows.map(
      (r) =>
        `| ${r.label} | ${fmt(r.baseline)} | ${fmt(r.candidate)} | ${signed(r.diff)} | [${signed(r.ci[0])}, ${signed(r.ci[1])}] | ${r.verdict === 'n.s.' ? 'no significant difference' : `**${r.verdict}**`} |`,
    ),
    '',
    '## Per-seed runs',
    '',
    '| Variant | Seed | Orders | Delivered | p50 min | Late/undelivered % | Rider wait s | Food wait s | Unassignable | Run time s |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...c.runs.map((r) => {
      const label = r.batching ? `${r.strategy}+batching` : r.strategy;
      const m = r.metrics;
      return `| ${label} | ${r.seed} | ${m.ordersMeasured} | ${m.delivered} | ${fmt(m.deliveryP50Min)} | ${fmt(m.failedPct)} | ${fmt(m.avgRiderWaitSec)} | ${fmt(m.avgFoodWaitSec)} | ${m.everUnassignable} | ${(r.wallMs / 1000).toFixed(1)} |`;
    }),
    '',
    '## How to read this',
    '',
    '- "Rider wait" is time a rider stands at the restaurant before the food is ready; "food wait" is time ready food waits for its rider (it goes cold).',
    '- "Late or undelivered" counts orders delivered after the promised time plus orders never delivered, over all orders placed after warm-up — so a strategy cannot look good by dropping hard orders.',
    '- Lower utilisation for the same deliveries means the same fleet has spare capacity (or the same service needs fewer riders).',
    '- The simulator is a model; absolute numbers are illustrative, differences between strategies on identical demand are the point.',
    '',
  ];
  return lines.join('\n');
}
