// Madison in the browser: the change outline when you are in the race, and the mirror while you rest.
//   node build.mjs && node tests/madison.browser.mjs [screenshot-folder]
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const page_ = new URL('../dist/velodrome.html', import.meta.url).href;
const shots = process.argv[2] ?? 'shots';
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript(() => {
  localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 260, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
  localStorage.setItem('velodrome.raceSetup', JSON.stringify({ type: 'madison', laps: 60, size: 16, autopilot: false, quality: 'high', mirror: true }));
});
await page.goto(page_);
assert.equal(await page.getAttribute('#type-madison', 'aria-pressed'), 'true');
assert.match(await page.textContent('#set-size-out'), /8 pairs/);
await page.click('#race-start');
await page.waitForTimeout(1500);

// Ride in the race until your partner drops in, and stop with the outline a few metres ahead.
const found = await page.evaluate(() => {
  const g = window.veloGame, race = g.race, me = race.player;
  for (let i = 0; i < 60 * 900; i++) {
    race.step(1 / 60);
    const guide = race.changeGuide(me);
    if (guide && guide.distance > 2 && guide.distance < 6) return { t: race.t, d: guide.distance };
  }
  return null;
});
assert.ok(found, 'partner comes in for a change');
// Freeze the race for the picture (the game loop keeps drawing).
await page.evaluate(() => { const r = window.veloGame.race; r.realStep = r.step; r.step = () => {}; });
await page.waitForTimeout(1200);
await page.screenshot({ path: `${shots}/m1-change-outline.png` });
await page.waitForFunction(() => document.getElementById('hud-change').textContent.length > 0, null, { timeout: 30000 });
assert.match(await page.textContent('#hud-change'), /Change|Hold steady/);

// Now rest: wait until you are rolling round the top with your partner coming up behind.
await page.evaluate(() => { const r = window.veloGame.race; r.step = r.realStep; });
const resting = await page.evaluate(() => {
  const race = window.veloGame.race, me = race.player;
  for (let i = 0; i < 60 * 900; i++) {
    // Stay up at the top until the partner is close enough to show in the mirror.
    // You steer yourself while resting: ride up to the top and sit there.
    race.input = { ...race.input, dropIn: false, effort: 0.5, steer: me.role === 'resting' ? (me.lat < 4.6 ? 1 : me.lat > 5.0 ? -1 : 0) : 0 };
    race.step(1 / 60);
    const info = race.restInfo(me);
    if (info && info.phase === 'roll' && me.lat > 4.3 && info.ready && info.behind > 14 && info.behind < 30) return info;
  }
  return null;
});
assert.ok(resting, 'you rest and your partner comes round');
await page.evaluate(() => { const r = window.veloGame.race; r.realStep = r.step; r.step = () => {}; });
await page.waitForTimeout(1200);
await page.screenshot({ path: `${shots}/m2-resting-mirror.png` });
assert.match(await page.textContent('#hud-change'), /Drop in|Partner/);

// Mirror toggles off with R.
await page.keyboard.press('r');
await page.waitForTimeout(400);
assert.equal(await page.getAttribute('#game', 'data-mirror'), 'off');
await page.keyboard.press('r');
await page.evaluate(() => { const g = window.veloGame; g.scene.cameraMode = 'tv'; });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${shots}/m3-tv.png` });
console.log('change at', found, 'resting', resting);
assert.deepEqual(errors, [], 'no page errors');
await browser.close();
console.log('madison browser test passed');
