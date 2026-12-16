// Any six-day event as a single race: picked on the Race tab, ridden at its usual length with its own rules.
//   node build.mjs && node tests/single-event.browser.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const page_ = new URL('../dist/velodrome.html', import.meta.url).href;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.addInitScript(() => {
  localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
  localStorage.setItem('velodrome.raceSetup', JSON.stringify({ type: 'scratch', laps: 20, size: 12, autopilot: false, quality: 'low', track: 'standard', voice: 'classic', mode: 'single' }));
});
await page.goto(page_);
const cases = [
  ['teamElim', r => r.config.type === 'madison' && r.config.elimEvery === 5, 'Team elimination'],
  ['madison1', r => r.config.type === 'madison' && r.config.goldenSprint > 0, 'First Madison'],
  ['derny', r => r.config.type === 'derny' && r.dernies.length <= 9, 'Derny race'],
  ['elimination', r => r.config.type === 'elimination' && r.config.elimStart === 3, 'Elimination'],
  ['ttt', r => r.config.type === 'ttt' && r.config.laps === 1, 'Flying lap'],
];
for (const [kind, ok, name] of cases) {
  await page.evaluate(() => { const g = window.veloGame; if (g.race) { g.race.finished = true; } document.getElementById('game').hidden = true; document.getElementById('results').hidden = true; document.body.classList.remove('racing'); });
  await page.goto(page_);
  await page.click(`#single-events button[data-event="${kind}"]`);
  assert.equal(await page.getAttribute(`#single-events button[data-event="${kind}"]`, 'aria-pressed'), 'true');
  assert.ok((await page.textContent('#single-event-blurb')).length > 20, 'the event explained');
  await page.click('#race-start');
  await page.waitForFunction(() => window.veloGame?.race, null, { timeout: 60000 });
  const res = await page.evaluate(() => { const r = window.veloGame.race; return { config: r.config, dernies: r.dernies.length, hud: document.getElementById('hud-race').textContent }; });
  assert.ok(ok({ ...res, dernies: Array(res.dernies) }), `${kind}: ${JSON.stringify(res.config)} dernies ${res.dernies}`);
  assert.ok(res.hud.startsWith(name), `${kind}: ${res.hud}`);
  console.log(kind, 'ok:', res.hud);
}
assert.deepEqual(errors, []);
await browser.close();
console.log('single-event browser test passed');
