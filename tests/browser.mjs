// End-to-end check in headless Chromium with a fake Bluetooth stack and a fake clock.
// node build.mjs && node tests/browser.mjs [screenshot-folder]
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const page_ = new URL('../dist/velodrome.html', import.meta.url).href;
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });

function fakeBluetooth() {
  const fake = window.__fake = { writes: [], refuseOnce: false, silentWrites: false, devices: {} };
  const view = bytes => new DataView(Uint8Array.from(bytes).buffer);
  class Char extends EventTarget {
    constructor(read, write) { super(); this.read = read; this.write = write; }
    async startNotifications() { this.on = true; }
    async readValue() { return view(this.read); }
    emit(bytes) { this.value = view(bytes); this.dispatchEvent(new Event('characteristicvaluechanged')); }
    async writeValueWithResponse(data) { await this.write(data); }
  }
  function device(kind) {
    const d = new EventTarget();
    d.name = kind === 'trainer' ? 'KICKR CORE 2 TEST' : 'HRM-Pro TEST';
    d.downUntil = 0; d.silentUntil = 0; d.grade = 0; d.connects = 0;
    const data = new Char();
    const control = new Char(null, async bytes => {
      fake.writes.push([...bytes]);
      if (!d.gatt.connected) throw new DOMException('gone', 'NetworkError');
      if (bytes[0] === 0x11) d.grade = new DataView(bytes.buffer).getInt16(3, true) / 100;
      if (fake.silentWrites) return;
      let result = 1;
      if (fake.refuseOnce && bytes[0] === 0x11) { fake.refuseOnce = false; result = 5; }
      setTimeout(() => control.emit([0x80, bytes[0], result]), 30);
    });
    const services = kind === 'trainer'
      ? { 0x1826: { 0x2ad2: data, 0x2ad9: control, 0x2acc: new Char([0,0,0,0, 0x0c,0x20,0,0]), 0x2ad6: new Char([0,0, 100,0, 1,0]) } }
      : { 0x180d: { 0x2a37: data } };
    d.gatt = {
      connected: false,
      async connect() {
        if (Date.now() < d.downUntil) throw new DOMException('unreachable', 'NetworkError');
        this.connected = true; d.connects++; return this;
      },
      disconnect() { if (!this.connected) return; this.connected = false; setTimeout(() => d.dispatchEvent(new Event('gattserverdisconnected')), 0); },
      async getPrimaryService(id) {
        if (!services[id]) throw new DOMException('no service', 'NotFoundError');
        return { async getCharacteristic(c) { if (!services[id][c]) throw new DOMException('no characteristic', 'NotFoundError'); return services[id][c]; } };
      },
    };
    setInterval(() => {
      if (!d.gatt.connected || Date.now() < d.silentUntil) return;
      if (kind === 'trainer') {
        const power = Math.round(130 + d.grade * 55), rpm = 70;
        data.emit([0x44,0, 0x10,0x0e, rpm*2,0, power & 255, power >> 8]);
      } else data.emit([0x06, 128]);
    }, 500);
    fake.devices[kind] = d;
    return d;
  }
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: {
    async requestDevice(options) {
      if (fake.cancel) throw new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError');
      return device(JSON.stringify(options).includes('KICKR') ? 'trainer' : 'hr');
    },
  } });
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const problems = [];
async function open(viewport = { width: 1440, height: 900 }, fake = true) {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await context.newPage();
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  await page.clock.install();
  if (fake) await page.addInitScript(fakeBluetooth);
  await page.goto(page_);
  return page;
}
const run = (page, ms) => page.clock.runFor(ms);
const txt = (page, id) => page.locator('#' + id).textContent();
const shot = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }); };
const step = name => console.log('ok', name);

