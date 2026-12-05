// T35 AC1 + AC2 together: 10,000 riders pinging at 2,500/s while orders are placed and dispatched.
// Dispatch latency is read afterwards from dispatch_decisions (make loadtest prints p50/p95/p99).
// make loadtest SCRIPT=mixed
import exec from 'k6/execution';
import { menus, orderAndAccept, ping, shared, startShifts } from './lib.js';

const riders = shared('rider');
const customers = shared('customer');
const restaurants = shared('restaurant');

const DURATION = __ENV.DURATION || '5m';
export const options = {
  setupTimeout: '5m',
  scenarios: {
    ingest: {
      executor: 'constant-arrival-rate',
      exec: 'ingest',
      rate: Number(__ENV.RATE || 2500),
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 100,
      maxVUs: 300, // memory: keep small on a laptop
    },
    orders: {
      executor: 'constant-arrival-rate',
      exec: 'orders',
      rate: Number(__ENV.ORDER_RATE || 4),
      timeUnit: '1s',
      duration: DURATION,
      startTime: '10s', // GPS fresh for everyone first
      preAllocatedVUs: 20,
      maxVUs: 100,
    },
  },
  thresholds: {
    'http_req_duration{name:ping}': ['p(95)<50'],
    'http_req_failed{name:ping}': ['rate<0.001'],
    'http_req_duration{name:order_create}': ['p(95)<200'],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  startShifts(riders);
  return { kitchens: menus(customers[0].token, restaurants) }; // 300 small rows: fine to copy
}

export function ingest() {
  ping(riders, exec.scenario.iterationInTest);
}

export function orders(data) {
  orderAndAccept(customers, data.kitchens, exec.scenario.iterationInTest);
}
