// Order placement + restaurant accept at ORDER_RATE/s (default 4; customers are limited to 10/min each).
// make loadtest SCRIPT=order_create
import exec from 'k6/execution';
import { menus, orderAndAccept, shared } from './lib.js';

const customers = shared('customer');
const restaurants = shared('restaurant');

export const options = {
  scenarios: {
    orders: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.ORDER_RATE || 4),
      timeUnit: '1s',
      duration: __ENV.DURATION || '5m',
      preAllocatedVUs: 20,
      maxVUs: 100,
    },
  },
  thresholds: {
    'http_req_duration{name:order_create}': ['p(95)<200'],
    'http_req_failed{name:order_create}': ['rate<0.01'],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  return { kitchens: menus(customers[0].token, restaurants) }; // 300 small rows: fine to copy
}

export default function (data) {
  orderAndAccept(customers, data.kitchens, exec.scenario.iterationInTest);
}