const page = await open();
// Profile
await page.fill('#in-ftp', '9'); await page.click('text=Save profile');
assert.match(await txt(page, 'err-ftp'), /80 to 500/);
assert.match(await txt(page, 'err-weight'), /body weight/);
await page.fill('#in-ftp', '250'); await page.fill('#in-weight', '78,5'); await page.fill('#in-p5s', '950');
await page.click('text=Save profile');
assert.equal(await txt(page, 'wkg'), '3.18');
await shot(page, '1-rider');
await page.reload();
assert.equal(await page.inputValue('#in-weight'), '78.5');
assert.equal(await page.getAttribute('#check-profile', 'data-done'), 'true');
step('profile validates, saves and reloads');

// Pairing
await page.click('#tab-devices');
await page.evaluate(() => { window.__fake.cancel = true; });
await page.click('#trainer-choose'); await run(page, 500);
assert.match(await txt(page, 'trainer-error'), /No device chosen/);
await page.evaluate(() => { window.__fake.cancel = false; });
await page.click('#trainer-choose'); await run(page, 1000);
await page.click('#hr-choose'); await run(page, 1500);
assert.equal(await txt(page, 'trainer-status'), 'Connected');
assert.equal(await txt(page, 'hr-status'), 'Connected');
assert.equal(await txt(page, 'hr-live'), '128 bpm');
const writes = () => page.evaluate(() => window.__fake.writes);
assert.deepEqual((await writes()).slice(0, 3), [[0], [7], [0x11,0,0,0,0,40,51]]);
await shot(page, '2-devices');
step('both devices pair, control is requested and resistance starts light');

// Ride and resistance
await page.click('#tab-ride');
await page.click('#start'); await run(page, 3000);
await page.evaluate(() => { window.__fake.refuseOnce = true; window.__fake.writes.length = 0; });
for (let i = 0; i < 4; i++) await page.click('#more');
await run(page, 4000);
let w = await writes();
const grades = w.filter(b => b[0] === 0x11).map(b => (b[3] | b[4] << 8) / 100);
assert.equal(grades.at(-1), 2);
assert.ok(grades.every((g, i) => i === 0 || g - grades[i - 1] <= 1.6), String(grades));
assert.ok(w.some(b => b[0] === 0), 'control re-requested after refusal');
assert.equal(await txt(page, 'headline'), 'Riding');
await shot(page, '3-riding');
step('resistance ramps and control is regained after a refusal');

// Trainer dropout and recovery
await page.evaluate(() => { const d = window.__fake.devices.trainer; d.downUntil = Date.now() + 6000; window.__fake.writes.length = 0; d.gatt.disconnect(); });
await run(page, 1500);
assert.equal(await txt(page, 'headline'), 'Paused: trainer signal lost');
const frozen = await txt(page, 'time');
await shot(page, '4-dropout');
await run(page, 4000);
assert.equal(await txt(page, 'time'), frozen);
for (let i = 0; i < 60 && !(await txt(page, 'headline')).startsWith('Resuming'); i++) await run(page, 250);
assert.match(await txt(page, 'headline'), /^Resuming in/);
await run(page, 5000);
assert.equal(await txt(page, 'headline'), 'Riding');
w = await writes();
assert.deepEqual(w[0], [0], 'asks for control again');
assert.equal((w.at(-1)[3] | w.at(-1)[4] << 8) / 100, 2, 'target restored');
assert.match(await txt(page, 'dropout-summary'), /1 dropout, all recovered/);
step('trainer dropout pauses, reconnects, counts down and restores resistance');

// Silent heart rate strap
await page.evaluate(() => { window.__fake.devices.hr.silentUntil = Date.now() + 9000; });
await run(page, 7000);
assert.equal(await txt(page, 'headline'), 'Paused: heart rate signal lost');
await run(page, 8000);
assert.equal(await txt(page, 'headline'), 'Riding');
step('silent strap pauses and resumes');

