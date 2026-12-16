// The crowd and music, in headless Chrome: they play, the crowd gets louder when it gets exciting,
// Herne Hill is loud by the clubhouse grandstand and quiet on the back straight, Gent has its music.
//   node build.mjs && node tests/sound.browser.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const page_ = new URL('../dist/velodrome.html', import.meta.url).href;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const errors = [];
const results = {};

for (const track of ['standard', 'gent', 'hernehill']) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 700 } });
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(t => {
    localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
    localStorage.setItem('velodrome.raceSetup', JSON.stringify({ type: 'points', laps: 20, sprintEvery: 10, size: 10, autopilot: true, quality: 'low', track: t }));
  }, track);
  await page.goto(page_);
  const t0 = Date.now();
  await page.click('#race-start');
  const startMs = Date.now() - t0;
  await page.waitForTimeout(2500);
  // Loudness over a second, sampled.
  const loud = async (which = 'all') => {
    let sum = 0;
    for (let i = 0; i < 10; i++) { sum += await page.evaluate(w => window.veloGame.sound.level(w), which); await page.waitForTimeout(100); }
    return sum / 10;
  };
  const r = { startMs, state: await page.evaluate(() => window.veloGame.sound.ctx?.state) };
  // Move the race on to the racing, then hold the camera's rider at a point on the lap.
  await page.evaluate(() => { const g = window.veloGame; for (let i = 0; i < 60 * 40; i++) g.race.step(1 / 60); });
  const at = async (x) => page.evaluate(x => {
    const g = window.veloGame, me = g.scene.focus;
    // Freeze the race with the camera's rider at lap position x (metres from the line).
    const L = g.track.length, du = ((x - g.track.wrap(me.s)) % L + L) % L;
    for (const r of g.race.riders) r.s += du;
    g.race.realStep ??= g.race.step; g.race.step = () => {};
  }, x);
  await at(-40);
  await page.waitForTimeout(2500);
  r.calm = await loud();
  r.excite = await page.evaluate(() => window.veloGame.sound.excitement);
  if (track === 'hernehill') {
    await at(-40 + 225);   // the back straight, half a lap away
    await page.waitForTimeout(3000);
    r.backStraight = await loud('crowd');
    await at(-40);
    await page.waitForTimeout(3000);
    r.grandstand = await loud('crowd');
  }
  // The finish: a roar.
  await page.evaluate(() => window.veloGame.sound.finish(true));
  await page.waitForTimeout(1200);
  r.roar = await loud();
  r.music = await page.evaluate(() => window.veloGame.sound.music?.style ?? null);
  results[track] = r;
  await page.close();
}
console.log(JSON.stringify(results, null, 1));
for (const [t, r] of Object.entries(results)) {
  assert.ok(r.calm > 0.003, `${t}: the crowd is heard`);
  assert.ok(r.roar > r.calm * 1.5, `${t}: the finish is much louder (${r.calm.toFixed(3)} -> ${r.roar.toFixed(3)})`);
}
assert.equal(results.gent.music, 'gent', 'house music in Gent');
assert.equal(results.hernehill.music, 'clubhouse', 'music from the Herne Hill clubhouse');
assert.equal(results.standard.music, null, 'no music at the 250 m velodrome');
assert.ok(results.hernehill.grandstand > results.hernehill.backStraight * 4, 'Herne Hill: loud by the grandstand, quiet on the back straight');
assert.deepEqual(errors, [], 'no page errors');
await browser.close();
console.log('sound browser test passed');
