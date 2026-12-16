// Synthesised sound, no audio files: wheels on the boards, the gun and the bell, and the crowd.
//
// The crowd is two looping beds made from many synthesised voices (a chatter, and a roar of long
// "aaah"s with whistles), crossfaded by how exciting the race is, with applause after sprints and
// finishes. Over that, spectators bang on the advertising hoardings in bursts.
// Indoors (the 250 m velodrome and Gent) the sound comes from all the stands, with the hall's reverb,
// and Gent has pounding house music from the party in the infield. At Herne Hill the crowd is in a
// grandstand about 30 m wide in front of the clubhouse, which plays music you hear as you ride past;
// the rest of the lap is quiet.

import { Composer, makePlayer, Player } from './music';

export type SoundVenue = 'hall' | 'kuipke' | 'outdoor' | 'street';

/** What the sound needs to know about the race, every frame. */
export interface SoundState {
  speed: number;            // m/s of the rider the camera is on
  cadence: number;
  paused: boolean;
  /** Lap position of the rider the camera is on, metres after the finish line, and the lap length. */
  u: number;
  lap: number;
  /** Riders sprinting within 40 m of the camera's rider, and whether that rider is sprinting. */
  sprintingNear: number;
  focusSprinting: boolean;
  /** A sprint at the end of this lap (points race and Madison). */
  sprintLap: boolean;
  lastLap: boolean;
  /** On the last lap: metres to the line. */
  toFinish: number | null;
  started: boolean;
  /** Derny race: how close the nearest derny is (0 far .. 1 right in front) and its speed (m/s). */
  derny?: { near: number; speed: number };
}

const VENUE = {
  // crowd level, reverb (seconds, wet), hoardings, music
  hall: { crowd: 0.8, reverb: 2.6, wet: 0.32, bangs: 0.8, music: null },
  kuipke: { crowd: 1.0, reverb: 2.0, wet: 0.3, bangs: 1.2, music: 'gent' },
  outdoor: { crowd: 0.75, reverb: 0.5, wet: 0.08, bangs: 0.6, music: 'clubhouse' },
  street: { crowd: 1.0, reverb: 0.8, wet: 0.12, bangs: 0.9, music: 'festival' },
} as const;

/** The Herne Hill pavilion and its grandstand: centred 40 m before the line, about 30 m wide. */
const CLUBHOUSE_U = -40;
const GRANDSTAND_HALF = 15;

