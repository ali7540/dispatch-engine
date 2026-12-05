// Scenarios (docs/SIMULATOR.md §4). Plain typed objects — no JSON parsing needed.
export interface Scenario {
  name: string;
  description: string;
  /** Simulated wall clock (IST) the run starts at, e.g. "18:00". */
  startLocal: string;
  /** Total simulated minutes; metrics only count orders placed after `warmupMin`. */
  durationMin: number;
  warmupMin: number;
  riders: number;
  /** Orders per hour city-wide at multiplier 1.0, shaped by the time-of-day curve. */
  baseOrdersPerHour: number;
  /** Extra demand multiplier during [fromLocal, toLocal). */
  spike?: { fromLocal: string; toLocal: string; multiplier: number };
  speedMultiplier: number; // rain = 0.7
  acceptanceDelta: number; // rain = −0.1
  gpsOutage?: { zoneIndex: number; fromLocal: string; toLocal: string };
}

const base = {
  startLocal: '18:00',
  durationMin: 180,
  warmupMin: 30,
  riders: 2000,
  baseOrdersPerHour: 1600,
  speedMultiplier: 1,
  acceptanceDelta: 0,
} as const;

export const SCENARIOS: Record<string, Scenario> = {
  normal: { ...base, name: 'normal', description: 'Typical evening, 2,000 riders' },
  'dinner-spike': {
    ...base,
    name: 'dinner-spike',
    description: 'Demand ×1.6 between 19:00 and 21:00',
    spike: { fromLocal: '19:00', toLocal: '21:00', multiplier: 1.6 },
  },
  rain: {
    ...base,
    name: 'rain',
    description: 'Riders 30% slower, acceptance −10 pts',
    speedMultiplier: 0.7,
    acceptanceDelta: -0.1,
  },
  'rider-shortage': { ...base, name: 'rider-shortage', description: '40% fewer riders (1,200)', riders: 1200 },
  'gps-outage': {
    ...base,
    name: 'gps-outage',
    description: 'No GPS from zone Z06 between 19:30 and 19:35',
    gpsOutage: { zoneIndex: 5, fromLocal: '19:30', toLocal: '19:35' },
  },
  /** A whole service day (lunch + dinner peaks), used by `make sim-history` to build ML training data. */
  'full-day': {
    ...base,
    name: 'full-day',
    description: '10:00–23:00, 2,000 riders (ML history)',
    startLocal: '10:00',
    durationMin: 780,
    warmupMin: 0,
  },
  /** Small and fast, used by tests. */
  tiny: {
    ...base,
    name: 'tiny',
    description: 'Test-sized: 150 riders, 1 h',
    riders: 150,
    baseOrdersPerHour: 160,
    durationMin: 60,
    warmupMin: 10,
  },
};
