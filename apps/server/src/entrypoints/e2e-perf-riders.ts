// T27 AC1 perf fixture: puts N riders straight into the TEST Redis live index (GEO + status hash) around the
// city centre, as the location pipeline would, so the ops map can be measured with 10k riders.
// Test environment only (settings refuse anything but Redis DB 15 / *_test).
import { loadSettings } from '../config/settings.ts';
import { createRedis } from '../redis/client.ts';
import { keys } from '../redis/keys.ts';

const COUNT = Number(process.argv[2] ?? 10_000);
const CENTER = { lat: 12.9716, lng: 77.5946 };
const SPREAD_DEG = 0.09; // ≈ ±10 km: the whole city, so a city-wide view holds several thousand riders
const STATUSES = ['IDLE', 'IDLE', 'BUSY', 'RESERVED'] as const;

const settings = loadSettings();
if (!settings.isTest) throw new Error('e2e-perf-riders runs only with .env.test');
const redis = createRedis(settings.redisUrl);
try {
  // Deterministic pseudo-random positions (no Math.random: same layout every run).
  let x = 12345;
  const rnd = () => ((x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * 2 - 1;
  const now = Date.now();
  for (let i = 0; i < COUNT; i += 500) {
    const pipe = redis.pipeline();
    for (let j = i; j < Math.min(COUNT, i + 500); j++) {
      const id = `00000000-0000-7000-9000-${String(j).padStart(12, '0')}`;
      const lat = CENTER.lat + rnd() * SPREAD_DEG;
      const lng = CENTER.lng + rnd() * SPREAD_DEG;
      pipe.geoadd(keys.ridersGeo(), lng, lat, id);
      pipe.hset(keys.rider(id), { status: STATUSES[j % STATUSES.length]!, lat, lng, last_ping_at: now });
    }
    await pipe.exec();
  }
  console.log(`perf: ${COUNT} riders in the test live index`);
} finally {
  redis.disconnect();
}
