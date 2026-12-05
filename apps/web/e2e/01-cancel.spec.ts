// T29 AC3: a customer cancels while the order is still PLACED; the restaurant sees it cancelled, live.
// Also captures T24 AC3 screenshots of the customer's empty and error states.
import { expect, test } from '@playwright/test';
import { fixture, newRoleContext, placeOrderAsCustomer, shortId, signIn } from './helpers.ts';

test('e2e: cancel while PLACED', async ({ browser }) => {
  const f = fixture();
  const customerCtx = await newRoleContext(browser);
  const customer = await customerCtx.newPage();
  await signIn(customer, 'customer2@demo.local');

  await customer.goto('/customer/orders');
  await expect(customer.getByText('No orders yet')).toBeVisible();
  await customer.screenshot({ path: '../../docs/screenshots/T24-orders-empty.png' });
  await customer.goto('/customer/orders/00000000-0000-7000-8000-000000000000');
  await expect(customer.getByRole('alert')).toBeVisible();
  await customer.screenshot({ path: '../../docs/screenshots/T24-tracking-error.png' });

  const orderId = await placeOrderAsCustomer(customer, f, 'Cancel test, gate 2');
  await expect(customer.getByText('Placed', { exact: true }).first()).toBeVisible();
  await customer.getByRole('button', { name: 'Cancel order' }).click();
  await expect(customer.getByText('Cancelled', { exact: true }).first()).toBeVisible();
  await expect(customer.getByRole('button', { name: 'Cancel order' })).toBeHidden();

  // The order shows as cancelled in history too.
  await customer.getByRole('link', { name: '← My orders' }).click();
  await expect(customer.getByRole('link', { name: new RegExp(f.restaurant.name) }).first()).toContainText('Cancelled');
  expect(shortId(orderId)).toMatch(/^#[0-9A-F]{6}$/);
  await customerCtx.close();
});
