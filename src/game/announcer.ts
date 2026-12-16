// The stadium announcer: short calls over the venue's loudspeakers when something happens (the start,
// an attack, a lap taken, a sprint won, the bell, the finish), with the riders' real names. In Dutch at
// Gent, in English elsewhere (an American voice at Red Hook). The voice is a natural, neural one (Piper,
// in voice-worker.js), downloaded the first time and kept in the browser; until it is ready, or if it
// can't be had, eSpeak (tts-worker.js) speaks instead. Either way it goes through the loudspeaker
// sound in sound.ts, never straight out.

import type { Race, RaceEvent, Rider } from './race';

export type AnnouncerLang = 'nl' | 'en' | 'en-us';

interface Call { text: string; prio: number; at: number; stale: number }

const VOICES: Record<AnnouncerLang, { voice: string; pitch: number; speed: number }> = {
  'nl': { voice: 'nl', pitch: 42, speed: 158 },
  'en': { voice: 'en/en-rp', pitch: 38, speed: 160 },
  'en-us': { voice: 'en/en-us', pitch: 46, speed: 172 },
};

/** The natural voices: a Northern English man, an American, and a Flemish man for Gent. */
const NATURAL: Record<AnnouncerLang, { path: string; lengthScale: number }> = {
  'en': { path: 'en/en_GB/northern_english_male/medium/en_GB-northern_english_male-medium', lengthScale: 0.9 },
  'en-us': { path: 'en/en_US/ryan/medium/en_US-ryan-medium', lengthScale: 0.88 },
  'nl': { path: 'nl/nl_BE/rdh/medium/nl_BE-rdh-medium', lengthScale: 0.9 },
};
/** Where the engine and voices come from (the tests point these at a local server). */
const SOURCES = {
  voices: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/',
  ort: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/',
  phonemize: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/',
};

export type VoiceState = { state: 'off' | 'loading' | 'ready' | 'failed'; loaded: number; total: number; reason?: string };

/** One natural voice, made once and kept for every race after. */
class NaturalVoice {
  worker: Worker | null = null;
  status: VoiceState = { state: 'loading', loaded: 0, total: 0 };
  private next = 1;
  private pending = new Map<number, (buf: ArrayBuffer | null) => void>();
  private listeners = new Set<() => void>();
  constructor(lang: AnnouncerLang) {
    try {
      const code = document.getElementById('voice-worker')?.textContent ?? '';
      if (!code) throw new Error('missing');
      this.worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      const src = { ...SOURCES, ...(globalThis as unknown as { veloVoiceSources?: Partial<typeof SOURCES> }).veloVoiceSources };
      const v = NATURAL[lang];
      const model = (globalThis as unknown as { veloVoiceModel?: string }).veloVoiceModel ?? `${src.voices}${v.path}.onnx`;
      this.worker.onmessage = e => {
        const d = e.data as { progress?: { loaded: number; total: number }; ready?: boolean; failed?: string; id?: number; buf?: ArrayBuffer };
        if (d.progress) { this.status = { state: 'loading', ...d.progress }; this.tell(); return; }
        if (d.ready) { this.status = { ...this.status, state: 'ready' }; this.tell(); return; }
        if (d.failed) { this.status = { ...this.status, state: 'failed', reason: d.failed }; this.worker?.terminate(); this.worker = null; this.tell(); return; }
        const done = d.id !== undefined ? this.pending.get(d.id) : undefined;
        if (done) { this.pending.delete(d.id!); done(d.buf ?? null); }
      };
      this.worker.onerror = () => { this.status = { ...this.status, state: 'failed', reason: 'the voice stopped' }; this.tell(); };
      this.worker.postMessage({ init: { model, config: `${model}.json`, ort: src.ort, phonemize: src.phonemize, lengthScale: v.lengthScale, noiseScale: 0.75 } });
    } catch (err) {
      this.status = { state: 'failed', loaded: 0, total: 0, reason: String(err) };
    }
  }
  private tell(): void { for (const f of this.listeners) f(); }
  listen(f: () => void): () => void { this.listeners.add(f); return () => this.listeners.delete(f); }
  speak(text: string, done: (buf: ArrayBuffer | null) => void): void {
    if (!this.worker || this.status.state !== 'ready') { done(null); return; }
    const id = this.next++;
    this.pending.set(id, done);
    this.worker.postMessage({ id, text });
  }
}
const naturals = new Map<AnnouncerLang, NaturalVoice>();
/** Start getting a natural voice (it downloads once) and return it. */
export function naturalVoice(lang: AnnouncerLang): NaturalVoice {
  let v = naturals.get(lang);
  if (!v || v.status.state === 'failed') { v = new NaturalVoice(lang); naturals.set(lang, v); }
  return v;
}
export const voiceFor = (track: string): AnnouncerLang => track === 'gent' ? 'nl' : track === 'redhook' ? 'en-us' : 'en';

