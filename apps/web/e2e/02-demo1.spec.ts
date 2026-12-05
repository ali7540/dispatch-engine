// T29 AC1 — DEMO-1: customer orders → restaurant accepts → the rider is offered the order → arrives → food
// ready → picked up → delivered, all live on four screens (no reloads). Along the way it checks:
//   T24 AC2 tracking updates from the socket · T25 AC1 new order in the kitchen within 2 s ·
//   T26 AC3 "Picked up" blocked until the food is ready · T26 AC4 rider app at 360×740 ·
//   T27 AC2 ops decision table shows exactly the API's numbers.
import { expect, test } from '@playwright/test';
import { Gps, fixture, newRoleContext, northOf, placeOrderAsCustomer, shortId, signIn } from './helpers.ts';

test('e2e: DEMO-1 full order lifecycle across customer, restaurant, rider, ops', async ({ browser }) => {
  const f = fixture();
  const start = northOf(f.restaurant.location, 400);

  const riderCtx = await newRoleContext(browser, { mobile: true, at: start });
  const restaurantCtx = await newRoleContext(browser);
  const customerCtx = await newRoleContext(browser);
  const opsCtx = await newRoleContext(browser);
  const [rider, restaurant, customer, ops] = await Promise.all([
    riderCtx.newPage(),
    restaurantCtx.newPage(),
    customerCtx.newPage(),
    opsCtx.newPage(),
  ]);
  const gps = new Gps(riderCtx, start);

  // Rider goes online with phone GPS, 400 m from the restaurant.
  await signIn(rider, 'rider1@demo.local');
  await rider.getByRole('combobox').selectOption('gps'); // before going online (E016)
  await rider.getByRole('button', { name: 'Go online' }).click();
  gps.keepAlive();
  await expect(rider.getByText(/Location sent/)).toBeVisible();

  await signIn(restaurant, f.restaurant.email);
  await expect(restaurant.getByRole('heading', { name: 'Orders' })).toBeVisible();
  await signIn(customer, 'customer1@demo.local');

  // Customer places the order; the kitchen sees it within 2 s without a refresh (T25 AC1).
  const orderId = await placeOrderAsCustomer(customer, f);
  const newLane = restaurant.getByRole('region', { name: 'New' });
  await expect(newLane.getByText(shortId(orderId))).toBeVisible({ timeout: 2000 });
  await expect(restaurant.getByText('1 new')).toBeVisible();
  await restaurant.screenshot({ path: '../../docs/screenshots/T25-new-order.png' });

  // Restaurant accepts with the shortest prep time, so dispatch starts at once.
  const card = restaurant.getByRole('article', { name: `Order ${shortId(orderId).slice(1)}` });
  await card.getByRole('combobox').selectOption('5');
  await card.getByRole('button', { name: 'Accept' }).click();
  await expect(restaurant.getByRole('region', { name: 'Preparing' }).getByText(shortId(orderId))).toBeVisible();

  // Rider gets the offer and accepts it.
  const offer = rider.getByRole('article', { name: 'New delivery offer' });
  await expect(offer).toBeVisible({ timeout: 30_000 });
  await rider.screenshot({ path: '../../docs/screenshots/T26-offer-360x740.png' });
  await offer.getByRole('button', { name: 'Accept' }).click();
  await expect(rider.getByRole('button', { name: 'Arrived at restaurant' })).toBeVisible();

  // Customer tracking turns to Assigned live (T24 AC2) and shows the rider.
  await expect(customer.getByText('Assigned', { exact: true }).first()).toBeVisible();
  await expect(customer.getByText(/is delivering your order/)).toBeVisible();
  await customer.screenshot({ path: '../../docs/screenshots/T24-tracking-live.png' });

  // Ride to the restaurant and arrive.
  await gps.moveTo(f.restaurant.location, rider);
  await rider.getByRole('button', { name: 'Arrived at restaurant' }).click();
  const pickedUp = rider.getByRole('button', { name: 'Picked up' });
  await expect(pickedUp).toBeDisabled(); // T26 AC3
  await expect(rider.getByText('Waiting for the restaurant to mark the food ready')).toBeVisible();
  await rider.screenshot({ path: '../../docs/screenshots/T26-waiting-for-food-360x740.png' });

  // Kitchen marks the food ready; the rider's button unlocks without a reload.
  await card.getByRole('button', { name: 'Mark ready' }).click();
  await expect(pickedUp).toBeEnabled({ timeout: 15_000 });
  await pickedUp.click();
  await expect(customer.getByText('Picked up', { exact: true }).first()).toBeVisible();

  // Ride to the door and deliver.
  await gps.moveTo(f.drop, rider);
  await rider.getByRole('button', { name: 'Delivered' }).click();
  await expect(rider.getByText('No active deliveries')).toBeVisible();
  await expect(customer.getByText('Delivered', { exact: true }).first()).toBeVisible();
  await customer.screenshot({ path: '../../docs/screenshots/T24-tracking-delivered.png' });

  // Ops: the decision table shows exactly what the API returned (T27 AC2).
  await signIn(ops, 'ops1@demo.local');
  const detailResponse = ops.waitForResponse((r) => r.url().endsWith(`/api/v1/ops/orders/${orderId}`));
  await ops.goto(`/ops/orders/${orderId}`);
  const detail = (await (await detailResponse).json()) as {
    status: string;
    decisions: { attemptNo: number; chosenRiderId: string; candidates: { rank: number; cost: number }[] }[];
  };
  expect(detail.status).toBe('DELIVERED');
  const first = detail.decisions[0]!;
  const table = ops.getByRole('region', { name: `Dispatch attempt ${first.attemptNo}` });
  for (const c of first.candidates) await expect(table.getByTestId(`cost-${c.rank}`)).toHaveText(String(c.cost));
  await expect(table.getByTestId('why-chosen')).not.toBeEmpty();
  await ops.screenshot({ path: '../../docs/screenshots/T27-decision-explainer.png', fullPage: true });

  gps.stop();
  await Promise.all([riderCtx.close(), restaurantCtx.close(), customerCtx.close(), opsCtx.close()]);
});
