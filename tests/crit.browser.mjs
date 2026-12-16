// The Red Hook crit in headless Chrome: the street circuit loads and races at night, Madison is off,
// the lap count suits a 1 km lap, and the crowd and festival music play.
//   node build.mjs && node tests/crit.browser.mjs [screenshot-folder]
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const page_ = new URL('../dist/velodrome.html', import.meta.url).href;
const shots = process.argv[2] ?? 'shots';
mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript(() => {
  localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 300, weight: 72, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
  localStorage.setItem('velodrome.raceSetup', JSON.stringify({ type: 'madison', laps: 40, size: 16, autopilot: true, quality: 'high', track: 'standard' }));
});
await page.goto(page_);
await page.click('#track-redhook');
assert.equal(await page.getAttribute('#track-redhook', 'aria-pressed'), 'true');
assert.equal(await page.isDisabled('#type-madison'), true, 'no madison on the street');
assert.equal(await page.getAttribute('#type-scratch', 'aria-pressed'), 'true', 'switched to a scratch race');
assert.match(await page.textContent('#set-laps-out'), /^\d+ laps, \d+ km/);
assert.equal(await page.getAttribute('#set-laps', 'step'), '5');
await page.screenshot({ path: `${shots}/k1-setup.png` });
await page.click('#race-start');
await page.waitForFunction(() => window.veloGame?.race?.track?.isStreet, null, { timeout: 90000 });
await page.waitForTimeout(3000);
await page.evaluate(() => { const g = window.veloGame; for (let i = 0; i < 60 * 60; i++) g.race.step(1 / 60); });
await page.waitForTimeout(2500);
await page.screenshot({ path: `${shots}/k2-racing.png` });
const st = await page.evaluate(() => {
  const g = window.veloGame;
  return { started: g.race.started, night: !!g.scene.venue.night, music: g.sound.music?.style ?? null, crowd: g.sound.level('crowd'), laps: document.getElementById('hud-laps').textContent };
});
console.log(st);
assert.ok(st.started && st.night, 'racing at night');
assert.equal(st.music, 'festival', 'festival music');
assert.ok(st.crowd > 0.001, 'the crowd is heard');
for (const m of ['tv', 'head', 'orbit']) { await page.evaluate(x => { window.veloGame.scene.cameraMode = x; }, m); await page.waitForTimeout(1500); await page.screenshot({ path: `${shots}/k3-${m}.png` }); }
assert.deepEqual(errors, [], 'no page errors');
await browser.close();
console.log('crit browser test passed');
