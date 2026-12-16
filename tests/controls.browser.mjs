// The Zwift Ride controls and the Bluetooth check, in headless Chrome, against a stand-in for Web
// Bluetooth: a fake Zwift Ride (answers "RideOn", sends real 0x23 key pad messages) and a fake
// pair of headphones for the check. Pairs, presses buttons, moves the paddles, runs the check, then
// starts a race with A and steers, sprints and changes camera from the controls.
//   node build.mjs && node tests/controls.browser.mjs [screenshot dir]
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.argv[2];
const page_ = new URL('../dist/velodrome.html', import.meta.url).href;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));

await page.addInitScript(() => {
  localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
  localStorage.setItem('velodrome.raceSetup', JSON.stringify({ type: 'scratch', laps: 10, size: 8, autopilot: false, quality: 'low', track: 'standard', voice: 'classic' }));
  const norm = u => (typeof u === 'number' ? u.toString(16).padStart(8, '0') + '-0000-1000-8000-00805f9b34fb' : u.toLowerCase());
  class Char extends EventTarget {
    constructor(uuid, read) { super(); this.uuid = norm(uuid); this.read = read; this.writes = []; }
    async startNotifications() { return this; }
    async readValue() { return new DataView(Uint8Array.from(this.read ?? [0]).buffer); }
    async writeValueWithResponse(data) { this.writes.push([...data]); this.onWrite?.([...data]); }
    push(bytes) { this.value = new DataView(Uint8Array.from(bytes).buffer); this.dispatchEvent(new Event('characteristicvaluechanged')); }
  }
  const service = (uuid, chars) => ({ uuid: norm(uuid), async getCharacteristic(c) { const x = chars.find(ch => ch.uuid === norm(c)); if (!x) throw new DOMException('No characteristic', 'NotFoundError'); return x; } });
  const device = (name, services) => {
    const d = new EventTarget();
    d.id = name; d.name = name;
    d.gatt = {
      connected: false,
      async connect() { this.connected = true; return this; },
      disconnect() { this.connected = false; d.dispatchEvent(new Event('gattserverdisconnected')); },
      async getPrimaryService(u) { const s = services.find(x => x.uuid === norm(u)); if (!s) throw new DOMException('No service', 'NotFoundError'); return s; },
      async getPrimaryServices() { return services; },
    };
    return d;
  };
  // The Zwift Ride's left controller.
  const keys = new Char('00000002-19ca-4651-86e5-fa29dcdd09d1');
  const reply = new Char('00000004-19ca-4651-86e5-fa29dcdd09d1');
  const control = new Char('00000003-19ca-4651-86e5-fa29dcdd09d1');
  control.onWrite = b => { if (String.fromCharCode(...b) === 'RideOn') setTimeout(() => reply.push([...'RideOn'].map(c => c.charCodeAt(0)).concat([1, 3])), 5); };
  const ride = device('Zwift SF2', [service(0xfc82, [keys, reply, control]), service(0x180f, [new Char(0x2a19, [87])])]);
  // Headphones, for the Bluetooth check.
  const phones = device('Test Headphones', [service(0x180f, [new Char(0x2a19, [64])]), service(0x180a, [new Char(0x2a29, [...'Acme Audio'].map(c => c.charCodeAt(0))), new Char(0x2a24, [...'Buds 2'].map(c => c.charCodeAt(0)))])]);
  const bt = new EventTarget();
  bt.getAvailability = async () => true;
  bt.requestDevice = async o => (o.acceptAllDevices ? phones : ride);
  Object.defineProperty(navigator, 'bluetooth', { value: bt, configurable: true });
  // A key pad message: active-low button bitmap, then the two paddles.
  const varint = n => { const out = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 0x80; out.push(b); } while (n); return out; };
  const zz = v => (v < 0 ? -2 * v - 1 : 2 * v);
  const BITS = { left: 0x1, up: 0x2, right: 0x4, down: 0x8, a: 0x10, b: 0x20, y: 0x40, z: 0x100, shiftUpLeft: 0x200, shiftDownLeft: 0x400, dropLeft: 0x800, shiftUpRight: 0x2000, shiftDownRight: 0x4000, dropRight: 0x10000 };
  window.__ride = {
    control,
    send(buttons = [], left = 0, right = 0) {
      const mask = (0xffffffff & ~buttons.reduce((m, b) => m | BITS[b], 0)) >>> 0;
      const entry = (loc, v) => { const e = [0x08, loc, 0x10, ...varint(zz(v))]; return [0x0a, e.length, ...e]; };
      const group = [...entry(0, left), ...entry(1, right), ...entry(2, 0), ...entry(3, 0)];
      keys.push([0x23, 0x08, ...varint(mask), 0x12, group.length, ...group]);
    },
  };
});

