// CLI: npm run compare -w @de/simulator -- [--scenarios normal,dinner-spike] [--seeds 5] [--batching]
// Writes reports/compare-<scenario>-<n>seeds[-batching].md and .json at the repo root.
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { BATCHING_VARIANTS, STRATEGY_VARIANTS, compareScenario, toMarkdown } from '../report/compare.ts';
import { SCENARIOS } from '../world/scenarios.ts';

const { values } = parseArgs({
  options: {
    scenarios: { type: 'string', default: 'normal,dinner-spike,rider-shortage' },
    seeds: { type: 'string', default: '5' },
    batching: { type: 'boolean', default: false },
    out: { type: 'string', default: new URL('../../../../reports/', import.meta.url).pathname },
  },
});

const seeds = Array.from({ length: Number(values.seeds) }, (_, i) => i + 1);
const variants = values.batching ? BATCHING_VARIANTS : STRATEGY_VARIANTS;
mkdirSync(values.out, { recursive: true });
let failed = false;

for (const name of values.scenarios.split(',')) {
  const scenario = SCENARIOS[name];
  if (!scenario) {
    console.error(`Unknown scenario "${name}". Known: ${Object.keys(SCENARIOS).join(', ')}`);
    process.exit(2);
  }
  console.log(`\n▶ ${name}: ${variants.map((v) => v.label).join(' vs ')} over seeds ${seeds.join(',')}`);
  const c = compareScenario(scenario, seeds, [variants[0]!, variants[1]!], (r) =>
    console.log(
      `  ${r.batching ? 'SMART+batching' : r.strategy} seed ${r.seed}: ${r.metrics.ordersMeasured} orders, p50 ${r.metrics.deliveryP50Min} min, ${(r.wallMs / 1000).toFixed(1)} s`,
    ),
  );
  const base = `${values.out}compare-${name}-${seeds.length}seeds${values.batching ? '-batching' : ''}`;
  writeFileSync(`${base}.md`, toMarkdown(c, new Date().toISOString().slice(0, 10)));
  writeFileSync(
    `${base}.json`,
    JSON.stringify({ scenario: c.scenario, seeds, rows: c.rows, runs: c.runs }, null, 2) + '\n',
  );
  for (const r of c.rows)
    console.log(
      `  ${r.label.padEnd(32)} Δ ${r.diff.toFixed(2).padStart(8)}  CI [${r.ci[0].toFixed(2)}, ${r.ci[1].toFixed(2)}]  ${r.verdict}`,
    );
  console.log(`  → ${base}.md`);
  if (c.violations.length) {
    failed = true;
    console.error(`  ✖ ${c.violations.length} invariant violations, e.g. ${c.violations[0]}`);
  }
}
process.exit(failed ? 1 : 0);
