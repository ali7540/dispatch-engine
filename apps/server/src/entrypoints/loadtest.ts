// `make loadtest SCRIPT=mixed DURATION=5m` (T35): runs a k6 scenario against the dev stack, then reads the
// dispatch decisions made during the run from the dev DB and prints p50/p95/p99 decision latency.
// Tokens are fetched here once and handed to k6 as a private temp file that every VU shares (SharedArray);
// k6 never sees the seed password. ⚠ Heavy on an 8 GB laptop: ask before running full-scale.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadSettings } from '../config/settings.ts';
import { createPool, one } from '../db/pool.ts';

const { values } = parseArgs({
  options: {
    script: { type: 'string', default: 'mixed' },
    duration: { type: 'string', default: '5m' },
    rate: { type: 'string', default: '2500' },
    summary: { type: 'string' },
    riders: { type: 'string', default: '10000' },
  },
});
const settings = loadSettings();
if (settings.isProduction) throw new Error('never load-test production');
if (!settings.seedPassword || !settings.simEnabled) throw new Error('needs SEED_PASSWORD and SIM_ENABLED=true in .env');

const api = `${settings.apiPublicUrl}/api/v1`;
async function post<T>(path: string, body: unknown, token?: string): Promise<T> {
  const res = await fetch(`${api}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} → ${res.status}`);
  return (await res.json()) as T;
}
const { accessToken: ops } = await post<{ accessToken: string }>('/auth/login', {
  email: 'ops1@demo.local',
  password: settings.seedPassword,
});
type Items = { items: { token: string; restaurantId?: string }[] };
const tokens = {
  rider: (await post<Items>('/dev/sim/tokens', { role: 'rider', count: Number(values.riders) }, ops)).items,
  customer: (await post<Items>('/dev/sim/tokens', { role: 'customer', count: 50 }, ops)).items,
  restaurant: (await post<Items>('/dev/sim/tokens', { role: 'restaurant', count: 300 }, ops)).items,
};
const dir = mkdtempSync(join(tmpdir(), 'de-load-'));
const tokensFile = join(dir, 'tokens.json');
writeFileSync(tokensFile, JSON.stringify(tokens), { mode: 0o600 });

const startedAt = new Date();
const script = new URL(`../../../../infra/k6/${values.script}.js`, import.meta.url).pathname;
const res = spawnSync(
  'k6',
  [
    'run',
    '--quiet',
    ...(values.summary ? ['--summary-export', values.summary] : []),
    '-e',
    `DURATION=${values.duration}`,
    '-e',
    `RATE=${values.rate}`,
    '-e',
    `TOKENS_FILE=${tokensFile}`,
    script,
  ],
  { stdio: 'inherit' }, // k6 gets tokens via the file only: no password in its environment
);
rmSync(dir, { recursive: true, force: true });

const pool = createPool(settings.databaseUrl, 1);
try {
  const d = await one<Record<string, number | null>>(
    pool,
    `SELECT count(*)::int AS decisions,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) AS p50,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) AS p95,
            percentile_cont(0.99) WITHIN GROUP (ORDER BY latency_ms) AS p99,
            max(latency_ms) AS max,
            avg(candidates_considered) AS avg_candidates,
            max(candidates_considered) AS max_candidates,
            count(*) FILTER (WHERE outcome = 'OFFERED')::int AS offered
       FROM dispatch_decisions WHERE decided_at >= $1`,
    [startedAt],
  );
  console.log('\ndispatch decisions during the run:', JSON.stringify(d));
} finally {
  await pool.end();
}
process.exitCode = res.status ?? 1;
