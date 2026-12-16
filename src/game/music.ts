// Generative music for the venues, synthesised in the browser (no audio files).
//
// A small band writes the music as it plays. Each song has its own genre, tempo, key and mode, its own
// chord progressions for verse, chorus and bridge, its own grooves (drum, bass and comping patterns)
// and its own tunes: a verse melody and a chorus hook, both built as call-and-answer phrases that come
// back varied (answered, lifted, resolved) so there is something to recognise without a loop. Songs
// are arranged in sections (intro, verse, pre-chorus, chorus, bridge; or intro, groove, build, drop,
// breakdown in the dance styles) with instruments coming in and out, drum fills of several kinds,
// crashes, risers, filter sweeps and, in the pop songs, a key change for the last chorus. Chords are
// voice-led (each moves to the nearest inversion), with sevenths and ninths where the style likes them.
//
//   clubhouse (Herne Hill's clubhouse): funk, disco and soul.
//   house (Gent's infield party, the Red Hook festival): piano house, deep house, tech house, nu-disco.

export type MusicStyle = 'clubhouse' | 'house';

type Rand = () => number;

const MODES = {
  major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10],
};
type ModeId = keyof typeof MODES;

type Kind = 'intro' | 'verse' | 'pre' | 'chorus' | 'bridge' | 'break' | 'build' | 'drop' | 'outro';
type Part = [Kind, number];   // a section and its length in bars

type GenreId = 'funk' | 'disco' | 'soul' | 'house' | 'deep' | 'tech' | 'nudisco';
interface Genre {
  bpm: [number, number]; modes: ModeId[]; swing: number;
  /** Bars per chord. */
  chordBars: number[];
  /** Chance of a 7th (and 9th) on a chord. */
  ext: number;
  progs: number[][];
  forms: Part[][];
}

const POP: Part[][] = [
  [['intro', 4], ['verse', 8], ['pre', 4], ['chorus', 8], ['verse', 8], ['pre', 4], ['chorus', 8], ['bridge', 8], ['chorus', 8], ['chorus', 8], ['outro', 4]],
  [['intro', 8], ['verse', 8], ['chorus', 8], ['verse', 8], ['chorus', 8], ['bridge', 4], ['pre', 4], ['chorus', 8], ['chorus', 8], ['outro', 4]],
];
const DANCE: Part[][] = [
  [['intro', 8], ['verse', 16], ['build', 8], ['drop', 16], ['break', 8], ['build', 8], ['drop', 16], ['verse', 8], ['outro', 8]],
  [['intro', 16], ['verse', 8], ['build', 4], ['drop', 16], ['verse', 8], ['break', 8], ['build', 8], ['drop', 16], ['outro', 8]],
];

const GENRES: Record<GenreId, Genre> = {
  funk: { bpm: [100, 110], modes: ['dorian', 'mixolydian'], swing: 0.14, chordBars: [1, 2], ext: 0.8, progs: [[0, 0, 0, 3], [0, 3, 0, 3], [0, 6, 0, 6], [0, 0, 4, 3], [0, 3, 6, 4]], forms: POP },
  disco: { bpm: [116, 122], modes: ['major', 'minor'], swing: 0, chordBars: [1, 2], ext: 0.6, progs: [[0, 5, 1, 4], [5, 1, 4, 0], [1, 4, 0, 5], [0, 3, 1, 4], [5, 3, 4, 0]], forms: POP },
  soul: { bpm: [90, 100], modes: ['major'], swing: 0.22, chordBars: [1, 2], ext: 0.7, progs: [[0, 3, 0, 4], [3, 4, 2, 5], [1, 4, 0, 0], [0, 2, 3, 4], [5, 3, 0, 4], [0, 5, 3, 4]], forms: POP },
  house: { bpm: [122, 126], modes: ['minor', 'major'], swing: 0.04, chordBars: [2], ext: 0.6, progs: [[0, 5, 2, 6], [0, 3, 6, 2], [5, 3, 0, 4], [0, 6, 5, 6], [0, 4, 5, 3]], forms: DANCE },
  deep: { bpm: [118, 122], modes: ['dorian', 'minor'], swing: 0.1, chordBars: [2, 4], ext: 1, progs: [[0, 3, 0, 3], [1, 4, 0, 0], [0, 2, 3, 4], [3, 4, 0, 0], [0, 6, 3, 4]], forms: DANCE },
  tech: { bpm: [124, 128], modes: ['minor', 'dorian'], swing: 0.06, chordBars: [4], ext: 0.4, progs: [[0, 0, 0, 0], [0, 0, 5, 5], [0, 6, 0, 4], [0, 0, 3, 3]], forms: DANCE },
  nudisco: { bpm: [114, 120], modes: ['major', 'dorian'], swing: 0.03, chordBars: [1, 2], ext: 0.5, progs: [[0, 4, 5, 3], [3, 4, 0, 5], [5, 3, 0, 4], [0, 3, 4, 3]], forms: DANCE },
};
const POOLS: Record<MusicStyle, GenreId[]> = { clubhouse: ['funk', 'disco', 'soul'], house: ['house', 'deep', 'tech', 'nudisco'] };

interface Note { pos: number; len: number; deg: number }   // in 16ths from the phrase start; scale steps
/** A tune for one section: a two-bar call and a two-bar answer. */
interface Tune { call: Note[]; answer: Note[] }

/** Drum lanes as 16-step strings: x loud, o soft, . rest. */
type Groove = Partial<Record<'kick' | 'snare' | 'clap' | 'hat' | 'openhat' | 'shaker' | 'rim' | 'conga' | 'cowbell' | 'ride', string>>;

