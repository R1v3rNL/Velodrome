// The standard field: set up from your numbers on the first race, then fixed. Get stronger and the
// computer riders stay the same while your race watts go up; your results are kept in a list.
//   node build.mjs && node tests/standard.browser.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const page_ = new URL('../dist/velodrome.html', import.meta.url).href;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.addInitScript(() => {
  if (!localStorage.getItem('velodrome.profile')) localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
  if (!localStorage.getItem('velodrome.raceSetup')) localStorage.setItem('velodrome.raceSetup', JSON.stringify({ type: 'scratch', laps: 4, size: 12, autopilot: false, quality: 'low', track: 'standard', voice: 'classic', mode: 'single' }));
});
await page.goto(page_);
const fieldOf = () => page.evaluate(() => { const r = window.veloGame.race; const ai = r.riders.filter(x => !x.spec.isPlayer); return { you: r.player.cp, aiMean: ai.reduce((a, x) => a + x.cp, 0) / ai.length, scale: window.veloGame.scale }; });
await page.click('#race-start');
await page.waitForFunction(() => window.veloGame?.race, null, { timeout: 60000 });
const a = await fieldOf();
const std = await page.evaluate(() => JSON.parse(localStorage.getItem('velodrome.standard')));
assert.equal(std.ref.ftp, 250, 'the standard field was set up from your numbers today');
// Finish the race, quickly: the result goes in the record.
await page.evaluate(() => { const g = window.veloGame; g.race.input.follow = true; while (!g.race.finished && g.race.t < 1200) g.race.step(1 / 30); });
await page.waitForFunction(() => (JSON.parse(localStorage.getItem('velodrome.history') ?? '[]')).length > 0, null, { timeout: 60000 });
// Twenty per cent stronger, and a new version of the game (a reload): same field, more of you.
await page.evaluate(() => localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 300, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-12-29T12:00:00Z' })));
await page.goto(page_);
await page.click('#race-start');
await page.waitForFunction(() => window.veloGame?.race, null, { timeout: 60000 });
const b = await fieldOf();
console.log({ a, b });
assert.equal(b.scale, a.scale, 'the same pro-speed scale');
assert.ok(Math.abs(b.aiMean / a.aiMean - 1) < 0.05, 'the computer riders as strong as before');
assert.ok(Math.abs(b.you / a.you - 1.2) < 0.02, 'you 20% stronger in the race');
await page.evaluate(() => { window.veloGame.race.finished = true; });
const hist = await page.evaluate(() => JSON.parse(localStorage.getItem('velodrome.history')));
assert.ok(hist[0].place >= 1 && hist[0].standard === 1, 'the result recorded against the standard field');
assert.deepEqual(errors, []);
await browser.close();
console.log('standard field browser test passed');