await page.goto(page_);
await page.click('#tab-devices');
await page.click('#controls-choose');
await page.waitForFunction(() => document.getElementById('controls-status').textContent === 'Connected', null, { timeout: 5000 });
assert.deepEqual(await page.evaluate(() => window.__ride.control.writes[0]), [...'RideOn'].map(c => c.charCodeAt(0)), 'RideOn written');
await page.waitForFunction(() => document.getElementById('controls-battery').textContent === '87%', null, { timeout: 3000 });

// Buttons and paddles light up the controls test.
await page.evaluate(() => window.__ride.send(['a', 'shiftUpRight'], -60, 35));
await page.waitForTimeout(400);
const lit = await page.evaluate(() => [...document.querySelectorAll('#pad-card .key.on')].map(k => k.dataset.btn).sort());
assert.deepEqual(lit, ['a', 'shiftUpRight'], 'pressed buttons light up');
assert.equal(await page.textContent('#paddle-left-text'), '-60');
assert.equal(await page.textContent('#paddle-right-text'), '35');
const lastBtn = await page.textContent('#controls-last');
assert.ok(['A', 'Right +'].includes(lastBtn), `last button shown (${lastBtn})`);

// The Bluetooth check, with the headphones.
await page.click('#check-run');
await page.waitForFunction(() => document.getElementById('check-verdict').dataset.tone === 'ok', null, { timeout: 5000 });
const steps = await page.evaluate(() => [...document.querySelectorAll('#check-steps li')].map(li => li.dataset.state));
assert.deepEqual(steps, ['ok', 'ok', 'ok', 'ok', 'ok', 'ok'], 'every check step passes');
const chips = await page.evaluate(() => [...document.querySelectorAll('#check-services span')].map(s => s.textContent));
assert.ok(chips.includes('Battery') && chips.includes('Device information'), `services named (${chips})`);
assert.match(await page.textContent('#check-steps [data-step="details"] span'), /Acme Audio, Buds 2, battery 64%/);
if (shots) await page.screenshot({ path: `${shots}/devices.png`, fullPage: true });
await page.evaluate(() => window.__ride.send([], 0, 0));