const ORD_EN = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];
const ORD_NL = ['eerste', 'tweede', 'derde', 'vierde', 'vijfde', 'zesde', 'zevende', 'achtste', 'negende', 'tiende', 'elfde', 'twaalfde'];

const pick = <T>(a: T[]): T => a[Math.floor(Math.random() * a.length)];

/** What the announcer says for each kind of moment. {n} is a rider (or a madison pair), {k} a number. */
const LINES: Record<'nl' | 'en', Record<string, string[]>> = {
  en: {
    gun: ["And they're away!", 'The race is on!', "And we're racing!"],
    attack: ['{n} attacks!', 'Here comes an attack from {n}!', '{n} goes clear!', '{n} jumps away!'],
    lapOne: ['{n} has taken a lap!', 'A lap gained for {n}!'],
    lapTwo: ['{n} have taken a lap!', 'A lap gained for {n}!'],
    sprint: ['Sprint {k} goes to {n}!', '{n} wins sprint {k}!', 'And {n} takes sprint {k}!'],
    sprintTwo: ['Sprint {k} goes to {n}!', '{n} win sprint {k}!', 'And {n} take sprint {k}!'],
    bellSprint: ['The bell for sprint {k}!', 'One lap to go to sprint {k}!'],
    bellLast: ['The bell! Last lap!', 'Last lap!', 'One to go!'],
    win: ['{n} wins the race!', 'And it is {n} who takes the win!', 'Victory for {n}!'],
    winTwo: ['{n} win the race!', 'And it is {n} who take the win!', 'Victory for {n}!'],
    you: ['{n} finishes {o}.', '{n} crosses the line in {o} place.'],
    out: ['{n} is eliminated!', 'And {n} is out!', 'That is the end for {n}!'],
    go: ['And they are away against the clock!', 'Off goes {n}, against the clock!'],
    clock: ['{n} stops the clock at {k} seconds!', 'A time of {k} seconds for {n}!'],
  },
  nl: {
    gun: ['En ze zijn vertrokken!', 'De koers is begonnen!', 'Daar gaan ze!'],
    attack: ['Aanval van {n}!', '{n} valt aan!', '{n} gaat ervandoor!', '{n} probeert het!'],
    lapOne: ['{n} pakt een ronde!', 'Rondewinst voor {n}!'],
    lapTwo: ['{n} pakken een ronde!', 'Rondewinst voor {n}!'],
    sprint: ['Sprint {k} is voor {n}!', '{n} wint sprint {k}!', 'En {n} pakt sprint {k}!'],
    sprintTwo: ['Sprint {k} is voor {n}!', '{n} winnen sprint {k}!', 'En {n} pakken sprint {k}!'],
    bellSprint: ['De bel voor sprint {k}!', 'Nog één ronde tot sprint {k}!'],
    bellLast: ['De bel! Laatste ronde!', 'Laatste ronde!', 'Nog één ronde!'],
    win: ['{n} wint de koers!', 'Overwinning voor {n}!', 'En het is {n}!'],
    winTwo: ['{n} winnen de koers!', 'Overwinning voor {n}!', 'En het zijn {n}!'],
    you: ['{n} finisht als {o}.', '{n} komt als {o} over de streep.'],
    out: ['{n} is uitgeschakeld!', 'En {n} moet eruit!', 'Einde verhaal voor {n}!'],
    go: ['Daar gaan ze, twee vliegende ronden!', 'En {n} gaat tegen de klok!'],
    clock: ['{n} klokt {k} seconden!', 'Een tijd van {k} seconden voor {n}!'],
  },
};

export class Announcer {
  private worker: Worker | null = null;
  private ready = false;
  private queue: Call[] = [];
  private busyUntil = 0;
  private waiting = false;
  private nextId = 1;
  private pending = new Map<number, (buf: ArrayBuffer | null) => void>();
  private lang: 'nl' | 'en';
  private voice: { voice: string; pitch: number; speed: number };
  private lastAttack = -100;
  private natural: NaturalVoice | null;

  constructor(lang: AnnouncerLang, private readonly playerName: string, private readonly play: (wav: ArrayBuffer) => Promise<number>, natural = true) {
    this.lang = lang === 'nl' ? 'nl' : 'en';
    this.voice = VOICES[lang];
    this.natural = natural ? naturalVoice(lang) : null;
    try {
      const code = document.getElementById('tts-worker')?.textContent ?? '';
      if (!code) return;
      this.worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      this.worker.onmessage = e => {
        const d = e.data as { ready?: boolean; id?: number; buf?: ArrayBuffer; error?: string };
        if (d.ready) { this.ready = true; return; }
        const done = d.id !== undefined ? this.pending.get(d.id) : undefined;
        if (done) { this.pending.delete(d.id!); done(d.buf ?? null); }
      };
    } catch { this.worker = null; }
  }

