// A six-day night in headless Chrome: build a short programme on the Race tab, ride it (the computer
// on your bike, each race fast-forwarded), with your partner's elimination raced without you; check the
// breaks, the classification, the final screen and the one ride file for the evening.
//   node build.mjs && node tests/sixday.browser.mjs [screenshot dir]
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.argv[2];
const page_ = new URL('../dist/velodrome.html', import.meta.url).href;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const downloads = [];
page.on('download', d => downloads.push(d.suggestedFilename()));
await page.addInitScript(() => {
  localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 280, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
  localStorage.setItem('velodrome.raceSetup', JSON.stringify({ mode: 'single', size: 8, autopilot: true, quality: 'low', track: 'standard', voice: 'classic', program: { events: [], warmDown: 1 }, programVersion: 2 }));
});
await page.goto(page_);
await page.click('#tab-race');

// Build: six-day mode, add events, reorder, set a length.
await page.click('#mode-sixday');
assert.equal(await page.isVisible('#sixday-rows'), true, 'six-day builder shown');
for (const k of ['elimination', 'scratch', 'ttt', 'derny']) await page.click(`[data-add="${k}"]`);
await page.click('#sd-events li[data-i="1"] [data-act="up"]');           // scratch first, then the elimination
await page.$eval('#sd-events li[data-i="0"] input', el => { el.value = '3'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.$eval('#sd-events li[data-i="3"] input', el => { el.value = '4'; el.dispatchEvent(new Event('input', { bubbles: true })); });
const kinds = await page.$$eval('#sd-events li .what b', els => els.map(e => e.firstChild.textContent));
assert.deepEqual(kinds, ['Scratch race', 'Elimination', 'Flying lap', 'Derny race'], 'programme built in order');
assert.match(await page.textContent('#sd-total'), /About \d+ min/);
assert.equal(await page.textContent('#race-start'), 'Start the evening');
if (shots) await page.screenshot({ path: `${shots}/sixday-builder.png`, fullPage: true });

const fastForward = () => page.evaluate(() => { const g = window.veloGame; for (let i = 0; i < 60 * 1800 && !g.race.finished; i++) g.race.step(1 / 60); });
const waitBreak = () => page.waitForFunction(() => !document.getElementById('sd-break').hidden, null, { timeout: 60000 });

await page.click('#race-start');
await page.waitForFunction(() => window.veloGame?.race?.config.type === 'scratch', null, { timeout: 90000 });
assert.match(await page.textContent('#hud-race'), /Scratch race · 1 of 4/);
await fastForward();
await waitBreak();
// After the scratch: the elimination was raced by your partner, in the same break.
assert.match(await page.textContent('#sd-kicker'), /Event 2 of 4 done/);
assert.match(await page.textContent('#sd-you'), /placed .*rode the elimination/);
assert.equal(await page.$$eval('#sd-overall tbody tr', r => r.length), 4, 'four teams in the classification');
assert.equal(await page.isVisible('#sd-sim'), true, 'the elimination is listed');
assert.match(await page.textContent('#sd-next'), /Flying lap/);
await page.waitForTimeout(1200);
if (shots) await page.screenshot({ path: `${shots}/sixday-break.png` });

// The team time trial.
await page.$eval('#sd-go', b => b.click());
await page.waitForFunction(() => window.veloGame?.race?.config.type === 'ttt', null, { timeout: 60000 });
await fastForward();
await waitBreak();
assert.match(await page.textContent('#sd-result'), /\d+\.\d\d s/, 'times in the team time trial result');

// The derny race, then the end of the night.
await page.$eval('#sd-go', b => b.click());
await page.waitForFunction(() => window.veloGame?.race?.config.type === 'derny', null, { timeout: 60000 });
assert.ok(await page.evaluate(() => window.veloGame.race.dernies.length === 4), 'a derny each');
await fastForward();
await page.waitForFunction(() => document.getElementById('sd-kicker').textContent === 'Six-day night over', null, { timeout: 60000 });
const pts = await page.$$eval('#sd-overall tbody tr td:last-child', tds => tds.map(t => Number(t.textContent)));
assert.equal(pts.length, 4);
assert.ok(pts.reduce((a, b) => a + b, 0) === (20 + 12 + 10 + 8) * 4, `placing points for four events (${pts})`);
await page.waitForTimeout(800);
assert.equal(downloads.length, 1, `one ride file for the evening (${downloads})`);
assert.match(downloads[0], /Six-day/i);
if (shots) await page.screenshot({ path: `${shots}/sixday-final.png` });
await page.$eval('#sd-end', b => b.click());   // (a real click waits on a page drawing at 1 fps here)
assert.equal(await page.isHidden('#game'), true, 'back to the menu');
assert.deepEqual(errors, [], 'no page errors');
await browser.close();
console.log('six-day browser test passed');
