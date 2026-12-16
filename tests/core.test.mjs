// node build.mjs && node --test tests/core.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const names = ['parseIndoorBikeData','parseHeartRate','parseCyclingPower','CrankCadence','parseTargetFeatures','parseRange',
  'encodeCommand','parseControlResponse','validateProfile','effort','profileWarnings','ResistanceController','ResistanceTest','RideSession','formatTime','parseRideKeypad','parseCsc','CscCalculator','estimatedPower'];
const context = vm.createContext({});
vm.runInContext(readFileSync(new URL('../build/core.js', import.meta.url), 'utf8') + `\n;globalThis.api={${names}}`, context);
const A = context.api;
const view = (...b) => new DataView(Uint8Array.from(b).buffer);
const plain = v => JSON.parse(JSON.stringify(v));

test('bike data: speed, cadence, power', () => {
  // flags 0x0044: speed (bit 0 clear), cadence, power
  assert.deepEqual(plain(A.parseIndoorBikeData(view(0x44,0, 0xac,0x0d, 180,0, 0xfa,0))), { speed: 35, cadence: 90, power: 250 });
});
test('bike data: skips distance and resistance, reads negative power', () => {
  const r = A.parseIndoorBikeData(view(0x71,0, 1,2,3, 5,0, 0xff,0xff));
  assert.deepEqual(plain(r), { power: -1 });
});
test('bike data: short packet does not throw', () => {
  assert.deepEqual(plain(A.parseIndoorBikeData(view(0x44,0, 0xac))), {});
  assert.deepEqual(plain(A.parseIndoorBikeData(view(0))), {});
});
test('heart rate formats and contact', () => {
  assert.equal(A.parseHeartRate(view(0x00, 142)).bpm, 142);
  assert.equal(A.parseHeartRate(view(0x01, 0x2c, 0x01)).bpm, 300);
  assert.equal(A.parseHeartRate(view(0x04, 80)).bpm, null);   // contact supported, not detected
  assert.equal(A.parseHeartRate(view(0x06, 80)).bpm, 80);
  assert.equal(A.parseHeartRate(view(0x00, 0)).bpm, null);
  assert.equal(A.parseHeartRate(view(0x01, 5)).bpm, null);
});
test('crank cadence, including counter wrap and stop', () => {
  const p = A.parseCyclingPower(view(0x20,0, 200,0, 10,0, 0,4));
  assert.deepEqual(plain(p), { power: 200, crankRevs: 10, crankTime: 1024 });
  const c = new A.CrankCadence();
  c.update(65535, 65000, 0);
  c.update(1, (65000 + 1365) % 65536, 1000);  // 2 revs in 1.333 s
  assert.ok(Math.abs(c.value(1000) - 90) < 0.1);
  assert.equal(c.value(4000), 0);
});
test('features and ranges', () => {
  assert.deepEqual(plain(A.parseTargetFeatures(view(0,0,0,0, 0x0c,0x20,0,0))), { level: true, power: true, grade: true });
  assert.deepEqual(plain(A.parseRange(view(0,0, 0xe8,3, 1,0), 0.1)), { min: 0, max: 100, step: 0.1 });
});
test('control point encoding', () => {
  assert.deepEqual([...A.encodeCommand({ mode: 'grade', value: 1.5 })], [0x11, 0,0, 150,0, 40, 51]);
  assert.deepEqual([...A.encodeCommand({ mode: 'grade', value: -2 })], [0x11, 0,0, 0x38,0xff, 40, 51]);
  assert.deepEqual([...A.encodeCommand({ mode: 'level', value: 4.5 })], [0x04, 45]);
  assert.deepEqual([...A.encodeCommand({ mode: 'power', value: 300 })], [0x05, 0x2c, 0x01]);
  assert.deepEqual(plain(A.parseControlResponse(view(0x80, 0x11, 1))), { opcode: 17, result: 1 });
  assert.equal(A.parseControlResponse(view(0x11, 1, 1)), null);
});
test('profile validation, estimates and warnings', () => {
  const bad = A.validateProfile({ ftp: '', weight: 'x' }, 'now');
  assert.equal(bad.profile, null);
  assert.ok(bad.errors.ftp && bad.errors.weight);
  const { profile } = A.validateProfile({ ftp: '250', weight: '72,5' }, 'now');
  assert.equal(profile.weight, 72.5);
  assert.equal(profile.p5s, null);
  assert.deepEqual(plain(A.effort(profile, 'p5s')), { value: 875, estimated: true });
  assert.equal(A.profileWarnings(profile).length, 0);
  assert.equal(A.profileWarnings({ ...profile, p5m: 200 }).length, 1);
});
test('resistance ramps gradually and is rate limited', () => {
  const r = new A.ResistanceController();
  r.targets.grade = 6;
  const sent = [];
  for (let t = 0; t <= 6000; t += 250) { const c = r.tick(t); if (c) sent.push([t, c.value]); }
  for (let i = 1; i < sent.length; i++) {
    assert.ok(sent[i][0] - sent[i-1][0] >= 500);
    assert.ok(sent[i][1] - sent[i-1][1] <= 1.55);
  }
  assert.equal(sent.at(-1)[1], 6);
  r.reset();
  assert.equal(r.tick(7000).value, 0);
});
test('resistance test passes when force rises, and reports failures', () => {
  const run = (force, ok = true) => {
    const t = new A.ResistanceTest(); t.commandResult(ok, 'accepted');
    while (!t.done) t.tick(250, { cadence: 70, power: force(t.grade) });
    return t.result().outcome;
  };
  assert.equal(run(g => 150 + g * 60), 'passed');
  assert.equal(run(() => 150), 'inconclusive');
  assert.equal(run(g => 150 + g * 60, false), 'failed');
});
test('session pauses on signal loss and resumes after a countdown', () => {
  const s = new A.RideSession();
  s.signal('trainer', false, 0);
  assert.equal(s.start(0), false);
  s.signal('trainer', true, 0);
  assert.equal(s.start(0), true);
  s.tick(1000);
  s.signal('hr', false, 2000);
  assert.equal(s.state, 'paused');
  assert.equal(s.resume(), false);
  s.tick(5000);
  assert.equal(s.elapsedMs, 2000);
  s.signal('hr', true, 6000);
  assert.equal(s.state, 'countdown');
  assert.equal(s.dropouts[0].recoveredAfterMs, 4000);
  for (let t = 6250; t <= 10000; t += 250) s.tick(t);
  assert.equal(s.state, 'running');
  assert.equal(s.elapsedMs, 3000);
  assert.equal(s.unrecovered, 0);
});
test('user pause stays paused; unrecovered dropout survives ending the ride', () => {
  const s = new A.RideSession();
  s.start(0); s.pause(1000);
  s.signal('trainer', false, 2000); s.signal('trainer', true, 3000);
  assert.equal(s.state, 'paused');
  s.signal('hr', false, 4000); s.end(5000); s.signal('hr', true, 6000);
  assert.equal(s.unrecovered, 1);
});
test('sleep gaps are not counted', () => {
  const s = new A.RideSession(); s.start(0); s.tick(600000);
  assert.equal(s.elapsedMs, 5000);
  assert.equal(A.formatTime(1200000), '20:00');
});

