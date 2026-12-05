// T35 AC1: location ingest at RATE pings/s (default 2,500) for DURATION (default 5m) from RIDERS riders (10,000).
// make loadtest SCRIPT=location_ingest
import { ping, shared, startShifts } from './lib.js';
import exec from 'k6/execution';

const riders = shared('rider');
export const options = {
  setupTimeout: '5m',
  scenarios: {
    ingest: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE || 2500),
      timeUnit: '1s',
      duration: __ENV.DURATION || '5m',
      preAllocatedVUs: 100,
      maxVUs: 300, // memory: keep small on a laptop
    },
  },
  thresholds: {
    'http_req_duration{name:ping}': ['p(95)<50'], // NFR-2
    'http_req_failed{name:ping}': ['rate<0.001'],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  startShifts(riders);
}

export default function () {
  ping(riders, exec.scenario.iterationInTest);
}
