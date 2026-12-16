// The game served from a website: it offers a newer version when one is up (not before, not during a
// race), and your data survives the update and goes to and from a backup file.
//   node build.mjs && node tests/online.browser.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');
const dir = mkdtempSync(join(tmpdir(), 'velo-site-'));
cpSync(new URL('../site', import.meta.url), dir, { recursive: true });
const server = createServer((req, res) => {
  const path = req.url.split('?')[0];
  const file = path === '/' ? 'index.html' : path.slice(1);
  try { const body = readFileSync(join(dir, file)); res.writeHead(200, { 'content-type': file.endsWith('.json') ? 'application/json' : 'text/html' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
}).listen(0);
const url = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto(url);
await page.evaluate(() => {
  localStorage.setItem('velodrome.profile', JSON.stringify({ ftp: 260, weight: 75, height: 180, p5s: null, p30s: null, p5m: null, savedAt: '2026-11-29T12:00:00Z' }));
  localStorage.setItem('velodrome.history', JSON.stringify([{ date: '2026-12-01T20:00:00Z', kind: 'Scratch race', track: 'Velodrome', place: 7, of: 16, watts: 231, ftp: 260, standard: 1 }]));
});
// Same version: no offer.
await page.waitForTimeout(6500);
assert.equal(await page.isHidden('#update-bar'), true, 'no update offered for the same version');
// A new version goes up: offered, data kept after the reload.
const v = JSON.parse(readFileSync(join(dir, 'version.json'), 'utf8'));
writeFileSync(join(dir, 'version.json'), JSON.stringify({ ...v, version: '9.9.9', notes: 'test update' }));
await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
await page.waitForSelector('#update-bar:not([hidden])', { timeout: 15000 });
assert.match(await page.textContent('#update-text'), /9\.9\.9.*test update/);
await page.click('#update-reload');
await page.waitForLoadState('load');
const kept = await page.evaluate(() => ({ p: JSON.parse(localStorage.getItem('velodrome.profile')).ftp, h: JSON.parse(localStorage.getItem('velodrome.history')).length, dv: localStorage.getItem('velodrome.dataVersion') }));
assert.deepEqual(kept, { p: 260, h: 1, dv: '1' }, 'data kept through the update');
// Backup: save, clear, load.
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#data-save')]);
const saved = join(dir, 'backup.json');
await dl.saveAs(saved);
const backup = JSON.parse(readFileSync(saved, 'utf8'));
assert.equal(backup.app, 'Velodrome');
assert.ok(backup.data['velodrome.profile'] && backup.data['velodrome.history'], 'profile and results in the backup');
await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('velodrome.')) localStorage.removeItem(k); });
page.once('dialog', d => d.accept());
await page.setInputFiles('#data-load', saved);
await page.waitForLoadState('load');
await page.waitForTimeout(1500);
const back = await page.evaluate(() => JSON.parse(localStorage.getItem('velodrome.history') ?? '[]').length);
assert.equal(back, 1, 'results back from the backup');
assert.deepEqual(errors, []);
await browser.close();
server.close();
console.log('online browser test passed');
