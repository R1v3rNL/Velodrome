// The announcer, in headless Chrome: the speech worker starts, calls are made with the riders' names
// (Dutch at Gent, English elsewhere), spoken, and played through the loudspeakers.
//   node build.mjs && node tests/announcer.browser.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const page_ = new URL('../dist/velodrome.html', import.meta.url).href;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const errors = [];
for (const [track, type, lang] of [['gent', 'madison', /Aanval|pakt|pakken|sprint|vertrokken|koers|bel|ronde|Daar gaan/i], ['standard', 'points', /attack|lap|sprint|away|race|bell|clear|racing/i], ['redhook', 'scratch', /attack|lap|away|race|bell|clear|racing|wins/i]]) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
  page.on('pageerror', e => errors.push(`${track}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`${track}: ${m.text()}`); });
  await page.addInitScript(([t, ty]) => {
    localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 300, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
    localStorage.setItem('velodrome.raceSetup', JSON.stringify({ type: ty, laps: t === 'redhook' ? 5 : 20, sprintEvery: 10, size: 10, autopilot: true, quality: 'low', track: t, voice: 'classic' }));
    window.veloSaid = []; window.veloSpoken = [];
  }, [track, type]);
  await page.goto(page_);
  await page.click('#race-start');
  await page.waitForFunction(() => window.veloGame?.race, null, { timeout: 90000 });
  // Let the race run (fast) until a few things have happened, giving the announcer time to speak.
  // Red Hook laps are long: give it longer to get a few calls in.
  for (let i = 0; i < (track === 'redhook' ? 40 : 25); i++) {
    await page.evaluate(() => { const g = window.veloGame; for (let k = 0; k < 60 * 12; k++) g.race.step(1 / 60); });
    await page.waitForTimeout(700);
  }
  const r = await page.evaluate(() => ({ said: window.veloSaid, spoken: window.veloSpoken, names: window.veloGame.race.riders.map(x => x.spec.name) }));
  console.log(track, JSON.stringify(r.said.slice(0, 8)), 'spoken', r.spoken.length, r.spoken.slice(0, 3).map(x => x.toFixed(1) + 's').join(' '));
  assert.ok(r.said.length >= 2, `${track}: the announcer made calls`);
  assert.ok(r.said.some(s => lang.test(s)), `${track}: in the right language`);
  // Names whenever there was something named to call (a short Red Hook race may only have had the start and the bell).
  const generic = /^(And they're away!|The race is on!|And we're racing!|The bell! Last lap!|Last lap!|One to go!|En ze zijn vertrokken!|De koers is begonnen!|Daar gaan ze!|De bel! Laatste ronde!|Laatste ronde!|Nog één ronde!|The bell for sprint \d+!|One lap to go to sprint \d+!|De bel voor sprint \d+!|Nog één ronde tot sprint \d+!)$/;
  if (r.said.some(s => !generic.test(s))) assert.ok(r.said.some(s => r.names.some(n => n !== 'You' && s.includes(n)) || /Ryan Visser|Daan Verhoef/.test(s)), `${track}: with riders' names`);
  assert.ok(r.spoken.length >= 2 && r.spoken.every(d => d > 0.5 && d < 8), `${track}: spoken over the loudspeakers`);
  await page.close();
}
assert.deepEqual(errors, [], 'no page errors');
await browser.close();
console.log('announcer browser test passed');