// ---------------------------------------------------------------- Zwift Ride controls

const varint = n => { const out = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 0x80; out.push(b); } while (n); return out; };
const zz = v => (v < 0 ? -2 * v - 1 : 2 * v);
const msg = (...fields) => fields.flat();
const lenField = (tag, body) => [tag, ...varint(body.length), ...body];
const paddle = (loc, value) => msg(0x08, varint(loc), 0x10, varint(zz(value)));
const mask = (...bits) => (0xffffffff & ~bits.reduce((a, b) => a | b, 0)) >>> 0;

test('zwift ride: the published example, left arrow pressed', () => {
  const k = A.parseRideKeypad(view(0x23, 0x08, 0xfe, 0xff, 0xff, 0xff, 0x0f));
  assert.deepEqual(plain(k.pressed), ['left']);
  assert.equal(k.left, 0); assert.equal(k.right, 0);
});

test('zwift ride: nothing pressed, and not a key pad message', () => {
  assert.deepEqual(plain(A.parseRideKeypad(view(0x23, 0x08, ...varint(0xffffffff))).pressed), []);
  assert.equal(A.parseRideKeypad(view(0x19, 0x08, 0x00)), null);
  assert.equal(A.parseRideKeypad(view()), null);
});

test('zwift ride: buttons on both halves at once', () => {
  const k = A.parseRideKeypad(view(0x23, 0x08, ...varint(mask(0x10, 0x2000, 0x800, 0x10000))));
  assert.deepEqual(plain(k.pressed).sort(), ['a', 'dropLeft', 'dropRight', 'shiftUpRight']);
});

