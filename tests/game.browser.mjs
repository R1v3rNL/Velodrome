// Opens the race in headless Chromium, runs it a while and saves screenshots.
//   node build.mjs && node tests/game.browser.mjs [screenshot-folder]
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
  localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
  localStorage.setItem('velodrome.raceSetup', JSON.stringify({ type: 'scratch', laps: 20, size: 16, autopilot: true, quality: 'high' }));
});
await page.goto(page_);
await page.screenshot({ path: `${shots}/01-setup.png` });
assert.equal(await page.isVisible('#screen-race'), true, 'race tab opens first');
await page.click('#race-start');
await page.waitForTimeout(2500);
await page.screenshot({ path: `${shots}/02-start.png` });

const cam = async (mode, name, wait = 1500) => {
  await page.evaluate(m => { window.veloGame.scene.cameraMode = m; }, mode);
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `${shots}/${name}.png` });
};
// Speed the race up so the field is racing, not in the neutral lap.
await page.evaluate(() => { const g = window.veloGame; for (let i = 0; i < 60 * 70; i++) g.race.step(1 / 60); });
await cam('chase', '03-chase', 2000);
await cam('tv', '04-tv');
await cam('head', '05-head');
await cam('orbit', '06-orbit', 2500);
await page.evaluate(() => { const g = window.veloGame; g.scene.cameraMode = 'chase'; g.scene.lookBack = true; });
await page.waitForTimeout(1200);
await page.screenshot({ path: `${shots}/07-lookback.png` });
const state = await page.evaluate(() => { const r = window.veloGame.race; return { t: r.t, started: r.started, riders: r.riders.length, out: r.riders.filter(x => x.out).length }; });
console.log('race state', state);
console.log('draw', await page.evaluate(() => { const g = window.veloGame; const i = g.scene.renderer.info; i.autoReset = false; i.reset(); g.scene.render(g.race, 0.016); i.autoReset = true; return { calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures }; }));
// Run to the finish quickly and check the results appear.
await page.evaluate(() => { const g = window.veloGame; g.scene.lookBack = false; while (!g.race.finished && g.race.t < 3000) g.race.step(1 / 30); });
await page.waitForTimeout(4000);
await page.screenshot({ path: `${shots}/08-results.png` });
assert.equal(await page.isVisible('#results'), true, 'results show at the end');
// Ride it yourself: the keys move your rider.
await page.click('#results-back');
await page.evaluate(() => { const g = window.veloGame; g.setup.autopilot = false; });
await page.click('#race-start');
await page.evaluate(() => { const g = window.veloGame; for (let i = 0; i < 60 * 45; i++) g.race.step(1 / 60); });
// Move clear of the bunch first: in a two-wide bunch riders alongside can (rightly) block a move.
const before = await page.evaluate(() => {
  const race = window.veloGame.race, r = race.player;
  r.s = Math.max(...race.riders.map(x => x.s)) + 40; r.lat = 0.45;
  return { lat: r.lat, reserve: r.reserve };
});
// Hold the keys, and step the race in the page so the test doesn't depend on the frame rate.
const stepFor = secs => page.evaluate(n => { const g = window.veloGame; g.running = false; for (let i = 0; i < n; i++) { g.race.input = { ...g.race.input, steer: g.keysForTest?.steer ?? 0, sprint: g.keysForTest?.sprint ?? false }; g.race.step(1 / 60); } g.running = true; g.last = performance.now(); }, Math.round(secs * 60));
await page.evaluate(() => { window.veloGame.keysForTest = { steer: 1, sprint: false }; });
await stepFor(1.5);
await page.evaluate(() => { window.veloGame.keysForTest = { steer: 0, sprint: true }; });
await stepFor(2.5);
const during = await page.evaluate(() => { const r = window.veloGame.race.player; return { lat: r.lat, power: r.power, sprinting: r.sprinting }; });
// And the real keys reach the game.
await page.keyboard.down(' ');
await page.waitForTimeout(600);
const keyed = await page.evaluate(() => window.veloGame.race.input.sprint);
await page.keyboard.up(' ');
assert.ok(keyed, 'space reaches the game');
await page.screenshot({ path: `${shots}/09-sprinting.png` });
console.log('player', before, during);
assert.ok(during.lat > before.lat + 0.3, 'right arrow steers up the track');
assert.ok(during.sprinting && during.power > 500, 'space sprints');
await page.keyboard.press('p');
assert.equal(await page.isVisible('#pause-menu'), true, 'P pauses');
await page.screenshot({ path: `${shots}/10-paused.png` });
console.log('errors', errors);
assert.deepEqual(errors, [], 'no page errors');
await browser.close();
console.log('game browser check passed');