type Rand = () => number;
function rng(seed: number): Rand {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------------------------------------------------------------- crowd beds, made once

const VOWELS: [number, number][] = [[800, 1200], [500, 1900], [320, 2300], [500, 900], [350, 800], [650, 1600]];

/** A resonator (two-pole band-pass), run sample by sample. */
class Resonator {
  private y1 = 0; private y2 = 0; private a1 = 0; private a2 = 0; private g = 0;
  set(freq: number, bw: number, rate: number): void {
    const r = Math.exp(-Math.PI * bw / rate);
    this.a1 = -2 * r * Math.cos(2 * Math.PI * freq / rate);
    this.a2 = r * r;
    this.g = 1 - r;
  }
  run(x: number): number { const y = this.g * x - this.a1 * this.y1 - this.a2 * this.y2; this.y2 = this.y1; this.y1 = y; return y; }
}

/**
 * Many voices talking (or, excited, shouting long vowels), mixed to one loop.
 * Each voice is a buzzing source at its own pitch through two formant resonators, in syllables.
 */
export function crowdBed(rate: number, seconds: number, voices: number, excited: boolean, seed = 1): Float32Array {
  const rand = rng(seed);
  const fade = Math.round(rate * 0.4);
  const n = Math.round(rate * seconds);
  const out = new Float32Array(n + fade);
  const f1 = new Resonator(), f2 = new Resonator();
  for (let v = 0; v < voices; v++) {
    const high = rand() < 0.45;
    const f0base = (high ? 175 + rand() * 70 : 95 + rand() * 50) * (excited ? 1.3 + rand() * 0.25 : 1);
    const far = 0.25 + rand() * 0.75;            // nearer voices louder
    let phase = rand(), i = Math.floor(rand() * rate * 0.5);
    while (i < n + fade) {
      const dur = Math.round(rate * (excited ? 0.35 + rand() * 1.1 : 0.09 + rand() * 0.22));
      const gap = Math.round(rate * (excited ? 0.04 + rand() * 0.35 : 0.04 + rand() * (rand() < 0.15 ? 1.2 : 0.25)));
      const [F1, F2] = excited && rand() < 0.6 ? VOWELS[0] : VOWELS[Math.floor(rand() * VOWELS.length)];
      f1.set(F1 * (0.9 + rand() * 0.2), 90, rate); f2.set(F2 * (0.9 + rand() * 0.2), 140, rate);
      const amp = far * (0.5 + rand() * 0.5);
      const glide = excited ? 0.15 + rand() * 0.2 : (rand() - 0.5) * 0.15;
      const att = Math.round(rate * 0.02);
      for (let k = 0; k < dur && i < n + fade; k++, i++) {
        const f0 = f0base * (1 + glide * Math.sin(Math.PI * k / dur));
        phase += f0 / rate; if (phase >= 1) phase -= 1;
        const src = (phase * 2 - 1) + (rand() - 0.5) * 0.3;
        const env = Math.min(1, k / att, (dur - k) / att);
        out[i] += amp * env * (f1.run(src) + 0.6 * f2.run(src));
      }
      i += gap;
    }
  }
  if (excited) {
    // Whistles: two-note glides up high.
    for (let w = 0; w < seconds * 1.2; w++) {
      const start = Math.floor(rand() * n), dur = Math.round(rate * (0.3 + rand() * 0.6));
      const f = 1900 + rand() * 1100, amp = 0.15 + rand() * 0.2;
      let ph = 0;
      for (let k = 0; k < dur && start + k < n + fade; k++) {
        const x = k / dur, ff = f * (x < 0.45 ? 1 + 0.25 * x : 1.05 - 0.3 * (x - 0.45));
        ph += ff / rate;
        out[start + k] += amp * Math.sin(2 * Math.PI * ph) * Math.min(1, x * 12, (1 - x) * 8);
      }
    }
  }
  return loop(out, n, fade);
}

/** Many people clapping. */
export function applauseBed(rate: number, seconds: number, seed = 2): Float32Array {
  const rand = rng(seed);
  const fade = Math.round(rate * 0.3), n = Math.round(rate * seconds);
  const out = new Float32Array(n + fade);
  const claps = Math.round(seconds * 220);
  for (let c = 0; c < claps; c++) {
    const start = Math.floor(rand() * (n + fade)), len = Math.round(rate * 0.03);
    const amp = 0.2 + rand() * 0.8, tone = 0.3 + rand() * 0.5;
    let lp = 0, prev = 0;
    for (let k = 0; k < len && start + k < n + fade; k++) {
      const w = rand() * 2 - 1;
      lp += (w - lp) * tone;                     // a little colour per clap
      const hp = lp - prev; prev = lp;
      out[start + k] += amp * hp * Math.exp(-k / (rate * 0.006));
    }
  }
  return loop(out, n, fade);
}

/** Crossfades the tail into the start so the bed loops without a click, and scales it. */
function loop(buf: Float32Array, n: number, fade: number): Float32Array {
  const out = buf.slice(0, n);
  for (let k = 0; k < fade; k++) { const x = k / fade; out[k] = out[k] * x + buf[n + k] * (1 - x); }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
  const s = peak > 0 ? 0.9 / peak : 1;
  for (let i = 0; i < n; i++) out[i] *= s;
  return out;
}

/** How many people are close to this point of the lap (0 to 1). A street circuit passes its own
 *  crowd map (one value every 5 m). */
export function crowdDensity(venue: SoundVenue, u: number, lap: number, map?: Float32Array): number {
  const w = ((u % lap) + lap) % lap;
  if (map) return map[Math.floor(w / 5) % map.length];
  // Indoors: stands all round.
  if (venue !== 'outdoor') return 1;
  // Open air: the grandstand in front of the clubhouse; heard fading over 25 m or so either side.
  const x = w > lap / 2 ? w - lap : w;
  const off = Math.max(0, Math.abs(x - CLUBHOUSE_U) - GRANDSTAND_HALF);
  return 0.04 + 0.96 / (1 + (off / 18) ** 2);
}

// ---------------------------------------------------------------- the sound

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private out: GainNode | null = null;
  private reverb: ConvolverNode | null = null;
  private wet: GainNode | null = null;
  private hum: { gain: GainNode; filter: BiquadFilterNode } | null = null;
  private beds: { murmur: GainNode; roar: GainNode; applause: GainNode; crowd: GainNode } | null = null;
  private music: { bus: GainNode; filter: BiquadFilterNode; pan: StereoPannerNode; next: number; step: number; style: 'gent' | 'clubhouse' | 'festival'; composer: Composer; play: Player } | null = null;
  /** Street circuit: the crowd along the lap, and where the festival's DJ is. */
  private crowdMap: Float32Array | undefined;
  private musicU = 0;
  private analyser: AnalyserNode | null = null;
  /** The venue's loudspeakers: the announcer goes through these, never straight out. */
  private pa: { input: GainNode; level: GainNode } | null = null;
  private paNear = 1;
  /** When the announcer is talking, until (audio clock), so the music dips under him. */
  private speakingUntil = 0;
  private crowdMeter: AnalyserNode | null = null;
  private noise: AudioBuffer | null = null;
  private venue: SoundVenue = 'hall';
  private on = true;
  private running = false;
  private rand = rng(7);
  /** 0 calm .. 1 wild, and short spikes on top (bell, sprint result, finish). */
  private excite = 0;
  private spike = 0;
  private applauseFor = 0;
  private lastT = 0;

  start(venue: SoundVenue = 'hall', street?: { density: Float32Array; musicU: number }): void {
    this.crowdMap = street?.density; this.musicU = street?.musicU ?? 0;
    try {
      this.ctx ??= new AudioContext();
      void this.ctx.resume();
    } catch { return; }
    const ctx = this.ctx;
    this.running = true;
    this.excite = 0; this.spike = 0; this.applauseFor = 0;
    if (!this.master) this.build(ctx);
    if (venue !== this.venue || !this.reverb!.buffer) this.setVenue(venue);
    this.unmute();
  }

  private build(ctx: AudioContext): void {
    this.out = ctx.createGain();
    this.out.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.01; comp.release.value = 0.25;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.out.connect(comp).connect(ctx.destination);
    comp.connect(this.analyser);
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(this.out);
    // Reverb send for the crowd and music.
    this.reverb = ctx.createConvolver();
    this.wet = ctx.createGain();
    this.reverb.connect(this.wet).connect(this.master);
    this.noise = this.noiseBuffer(2);

    // Wheel noise: filtered noise that rises with speed.
    const wheel = ctx.createBufferSource();
    wheel.buffer = this.noise; wheel.loop = true;
    const filter = ctx.createBiquadFilter(); filter.type = 'bandpass'; filter.Q.value = 0.8;
    const gain = ctx.createGain(); gain.gain.value = 0;
    wheel.connect(filter).connect(gain).connect(this.master);
    wheel.start();
    this.hum = { gain, filter };

    // Crowd beds (made at a lower sample rate: they are mostly mid frequencies).
    const rate = 22050;
    const bed = (data: Float32Array, stereoSeed: number) => {
      const b = ctx.createBuffer(2, data.length, rate);
      b.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
      // The right channel is the same crowd shifted in time, for width.
      const shift = Math.floor(data.length * (0.3 + 0.4 * rng(stereoSeed)()));
      const r = new Float32Array(data.length);
      for (let i = 0; i < data.length; i++) r[i] = data[(i + shift) % data.length];
      b.copyToChannel(r, 1);
      return b;
    };
    const crowd = ctx.createGain(); crowd.gain.value = 0;
    const mk = (buf: AudioBuffer, lp: number) => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(f).connect(g).connect(crowd);
      src.start(ctx.currentTime + this.rand() * 0.1);
      return g;
    };
    const murmur = mk(bed(crowdBed(rate, 9, 36, false, 11), 3), 3500);
    const roar = mk(bed(crowdBed(rate, 7, 60, true, 12), 4), 6000);
    const applause = mk(bed(applauseBed(rate, 5, 13), 5), 9000);
    crowd.connect(this.master);
    crowd.connect(this.reverb);
    this.crowdMeter = ctx.createAnalyser(); this.crowdMeter.fftSize = 2048;
    crowd.connect(this.crowdMeter);
    this.pa = this.buildPA(ctx);
    this.beds = { murmur, roar, applause, crowd };
  }

  /**
   * Public-address loudspeakers: a narrow horn-speaker band, a little overdriven, heard from several
   * speakers round the venue at once (each a few tens of milliseconds apart and from a different
   * side), and then the hall's own echo.
   */
  private buildPA(ctx: AudioContext): { input: GainNode; level: GainNode } {
    const input = ctx.createGain();
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 380; hp.Q.value = 0.8;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3600; lp.Q.value = 0.9;
    const horn = ctx.createBiquadFilter(); horn.type = 'peaking'; horn.frequency.value = 1900; horn.gain.value = 7; horn.Q.value = 1.2;
    const drive = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) { const x = i / 511.5 - 1; curve[i] = Math.tanh(2.4 * x) / Math.tanh(2.4); }
    drive.curve = curve;
    const level = ctx.createGain(); level.gain.value = 0.55;
    input.connect(hp).connect(lp).connect(horn).connect(drive);
    for (const [delay, gain, pan] of [[0, 1, 0.15], [0.038, 0.55, -0.6], [0.083, 0.42, 0.7], [0.14, 0.28, -0.2]] as [number, number, number][]) {
      const d = ctx.createDelay(0.5); d.delayTime.value = delay;
      const g = ctx.createGain(); g.gain.value = gain;
      const p = ctx.createStereoPanner(); p.pan.value = pan;
      drive.connect(d).connect(g).connect(p).connect(level);
    }
    level.connect(this.master!);
    // Plenty of the room: a loudspeaker voice fills the hall.
    const send = ctx.createGain(); send.gain.value = 0.9;
    level.connect(send).connect(this.reverb!);
    return { input, level };
  }

  /**
   * The announcer, over the loudspeakers. Takes a WAV file (from the speech worker) and returns how long
   * it lasts, in seconds.
   */
  async announce(wav: ArrayBuffer): Promise<number> {
    if (!this.ctx || !this.pa || !this.running) return 0;
    const ctx = this.ctx;
    const buf = await ctx.decodeAudioData(wav);
    const src = ctx.createBufferSource(); src.buffer = buf;
    src.connect(this.pa.input);
    const t0 = ctx.currentTime + 0.05;
    src.start(t0);
    this.speakingUntil = t0 + buf.duration;
    (globalThis as unknown as { veloSpoken?: number[] }).veloSpoken?.push(buf.duration);   // for the tests
    return buf.duration;
  }

  private setVenue(venue: SoundVenue): void {
    const ctx = this.ctx!;
    this.venue = venue;
    const v = VENUE[venue];
    this.reverb!.buffer = this.impulse(v.reverb);
    this.wet!.gain.value = v.wet * 3;
    // Music: Gent's infield bar, or the Herne Hill clubhouse.
    if (this.music) { this.music.bus.disconnect(); this.music = null; }
    if (v.music) {
      const bus = ctx.createGain(); bus.gain.value = 0;
      const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 2000;
      const pan = ctx.createStereoPanner();
      bus.connect(filter).connect(pan).connect(this.master!);
      pan.connect(this.reverb!);
      const composer = new Composer(v.music === 'clubhouse' ? 'clubhouse' : 'house', this.rand);
      this.music = { bus, filter, pan, next: ctx.currentTime + 0.1, step: 0, style: v.music, composer, play: makePlayer(ctx, bus, this.noise!) };
    }
  }

  private noiseBuffer(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) { last = last * 0.97 + (Math.random() * 2 - 1) * 0.03; d[i] = last * 6; }
    return buf;
  }

  /** A room: decaying noise, a little different in each ear. */
  private impulse(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const n = Math.round(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3) * 0.5;
    }
    return buf;
  }

  // ---------------------------------------------------------------- every frame

  /** A derny's two-stroke: a buzzing sawtooth, chopped by the firing beat, through a small exhaust. */
  private engine: { gain: GainNode; osc: OscillatorNode; osc2: OscillatorNode; beat: OscillatorNode; filter: BiquadFilterNode } | null = null;

  private dernyEngine(ctx: AudioContext): NonNullable<Sound['engine']> {
    const gain = ctx.createGain(); gain.gain.value = 0;
    const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 900; filter.Q.value = 2;
    const osc = ctx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 80;
    const osc2 = ctx.createOscillator(); osc2.type = 'square'; osc2.frequency.value = 161;
    const g2 = ctx.createGain(); g2.gain.value = 0.35;
    const chop = ctx.createGain(); chop.gain.value = 0.6;
    const beat = ctx.createOscillator(); beat.type = 'square'; beat.frequency.value = 26;
    const depth = ctx.createGain(); depth.gain.value = 0.4;
    beat.connect(depth).connect(chop.gain);
    osc.connect(chop); osc2.connect(g2).connect(chop);
    chop.connect(filter).connect(gain).connect(this.master!);
    const send = ctx.createGain(); send.gain.value = 0.25; gain.connect(send).connect(this.reverb!);
    osc.start(); osc2.start(); beat.start();
    return { gain, osc, osc2, beat, filter };
  }

  update(s: SoundState): void {
    if (!this.ctx || !this.hum || !this.beds || !this.running) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (s.derny) {
      if (!this.engine) this.engine = this.dernyEngine(ctx);
      const e = this.engine, rev = 55 + s.derny.speed * 3.2;   // revs follow the road speed
      e.osc.frequency.setTargetAtTime(rev, t, 0.2);
      e.osc2.frequency.setTargetAtTime(rev * 2.01, t, 0.2);
      e.beat.frequency.setTargetAtTime(rev / 3.1, t, 0.2);
      e.filter.frequency.setTargetAtTime(600 + s.derny.speed * 30, t, 0.2);
      e.gain.gain.setTargetAtTime(s.paused ? 0 : 0.09 * s.derny.near, t, 0.15);
    } else if (this.engine) this.engine.gain.gain.setTargetAtTime(0, t, 0.1);
    const dt = Math.min(0.2, Math.max(0, t - this.lastT));
    this.lastT = t;
    const level = s.paused ? 0 : Math.min(0.5, s.speed / 18 * 0.45);
    this.hum.gain.gain.setTargetAtTime(level * 0.8, t, 0.1);
    this.hum.filter.frequency.setTargetAtTime(300 + s.speed * 40 + s.cadence * 2, t, 0.1);

    // How exciting it is right now.
    let want = this.venue === 'kuipke' ? 0.22 : 0.12;
    if (s.started) {
      if (s.sprintLap) want += 0.22;
      want += 0.4 * Math.min(1, s.sprintingNear / 3);
      if (s.focusSprinting) want += 0.2;
      if (s.lastLap) want += 0.3;
      if (s.toFinish !== null && s.toFinish < 200) want += 0.5 * (1 - s.toFinish / 200);
    }
    want = Math.min(1, want);
    // Rises fast, settles slowly.
    this.excite += (want - this.excite) * Math.min(1, dt * (want > this.excite ? 2.5 : 0.35));
    this.spike = Math.max(0, this.spike - dt * 0.18);
    this.applauseFor = Math.max(0, this.applauseFor - dt);
    const e = Math.min(1, Math.max(this.excite, this.spike));

    // How many people are around you on this part of the lap (smoothed over 30 m).
    let dens = 0;
    for (const k of [-15, -7, 0, 7, 15]) dens += crowdDensity(this.venue, s.u + k, s.lap, this.crowdMap) / 5;
    // Indoors the hall carries the whole crowd; outdoors you hear the people near you.
    const near = this.venue === 'outdoor' || this.venue === 'street' ? dens : 0.55 + 0.45 * dens;
    const v = VENUE[this.venue];
    const crowd = v.crowd * near;
    const b = this.beds;
    b.crowd.gain.setTargetAtTime(s.paused ? 0 : 1, t, 0.2);
    b.murmur.gain.setTargetAtTime(crowd * (0.28 + 0.1 * (1 - e)), t, 0.3);
    b.roar.gain.setTargetAtTime(crowd * 1.1 * Math.pow(e, 1.4), t, e > 0.5 ? 0.15 : 0.5);
    b.applause.gain.setTargetAtTime(crowd * (this.applauseFor > 0 ? 0.6 * Math.min(1, this.applauseFor / 2) : 0), t, 0.3);

    if (this.pa) {
      // Outdoors the loudspeakers are by the clubhouse (or along the Red Hook course): fainter and
      // duller on the far side of Herne Hill. Indoors and at Red Hook they are all round.
      if (this.venue === 'outdoor') {
        const w = ((s.u - CLUBHOUSE_U) % s.lap + s.lap) % s.lap, d = Math.min(w, s.lap - w);
        this.paNear = Math.max(0.3, 1 / (1 + (d / 70) ** 2));
      } else this.paNear = 1;
      this.pa.level.gain.setTargetAtTime(s.paused ? 0 : 0.55 * this.paNear, t, 0.3);
    }
    if (s.paused) return;
    // The hoardings: bursts of banging that come more often as it gets exciting.
    if (this.rand() < dt * crowd * v.bangs * Math.max(0, e - 0.25) * 4) this.hoardings(t + this.rand() * 0.2, e);
    this.playMusic(s, e);
  }

  // ---------------------------------------------------------------- hoardings

  /** People banging on the advertising boards, in rhythm, as the race goes by. */
  private hoardings(t0: number, e: number): void {
    const ctx = this.ctx!;
    const pan = ctx.createStereoPanner();
    pan.pan.value = this.venue === 'kuipke' ? this.rand() * 1.6 - 0.8 : 0.3 + this.rand() * 0.6;
    const g = ctx.createGain(); g.gain.value = 0.22 + 0.25 * e;
    pan.connect(g).connect(this.master!);
    g.connect(this.reverb!);
    const hits = 3 + Math.floor(this.rand() * (4 + 10 * e));
    const gapS = 1 / (3.5 + this.rand() * 2.5);
    for (let h = 0; h < hits; h++) {
      const tt = t0 + h * gapS + (this.rand() - 0.5) * 0.03;
      const a = 0.6 + 0.4 * this.rand();
      // The thump of the board...
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(110 + this.rand() * 30, tt); o.frequency.exponentialRampToValueAtTime(55, tt + 0.12);
      const og = ctx.createGain();
      og.gain.setValueAtTime(a, tt); og.gain.exponentialRampToValueAtTime(0.001, tt + 0.18);
      o.connect(og).connect(pan); o.start(tt); o.stop(tt + 0.2);
      // ...and the rattle of the panel.
      const n = ctx.createBufferSource(); n.buffer = this.noise;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 500 + this.rand() * 400; bp.Q.value = 1.5;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(a * 1.4, tt); ng.gain.exponentialRampToValueAtTime(0.001, tt + 0.09);
      n.connect(bp).connect(ng).connect(pan); n.start(tt, this.rand() * 1.5, 0.1);
    }
    setTimeout(() => pan.disconnect(), (t0 - ctx.currentTime + hits * gapS + 1) * 1000);
  }

  // ---------------------------------------------------------------- music

  private playMusic(s: SoundState, e: number): void {
    const m = this.music;
    if (!m) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    if (m.style === 'clubhouse' || m.style === 'festival') {
      // Loud and clear as you pass the pavilion (or the festival's DJ), muffled further away.
      const w = ((s.u - (m.style === 'festival' ? this.musicU : CLUBHOUSE_U)) % s.lap + s.lap) % s.lap;
      const d = Math.min(w, s.lap - w) + 11;
      const near = 1 / (1 + (d / 24) ** 2);
      m.bus.gain.setTargetAtTime(0.9 * near * (1 - 0.5 * e) * (t < this.speakingUntil ? 0.6 : 1), t, 0.3);
      m.filter.frequency.setTargetAtTime(500 + 11000 * near, t, 0.3);
      m.pan.pan.setTargetAtTime(0.25 + 0.5 * near, t, 0.3);   // the pavilion is outside the track, to your right
    } else {
      // Gent: house music pounding from the party in the infield, all race long; the crowd only
      // rises over it in the big moments.
      m.bus.gain.setTargetAtTime(0.75 * (1 - 0.3 * e) * (t < this.speakingUntil ? 0.6 : 1), t, 0.5);
      m.filter.frequency.setTargetAtTime(6000, t, 0.5);
      m.pan.pan.setTargetAtTime(-0.35, t, 0.5);              // the infield is on your left
    }
    // The composer writes the music as it goes (music.ts): songs in sections, not a short loop.
    const sixteenth = 60 / m.composer.bpm / 4;
    if (m.next < t - 0.5) m.next = t + 0.05;              // after a stall, carry on rather than catch up
    while (m.next < t + 0.25) { m.composer.step(m.step, m.next, m.play); m.next += sixteenth; m.step++; }
  }

  // ---------------------------------------------------------------- race moments

  bell(): void {
    if (!this.ctx || !this.master || !this.on) return;
    const ctx = this.ctx;
    // Rung several times, as a commissaire does.
    for (let k = 0; k < 6; k++) {
      const t0 = ctx.currentTime + k * 0.22;
      for (const [f, a] of [[880, 0.3], [1320 * 1.01, 0.15], [2210, 0.08]] as [number, number][]) {
        const o = ctx.createOscillator(); o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.setValueAtTime(a, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.6);
        o.connect(g).connect(this.master); o.start(t0); o.stop(t0 + 0.65);
      }
    }
    this.cheer(0.75);
  }

  gun(): void {
    if (!this.ctx || !this.master || !this.on) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const g = ctx.createGain();
    const t0 = ctx.currentTime;
    g.gain.setValueAtTime(1.2, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.4);
    src.connect(g).connect(this.master); src.start(t0, 0, 0.5);
    this.cheer(0.6);
  }

  /** A roar from the crowd, from 0 (a murmur) to 1 (everyone on their feet). */
  cheer(level: number, applause = 0): void {
    this.spike = Math.max(this.spike, Math.min(1, level));
    this.applauseFor = Math.max(this.applauseFor, applause);
  }

  /** The finish: a roar for the winner (and for you), then applause. */
  finish(big: boolean): void { this.cheer(big ? 1 : 0.7, big ? 9 : 5); }

  /** Loudness (RMS) of everything playing now, or of the crowd alone, for the tests. */
  level(which: 'all' | 'crowd' = 'all'): number {
    const a = which === 'crowd' ? this.crowdMeter : this.analyser;
    if (!a) return 0;
    const d = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(d);
    let s = 0; for (const x of d) s += x * x;
    return Math.sqrt(s / d.length);
  }
  get excitement(): number { return Math.max(this.excite, this.spike); }

  mute(): void { if (this.master && this.ctx) this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05); }
  unmute(): void { if (this.master && this.ctx && this.on) this.master.gain.setTargetAtTime(0.6, this.ctx.currentTime, 0.05); }
  toggle(): void { this.on = !this.on; if (this.on) this.unmute(); else this.mute(); }
  stop(): void { this.running = false; this.mute(); if (this.music) this.music.bus.gain.value = 0; }
}
