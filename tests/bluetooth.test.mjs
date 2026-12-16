// Pairing retries (connectSafely in devices.ts), from the built core+devices script: a failed, timed-out or abandoned connect always hangs up.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
const src = readFileSync(new URL('../build/core.js', import.meta.url), 'utf8') + readFileSync(new URL('../build/devices.js', import.meta.url), 'utf8');
const ctx = new Function('window', 'navigator', 'document', src + '; return { connectSafely };');
const { connectSafely } = ctx({ addEventListener() {} }, {}, { getElementById: () => null, querySelector: () => null, addEventListener() {} });
const mk = behaviour => { const g = { calls: 0, disconnect() { g.calls++; } }; g.connect = behaviour(g); return g; };
test('a failed, timed-out or abandoned Bluetooth connect always hangs up, so the device shows up again', async () => {
// 1. Rejects: hung up.
let g = mk(() => () => Promise.reject(new Error('GATT error')));
await assert.rejects(connectSafely(g, 500, 'x')); assert.ok(g.calls >= 1, 'rejected connect hung up');
// 2. Times out, then completes late: hung up again after it completes.
let finish; g = mk(gg => () => new Promise(r => { finish = () => r(gg); }));
await assert.rejects(connectSafely(g, 50, 'x')); const before = g.calls; finish(); await new Promise(r => setTimeout(r, 10));
assert.ok(before >= 1 && g.calls > before, 'late connect hung up');
// 3. Abandoned (you moved on): hung up.
g = mk(gg => () => Promise.resolve(gg));
await assert.rejects(connectSafely(g, 500, 'x', () => true)); assert.ok(g.calls >= 1, 'abandoned connect hung up');
// 4. Success: left connected.
g = mk(gg => () => Promise.resolve(gg));
assert.equal(await connectSafely(g, 500, 'x'), g); assert.equal(g.calls, 0);
});
