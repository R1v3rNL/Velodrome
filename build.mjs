// Builds dist/velodrome.html, a single file that runs from disk in Google Chrome.
//   npm install, then npm run build
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Paths work on Windows as well as macOS and Linux (no URL pathnames, no shell scripts in .bin).
const at = path => new URL(path, import.meta.url);
const file = path => fileURLToPath(at(path));
const tsc = `"${process.execPath}" "${file('node_modules/typescript/bin/tsc')}"`;
rmSync(at('build'), { recursive: true, force: true });

// Pairing, profile and test ride: plain scripts that share one scope.
execSync(`${tsc} -p tsconfig.json`, { cwd: file('.'), stdio: 'inherit' });
// The race game: type-checked, then bundled with Three.js.
execSync(`${tsc} -p tsconfig.game.json`, { cwd: file('.'), stdio: 'inherit' });
const game = await build({
  entryPoints: [file('src/game/main.ts')], bundle: true, format: 'iife', target: 'es2022',
  minify: process.env.NOMIN ? false : true, write: false, legalComments: 'eof', logLevel: 'warning',
});
// The announcer's voice (eSpeak via meSpeak), run in a worker made from this text at race time.
const tts = await build({
  entryPoints: [file('src/game/tts-worker.js')], bundle: true, format: 'iife', target: 'es2020',
  minify: true, write: false, legalComments: 'none', logLevel: 'warning', platform: 'browser',
});
// The natural voice (Piper), also a worker; it downloads its engine and voice the first time.
const voice = await build({
  entryPoints: [file('src/game/voice-worker.js')], bundle: true, format: 'iife', target: 'es2022',
  minify: true, write: false, legalComments: 'none', logLevel: 'warning', platform: 'browser',
});
// The race engine on its own, for the headless tests.
await build({ entryPoints: [file('src/game/sim-entry.ts')], bundle: true, format: 'esm', outfile: file('build/sim.mjs'), logLevel: 'warning' });

const script = ['core', 'devices', 'online', 'app'].map(n => readFileSync(at(`build/${n}.js`), 'utf8')).join('\n');
const font = readFileSync(at('src/velo-font.ttf')).toString('base64');
const face = `@font-face { font-family: Velo; src: url(data:font/ttf;base64,${font}) format('truetype'); font-weight: 100 900; font-stretch: 75% 100%; }`;
const safe = js => js.replaceAll('</script', '<\\/script');

const html = readFileSync(at('src/index.html'), 'utf8')
  .replace('/*FONT*/', () => face)
  .replace('/*SCRIPT*/', () => `'use strict';\n${safe(script)}`)
  .replace('/*TTSWORKER*/', () => safe(tts.outputFiles[0].text))
  .replace('/*VOICEWORKER*/', () => safe(voice.outputFiles[0].text))
  .replace('/*GAME*/', () => safe(game.outputFiles[0].text));

mkdirSync(at('dist'), { recursive: true });
writeFileSync(at('dist/velodrome.html'), html);
// The copy at the top level is the one to open.
writeFileSync(at('velodrome.html'), html);
console.log(`dist/velodrome.html, ${Math.round(html.length / 1024)} KB`);

// The website: the same game as index.html, with version.json beside it (the game reads it to offer
// updates) and the host's settings (never cache the page or version.json, so an update is seen at once).
const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8'));
const notes = (() => { try { return readFileSync(at('NOTES.txt'), 'utf8').trim().split('\n')[0]; } catch { return ''; } })();
rmSync(at('site'), { recursive: true, force: true });
mkdirSync(at('site'), { recursive: true });
writeFileSync(at('site/index.html'), html);
writeFileSync(at('site/version.json'), JSON.stringify({ version: pkg.version, notes, built: new Date().toISOString() }) + '\n');
writeFileSync(at('site/_headers'), '/*\n  Cache-Control: no-cache\n  Permissions-Policy: bluetooth=(self)\n');
console.log(`site/ ready (version ${pkg.version})`);
