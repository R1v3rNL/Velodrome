// Pairs the simulated trainer and heart rate strap on the Devices tab, then races on them:
// the trainer's power drives your rider, the race sets the trainer's resistance for your gear and
// the draft, the heart rate shows and goes in the ride, and pausing hands the trainer back.
//   node build.mjs && node tests/devices.browser.mjs [screenshot-folder]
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
  localStorage.setItem('velodrome.raceSetup', JSON.stringify({ type: 'scratch', laps: 20, size: 10, autopilot: false, quality: 'low' }));
});
await page.goto(page_);

// Before pairing: the keyboard.
assert.match(await page.textContent('#race-devices'), /No trainer paired/);

await page.click('#tab-devices');
await page.click('#trainer-simulate');
await page.click('#hr-simulate');
await page.waitForTimeout(1500);
await page.click('#tab-race');
assert.match(await page.textContent('#race-devices'), /Power from Simulated trainer.*Heart rate from/);
await page.screenshot({ path: `${shots}/d1-setup-paired.png` });

// Watch what the race asks of the trainer.
await page.evaluate(() => {
  const d = window.veloDevices, resist = d.resist.bind(d), release = d.release.bind(d), target = d.target.bind(d);
  window.calls = { resist: [], target: [], release: 0 };
  d.target = w => { window.calls.target.push({ w, rpm: window.veloDevices.trainer()?.cadence, draft: window.veloGame.race?.player?.draft ?? 0 }); target(w); };
  d.resist = (cw, crr) => { window.calls.resist.push({ cw, crr, draft: window.veloGame.race?.player?.draft ?? 0 }); resist(cw, crr); };
  d.release = () => { window.calls.release++; release(); };
});
await page.click('#race-start');
await page.waitForTimeout(6000);

// (The load builds up gradually: headless Chrome runs at a frame or so a second, so give it time.)
await page.waitForFunction(() => window.calls.target.some(c => c.w > 100), null, { timeout: 180000 });
const state = await page.evaluate(() => {
  const g = window.veloGame, me = g.race.player, t = window.veloDevices.trainer();
  return { input: g.race.input.power / g.scale, trainer: t.power, live: t.live, myPower: me.power, hr: document.getElementById('hud-hr').textContent, hrShown: !document.getElementById('hud-hr-box').hidden, calls: window.calls };
});
console.log(state.input, state.trainer, state.calls.target.slice(-3));
assert.ok(state.live, 'the trainer is live');
assert.ok(Math.abs(state.input - state.trainer) < 40 && state.input > 50, 'your power comes from the trainer (readings arrive between frames)');
// The trainer is held at the watts the gear costs at your cadence (ERG).
assert.ok(state.calls.target.length > 0, 'the race set the trainer resistance');
assert.ok(state.calls.target.every(c => c.w >= 0 && c.w < 1500), 'sensible targets');
assert.ok(state.calls.target.some(c => c.w > 100), `real resistance at race cadence (${state.calls.target.slice(-3).map(c => Math.round(c.w) + ' W at ' + c.rpm + ' rpm')})`);
assert.ok(state.hrShown && Number(state.hr) > 40, 'heart rate on screen');
await page.screenshot({ path: `${shots}/d2-racing-on-trainer.png` });

// Pause: the trainer goes back to light resistance.
await page.keyboard.press('p');
await page.waitForTimeout(300);
assert.ok(await page.evaluate(() => window.calls.release) > 0, 'pausing releases the trainer');

// The ride file gets the heart rate.
const withHr = await page.evaluate(() => window.veloGame.ride.recorder.samples.filter(s => s.hr > 0).length);
assert.ok(withHr > 0, 'heart rate in the ride file');

assert.deepEqual(errors, [], 'no page errors');
await browser.close();
console.log('devices browser test passed');
