// The natural announcer, in headless Chrome, with the engine and a stand-in voice served locally (the
// real voices come from Hugging Face): it downloads with progress, keeps the files in the browser,
// speaks through the loudspeakers, starts from the cache next time, and falls back to the classic
// voice when the download fails.
//   node build.mjs && node tests/voice.browser.mjs   (needs tests/fixtures/fake-voice.onnx, see below)
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = p => fileURLToPath(new URL(p, import.meta.url));
// A tiny model with the inputs and output of a Piper voice; it "says" a beep per phoneme.
const fake = here('fixtures/fake-voice.onnx');
assert.ok(existsSync(fake), 'tests/fixtures/fake-voice.onnx is missing');
const roots = { '/ort/': here('../node_modules/onnxruntime-web/dist/'), '/ph/': here('../node_modules/@diffusionstudio/piper-wasm/build/') };
let hits = 0;
const server = createServer((req, res) => {
  hits++;
  res.setHeader('Access-Control-Allow-Origin', '*');
  const url = req.url.split('?')[0];
  try {
    let body;
    if (url === '/voice.onnx') body = readFileSync(fake);
    else if (url === '/voice.onnx.json') body = JSON.stringify({ audio: { sample_rate: 22050 }, espeak: { voice: 'en-gb-x-rp' }, inference: { noise_scale: 0.667, length_scale: 1, noise_w: 0.8 }, speaker_id_map: {} });
    else { const root = Object.keys(roots).find(r => url.startsWith(r)); body = readFileSync(roots[root] + url.slice(root.length)); }
    res.setHeader('Content-Length', Buffer.byteLength(body));
    res.end(body);
  } catch { res.statusCode = 404; res.end(); }
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const page_ = new URL('../dist/velodrome.html', import.meta.url).href;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--allow-file-access-from-files'],
});
const context = await browser.newContext({ viewport: { width: 1000, height: 600 } });
const errors = [];
async function open(sources) {
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(([b, src]) => {
    localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 300, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
    localStorage.setItem('velodrome.raceSetup', JSON.stringify({ type: 'points', laps: 20, sprintEvery: 10, size: 10, autopilot: true, quality: 'low', track: 'standard', voice: 'natural' }));
    window.veloVoiceSources = { ort: b + src.ort, phonemize: b + src.ph };
    window.veloVoiceModel = b + '/voice.onnx';
    window.veloSaid = []; window.veloSpoken = [];
  }, [base, sources]);
  await page.goto(page_);
  return page;
}
const status = page => page.evaluate(() => ({ text: document.getElementById('voice-status').textContent, state: document.getElementById('voice-status').dataset.state }));

// 1. First time: downloads with progress, then ready.
let page = await open({ ort: '/ort/', ph: '/ph/' });
const seen = new Set();
for (let i = 0; i < 120; i++) {
  const s = await status(page); seen.add(s.text.replace(/\d+ of/, 'N of'));
  if (s.state === 'ready' || s.state === 'failed') break;
  await page.waitForTimeout(500);
}
let s = await status(page);
console.log([...seen].join(' | '));
assert.equal(s.state, 'ready', `the natural voice got ready: ${s.text}`);
assert.ok([...seen].some(t => /MB/.test(t)), 'download progress shown');
// It speaks in a race, through the loudspeakers.
await page.click('#race-start');
await page.waitForFunction(() => window.veloGame?.race, null, { timeout: 90000 });
for (let i = 0; i < 15; i++) {
  await page.evaluate(() => { const g = window.veloGame; for (let k = 0; k < 60 * 12; k++) g.race.step(1 / 60); });
  await page.waitForTimeout(700);
}
let r = await page.evaluate(() => ({ said: window.veloSaid, spoken: window.veloSpoken }));
console.log('said', JSON.stringify(r.said.slice(0, 4)), 'spoken', r.spoken.map(x => x.toFixed(2)).join(' '));
assert.ok(r.said.length >= 2 && r.spoken.length >= 2, 'the natural voice announced');
// The stand-in model makes 256 samples per phoneme id, so a natural call is a few seconds; eSpeak's are too,
// so check the voice it came from: the stand-in's beep is exactly 256 * ids samples at 22050 Hz.
assert.ok(r.spoken.every(d => Math.abs(d * 22050 / 256 - Math.round(d * 22050 / 256)) < 0.02), 'spoken by the natural voice');
await page.close();

// 2. Next time: straight from the browser's store, no downloads.
const before = hits;
page = await open({ ort: '/ort/', ph: '/ph/' });
await page.waitForFunction(() => document.getElementById('voice-status').dataset.state === 'ready', null, { timeout: 60000 });
assert.equal(hits, before, 'started from the cache, nothing downloaded');
await page.close();

// 3. A download that fails: told so, and the classic voice announces.
await context.clearCookies();
const fresh = await browser.newContext({ viewport: { width: 1000, height: 600 } });
page = await fresh.newPage();
page.on('pageerror', e => errors.push(e.message));
await page.addInitScript(b => {
  localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 300, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
  localStorage.setItem('velodrome.raceSetup', JSON.stringify({ type: 'points', laps: 20, sprintEvery: 10, size: 10, autopilot: true, quality: 'low', track: 'standard', voice: 'natural' }));
  window.veloVoiceSources = { ort: b + '/missing/', phonemize: b + '/missing/' };
  window.veloVoiceModel = b + '/missing.onnx';
  window.veloSaid = []; window.veloSpoken = [];
}, base);
await page.goto(page_);
await page.waitForFunction(() => document.getElementById('voice-status').dataset.state === 'failed', null, { timeout: 60000 });
s = await status(page);
console.log(s.text);
await page.click('#race-start');
await page.waitForFunction(() => window.veloGame?.race, null, { timeout: 90000 });
for (let i = 0; i < 15; i++) {
  await page.evaluate(() => { const g = window.veloGame; for (let k = 0; k < 60 * 12; k++) g.race.step(1 / 60); });
  await page.waitForTimeout(700);
}
r = await page.evaluate(() => ({ spoken: window.veloSpoken }));
assert.ok(r.spoken.length >= 2, 'the classic voice announced instead');
await page.close();

assert.deepEqual(errors, [], 'no page errors');
await browser.close(); server.close();
console.log('voice browser test passed');
