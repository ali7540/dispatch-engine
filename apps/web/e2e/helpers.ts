// Shared e2e helpers: the fixture written by `e2e:prepare`, sign-in, blank map tiles, and a GPS driver that
// moves an emulated phone the way a real rider would (≤ 30 m/s, so the server's teleport check accepts it).
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Fixture {
  password: string;
  drop: LatLng;
  restaurant: { id: string; name: string; email: string; location: LatLng };
}

export const fixture = (): Fixture => JSON.parse(readFileSync(new URL('./.fixture.json', import.meta.url), 'utf8'));

/** 1×1 transparent PNG: OSM tiles are never fetched in tests (OSM tile policy; TESTING §5). */
const BLANK_TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

export async function newRoleContext(
  browser: Browser,
  opts: { mobile?: boolean; at?: LatLng } = {},
): Promise<BrowserContext> {
  const context = await browser.newContext({
    ...(opts.mobile ? { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true } : {}),
    ...(opts.at
      ? { geolocation: { latitude: opts.at.lat, longitude: opts.at.lng, accuracy: 10 }, permissions: ['geolocation'] }
      : {}),
  });
  await context.route(/tile\.openstreetmap\.org/, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: BLANK_TILE }),
  );
  return context;
}

// The API allows 10 logins per minute per IP (API §1.6, never loosened for tests). Every e2e login comes from
// one IP, so the suite throttles itself like a well-behaved client: logins are logged to a file (shared by all
// spec files) and we wait when the next one would exceed the limit.
const LOGIN_LOG = new URL('./.logins.json', import.meta.url);
const LOGINS_PER_MIN = 9; // one below the server's 10/min, as a margin

async function respectLoginLimit(): Promise<void> {
  let times: number[] = [];
  try {
    times = JSON.parse(readFileSync(LOGIN_LOG, 'utf8')) as number[];
  } catch {
    // first login of the run
  }
  const recent = times.filter((t) => Date.now() - t < 61_000);
  if (recent.length >= LOGINS_PER_MIN) await new Promise((r) => setTimeout(r, 61_000 - (Date.now() - recent[0]!)));
  writeFileSync(LOGIN_LOG, JSON.stringify([...recent.filter((t) => Date.now() - t < 61_000), Date.now()]));
}

export async function signIn(page: Page, email: string, password = fixture().password): Promise<void> {
  await respectLoginLimit();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}

/** API access token for setup steps that are not under test (does not touch any browser session). */
export async function apiToken(request: APIRequestContext, email: string): Promise<string> {
  await respectLoginLimit();
  const res = await request.post('/api/v1/auth/login', { data: { email, password: fixture().password } });
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { accessToken: string }).accessToken;
}

const EARTH_M = 6_371_000;
export function distanceM(a: LatLng, b: LatLng): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.sqrt(h));
}
export const northOf = (p: LatLng, m: number): LatLng => ({ lat: p.lat + m / 111_320, lng: p.lng });

/**
 * Drives the emulated phone GPS of one rider context. The rider app sends a ping at most every 3 s, so moves
 * are 60 m every 3.2 s (≈ 19 m/s), and a keep-alive wiggle (±1 m every 5 s) keeps the GPS fresh (≤ 30 s, INV-6).
 */
export class Gps {
  private here: LatLng;
  private wiggle: ReturnType<typeof setInterval> | null = null;
  private flip = false;

  constructor(
    private readonly context: BrowserContext,
    start: LatLng,
  ) {
    this.here = start;
  }

  get position(): LatLng {
    return this.here;
  }

  async set(p: LatLng): Promise<void> {
    this.here = p;
    await this.context.setGeolocation({ latitude: p.lat, longitude: p.lng, accuracy: 10 });
  }

  keepAlive(): void {
    this.wiggle ??= setInterval(() => {
      this.flip = !this.flip;
      void this.context
        .setGeolocation({ latitude: this.here.lat + (this.flip ? 0.00001 : 0), longitude: this.here.lng, accuracy: 10 })
        .catch(() => undefined);
    }, 5000);
  }

  stop(): void {
    if (this.wiggle) clearInterval(this.wiggle);
    this.wiggle = null;
  }

  async moveTo(target: LatLng, page: Page, stepM = 60, everyMs = 3200): Promise<void> {
    for (;;) {
      const d = distanceM(this.here, target);
      if (d <= stepM) break;
      const f = stepM / d;
      await this.set({
        lat: this.here.lat + (target.lat - this.here.lat) * f,
        lng: this.here.lng + (target.lng - this.here.lng) * f,
      });
      await page.waitForTimeout(everyMs);
    }
    await this.set(target);
    await page.waitForTimeout(everyMs); // let the app send the final position
  }
}

/** Last 6 characters, upper-case: how every screen shows an order id. */
export const shortId = (id: string) => `#${id.slice(-6).toUpperCase()}`;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Customer UI: set the address, open the fixture restaurant, add one dish, place the order. Returns the order id. */
export async function placeOrderAsCustomer(
  page: Page,
  f: Fixture,
  address = 'Flat 4B, Lake View Apartments',
): Promise<string> {
  await page.goto('/customer');
  await page.getByLabel('Address (flat, building, landmark)').fill(address);
  await page.getByRole('link', { name: new RegExp(escapeRe(f.restaurant.name)) }).click();
  await page.getByRole('button', { name: /^Add / }).first().click();
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page).toHaveURL(/\/customer\/orders\/[0-9a-f-]{36}$/);
  return page.url().split('/').at(-1)!;
}
