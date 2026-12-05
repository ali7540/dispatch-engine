// CLI: npm run history -w @de/simulator -- [--days 14] [--out services/ml/data]   (make sim-history DAYS=14)
// Simulates `days` full service days with the SAME rider fleet and writes the ML training data (ML_PIPELINE §2):
//   pickup_legs.csv  — one clean rider→restaurant leg per row (inputs known at assignment + the true duration)
//   zone_demand.csv  — orders per pickup zone per 15-min bucket, zero-filled over the service hours
// Synthetic data: the models learn the simulator's patterns (ML_PIPELINE §1).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildWorld } from '../../../server/src/db/seed/world.ts';
import { runSimulation, type PickupLeg } from '../offline/simulation.ts';
import { localToEpochMs } from '../world/model.ts';
import { SCENARIOS, type Scenario } from '../world/scenarios.ts';

const { values } = parseArgs({
  options: {
    days: { type: 'string', default: '14' },
    out: { type: 'string', default: new URL('../../../../services/ml/data/', import.meta.url).pathname },
  },
});

const FLEET_SEED = 1; // one city, one fleet for every day
const BUCKET_MS = 15 * 60_000;
const DAY_MS = 86_400_000;
const days = Number(values.days);
const base = SCENARIOS['full-day']!;
/** Day plan: weekends are busier; some days rain (riders 30 % slower) — unknown to any heuristic. */
const dayPlan = (d: number, dow: number): { scenario: Scenario; weather: 'clear' | 'rain' } => {
  const rain = d % 5 === 3;
  const weekend = dow >= 5;
  return {
    weather: rain ? 'rain' : 'clear',
    scenario: {
      ...base,
      baseOrdersPerHour: Math.round(base.baseOrdersPerHour * (weekend ? 1.25 : 1)),
      ...(rain ? { speedMultiplier: 0.7, acceptanceDelta: -0.1 } : {}),
    },
  };
};

const legs: string[] = [
  'order_id,rider_id,zone_id,from_lat,from_lng,to_lat,to_lng,assigned_at,at_pickup_at,actual_sec,weather',
];
const demand = new Map<string, number>(); // `${zone}|${bucketMs}` → orders
const zones = buildWorld({ seed: FLEET_SEED }).zones.map((z) => z.id);
const firstDayStart = localToEpochMs(base.startLocal);
const iso = (t: number) => new Date(t).toISOString();

for (let d = 0; d < days; d++) {
  const dayStart = firstDayStart + d * DAY_MS;
  const dow = (new Date(dayStart + 5.5 * 3600_000).getUTCDay() + 6) % 7; // IST, Monday = 0
  const { scenario, weather } = dayPlan(d, dow);
  const t0 = performance.now();
  let n = 0;
  const res = runSimulation({
    scenario,
    strategy: 'SMART',
    seed: 1000 + d,
    fleetSeed: FLEET_SEED,
    dayOffset: d,
    recorder: {
      pickupLeg: (l: PickupLeg) => {
        n++;
        legs.push(
          [
            `d${d}-${l.orderId}`,
            l.riderId,
            l.zoneId,
            l.from.lat.toFixed(6),
            l.from.lng.toFixed(6),
            l.to.lat.toFixed(6),
            l.to.lng.toFixed(6),
            iso(l.assignedAt),
            iso(l.arriveAt),
            Math.round((l.arriveAt - l.assignedAt) / 1000),
            weather,
          ].join(','),
        );
      },
      orderPlaced: (o) => {
        const key = `${o.zoneId}|${Math.floor(o.placedAt / BUCKET_MS) * BUCKET_MS}`;
        demand.set(key, (demand.get(key) ?? 0) + 1);
      },
    },
  });
  console.log(
    `day ${d + 1}/${days} (dow ${dow}, ${weather}): ${res.metrics.ordersMeasured} orders, ${n} pickup legs, ${((performance.now() - t0) / 1000).toFixed(1)} s`,
  );
}

const rows = ['zone_id,bucket_start,orders'];
for (let d = 0; d < days; d++) {
  const from = firstDayStart + d * DAY_MS;
  const to = from + base.durationMin * 60_000;
  for (const z of zones)
    for (let t = from; t < to; t += BUCKET_MS) rows.push(`${z},${iso(t)},${demand.get(`${z}|${t}`) ?? 0}`);
}

mkdirSync(values.out, { recursive: true });
writeFileSync(join(values.out, 'pickup_legs.csv'), legs.join('\n') + '\n');
writeFileSync(join(values.out, 'zone_demand.csv'), rows.join('\n') + '\n');
console.log(`wrote ${legs.length - 1} legs and ${rows.length - 1} zone buckets to ${values.out}`);
