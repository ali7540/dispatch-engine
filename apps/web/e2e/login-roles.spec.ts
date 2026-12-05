// T23 AC2: each demo role lands in its own area; a wrong-role URL redirects back home.
import { expect, test } from '@playwright/test';

const PASSWORD = process.env['SEED_PASSWORD'] ?? '';

const ROLES = [
  { email: 'customer1@demo.local', home: '/customer', heading: 'Restaurants', foreign: '/ops' },
  { email: 'restaurant1@demo.local', home: '/restaurant', heading: 'Order queue', foreign: '/customer' },
  { email: 'rider1@demo.local', home: '/rider', heading: 'Shift', foreign: '/restaurant' },
  { email: 'ops1@demo.local', home: '/ops', heading: 'Live map', foreign: '/rider' },
];

test.beforeAll(() => {
  if (!PASSWORD) throw new Error('Set SEED_PASSWORD (same as in .env) to run the e2e tests');
});

for (const r of ROLES) {
  test(`${r.email} lands on ${r.home}; ${r.foreign} redirects back`, async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(r.email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(new RegExp(`${r.home}$`));
    await expect(page.getByRole('heading', { name: r.heading })).toBeVisible();

    await page.goto(r.foreign); // full reload: also proves the refresh cookie restores the session
    await expect(page).toHaveURL(new RegExp(`${r.home}$`));

    // AC3 in a real browser: nothing in web storage.
    const stored = await page.evaluate(() => localStorage.length + sessionStorage.length);
    expect(stored).toBe(0);
  });
}
