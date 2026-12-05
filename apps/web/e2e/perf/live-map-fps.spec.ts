// T27 AC1: with 10k riders in the live index the ops map stays interactive (≥ 30 fps while panning).
// Puts 10k riders into the TEST Redis, opens the live map zoomed out over the city, then drags the map
// for 5 s while counting animation frames in the page.
import { execSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { newRoleContext, signIn } from '../helpers.ts';

test('perf: ops live map ≥ 30 fps while panning with 10k riders', async ({ browser }) => {
  execSync('npm run -w @de/server e2e:perf-riders -- 10000', { cwd: '../..', stdio: 'inherit' });
  const ctx = await newRoleContext(browser, {});
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, 'ops2@demo.local');
  await expect(page.getByRole('heading', { name: 'Live map' })).toBeVisible();
  // Wait until a full snapshot is drawn (up to 5,000 riders per viewport, API §10).
  await expect
    .poll(async () => Number((await page.getByText(/riders in view/).textContent())?.match(/(\d+) riders/)?.[1] ?? 0), {
      timeout: 20_000,
    })
    .toBeGreaterThan(3000);
  const ridersInView = Number((await page.getByText(/riders in view/).textContent())?.match(/(\d+) riders/)?.[1]);

  const map = page.locator('.leaflet-container');
  const box = (await map.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    const tick = (t: number) => {
      w.__frames.push(t);
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  // 5 s of continuous panning: drag back and forth.
  const started = Date.now();
  let dir = 1;
  while (Date.now() - started < 5000) {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 250 * dir, cy + 120 * dir, { steps: 25 });
    await page.mouse.up();
    dir = -dir;
  }
  const frames = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__stop = true;
    return w.__frames;
  });
  const seconds = (frames.at(-1)! - frames[0]!) / 1000;
  const fps = (frames.length - 1) / seconds;
  const gaps = frames.slice(1).map((t, i) => t - frames[i]!);
  const worstFrameMs = Math.max(...gaps);
  const result = {
    ridersInView,
    seconds: +seconds.toFixed(2),
    fps: +fps.toFixed(1),
    worstFrameMs: +worstFrameMs.toFixed(1),
  };
  test.info().annotations.push({ type: 'measurement', description: JSON.stringify(result) });
  await page.screenshot({ path: '../../docs/screenshots/T27-live-map-10k.png' });
  expect(fps).toBeGreaterThanOrEqual(30);
  await ctx.close();
});