// User pause releases resistance
await page.evaluate(() => { window.__fake.writes.length = 0; });
await page.click('#pause'); await run(page, 2000);
assert.deepEqual((await writes()), [[0x11,0,0,0,0,40,51]]);
assert.ok(await page.isDisabled('#test-start'));
await page.click('#pause'); await run(page, 5000);
assert.equal(await txt(page, 'headline'), 'Riding');
step('pause releases to light and resume restores');

// Resistance test
await page.click('#test-start'); await run(page, 50000);
await shot(page, '5-testing');
await run(page, 55000);
assert.match(await txt(page, 'test-text'), /Resistance responds/);
assert.equal(await page.getAttribute('#check-resistance', 'data-done'), 'true');
assert.equal(await txt(page, 'target'), '2.0');
step('resistance test passes and restores the previous target');

// 20 minutes
await page.clock.runFor(20 * 60 * 1000);
assert.equal(await page.getAttribute('#check-ride', 'data-done'), 'true');
await page.click('#end'); await run(page, 2000);
assert.equal(await txt(page, 'headline'), 'Ride finished');
const w2 = await writes();
assert.deepEqual(w2.at(-1), [0x11,0,0,0,0,40,51]);
await shot(page, '6-finished');
const [download] = await Promise.all([page.waitForEvent('download'), page.click('#report')]);
const report = JSON.parse(readFileSync(await download.path(), 'utf8'));
assert.equal(report.ride.dropouts.length, 2);
assert.ok(report.passed.ride && report.passed.resistance);
assert.ok(report.samples.length > 1150, String(report.samples.length));
assert.ok(report.devices.trainer.rawSamples.length > 0);
step('20-minute ride passes and the report downloads');

// A trainer that stops answering
await page.evaluate(() => { window.__fake.silentWrites = true; });
await page.click('#more'); await run(page, 5000);
assert.match(await txt(page, 'resistance-note'), /No reply/);
await page.evaluate(() => { window.__fake.silentWrites = false; }); await run(page, 6000);
step('missing replies are reported');

// Disconnect releases and stays disconnected
await page.click('#tab-devices'); await page.click('#trainer-disconnect'); await run(page, 20000);
assert.equal(await txt(page, 'trainer-status'), 'Not connected');
assert.equal(await page.evaluate(() => window.__fake.devices.trainer.gatt.connected), false);
step('disconnect is final');
await page.context().close();

// Simulator, no Bluetooth
const sim = await open({ width: 1440, height: 900 }, false);
await sim.evaluate(() => localStorage.clear()); await sim.reload();
await sim.click('#tab-devices');
await sim.click('#trainer-simulate'); await sim.click('#hr-simulate');
await sim.click('#tab-ride'); await sim.click('#start'); await run(sim, 60000);
await sim.click('#drop-trainer'); await run(sim, 2000);
assert.equal(await txt(sim, 'headline'), 'Paused: trainer signal lost');
await run(sim, 15000);
assert.equal(await txt(sim, 'headline'), 'Riding');
await sim.click('#drop-hr'); await run(sim, 20000);
assert.equal(await txt(sim, 'headline'), 'Riding');
await shot(sim, '7-simulated');
await sim.click('#test-start'); await run(sim, 105000);
assert.match(await txt(sim, 'test-text'), /Resistance responds/);
await run(sim, 20 * 60 * 1000);
assert.equal(await sim.getAttribute('#check-ride', 'data-done'), 'false');
assert.match(await txt(sim, 'check-ride-detail'), /simulator/);
assert.equal(await sim.getAttribute('#check-resistance', 'data-done'), 'false');
step('simulator works and does not count towards the checks');

const narrow = await open({ width: 390, height: 844 });
for (const tab of ['rider', 'devices', 'ride']) {
  await narrow.click('#tab-' + tab);
  assert.ok(await narrow.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${tab} overflows`);
}
await shot(narrow, '8-narrow');
step('no sideways scrolling on a narrow window');

await browser.close();
assert.deepEqual(problems, []);
console.log('All browser checks passed');
