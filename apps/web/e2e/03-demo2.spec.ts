// T29 AC2 — DEMO-2: a rider ignores an offer → it expires (5 s in the e2e stack) → the next rider is offered the
// order automatically. Then T27 AC3: ops reassigns it, which requires a reason and lands in the audit log.
// Customer and restaurant steps are not under test here, so they go through the API.
import { expect, test, type Page } from '@playwright/test';
import { Gps, apiToken, fixture, newRoleContext, northOf, shortId, signIn } from './helpers.ts';

test('e2e: DEMO-2 rider ignores offer → next rider gets it', async ({ browser, request }) => {
  const f = fixture();
  const near = northOf(f.restaurant.location, 300);
  const far = northOf(f.restaurant.location, 700);
  const ctxA = await newRoleContext(browser, { mobile: true, at: near });
  const ctxB = await newRoleContext(browser, { mobile: true, at: far });
  const [riderA, riderB] = await Promise.all([ctxA.newPage(), ctxB.newPage()]);
  const gpsA = new Gps(ctxA, near);
  const gpsB = new Gps(ctxB, far);

  for (const [page, email, gps] of [
    [riderA, 'rider2@demo.local', gpsA],
    [riderB, 'rider3@demo.local', gpsB],
  ] as const) {
    await signIn(page, email);
    await page.getByRole('combobox').selectOption('gps'); // before going online (E016)
    await page.getByRole('button', { name: 'Go online' }).click();
    gps.keepAlive();
    await expect(page.getByText(/Location sent/)).toBeVisible();
  }

  // Order placed and accepted through the API.
  const customerToken = await apiToken(request, 'customer3@demo.local');
  const restaurantToken = await apiToken(request, f.restaurant.email);
  const menu = await (
    await request.get(`/api/v1/restaurants/${f.restaurant.id}`, {
      headers: { authorization: `Bearer ${customerToken}` },
    })
  ).json();
  const item = (menu.menu as { id: string; isAvailable: boolean }[]).find((m) => m.isAvailable)!;
  const placed = await request.post('/api/v1/orders', {
    headers: { authorization: `Bearer ${customerToken}`, 'idempotency-key': crypto.randomUUID() },
    data: {
      restaurantId: f.restaurant.id,
      items: [{ menuItemId: item.id, quantity: 1 }],
      drop: f.drop,
      dropAddress: 'DEMO-2',
    },
  });
  expect(placed.status()).toBe(201);
  const orderId = ((await placed.json()) as { id: string }).id;
  const accepted = await request.post(`/api/v1/orders/${orderId}/accept`, {
    headers: { authorization: `Bearer ${restaurantToken}` },
    data: { prepSec: 300 },
  });
  expect(accepted.status()).toBe(200);

  // Whoever is offered first ignores it.
  const offerOn = (p: Page) => p.getByRole('article', { name: 'New delivery offer' });
  const first = await Promise.race([
    offerOn(riderA)
      .waitFor({ timeout: 30_000 })
      .then(() => riderA),
    offerOn(riderB)
      .waitFor({ timeout: 30_000 })
      .then(() => riderB),
  ]);
  const second = first === riderA ? riderB : riderA;
  await expect(offerOn(first)).toBeHidden({ timeout: 15_000 }); // expired after 5 s
  await expect(first.getByText(/offer expired|offer was withdrawn/i)).toBeVisible();

  // The other rider is offered the same order automatically and takes it.
  await expect(offerOn(second)).toBeVisible({ timeout: 30_000 });
  await offerOn(second).getByRole('button', { name: 'Accept' }).click();
  await expect(second.getByRole('button', { name: 'Arrived at restaurant' })).toBeVisible();

  // T27 AC3: ops reassigns — the reason is required and ends up in the audit log.
  const opsCtx = await newRoleContext(browser);
  const ops = await opsCtx.newPage();
  await signIn(ops, 'ops2@demo.local');
  await ops.goto(`/ops/orders/${orderId}`);
  await expect(ops.getByRole('table', { name: /Offers sent/ }).getByText('Expired')).toBeVisible();
  await ops.getByRole('button', { name: 'Reassign rider' }).click();
  const confirm = ops.getByRole('button', { name: 'Reassign', exact: true });
  await expect(confirm).toBeDisabled();
  await ops.getByRole('textbox').fill('Rider reported a puncture (e2e)');
  await confirm.click();
  await expect(ops.getByText('Dispatching', { exact: true }).first()).toBeVisible();
  await ops.getByRole('link', { name: 'Audit' }).click();
  const row = ops.getByRole('row', { name: new RegExp(shortId(orderId).slice(1)) });
  await expect(row).toContainText('Reassign');
  await expect(row).toContainText('Rider reported a puncture (e2e)');
  await ops.screenshot({ path: '../../docs/screenshots/T27-audit-reassign.png' });

  gpsA.stop();
  gpsB.stop();
  await Promise.all([ctxA.close(), ctxB.close(), opsCtx.close()]);
});