  /** How a rider is called: you by your name; in a madison, the pair. */
  private name(race: Race, r: Rider | undefined, pair: boolean): string {
    if (!r) return '';
    const one = (x: Rider) => (x.spec.isPlayer || x.spec.id === 0) ? this.playerName : x.spec.name;
    const p = pair && (race.madison || race.config.type === 'ttt') ? race.partner(r) : undefined;
    return p ? `${one(r)} ${this.lang === 'nl' ? 'en' : 'and'} ${one(p)}` : one(r);
  }

  private say(kind: string, vars: Record<string, string>, prio: number, now: number, stale = 8): void {
    let text = pick(LINES[this.lang][kind]);
    for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, v);
    // The more important call goes first; an older call of the same kind is dropped.
    this.queue = this.queue.filter(c => c.prio > prio || now - c.at < 3);
    this.queue.push({ text, prio, at: now, stale });
  }

  /** A race event happened: queue what the announcer will say about it. */
  event(e: RaceEvent, race: Race, now: number): void {
    const r = e.rider !== undefined ? race.riders.find(x => x.spec.id === e.rider) : undefined;
    switch (e.kind) {
      case 'gun': this.say('gun', {}, 3, now, 5); break;
      case 'attack':
        // Not every move: one call every 15 s or so is plenty.
        if (now - this.lastAttack < 15) return;
        this.lastAttack = now;
        this.say('attack', { n: this.name(race, r, false) }, 2, now, 5);
        break;
      case 'lapGained': this.say(race.madison ? 'lapTwo' : 'lapOne', { n: this.name(race, r, true) }, 4, now); break;
      case 'sprint': {
        const k = /sprint (\d+)/.exec(e.text)?.[1] ?? '';
        this.say(race.madison ? 'sprintTwo' : 'sprint', { n: this.name(race, r, true), k }, 4, now);
        break;
      }
      case 'bell': {
        const k = /sprint (\d+)/.exec(e.text)?.[1];
        this.say(k ? 'bellSprint' : 'bellLast', { k: k ?? '' }, 3, now, 6);
        break;
      }
      case 'eliminated': this.say('out', { n: this.name(race, r, false) }, 3, now, 6); break;
      case 'go': {
        const you = race.riders.find(x => x.spec.id === 0);
        this.say('go', { n: this.name(race, you, false) }, 4, now, 6);
        break;
      }
      case 'finish': {
        if (!r) return;
        if (race.config.type === 'ttt') {
          // The time, said as a speaker would: "thirty-two point four".
          const k = /([\d.]+) s/.exec(e.text)?.[1] ?? '';
          const said = this.lang === 'nl' ? k.replace('.', ',') : k;
          this.say('clock', { n: this.name(race, r, true), k: said.replace(/(\d+[.,]\d)\d$/, '$1') }, 5, now, 12);
          return;
        }
        const first = !race.events.slice(0, race.events.indexOf(e)).some(x => x.kind === 'finish');
        if (first) this.say(race.madison ? 'winTwo' : 'win', { n: this.name(race, r, true) }, 5, now, 12);
        else if (r.spec.isPlayer && r.finishPlace > 1 && race.config.type === 'scratch') {
          const o = (this.lang === 'nl' ? ORD_NL : ORD_EN)[r.finishPlace - 1] ?? String(r.finishPlace);
          this.say('you', { n: this.playerName, o }, 4, now, 12);
        }
        break;
      }
    }
  }

  /** Every frame: say the next call when the last one has finished. */
  update(now: number): void {
    const natural = this.natural?.status.state === 'ready' ? this.natural : null;
    if (this.waiting || now < this.busyUntil || (!natural && (!this.worker || !this.ready))) return;
    this.queue = this.queue.filter(c => now - c.at < c.stale);
    if (!this.queue.length) return;
    this.queue.sort((a, b) => b.prio - a.prio || a.at - b.at);
    const call = this.queue.shift()!;
    this.waiting = true;
    const id = this.nextId++;
    const said = (buf: ArrayBuffer | null) => {
      this.waiting = false;
      if (!buf) { this.busyUntil = 0; return; }
      void this.play(buf).then(secs => { this.busyUntil = performance.now() / 1000 + secs + (natural ? 0.7 : 1.0); });
    };
    this.busyUntil = now + 10;   // until it has been made and its length is known
    (globalThis as unknown as { veloSaid?: string[] }).veloSaid?.push(call.text);   // for the tests
    if (natural) {
      natural.speak(call.text, buf => {
        if (buf || !this.worker) { said(buf); return; }
        // The natural voice failed on this one: eSpeak says it instead.
        this.pending.set(id, said);
        this.worker.postMessage({ id, text: call.text, ...this.voice });
      });
      return;
    }
    this.pending.set(id, said);
    this.worker!.postMessage({ id, text: call.text, ...this.voice });
  }

  dispose(): void { this.worker?.terminate(); this.worker = null; this.queue = []; }
}
