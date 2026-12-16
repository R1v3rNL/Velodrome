// Builds the rider viewer and screenshots it:  node tools/viewer.mjs out.png [query]
import { build } from 'esbuild';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const at = p => fileURLToPath(new URL(p, import.meta.url));
const res = await build({ entryPoints: [at('viewer.ts')], bundle: true, format: 'iife', write: false, logLevel: 'warning' });
mkdirSync(at('../build'), { recursive: true });
writeFileSync(at('../build/viewer.html'), `<!doctype html><meta charset="utf-8"><body><script>${res.outputFiles[0].text.replaceAll('</script', '<\\/script')}</script>`);
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on('pageerror', e => console.log('ERR', e.message));
await page.goto(new URL('../build/viewer.html', import.meta.url).href + '?' + (process.argv[3] ?? ''));
await page.waitForFunction(() => window.done, null, { timeout: 60000 });
console.log(JSON.stringify(await page.evaluate(() => window.report), null, 1));
await page.screenshot({ path: process.argv[2] ?? '/tmp/shots/viewer.png' });
await browser.close();
