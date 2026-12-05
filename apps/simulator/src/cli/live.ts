// CLI: npm run live -w @de/simulator -- [--scenario normal] [--riders 200] [--minutes 10] [--orders-per-hour 600]
// Needs: API running (make dev), DB seeded (make seed), SIM_ENABLED=true and SEED_PASSWORD in .env.
// Demo DEMO-4: while this runs, kill and restart the worker — the run must still finish with all invariants passing.
import { parseArgs } from 'node:util';
import { runLive } from '../live/run.ts';
import { SCENARIOS } from '../world/scenarios.ts';

const { values } = parseArgs({
  options: {
    scenario: { type: 'string', default: 'normal' },
    riders: { type: 'string', default: '200' },
    minutes: { type: 'string', default: '10' },
    'orders-per-hour': { type: 'string', default: '600' },
    seed: { type: 'string', default: '1' },
  },
});

const scenario = SCENARIOS[values.scenario];
const password = process.env['SEED_PASSWORD'];
if (!scenario) throw new Error(`Unknown scenario ${values.scenario}`);
if (!password) throw new Error('SEED_PASSWORD is not set (it is the password `make seed` gave every demo account)');

const result = await runLive({
  apiUrl: process.env['API_PUBLIC_URL'] ?? 'http://localhost:3000',
  opsEmail: 'ops1@demo.local',
  opsPassword: password,
  scenario,
  riders: Number(values.riders),
  minutes: Number(values.minutes),
  ordersPerHour: Number(values['orders-per-hour']),
  seed: Number(values.seed),
  log: (m) => console.log(`[live] ${m}`),
});

console.log('\nClient stats:', result.stats);
console.log('Server summary:', result.finish.db);
for (const inv of result.finish.invariants ?? [])
  console.log(
    `  ${inv.violations === 0 ? '✔' : '✖'} ${inv.id} ${inv.description}${inv.violations ? ` — ${inv.violations} e.g. ${inv.examples.join(', ')}` : ''}`,
  );
process.exit(result.finish.invariantsPassed ? 0 : 1);