test('zwift ride: analog paddles, nested as field 2 holding the entries', () => {
  const group = msg(lenField(0x0a, paddle(0, -64)), lenField(0x0a, paddle(1, 37)), lenField(0x0a, paddle(2, 0)), lenField(0x0a, paddle(3, 0)));
  const k = A.parseRideKeypad(view(0x23, 0x08, ...varint(0xffffffff), ...lenField(0x12, group)));
  assert.equal(k.left, -64); assert.equal(k.right, 37);
});

test('zwift ride: analog paddles, one entry per field', () => {
  const k = A.parseRideKeypad(view(0x23, 0x08, ...varint(mask(0x4)), ...lenField(0x1a, paddle(0, 100)), ...lenField(0x1a, paddle(1, -100))));
  assert.deepEqual(plain(k.pressed), ['right']);
  assert.equal(k.left, 100); assert.equal(k.right, -100);
});

test('speed and cadence sensor: parses wheel and crank data, and works out speed and cadence across rollovers', () => {
  // flags 3: wheel revs 1000 (u32), wheel time 2048 (u16); crank revs 500, crank time 1024
  const m = A.parseCsc(view(0x03, 0xe8, 0x03, 0, 0, 0x00, 0x08, 0xf4, 0x01, 0x00, 0x04));
  assert.deepEqual({ ...m }, { wheelRevs: 1000, wheelTime: 2048, crankRevs: 500, crankTime: 1024 });
  assert.deepEqual({ ...A.parseCsc(view(0x02, 0x10, 0x00, 0x00, 0x04)) }, { crankRevs: 16, crankTime: 1024 });
  const c = new A.CscCalculator(2.105);
  c.add({ wheelRevs: 1000, wheelTime: 0 }, 0);
  // 5.28 wheel turns a second of 2.105 m is 40 km/h: 5 turns in 0.947 s
  c.add({ wheelRevs: 1005, wheelTime: 970 }, 1000);
  assert.ok(Math.abs(c.speed - 40) < 0.3, `speed ${c.speed}`);
  // across the time rollover (65535 -> small)
  c.add({ wheelRevs: 1010, wheelTime: 65000 }, 2000);
  c.add({ wheelRevs: 1015, wheelTime: (65000 + 970) % 65536 }, 3000);
  assert.ok(Math.abs(c.speed - 40) < 0.3, `speed after rollover ${c.speed}`);
  // 90 rpm: 3 turns in 2 s; crank revs rolling over 65535 -> 1
  c.add({ crankRevs: 65534, crankTime: 60000 }, 3000);
  c.add({ crankRevs: 1, crankTime: (60000 + 2048) % 65536 }, 5000);
  assert.ok(Math.abs(c.cadence - 90) < 0.5, `cadence ${c.cadence}`);
  // stopped: the same event repeated for more than 3 s reads zero
  c.add({ wheelRevs: 1015, wheelTime: (65000 + 970) % 65536 }, 4000);
  assert.ok(c.speed > 30, 'not zero straight away');
  c.add({ wheelRevs: 1015, wheelTime: (65000 + 970) % 65536 }, 6500);
  assert.equal(c.speed, 0);
});

test('estimated power from wheel speed follows the Kurt Kinetic fluid trainer curve', () => {
  assert.ok(Math.abs(A.estimatedPower(20 * 1.609344) - 258.2) < 0.5, `20 mph ${A.estimatedPower(32.18688)}`);
  assert.ok(Math.abs(A.estimatedPower(20 * 1.609344, 0.8) - 206.6) < 0.5);
  assert.equal(A.estimatedPower(0), 0);
});