// A on the Race tab starts the race.
await page.click('#tab-race');
await page.evaluate(() => window.__ride.send(['a']));
await page.evaluate(() => window.__ride.send([]));
await page.waitForFunction(() => window.veloGame?.running && window.veloGame.race, null, { timeout: 90000 });
// Steer up the track with the right paddle, through the neutral lap and into the race.
const lat0 = await page.evaluate(() => window.veloGame.race.player.lat);
await page.evaluate(() => window.__ride.send([], 0, 90));
// (Headless drawing is slow: wait for three seconds of race time, not of clock time.)
const t0 = await page.evaluate(() => window.veloGame.race.t);
await page.waitForFunction(t => window.veloGame.race.t > t + 3, t0, { timeout: 120000 });
const lat1 = await page.evaluate(() => window.veloGame.race.player.lat);
assert.ok(lat1 > lat0 + 0.3, `the right paddle steers up the track (${lat0.toFixed(2)} -> ${lat1.toFixed(2)})`);
// Swapped, the same push brakes instead.
await page.evaluate(() => window.__ride.send([], 0, 0));
const sprint = await page.evaluate(async () => { window.__ride.send(['dropRight']); await new Promise(r => setTimeout(r, 300)); const s = window.veloGame.race.input.sprint; window.__ride.send([]); return s; });
assert.equal(sprint, true, 'RB sprints');
// Y changes camera, Z shows the leaders, A pauses.
const cam0 = await page.evaluate(() => window.veloGame.scene.cameraMode);
await page.evaluate(() => { window.__ride.send(['y']); window.__ride.send([]); window.__ride.send(['z']); window.__ride.send([]); });
// (The HUD redraws every other frame: headless, that can take a couple of seconds.)
await page.waitForFunction(() => !document.getElementById('hud-leaders').hidden, null, { timeout: 20000 }).catch(() => {});
const after = await page.evaluate(() => ({ cam: window.veloGame.scene.cameraMode, leaders: !document.getElementById('hud-leaders').hidden }));
assert.notEqual(after.cam, cam0, 'Y changes camera');
assert.equal(after.leaders, true, 'Z shows the leaders');
if (shots) await page.screenshot({ path: `${shots}/race-controls.png` });
await page.evaluate(() => { window.__ride.send(['a']); window.__ride.send([]); });
await page.waitForTimeout(400);
assert.equal(await page.evaluate(() => window.veloGame.paused), true, 'A pauses');

// Behind a derny the paddles' brakes ask the pilot for pace: right faster, left slower.
await page.evaluate(() => { const g = window.veloGame; g.setPaused(false); g.quit(); g.setup.type = 'derny'; g.setup.laps = 10; g.start(); });
await page.waitForFunction(() => window.veloGame.race?.myDerny, null, { timeout: 90000 });
const ask0 = await page.evaluate(() => window.veloGame.race.dernyAsk * 3.6);
await page.evaluate(() => window.__ride.send([], 0, -90));
await page.waitForFunction(a => window.veloGame.race.dernyAsk * 3.6 >= a + 1.5, ask0, { timeout: 30000 });   // once, then again while held
await page.evaluate(() => window.__ride.send([], 0, 0));
const ask1 = await page.evaluate(() => window.veloGame.race.dernyAsk * 3.6);
assert.equal(await page.evaluate(() => window.veloGame.race.input.brake), 0, 'behind the derny the brake paddle does not brake');
await page.evaluate(() => window.__ride.send([], -90, 0));
await page.waitForFunction(a => window.veloGame.race.dernyAsk * 3.6 <= a - 1, ask1, { timeout: 30000 });
await page.evaluate(() => window.__ride.send([], 0, 0));
console.log(`derny pace asked: ${ask0.toFixed(0)} -> ${ask1.toFixed(0)} (right brake) -> ${(await page.evaluate(() => window.veloGame.race.dernyAsk * 3.6)).toFixed(0)} (left brake)`);

// In a madison the paddles' brakes tell your partner how to ride his next turn: right hard, left easy.
await page.evaluate(() => { const g = window.veloGame; g.quit(); g.setup.type = 'madison'; g.setup.laps = 20; g.setup.size = 8; g.start(); });
await page.waitForFunction(() => window.veloGame.race?.madison, null, { timeout: 90000 });
await page.evaluate(() => window.__ride.send([], 0, -90));
await page.waitForFunction(() => window.veloGame.race.teamCall === 'hard', null, { timeout: 30000 });
assert.equal(await page.evaluate(() => window.veloGame.race.input.brake), 0, 'in a madison the brake paddle does not brake');
await page.evaluate(() => window.__ride.send([], 0, 0));
await page.evaluate(() => window.__ride.send([], -90, 0));
await page.waitForFunction(() => window.veloGame.race.teamCall === 'easy', null, { timeout: 30000 });
await page.evaluate(() => window.__ride.send([], 0, 0));
console.log('madison partner calls: right brake hard, left brake easy');

assert.deepEqual(errors, [], 'no page errors');
await browser.close();
console.log('controls browser test passed');
