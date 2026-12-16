// Speed and cadence sensors (a Garmin-style speed sensor and cadence sensor, faked): both pair on the
// Devices tab, show speed, cadence and the power that wheel speed means, and with no smart trainer
// they drive your rider in a race, cadence on the HUD.
//   node build.mjs && node tests/sensor.browser.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const page_ = new URL('../dist/velodrome.html', import.meta.url).href;

function fakeSensors() {
  const view = bytes => new DataView(Uint8Array.from(bytes).buffer);
  class Char extends EventTarget {
    async startNotifications() {}
    emit(bytes) { this.value = view(bytes); this.dispatchEvent(new Event('characteristicvaluechanged')); }
  }
  let n = 0;
  function sensor(kind) {
    const d = new EventTarget();
    d.name = kind === 'speed' ? 'SPD-BLE0123' : 'CAD-BLE0456';
    const c = new Char();
    d.gatt = {
      connected: false,
      async connect() { this.connected = true; return this; },
      disconnect() { if (!this.connected) return; this.connected = false; setTimeout(() => d.dispatchEvent(new Event('gattserverdisconnected')), 0); },
      async getPrimaryService(id) { if (id !== 0x1816) throw new DOMException('no service', 'NotFoundError'); return { async getCharacteristic(x) { if (x !== 0x2a5b) throw new DOMException('no', 'NotFoundError'); return c; } }; },
    };
    // 36 km/h on a 2105 mm wheel: a turn every 0.2105 s. 90 rpm: a crank turn every 0.667 s.
    let revs = 1000, t = 0;
    const every = kind === 'speed' ? 210.5 : 666.7, ticks = every * 1.024;
    setInterval(() => {
      if (!d.gatt.connected) return;
      revs++; t = (t + ticks) % 65536; const tt = Math.round(t);
      if (kind === 'speed') c.emit([0x01, revs & 255, (revs >> 8) & 255, 0, 0, tt & 255, tt >> 8]);
      else c.emit([0x02, revs & 255, (revs >> 8) & 255, tt & 255, tt >> 8]);
    }, every);
    return d;
  }
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: {
    async requestDevice(o) {
      if (!JSON.stringify(o).includes('6166')) throw new DOMException('not a sensor request', 'NotFoundError');   // 0x1816
      return sensor(n++ === 0 ? 'speed' : 'cadence');
    },
  } });
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.addInitScript(fakeSensors);
await page.addInitScript(() => {
  localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
  localStorage.setItem('velodrome.raceSetup', JSON.stringify({ type: 'scratch', laps: 20, size: 8, autopilot: false, quality: 'low', voice: 'off' }));
});
await page.goto(page_);
await page.click('#tab-devices');
await page.click('#sensor-choose');
await page.waitForFunction(() => /Add another/.test(document.getElementById('sensor-choose').textContent), null, { timeout: 20000 });
await page.click('#sensor-choose');
await page.waitForFunction(() => document.getElementById('sensor-cadence').textContent !== '--' && document.getElementById('sensor-speed').textContent !== '--', null, { timeout: 30000 });
await page.waitForTimeout(2500);
const card = await page.evaluate(() => ({
  name: document.getElementById('sensor-name').textContent, status: document.getElementById('sensor-status').textContent,
  speed: Number(document.getElementById('sensor-speed').textContent), cadence: Number(document.getElementById('sensor-cadence').textContent), power: Number(document.getElementById('sensor-power').textContent),
}));
console.log(card);
assert.match(card.name, /SPD-BLE0123 \(speed\).*CAD-BLE0456 \(cadence\)/);
assert.ok(Math.abs(card.speed - 36) < 1.5, 'speed about 36 km/h');
assert.ok(Math.abs(card.cadence - 90) < 3, 'cadence about 90 rpm');
assert.ok(Math.abs(card.power - 332) < 25, 'about 332 W on the fluid trainer curve at 36 km/h');
// A smaller wheel setting reads slower.
await page.fill('#sensor-wheel', '2000'); await page.dispatchEvent('#sensor-wheel', 'change');
await page.waitForTimeout(2000);
const slower = Number(await page.textContent('#sensor-speed'));
assert.ok(slower < card.speed - 0.8 && slower > 32, `smaller wheel reads slower (${slower})`);
await page.fill('#sensor-wheel', '2105'); await page.dispatchEvent('#sensor-wheel', 'change');

// In a race, with no smart trainer: the sensors drive you.
await page.click('#tab-race');
assert.match(await page.textContent('#race-devices'), /Speed sensor \(estimated power\)/);
await page.click('#race-start');
await page.waitForFunction(() => window.veloGame?.race?.started, null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(6000);
const race = await page.evaluate(() => ({ input: window.veloGame.race.input.power / window.veloGame.scale, scale: window.veloGame.scale, shown: Number(document.getElementById('hud-power').textContent), cad: document.getElementById('hud-cadence').textContent }));
console.log(race);
assert.ok(race.input > 250 && race.input < 420, 'your power comes from the wheel speed');
assert.ok(Math.abs(race.shown - race.input) < 40, `the HUD shows your real watts (${race.shown})`);
assert.ok(Math.abs(Number(race.cad) - 90) < 4, 'your cadence reaches the race');
// Riding on a trainer (here the sensors): no energy bar, no effort setting, no keyboard help.
const shown = await page.evaluate(() => ['hud-reserve-box', 'hud-effort-box', 'hud-help-toggle', 'hud-gear-box', 'hud-cadence-box', 'hud-power', 'hud-speed', 'hud-position', 'hud-time'].map(id => getComputedStyle(document.getElementById(id)).display !== 'none'));
assert.deepEqual(shown, [false, false, false, false, false, true, true, true, true], 'trainer HUD: race information only');
assert.match(await page.textContent('#hud-time'), /^\d+:\d\d$/, 'race time');
assert.deepEqual(errors, [], 'no page errors');
await browser.close();
console.log('sensor browser test passed');
