// The announcer's natural voice: Piper (a neural text-to-speech model, MIT) run with ONNX Runtime Web
// (MIT) in a worker. Nothing of it is in velodrome.html: the first time it is used it downloads the
// speech engine (about 12 MB) and one voice (about 63 MB), and keeps them in the browser (IndexedDB),
// so later races start at once and work offline. Like the eSpeak worker, it answers each sentence
// with a WAV file for the loudspeakers (see announcer.ts and sound.ts).
//
// Messages in:  { init: { model, config, ort, phonemize, lengthScale, noiseScale } }  then  { id, text }
// Messages out: { progress: { loaded, total } }, { ready: true }, { failed: reason }, { id, buf | error }

const DB = 'velo-voice', STORE = 'files';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
let dbp = null;
const db = () => (dbp ??= openDb().catch(() => null));
async function cached(url) {
  try {
    const d = await db(); if (!d) return null;
    return await new Promise(res => {
      const r = d.transaction(STORE).objectStore(STORE).get(url);
      r.onsuccess = () => res(r.result instanceof ArrayBuffer ? r.result : null);
      r.onerror = () => res(null);
    });
  } catch { return null; }
}
async function keep(url, buf) {
  try {
    const d = await db(); if (!d) return;
    await new Promise(res => {
      const t = d.transaction(STORE, 'readwrite');
      t.objectStore(STORE).put(buf, url);
      t.oncomplete = t.onerror = t.onabort = () => res();
    });
  } catch { /* no room: it downloads again next time */ }
}

// Download progress over all the files, for the status line on the Race tab.
const sizes = new Map(), got = new Map();
function report() {
  let loaded = 0, total = 0;
  for (const [u, s] of sizes) { total += s; loaded += got.get(u) ?? 0; }
  self.postMessage({ progress: { loaded, total } });
}

async function load(url, guess) {
  const have = await cached(url);
  if (have) return have;
  sizes.set(url, guess); got.set(url, 0); report();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} for ${url.split('/').pop()}`);
  const size = Number(res.headers.get('Content-Length')) || guess;
  sizes.set(url, size);
  const reader = res.body.getReader();
  const parts = []; let n = 0, last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); n += value.length; got.set(url, n);
    if (n - last > 1 << 20) { last = n; report(); }
  }
  const buf = new Uint8Array(n); let at = 0;
  for (const p of parts) { buf.set(p, at); at += p.length; }
  got.set(url, size); report();
  await keep(url, buf.buffer);
  return buf.buffer;
}
const text = buf => new TextDecoder().decode(buf);
const blobUrl = (buf, type) => URL.createObjectURL(new Blob([buf], { type }));

let ort = null, session = null, cfg = null, phon = null, opts = null;

async function init(o) {
  opts = o;
  const [ortJs, ortWasm, phJs, phWasm, phData, model, config] = await Promise.all([
    load(`${o.ort}ort.wasm.min.js`, 400e3),
    load(`${o.ort}ort-wasm-simd.wasm`, 10.5e6),
    load(`${o.phonemize}piper_phonemize.js`, 121e3),
    load(`${o.phonemize}piper_phonemize.wasm`, 635e3),
    load(`${o.phonemize}piper_phonemize.data`, 18.1e6),
    load(o.model, 63e6),
    load(o.config, 5e3),
  ]);
  cfg = JSON.parse(text(config));
  // The phonemizer (eSpeak, in WebAssembly) turns words into the sounds the model speaks.
  importScripts(blobUrl(phJs, 'text/javascript'));
  phon = { create: self.createPiperPhonemize, wasm: phWasm, data: phData };
  // The speech model itself.
  importScripts(blobUrl(ortJs, 'text/javascript'));
  ort = self.ort;
  ort.env.wasm.numThreads = 1;   // threads need cross-origin isolation, which a file on disk hasn't
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = { 'ort-wasm-simd.wasm': blobUrl(ortWasm, 'application/wasm') };
  session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
}

/** Words to phoneme ids, by running the phonemizer program once. */
function phonemes(line) {
  return new Promise((resolve, reject) => {
    let done = false;
    phon.create({
      wasmBinary: phon.wasm,
      getPreloadedPackage: () => phon.data.slice(0),
      locateFile: f => f,
      print: out => { if (done) return; try { done = true; resolve(JSON.parse(out).phoneme_ids); } catch (e) { reject(e); } },
      printErr: () => {},
    }).then(m => {
      m.callMain(['-l', cfg.espeak.voice, '--input', JSON.stringify([{ text: line }]), '--espeak_data', '/espeak-ng-data']);
      if (!done) reject(new Error('no phonemes'));
    }, reject);
  });
}

async function speak(line) {
  const ids = await phonemes(line);
  const inf = cfg.inference ?? {};
  const feeds = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor('float32', Float32Array.from([
      opts.noiseScale ?? inf.noise_scale ?? 0.667, opts.lengthScale ?? inf.length_scale ?? 1, inf.noise_w ?? 0.8]), [3]),
  };
  if (cfg.speaker_id_map && Object.keys(cfg.speaker_id_map).length) feeds.sid = new ort.Tensor('int64', BigInt64Array.from([0n]), [1]);
  const out = await session.run(feeds);
  return wav(out.output.data, cfg.audio?.sample_rate ?? 22050);
}

/** Float samples to a 16-bit mono WAV file, peak-normalised. */
function wav(pcm, rate) {
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  const k = peak > 0 ? 0.9 / peak : 1;
  const buf = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i] * k)) * 32767, true);
  return buf;
}

// One sentence at a time, in order.
let chain = Promise.resolve();
self.onmessage = e => {
  const d = e.data;
  if (d.init) {
    init(d.init).then(() => self.postMessage({ ready: true }), err => self.postMessage({ failed: String(err?.message ?? err) }));
    return;
  }
  chain = chain.then(async () => {
    try {
      const buf = await speak(d.text);
      self.postMessage({ id: d.id, buf }, [buf]);
    } catch (err) {
      self.postMessage({ id: d.id, error: String(err?.message ?? err) });
    }
  });
};
