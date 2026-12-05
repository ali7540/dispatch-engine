// T23 AC2: each demo role lands in its own area; a wrong-role URL redirects back home.
import { expect, test } from '@playwright/test';
import { signIn } from './helpers.ts';

const ROLES = [
  { email: 'customer4@demo.local', home: '/customer', heading: 'Restaurants near you', foreign: '/ops' },
  { email: 'restaurant1@demo.local', home: '/restaurant', heading: 'Orders', foreign: '/customer' },
  { email: 'rider4@demo.local', home: '/rider', heading: 'Shift', foreign: '/restaurant' },
  { email: 'ops1@demo.local', home: '/ops', heading: 'Live map', foreign: '/rider' },
];

for (const r of ROLES) {
  test(`${r.email} lands on ${r.home}; ${r.foreign} redirects back`, async ({ page }) => {
    await signIn(page, r.email);
    await expect(page).toHaveURL(new RegExp(`${r.home}$`));
    await expect(page.getByRole('heading', { name: r.heading })).toBeVisible();

    await page.goto(r.foreign); // full reload: also proves the refresh cookie restores the session
    await expect(page).toHaveURL(new RegExp(`${r.home}$`));

    // AC3 in a real browser: nothing in web storage.
    const stored = await page.evaluate(() => localStorage.length + sessionStorage.length);
    expect(stored).toBe(0);
  });
}