const GROOVES: Record<GenreId, Groove[]> = {
  funk: [
    { kick: 'x.....x.x.o...o.', snare: '....x..o.o..x..o', hat: 'xoxoxoxoxoxoxoxo' },
    { kick: 'x..x..x...x.o...', snare: '....x...o...x.o.', hat: 'xoxoxoxoxoxoxoxo', cowbell: '..........x.....' },
  ],
  disco: [
    { kick: 'x...x...x...x...', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', openhat: '..x...x...x...x.' },
    { kick: 'x...x...x...x...', clap: '....x.......x...', hat: 'xoxoxoxoxoxoxoxo', openhat: '..x...x...x...x.', conga: '...o..o....o.o..' },
  ],
  soul: [
    { kick: 'x......xx.......', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.' },
    { kick: 'x.....x...x.....', snare: '....x..o....x...', ride: 'x.xox.xox.xox.xo' },
  ],
  house: [
    { kick: 'x...x...x...x...', clap: '....x.......x...', hat: '.o.o.o.o.o.o.o.o', openhat: '..x...x...x...x.' },
    { kick: 'x...x...x...x...', clap: '....x.......x...', openhat: '..x...x...x...x.', shaker: 'oxooxoooxooxoxoo' },
  ],
  deep: [
    { kick: 'x...x...x...x...', clap: '....x.......x...', shaker: 'oxoxoxoxoxoxoxox', rim: '...o..o.....o...' },
    { kick: 'x...x...x...x..o', snare: '....o.......o...', openhat: '..o...o...o...o.', shaker: 'xooxxooxxooxxoox' },
  ],
  tech: [
    { kick: 'x...x...x...x...', clap: '....x.......x...', hat: 'oooxoooxoooxooox', rim: '..o..o....o..o..', openhat: '..x...x...x...x.' },
    { kick: 'x...x...x...x...', clap: '............x...', hat: 'xoxoxoxoxoxoxoxo', conga: 'o..o..o...o..o..', openhat: '..x...x...x...x.' },
  ],
  nudisco: [
    { kick: 'x...x...x...x...', snare: '....x.......x...', hat: 'xoxoxoxoxoxoxoxo', openhat: '......x.......x.' },
    { kick: 'x...x...x...x...', clap: '....x.......x...', shaker: 'oxoxoxoxoxoxoxox', openhat: '..x...x...x...x.' },
  ],
};

/** How busy each kind of section is: 0 bare, 3 everything. */
const LEVEL: Record<Kind, number> = { intro: 1, verse: 2, pre: 2, chorus: 3, bridge: 1, break: 0, build: 2, drop: 3, outro: 1 };

export class Composer {
  bpm = 112;
  private genre!: GenreId;
  private g!: Genre;
  private key = 0;
  private scale: number[] = MODES.major;
  private swing = 0;
  private form: Part[] = [];
  private part = 0;
  private partBar = 0;
  private progs: Record<'a' | 'b' | 'c' | 'lift', number[]> = { a: [], b: [], c: [], lift: [] };
  private chordBars = 2;
  private sevenths = true;
  private groove: Groove = {};
  private bassPat: number[] = [];      // 16 steps: -1 rest, else a chord-tone index (0 root, 7 octave …)
  private compPat: number[] = [];      // 16 steps: 1 hit
  private tunes: Record<'verse' | 'hook' | 'bridge', Tune> = { verse: { call: [], answer: [] }, hook: { call: [], answer: [] }, bridge: { call: [], answer: [] } };
  private voicings = new Map<number, number[]>();
  private lift = 0;                    // the key change for the last chorus
  private fill: 'roll' | 'toms' | 'stop' | 'synco' = 'roll';
  private last: GenreId | null = null;
  /** For the tests: the genres played so far. */
  readonly played: GenreId[] = [];

  constructor(readonly style: MusicStyle, private readonly rand: Rand) {
    this.newSong();
  }

  private pick<T>(a: readonly T[]): T { return a[Math.floor(this.rand() * a.length)]; }
  private chance(p: number): boolean { return this.rand() < p; }

  private newSong(): void {
    const pool = POOLS[this.style].filter(x => x !== this.last);
    this.genre = this.pick(pool); this.last = this.genre; this.played.push(this.genre);
    const g = this.g = GENRES[this.genre];
    this.bpm = Math.round(g.bpm[0] + this.rand() * (g.bpm[1] - g.bpm[0]));
    this.scale = MODES[this.pick(g.modes)];
    this.key = Math.floor(this.rand() * 12) - 5;          // anywhere from G to F#
    this.swing = g.swing;
    this.form = this.pick(g.forms);
    this.part = 0; this.partBar = 0; this.lift = 0;
    this.chordBars = this.pick(g.chordBars);
    this.sevenths = this.chance(g.ext);
    const progs = [...g.progs].sort(() => this.rand() - 0.5);
    this.progs = { a: progs[0], b: progs[1 % progs.length], c: progs[2 % progs.length], lift: this.pick([[3, 4, 3, 4], [3, 4, 5, 4], [5, 3, 4, 4], [1, 3, 4, 4]]) };
    this.groove = this.pick(GROOVES[this.genre]);
    this.bassPat = this.makeBass();
    this.compPat = this.makeComp();
    const high = this.genre === 'deep' || this.genre === 'tech' ? 0.3 : 0.45;
    this.tunes = { verse: this.tune(high * 0.8, -1, 5), hook: this.tune(high, 2, 9), bridge: this.tune(high * 0.7, 0, 7) };
    this.fill = this.pick(['roll', 'toms', 'stop', 'synco'] as const);
  }

  // ---------------------------------------------------------------- writing

  /** A bass line for the song: on the root at the start of the bar, then syncopations in the style. */
  private makeBass(): number[] {
    const p = new Array(16).fill(-1);
    switch (this.genre) {
      case 'disco': case 'nudisco':
        for (let s = 0; s < 16; s += 2) p[s] = s % 4 === 0 ? 0 : 7;                       // octaves
        if (this.genre === 'nudisco') for (let s = 1; s < 16; s += 4) if (this.chance(0.5)) p[s] = 0;
        break;
      case 'house': for (const s of [2, 6, 10, 14]) p[s] = 0; if (this.chance(0.6)) { p[7] = 7; p[15] = 7; } break;
      case 'tech': for (let s = 0; s < 16; s++) if (s % 4 !== 0 && this.chance(0.62)) p[s] = this.chance(0.85) ? 0 : 7; break;
      case 'deep': p[0] = 0; p[3] = this.pick([0, 7]); p[6] = 0; p[10] = this.pick([4, 0]); if (this.chance(0.5)) p[13] = 7; break;
      case 'soul': p[0] = 0; p[4] = 4; p[8] = 7; p[12] = this.pick([4, 5]); if (this.chance(0.5)) p[10] = 0; break;
      case 'funk': {
        p[0] = 0;
        for (let s = 1; s < 16; s++) if (this.chance(s % 2 ? 0.32 : 0.45)) p[s] = this.pick([0, 0, 7, 7, 6, 4, -2]);   // -2 a dead note
        break;
      }
    }
    return p;
  }

  /** A comping rhythm for the chords: stabs, chops or off-beats. */
  private makeComp(): number[] {
    const p = new Array(16).fill(0);
    const sets: Record<GenreId, number[][]> = {
      funk: [[2, 6, 7, 10, 14], [1, 3, 6, 9, 11, 14], [2, 3, 6, 10, 11, 15]],
      disco: [[2, 6, 10, 14], [2, 3, 6, 10, 11, 14]],
      soul: [[4, 12], [4, 10, 12], [2, 4, 12, 14]],
      house: [[0, 3, 6, 10, 12], [3, 6, 10, 14], [0, 3, 7, 10, 13]],
      deep: [[3, 10], [0, 6, 11], [3, 7, 14]],
      tech: [[6], [3, 11], [10]],
      nudisco: [[2, 6, 10, 14], [0, 3, 6, 8, 11, 14]],
    };
    for (const s of this.pick(sets[this.genre])) p[s] = 1;
    return p;
  }

  /** Call and answer: two bars each, the answer echoing the call's rhythm and coming home at the end. */
  private tune(density: number, lo: number, hi: number): Tune {
    const cells = [[0, 3, 6], [0, 2, 4, 6], [0, 4], [2, 5], [0, 3, 4, 6], [0, 6], [0, 2, 3, 6], [3, 6], [0, 2, 6], [0, 1, 2, 4]];
    const call: Note[] = [];
    let d = this.pick([0, 2, 4]), dir = this.chance(0.5) ? 1 : -1;
    for (let half = 0; half < 4; half++) {
      if (half > 0 && !this.chance(density + 0.35)) continue;   // a rest
      const cell = half === 3 ? this.pick([[0], [0, 2], [0, 3]]) : this.pick(cells);
      for (const c of cell) {
        if (call.length && this.chance(0.3)) dir = -dir;
        d += dir * this.pick([1, 1, 1, 2, 2, 3, 0]);
        if (d > hi) { d = hi - 1; dir = -1; } if (d < lo) { d = lo + 1; dir = 1; }
        call.push({ pos: half * 8 + c, len: 1, deg: d });
      }
    }
    if (!call.length) call.push({ pos: 0, len: 4, deg: 0 });
    // The answer: the same rhythm for the first bar, a new ending that lands on the home note.
    const answer: Note[] = call.filter(n => n.pos < 16).map(n => ({ ...n, deg: n.deg + this.pick([0, 0, -1, 1]) }));
    let e = answer.length ? answer[answer.length - 1].deg : 2;
    for (const pos of this.pick([[16, 19, 22, 24], [16, 18, 20, 24], [18, 22, 24], [16, 20, 24]])) {
      e += e > 2 ? -1 : 1;
      answer.push({ pos, len: 1, deg: pos === 24 ? this.pick([0, 0, 2, 7]) : e });
    }
    for (const t of [call, answer]) for (let i = 0; i < t.length; i++) t[i].len = Math.max(1, Math.min(i === t.length - 1 ? 8 : 6, (t[i + 1]?.pos ?? 32) - t[i].pos));
    return { call, answer };
  }

  /** MIDI note for a scale degree (can run past the octave). */
  private note(degree: number, base: number): number {
    const oct = Math.floor(degree / 7), i = ((degree % 7) + 7) % 7;
    return base + this.key + this.lift + this.scale[i] + 12 * oct;
  }

  private chordTones(deg: number, ext: boolean): number[] {
    const t = [deg, deg + 2, deg + 4];
    if (ext) t.push(deg + 6);
    // A ninth in place of the root, which the bass plays anyway: four notes at most.
    if (ext && this.g.ext > 0.7) { t.push(deg + 8); t.shift(); }
    return t;
  }

  /** The chord voiced near the last one, so the harmony moves smoothly. */
  private voice(deg: number, center: number): number[] {
    const pcs = this.chordTones(deg, this.sevenths).map(d => this.note(d, 0));
    let best: number[] = [], bestCost = Infinity;
    for (let inv = 0; inv < pcs.length; inv++) {
      for (let oct = -1; oct <= 1; oct++) {
        const v = pcs.map((p, i) => {
          let n = p + 12 * Math.floor((center - 6) / 12) + 12 * oct + (i < inv ? 12 : 0);
          while (n < center - 9) n += 12;
          return n;
        }).sort((a, b) => a - b);
        if (v[v.length - 1] - v[0] > 14) continue;
        const prev = this.voicings.get(center) ?? [center];
        const cost = v.reduce((s, n) => s + Math.min(...prev.map(p => Math.abs(p - n))), 0) + Math.abs(v[0] - (center - 5)) * 0.3;
        if (cost < bestCost) { bestCost = cost; best = v; }
      }
    }
    this.voicings.set(center, best);
    return best;
  }

  // ---------------------------------------------------------------- playing

  /** Called every 16th note. Plays what belongs on this step. */
  step(step: number, t: number, play: Player): void {
    const s16 = step % 16;
    if (s16 === 0 && step > 0) {
      this.partBar++;
      if (this.partBar >= this.form[this.part][1]) {
        this.partBar = 0; this.part++;
        if (this.part >= this.form.length) this.newSong();
        else {
          this.fill = this.pick(['roll', 'toms', 'stop', 'synco'] as const);
          // The last chorus goes up a key in the pop songs.
          const kind = this.form[this.part][0];
          const lastChorus = kind === 'chorus' && !this.form.slice(this.part + 1).some(p => p[0] === 'chorus');
          if (lastChorus && POOLS.clubhouse.includes(this.genre) && this.chance(0.6)) this.lift = this.pick([1, 2]);
        }
      }
    }
    const [kind, bars] = this.form[this.part];
    const b = this.partBar;
    const next = this.form[this.part + 1]?.[0] ?? 'intro';
    const lvl = LEVEL[kind];
    const prog = kind === 'chorus' || kind === 'drop' ? this.progs.b : kind === 'bridge' || kind === 'break' ? this.progs.c
      : kind === 'pre' || kind === 'build' ? this.progs.lift : this.progs.a;
    const per = kind === 'pre' || kind === 'build' ? 1 : this.chordBars;
    const ci = Math.floor(b / per) % prog.length;
    const deg = prog[ci];
    const nextDeg = (b + 1) % per === 0 ? prog[(ci + 1) % prog.length] : deg;
    const beat = 60 / this.bpm;
    const tt = t + (s16 % 2 === 1 ? beat / 4 * this.swing : 0);
    const lastBar = b === bars - 1;
    const v = (x: number) => x * (0.9 + 0.2 * this.rand());   // a human touch

    // Section starts: a crash; filter and riser moves around the builds and drops.
    if (s16 === 0 && b === 0 && (lvl >= 2 || kind === 'bridge')) play('crash', 0, t, 0, kind === 'chorus' || kind === 'drop' ? 0.35 : 0.2);
    if (s16 === 0 && b === 0) play('filter', kind === 'break' ? 900 : kind === 'intro' ? 1600 : 12000, t, kind === 'intro' ? beat * 4 * bars : beat * 2, 0);
    if ((kind === 'build' || kind === 'pre') && s16 === 0 && b === Math.max(0, bars - 2)) play('riser', 0, t, beat * 8, 0.18);
    if (kind === 'build' && s16 === 0 && b === 0) play('filter', 12000, t, beat * 4 * bars, 0);
    if (kind === 'outro' && s16 === 0 && b === 0) play('filter', 700, t, beat * 4 * bars, 0);

    this.drums(kind, lvl, b, bars, s16, next, tt, v, play);
    this.bass(kind, lvl, b, s16, deg, nextDeg, tt, beat, v, play);
    this.comp(kind, lvl, b, s16, deg, tt, beat, v, play);
    this.melodies(kind, b, s16, deg, tt, beat, play);
    // A rising string run into the chorus in the disco songs.
    if (this.genre === 'disco' && next === 'chorus' && lastBar && s16 >= 8) play('strings', this.note(s16 - 8, 67), tt, beat / 4, 0.05);
  }

  private drums(kind: Kind, lvl: number, b: number, bars: number, s16: number, next: Kind, t: number, v: (x: number) => number, play: Player): void {
    const gr = this.groove;
    const lastBar = b === bars - 1;
    const filling = lastBar && kind !== 'outro' && (LEVEL[next] >= lvl || next === 'bridge' || next === 'break');
    const dance = POOLS.house.includes(this.genre);
    if (kind === 'break') { if (s16 === 0 && b % 4 === 0) play('kick', 0, t, 0, 0.5); if (this.groove.shaker && s16 % 2 === 1) play('shaker', 0, t, 0, 0.05); return; }
    if (kind === 'build') {
      // A snare roll that speeds up and swells into the drop, over a thinning kick.
      const left = bars - b, every = left > 4 ? 4 : left > 2 ? 2 : left > 1 ? 1 : 1;
      if (s16 % every === 0) play('snare', 0, t, 0, 0.08 + 0.3 * (b + s16 / 16) / bars);
      if (left > 1 && s16 % 4 === 0) play('kick', 0, t, 0, 0.9);
      if (s16 % 2 === 1) play('hat', 0, t, 0, 0.06);
      return;
    }
    const stop = filling && this.fill === 'stop' && s16 >= 12;
    if (stop) { if (s16 === 14) play('snare', 0, t, 0, 0.45); return; }
    const inFill = filling && s16 >= (this.fill === 'roll' ? 8 : 12);
    const hit = (lane: keyof Groove, voice: Voice, loud: number, soft: number) => {
      const c = gr[lane]?.[s16];
      if (c === 'x') play(voice, 0, t, 0, v(loud)); else if (c === 'o') play(voice, 0, t, 0, v(soft));
    };
    // Kick: in the intro only from halfway (the dance styles), always under the rest.
    if (!(kind === 'intro' && dance && b < bars / 2) && !(inFill && this.fill === 'synco')) hit('kick', 'kick', 1.0, 0.55);
    if (lvl >= 2 || (kind !== 'intro' && !dance) || (kind === 'intro' && b >= bars / 2)) {
      if (!inFill) { hit('snare', 'snare', 0.5, 0.12); hit('clap', 'clap', 0.45, 0.2); }
      hit('hat', 'hat', 0.16, 0.07); hit('shaker', 'shaker', 0.08, 0.04); hit('ride', 'ride', 0.12, 0.06);
      if (lvl >= 2) { hit('rim', 'rim', 0.18, 0.1); hit('conga', 'conga', 0.22, 0.12); hit('cowbell', 'cowbell', 0.08, 0.05); }
      if (lvl >= 3 || (dance && lvl >= 2)) hit('openhat', 'openhat', 0.18, 0.1);
    } else if (kind === 'intro' || kind === 'outro' || kind === 'bridge') hit('hat', 'hat', 0.1, 0.05);
    // Ghost notes on the snare, now and then, in the live styles.
    if (!dance && lvl >= 2 && s16 % 2 === 1 && this.chance(0.12)) play('snare', 0, t, 0, 0.06);
    if (inFill) {
      const k = s16 - 12;
      if (this.fill === 'roll') play('snare', 0, t, 0, 0.12 + 0.03 * (s16 - 8));
      else if (this.fill === 'toms') play('tom', [50, 47, 45, 41][k], t, 0, 0.5);
      else if (this.fill === 'synco') { if (k === 0 || k === 3) play('kick', 0, t, 0, 0.9); if (k === 2 || k === 3) play('snare', 0, t, 0, 0.45); }
    }
  }

  private bass(kind: Kind, lvl: number, b: number, s16: number, deg: number, nextDeg: number, t: number, beat: number, v: (x: number) => number, play: Player): void {
    if (lvl === 0 || (kind === 'intro' && b < 2) || kind === 'build' && b % 2 === 1 && s16 > 8) return;
    const root = this.note(deg, 31);
    const lo = root < 33 ? root + 12 : root;
    const x = this.bassPat[s16];
    // Into the next chord: a step from below or above on the last 16th.
    if (s16 === 15 && nextDeg !== deg && this.genre !== 'tech') { const n = this.note(nextDeg, 31); play('bass', (n < 33 ? n + 12 : n) + (this.chance(0.5) ? -1 : 1), t, beat * 0.2, v(0.3)); return; }
    if (x === undefined || x === -1) return;
    const len = this.genre === 'deep' || this.genre === 'soul' ? beat * 0.8 : this.genre === 'disco' || this.genre === 'nudisco' ? beat * 0.4 : beat * 0.3;
    if (x === -2) { play('bass', lo, t, beat * 0.06, v(0.18)); return; }   // a dead, slapped note
    const step = x === 7 ? 12 : x === 6 ? 10 : x === 5 ? 9 : x === 4 ? 7 : 0;
    play(this.genre === 'funk' ? 'slap' : 'bass', lo + step, t, len, v(x === 0 ? 0.36 : 0.28));
  }

  private comp(kind: Kind, lvl: number, b: number, s16: number, deg: number, t: number, beat: number, v: (x: number) => number, play: Player): void {
    const hitNow = this.compPat[s16] === 1;
    const chordStart = s16 === 0 && (b % this.chordBars === 0 || kind === 'pre' || kind === 'build');
    const g = this.genre;
    // Pads and strings held under the harmony.
    if (chordStart) {
      const hold = beat * 4 * (kind === 'pre' || kind === 'build' ? 1 : this.chordBars) * 0.97;
      if (g === 'house' || g === 'deep' || g === 'tech' || kind === 'break' || kind === 'bridge') for (const n of this.voice(deg, 62)) play('pad', n, t, hold, kind === 'break' ? 0.05 : 0.03);
      if ((g === 'disco' || g === 'nudisco' || g === 'soul') && lvl >= 3) for (const n of this.voice(deg, 70)) play('strings', n, t, hold, 0.035);
      if (g === 'funk' && (kind === 'bridge' || kind === 'chorus')) for (const n of this.voice(deg, 64)) play('organ', n, t, hold, 0.03);
      if (g === 'soul' && kind !== 'intro') for (const n of this.voice(deg, 60)) play('organ', n, t, hold, 0.02);
    }
    if (lvl === 0 && g !== 'deep') return;
    // The rhythm part of the style.
    if (hitNow && !(kind === 'intro' && b < 2)) {
      const len = beat * (g === 'soul' ? 0.9 : g === 'deep' ? 0.5 : 0.25);
      const instr: Voice = g === 'funk' ? 'clav' : g === 'soul' ? 'epiano' : g === 'house' ? 'piano' : g === 'deep' ? 'epiano' : g === 'tech' ? 'stab' : 'pluck';
      const gain = instr === 'piano' ? 0.07 : instr === 'clav' ? 0.06 : instr === 'stab' ? 0.05 : 0.055;
      if (g !== 'tech' || lvl >= 2) for (const n of this.voice(deg, g === 'house' ? 66 : 64)) play(instr, n, t, len, v(gain));
    }
    // Chicken-scratch guitar in the disco songs.
    if ((g === 'disco' || g === 'nudisco') && lvl >= 2 && s16 % 4 === 3) play('pluck', this.note(deg + 4, 64), t, beat * 0.08, v(0.025));
    // Horns on the chorus pushes in the funk.
    if (g === 'funk' && kind === 'chorus' && (s16 === 14 || (s16 === 6 && b % 2 === 1))) for (const n of this.voice(deg, 67)) play('brass', n, t, beat * 0.4, 0.05);
    // An arpeggio through the chord in tech house and nu-disco drops.
    if ((g === 'tech' || (g === 'nudisco' && lvl >= 3) || (g === 'house' && kind === 'break')) && kind !== 'intro') {
      const tones = this.voice(deg, 64);
      const order = [0, 1, 2, 1, 3, 2, 1, 2];
      play('arp', tones[order[s16 % 8] % tones.length] + (s16 >= 8 && lvl >= 3 ? 12 : 0), t, beat * 0.2, v(0.04));
    }
  }

  private melodies(kind: Kind, b: number, s16: number, deg: number, t: number, beat: number, play: Player): void {
    const g = this.genre;
    let tune: Tune | null = null, base = 72, voice: Voice = 'lead', gain = 0.12;
    if (kind === 'verse') { tune = this.tunes.verse; base = 67; voice = g === 'soul' || g === 'deep' ? 'vox' : g === 'disco' ? 'strings' : 'lead'; gain = 0.1; }
    if (kind === 'chorus' || kind === 'drop') { tune = this.tunes.hook; voice = g === 'house' ? 'piano' : g === 'funk' ? 'brass' : g === 'disco' || g === 'deep' ? 'vox' : 'lead'; }
    if (kind === 'bridge' || kind === 'break') { tune = this.tunes.bridge; base = 69; voice = 'vox'; gain = 0.1; }
    if (!tune || (kind === 'verse' && POOLS.house.includes(g) && b < 8)) return;
    // Four-bar phrases: call, answer; the second time round the call is lifted a third.
    const pos = (b % 4) * 16 + s16;
    const round = Math.floor(b / 4);
    const notes = pos < 32 ? tune.call : tune.answer;
    const p = pos % 32;
    const n = notes.find(x => x.pos === p);
    if (!n) return;
    let d = n.deg + (pos < 32 && round % 2 === 1 ? 2 : 0);
    // Strong beats land on a chord tone.
    if (p % 4 === 0) { const tones = [deg, deg + 2, deg + 4, deg + 7, deg - 3]; d = tones.reduce((a, c) => Math.abs(c - d) < Math.abs(a - d) ? c : a); }
    const len = n.len * beat / 4 * 0.92;
    play(voice, this.note(d, base), t, len, voice === 'piano' ? 0.09 : voice === 'strings' ? 0.06 : voice === 'brass' ? 0.07 : gain);
    // Doubled an octave down on the hook in the big sections.
    if ((kind === 'drop' || kind === 'chorus') && voice === 'piano') play('piano', this.note(d, base - 12), t, len, 0.05);
  }
}

export type Voice = 'kick' | 'snare' | 'clap' | 'hat' | 'openhat' | 'shaker' | 'rim' | 'conga' | 'cowbell' | 'ride' | 'crash' | 'tom'
  | 'bass' | 'slap' | 'epiano' | 'pluck' | 'pad' | 'piano' | 'lead' | 'vox' | 'clav' | 'organ' | 'strings' | 'brass' | 'arp' | 'stab'
  | 'riser' | 'filter';
export type Player = (voice: Voice, midi: number, t: number, len: number, gain: number) => void;

const freq = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** The instruments, as Web Audio graphs scheduled at time t into `bus`. */
export function makePlayer(ctx: BaseAudioContext, bus: AudioNode, noise: AudioBuffer): Player {
  // Everything goes through a mixer filter, for the sweeps in and out of sections.
  const mix = ctx.createBiquadFilter(); mix.type = 'lowpass'; mix.frequency.value = 12000; mix.Q.value = 0.9;
  mix.connect(bus);
  // Each note gets its own output, unplugged once the note is over, so a long night doesn't pile up
  // finished notes in the audio graph.
  let out: AudioNode = mix;
  const realtime = typeof OfflineAudioContext === 'undefined' || !(ctx instanceof OfflineAudioContext);
  const env = (g: GainNode, t: number, a: number, peak: number, hold: number, release: number) => {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + a + hold);
    g.gain.exponentialRampToValueAtTime(0.0008, t + a + hold + release);
  };
  const osc = (type: OscillatorType, f: number, t: number, stop: number, detune = 0) => {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = detune;
    o.start(t); o.stop(stop);
    return o;
  };
  const noiseHit = (t: number, len: number, filter: BiquadFilterType, f: number, q: number, peak: number, decay: number) => {
    const n = ctx.createBufferSource(); n.buffer = noise;
    const fl = ctx.createBiquadFilter(); fl.type = filter; fl.frequency.value = f; fl.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t); g.gain.exponentialRampToValueAtTime(0.0008, t + decay);
    n.connect(fl).connect(g).connect(out); n.start(t, Math.random(), len);
  };
  const tone = (type: OscillatorType, f: number, t: number, peak: number, decay: number, bend = 1) => {
    const o = osc(type, f, t, t + decay + 0.05);
    if (bend !== 1) { o.frequency.setValueAtTime(f * bend, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.03); }
    const g = ctx.createGain(); g.gain.setValueAtTime(peak, t); g.gain.exponentialRampToValueAtTime(0.0008, t + decay);
    o.connect(g).connect(out);
  };
  return (voice, midi, t, len, gain) => {
    if (voice === 'filter') {
      mix.frequency.cancelScheduledValues(t);
      mix.frequency.setTargetAtTime(midi, t, Math.max(0.05, len / 3));
      return;
    }
    const note = ctx.createGain(); note.connect(mix); out = note;
    if (realtime) setTimeout(() => note.disconnect(), (Math.max(0, t - ctx.currentTime) + len * 1.2 + 2.5) * 1000);
    switch (voice) {
      case 'kick': {
        const o = osc('sine', 150, t, t + 0.4);
        o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(44, t + 0.12);
        const g = ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
        o.connect(g).connect(out);
        noiseHit(t, 0.02, 'highpass', 2500, 0.7, gain * 0.15, 0.015);   // the click of the beater
        break;
      }
      case 'snare': {
        noiseHit(t, 0.25, 'bandpass', 1800, 0.6, gain, 0.17);
        tone('triangle', 185, t, gain * 0.6, 0.1);
        break;
      }
      case 'clap':
        for (const k of [0, 0.011, 0.023]) noiseHit(t + k, 0.2, 'bandpass', 1300, 1.2, gain, 0.12 + k);
        break;
      case 'hat': noiseHit(t, 0.06, 'highpass', 8000, 0.7, gain, 0.035); break;
      case 'openhat': noiseHit(t, 0.3, 'highpass', 7000, 0.7, gain, 0.2); break;
      case 'shaker': noiseHit(t, 0.08, 'bandpass', 6500, 1.5, gain, 0.06); break;
      case 'ride': noiseHit(t, 0.5, 'bandpass', 5200, 2.5, gain, 0.4); tone('square', 620, t, gain * 0.08, 0.3); break;
      case 'crash': noiseHit(t, 2, 'highpass', 4500, 0.5, gain, 1.6); break;
      case 'rim': tone('square', 1700, t, gain * 0.5, 0.025); noiseHit(t, 0.03, 'bandpass', 3000, 3, gain * 0.5, 0.02); break;
      case 'conga': tone('sine', 220 * (0.9 + Math.random() * 0.3), t, gain, 0.18, 1.5); break;
      case 'cowbell': tone('square', 560, t, gain, 0.25); tone('square', 845, t, gain * 0.7, 0.2); break;
      case 'tom': tone('sine', freq(midi), t, gain, 0.35, 1.6); break;
      case 'riser': {
        const n = ctx.createBufferSource(); n.buffer = noise; n.loop = true;
        const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 4;
        f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(9000, t + len);
        const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + len); g.gain.linearRampToValueAtTime(0, t + len + 0.05);
        n.connect(f).connect(g).connect(out); n.start(t); n.stop(t + len + 0.1);
        break;
      }
      case 'bass': case 'slap': {
        const o = osc('sawtooth', freq(midi), t, t + len + 0.1), o2 = osc('sine', freq(midi), t, t + len + 0.1);
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = voice === 'slap' ? 6 : 3;
        f.frequency.setValueAtTime(voice === 'slap' ? 2600 : 900, t); f.frequency.exponentialRampToValueAtTime(220, t + Math.max(0.05, len));
        const g = ctx.createGain(); env(g, t, 0.004, gain, len * 0.6, len * 0.5 + 0.02);
        o.connect(f); o2.connect(f); f.connect(g).connect(out);
        break;
      }
      case 'epiano': {
        // A soft tine: sine with a little bell on top, fading.
        const o = osc('sine', freq(midi), t, t + len + 0.6), b = osc('sine', freq(midi) * 4.01, t, t + 0.4);
        const g = ctx.createGain(); env(g, t, 0.004, gain, 0.02, Math.max(0.3, len));
        const bg = ctx.createGain(); bg.gain.setValueAtTime(gain * 0.25, t); bg.gain.exponentialRampToValueAtTime(0.0005, t + 0.25);
        o.connect(g).connect(out); b.connect(bg).connect(out);
        break;
      }
      case 'clav': {
        const o = osc('square', freq(midi), t, t + len + 0.1), o2 = osc('sawtooth', freq(midi) * 2, t, t + len + 0.1);
        // A fixed filter: sweeping one per note costs a lot, and the envelope does the work.
        const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2; f.frequency.value = 1700;
        const g = ctx.createGain(); env(g, t, 0.002, gain, len * 0.3, len * 0.5);
        o.connect(f); o2.connect(f); f.connect(g).connect(out);
        break;
      }
      case 'pluck': case 'stab': {
        const o = osc(voice === 'stab' ? 'sawtooth' : 'square', freq(midi), t, t + len + 0.15);
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = voice === 'stab' ? 5 : 1;
        if (len > 0.2) { f.frequency.setValueAtTime(voice === 'stab' ? 4200 : 3200, t); f.frequency.exponentialRampToValueAtTime(voice === 'stab' ? 380 : 500, t + len + 0.05); }
        else f.frequency.value = voice === 'stab' ? 1800 : 1500;
        const g = ctx.createGain(); env(g, t, 0.002, gain, 0, len + 0.05);
        o.connect(f).connect(g).connect(out);
        break;
      }
      case 'arp': {
        const o = osc('sawtooth', freq(midi), t, t + len + 0.1), o2 = osc('square', freq(midi) * 0.5, t, t + len + 0.1);
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 7;
        f.frequency.setValueAtTime(2800, t); f.frequency.exponentialRampToValueAtTime(600, t + len);
        const g = ctx.createGain(); env(g, t, 0.002, gain, 0, len + 0.06);
        const h = ctx.createGain(); h.gain.value = 0.4; o2.connect(h).connect(f);
        o.connect(f).connect(g).connect(out);
        break;
      }
      case 'pad': case 'strings': {
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.7;
        const top = voice === 'strings' ? 3200 : 1600;
        f.frequency.setValueAtTime(top * 0.45, t); f.frequency.linearRampToValueAtTime(top, t + len * 0.5); f.frequency.linearRampToValueAtTime(top * 0.6, t + len);
        const short = len < 0.4;
        const g = ctx.createGain(); env(g, t, short ? 0.02 : Math.min(len * 0.25, voice === 'strings' ? 0.25 : 1), gain, short ? len * 0.5 : len * 0.45, short ? 0.12 : len * 0.4);
        const vib = osc('sine', 5.2, t, t + len * 1.15 + 0.1); const vg = ctx.createGain(); vg.gain.value = voice === 'strings' ? 6 : 0;
        vib.connect(vg);
        for (const det of [-8, 7]) { const o = osc('sawtooth', freq(midi), t, t + len * 1.15 + 0.1, det); vg.connect(o.detune); o.connect(f); }
        f.connect(g).connect(out);
        break;
      }
      case 'organ': {
        const g = ctx.createGain(); env(g, t, 0.03, gain, len * 0.85, 0.15);
        const trem = osc('sine', 6.5, t, t + len + 0.2); const tg = ctx.createGain(); tg.gain.value = gain * 0.25; trem.connect(tg).connect(g.gain);
        for (const [m, a] of [[1, 1], [2, 0.6], [4, 0.2]] as [number, number][]) {
          const o = osc('sine', freq(midi) * m, t, t + len + 0.2); const h = ctx.createGain(); h.gain.value = a; o.connect(h).connect(g);
        }
        g.connect(out);
        break;
      }
      case 'brass': {
        const o = osc('sawtooth', freq(midi), t, t + len + 0.2), o2 = osc('sawtooth', freq(midi), t, t + len + 0.2, 7);
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 1.5;
        f.frequency.setValueAtTime(500, t); f.frequency.linearRampToValueAtTime(2600, t + 0.06); f.frequency.exponentialRampToValueAtTime(1300, t + len + 0.1);
        const g = ctx.createGain(); env(g, t, 0.03, gain, len * 0.7, 0.1);
        o.connect(f); o2.connect(f); f.connect(g).connect(out);
        break;
      }
      case 'piano': {
        // A bright house piano: a few harmonics with a sharp attack and a quick fade.
        const g = ctx.createGain(); env(g, t, 0.003, gain, 0.01, len + 0.25);
        for (const [m, a] of [[1, 1], [2, 0.5], [3, 0.25], [4, 0.12]] as [number, number][]) {
          const o = osc(m === 1 ? 'triangle' : 'sine', freq(midi) * m, t, t + len + 0.4);
          const h = ctx.createGain(); h.gain.value = a; o.connect(h).connect(g);
        }
        g.connect(out);
        break;
      }
      case 'lead': {
        const o = osc('sawtooth', freq(midi), t, t + len + 0.15), o2 = osc('square', freq(midi) * 1.003, t, t + len + 0.15);
        // A little scoop up into the note, and vibrato that comes in on long ones.
        o.frequency.setValueAtTime(freq(midi) * 0.97, t); o.frequency.linearRampToValueAtTime(freq(midi), t + 0.04);
        const vib = osc('sine', 5.5, t, t + len + 0.15); const vg = ctx.createGain();
        vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(freq(midi) * 0.008, t + Math.max(0.05, len * 0.8));
        vib.connect(vg); vg.connect(o.frequency); vg.connect(o2.frequency);
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2400; f.Q.value = 1;
        const g = ctx.createGain(); env(g, t, 0.015, gain * 0.6, len * 0.7, 0.12);
        o.connect(f); o2.connect(f); f.connect(g).connect(out);
        break;
      }
      case 'vox': {
        // A sung "aah": a buzz through vowel formants, with vibrato.
        const o = osc('sawtooth', freq(midi), t, t + len + 0.3);
        const vib = osc('sine', 5, t, t + len + 0.3); const vg = ctx.createGain(); vg.gain.value = freq(midi) * 0.01;
        vib.connect(vg).connect(o.frequency);
        const g = ctx.createGain(); env(g, t, 0.06, gain * 0.9, len * 0.7, 0.25);
        const vowel = [[800, 1200], [500, 900], [700, 1100], [400, 1700]][Math.floor(Math.random() * 4)];
        for (const [fr, q, a] of [[vowel[0], 6, 1], [vowel[1], 8, 0.6], [2600, 10, 0.25]] as [number, number, number][]) {
          const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = fr; bp.Q.value = q;
          const h = ctx.createGain(); h.gain.value = a * 2.5; o.connect(bp).connect(h).connect(g);
        }
        g.connect(out);
        break;
      }
    }
  };
}
