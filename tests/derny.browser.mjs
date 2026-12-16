// The derny race in headless Chrome: nine pairs at most, the roller gauge on screen with the gap and
// the shelter, and the steering moving you across the pocket (off the pilot's line, less shelter).
//   node build.mjs && node tests/derny.browser.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const page_ = new URL('../dist/velodrome.html', import.meta.url).href;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.addInitScript(() => {
  localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
  localStorage.setItem('velodrome.raceSetup', JSON.stringify({ type: 'derny', laps: 40, size: 16, autopilot: false, quality: 'low', track: 'standard', voice: 'classic', mode: 'single' }));
});
await page.goto(page_);
await page.click('#race-start');
await page.waitForFunction(() => window.veloGame?.race, null, { timeout: 60000 });
// Past the neutral lap, quickly (headless Chrome draws about a frame a second).
await page.evaluate(() => { const g = window.veloGame; for (let i = 0; i < 60 * 90 && !g.race.started; i++) g.race.step(1 / 60); for (let i = 0; i < 60 * 5; i++) g.race.step(1 / 60); });
const n = await page.evaluate(() => window.veloGame.race.dernies.length);
assert.equal(n, 9, 'nine dernies');
await page.waitForFunction(() => !document.getElementById('hud-derny').hidden, null, { timeout: 60000 });
const g = await page.evaluate(() => ({ gap: document.getElementById('dg-gap-text').textContent, shelter: document.getElementById('dg-shelter').textContent, draft: window.veloGame.race.player.draft }));
console.log(g);
assert.match(g.gap, /m$|touching|off the back/);
assert.match(g.shelter, /shelter \d+%/);
// Ride your own effort and steer to the right: the pocket is lost.
await page.evaluate(() => { const g = window.veloGame; g.running = false; for (let i = 0; i < 60 * 3; i++) { g.race.input = { ...g.race.input, follow: false, steer: 1 }; g.race.step(1 / 60); } g.running = true; g.last = performance.now(); });
await page.waitForTimeout(3000);
const off = await page.evaluate(() => { const r = window.veloGame.race; return { off: r.player.lat - r.myDerny.lat, draft: r.player.draft, bad: document.getElementById('dg-lat').dataset.bad }; });
console.log(off);
assert.ok(off.draft < 0.3, 'off the pilot\'s line: little shelter');
assert.equal(off.bad, 'true', 'the gauge shows it');
await page.screenshot({ path: '/tmp/derny-hud.png' });
assert.deepEqual(errors, []);
await browser.close();
console.log('derny browser test passed');
