// Pure logic: no page or Bluetooth access, so it can be unit tested in Node.

interface Reading {
  power?: number;      // watts
  cadence?: number;    // rpm
  speed?: number;      // km/h
  heartRate?: number;  // bpm
}

type TargetMode = 'grade' | 'level' | 'power';
interface TrainerCommand {
  mode: TargetMode; value: number;
  /** Simulation only: wind resistance coefficient (kg/m, 0.5 x air density x CdA) and rolling resistance. */
  cw?: number; crr?: number;
}

interface Span { min: number; max: number; step: number }

// ---------------------------------------------------------------- parsers

/** FTMS Indoor Bike Data (0x2AD2). Fields that don't fit in the packet are left out. */
function parseIndoorBikeData(view: DataView): Reading {
  const out: Reading = {};
  if (view.byteLength < 2) return out;
  const flags = view.getUint16(0, true);
  let at = 2;
  const field = (present: boolean, size: number, read?: (offset: number) => void) => {
    if (!present) return;
    if (at + size <= view.byteLength && read) read(at);
    at += size;
  };
  // Bit 0 is inverted: speed is present when it is 0.
  field((flags & 0x0001) === 0, 2, o => { out.speed = view.getUint16(o, true) / 100; });
  field((flags & 0x0002) !== 0, 2);                                  // average speed
  field((flags & 0x0004) !== 0, 2, o => { out.cadence = view.getUint16(o, true) / 2; });
  field((flags & 0x0008) !== 0, 2);                                  // average cadence
  field((flags & 0x0010) !== 0, 3);                                  // distance
  field((flags & 0x0020) !== 0, 2);                                  // resistance level
  field((flags & 0x0040) !== 0, 2, o => { out.power = view.getInt16(o, true); });
  field((flags & 0x0080) !== 0, 2);                                  // average power
  field((flags & 0x0100) !== 0, 5);                                  // energy
  field((flags & 0x0200) !== 0, 1, o => { const hr = view.getUint8(o); if (hr > 0) out.heartRate = hr; });
  return out;
}

/** Heart Rate Measurement (0x2A37). bpm is null when there is no usable reading. */
function parseHeartRate(view: DataView): { bpm: number | null; contact: boolean | null } {
  if (view.byteLength < 2) return { bpm: null, contact: null };
  const flags = view.getUint8(0);
  const wide = (flags & 0x01) !== 0;
  if (wide && view.byteLength < 3) return { bpm: null, contact: null };
  const value = wide ? view.getUint16(1, true) : view.getUint8(1);
  const contact = (flags & 0x04) !== 0 ? (flags & 0x02) !== 0 : null;
  return { bpm: value > 0 && contact !== false ? value : null, contact };
}

// ---------------------------------------------------------------- speed and cadence sensors

/** Cycling Speed and Cadence Measurement (0x2A5B): cumulative wheel and crank revolutions, each with
 *  the time of its last event in 1/1024 s. A speed sensor sends the wheel part, a cadence sensor the
 *  crank part, a combined one both. */
interface CscMeasurement { wheelRevs?: number; wheelTime?: number; crankRevs?: number; crankTime?: number }

function parseCsc(view: DataView): CscMeasurement {
  const out: CscMeasurement = {};
  if (view.byteLength < 1) return out;
  const flags = view.getUint8(0);
  let o = 1;
  if (flags & 0x01) {
    if (view.byteLength < o + 6) return out;
    out.wheelRevs = view.getUint32(o, true); out.wheelTime = view.getUint16(o + 4, true); o += 6;
  }
  if (flags & 0x02) {
    if (view.byteLength < o + 4) return out;
    out.crankRevs = view.getUint16(o, true); out.crankTime = view.getUint16(o + 2, true);
  }
  return out;
}

/**
 * Speed (km/h) and cadence (rpm) from successive CSC measurements. Counters roll over (wheel
 * revolutions at 2^32, crank revolutions and the event times at 2^16). A sensor repeats its last
 * event while nothing turns, so a reading falls to zero after a few seconds without a new revolution.
 */
class CscCalculator {
  speed: number | null = null;
  cadence: number | null = null;
  private wheel: { revs: number; time: number; at: number } | null = null;
  private crank: { revs: number; time: number; at: number } | null = null;
  /** wheel circumference in metres */
  constructor(public circumference = 2.105) {}

  add(m: CscMeasurement, nowMs: number): void {
    if (m.wheelRevs !== undefined && m.wheelTime !== undefined) {
      const p = this.wheel;
      if (p) {
        const dRevs = (m.wheelRevs - p.revs + 2 ** 32) % 2 ** 32;
        const dTime = ((m.wheelTime - p.time + 65536) % 65536) / 1024;
        if (dRevs > 0 && dTime > 0 && dRevs < 100) { this.speed = dRevs * this.circumference / dTime * 3.6; this.wheel = { revs: m.wheelRevs, time: m.wheelTime, at: nowMs }; }
        else if (dRevs === 0) { if (nowMs - p.at > 3000) this.speed = 0; }
        else this.wheel = { revs: m.wheelRevs, time: m.wheelTime, at: nowMs };
      } else { this.wheel = { revs: m.wheelRevs, time: m.wheelTime, at: nowMs }; this.speed ??= 0; }
    }
    if (m.crankRevs !== undefined && m.crankTime !== undefined) {
      const p = this.crank;
      if (p) {
        const dRevs = (m.crankRevs - p.revs + 65536) % 65536;
        const dTime = ((m.crankTime - p.time + 65536) % 65536) / 1024;
        if (dRevs > 0 && dTime > 0 && dRevs < 20) {
          const rpm = dRevs / dTime * 60;
          if (rpm < 250) this.cadence = rpm;
          this.crank = { revs: m.crankRevs, time: m.crankTime, at: nowMs };
        } else if (dRevs === 0) { if (nowMs - p.at > 3000) this.cadence = 0; }
        else this.crank = { revs: m.crankRevs, time: m.crankTime, at: nowMs };
      } else { this.crank = { revs: m.crankRevs, time: m.crankTime, at: nowMs }; this.cadence ??= 0; }
    }
  }
}

/**
 * Estimated power (W) on a basic trainer from wheel speed (km/h): the published power curve of the
 * Kurt Kinetic Road Machine fluid trainer, P = 5.244820 mph + 0.019168 mph^3, scaled by `scale` for
 * other trainers (1 = that curve).
 */
function estimatedPower(kmh: number, scale = 1): number {
  if (!(kmh > 0)) return 0;
  const mph = kmh / 1.609344;
  return Math.max(0, (5.24482 * mph + 0.019168 * mph ** 3) * scale);
}

// ---------------------------------------------------------------- Zwift Ride controls

/**
 * Zwift Ride handlebar controls (and Zwift Click v2): buttons as they come in the 0x23 key pad
 * message's bitmap. The bitmap is active low: a button is pressed when its bit is 0.
 */
const RIDE_BUTTONS = {
  left: 0x1, up: 0x2, right: 0x4, down: 0x8,
  a: 0x10, b: 0x20, y: 0x40, z: 0x100,
  shiftUpLeft: 0x200, shiftDownLeft: 0x400, dropLeft: 0x800, powerLeft: 0x1000,
  shiftUpRight: 0x2000, shiftDownRight: 0x4000, dropRight: 0x10000, powerRight: 0x20000,
} as const;
type RideButton = keyof typeof RIDE_BUTTONS;

interface RideKeypad { pressed: RideButton[]; mask: number; left: number; right: number }

/** A protobuf varint at `at`: its value (up to 35 bits, as a plain number) and where the next field starts. */
function readVarint(b: Uint8Array, at: number): { value: number; next: number } {
  let value = 0, mul = 1, i = at;
  while (i < b.length) {
    const x = b[i++];
    value += (x & 0x7f) * mul;
    if (!(x & 0x80)) return { value, next: i };
    mul *= 128;
    if (mul > 2 ** 35) break;
  }
  return { value, next: b.length };
}

/**
 * Zwift Ride key pad status (message 0x23): which buttons are held and where the two orange analog
 * paddles are (-100..100 each). Field 1 is the button bitmap; the paddles are in nested messages, each
 * holding a location (field 1: 0 left, 1 right) and a zigzag signed value (field 2). Firmwares nest
 * them a little differently, so any nested message with a value field counts. Null if not a 0x23.
 */
function parseRideKeypad(view: DataView): RideKeypad | null {
  const b = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  if (b.length < 2 || b[0] !== 0x23) return null;
  let mask = 0xffffffff;
  const analog: { location: number; value: number }[] = [];
  const walk = (from: number, to: number, depth: number) => {
    let at = from, location = 0, value: number | null = null;
    while (at < to) {
      const tag = readVarint(b, at); at = tag.next;
      const field = Math.floor(tag.value / 8), wire = tag.value & 7;
      if (wire === 0) {
        const v = readVarint(b, at); at = v.next;
        if (depth === 0 && field === 1) mask = v.value >>> 0;
        else if (depth > 0 && field === 1) location = v.value;
        else if (depth > 0 && field === 2) value = (v.value % 2 === 1) ? -(v.value + 1) / 2 : v.value / 2;   // zigzag
      } else if (wire === 2) {
        const len = readVarint(b, at); at = len.next;
        walk(at, Math.min(to, at + len.value), depth + 1);
        at += len.value;
      } else if (wire === 5) at += 4;
      else if (wire === 1) at += 8;
      else break;
    }
    if (depth > 0 && value !== null) analog.push({ location, value });
  };
  walk(1, b.length, 0);
  const pressed = (Object.keys(RIDE_BUTTONS) as RideButton[]).filter(k => (mask & RIDE_BUTTONS[k]) === 0);
  const at = (loc: number) => Math.max(-100, Math.min(100, analog.find(x => x.location === loc)?.value ?? 0));
  return { pressed, mask, left: at(0), right: at(1) };
}

/** Cycling Power Measurement (0x2A63), used only if the trainer sends no cadence over FTMS. */
function parseCyclingPower(view: DataView): { power?: number; crankRevs?: number; crankTime?: number } {
  const out: { power?: number; crankRevs?: number; crankTime?: number } = {};
  if (view.byteLength < 4) return out;
  const flags = view.getUint16(0, true);
  out.power = view.getInt16(2, true);
  let at = 4;
  if (flags & 0x0001) at += 1;  // pedal balance
  if (flags & 0x0004) at += 2;  // accumulated torque
  if (flags & 0x0010) at += 6;  // wheel revolutions
  if (flags & 0x0020 && at + 4 <= view.byteLength) {
    out.crankRevs = view.getUint16(at, true);
    out.crankTime = view.getUint16(at + 2, true);
  }
  return out;
}

/** Turns cumulative crank revolutions into rpm. Both counters wrap at 65536. */
class CrankCadence {
  private revs: number | null = null;
  private time = 0;
  private rpm: number | null = null;
  private changedAt = 0;

  update(revs: number, time: number, nowMs: number): void {
    if (this.revs === null) {
      this.changedAt = nowMs;
    } else {
      const dRevs = (revs - this.revs + 0x10000) % 0x10000;
      const dTime = (time - this.time + 0x10000) % 0x10000;
      if (dRevs > 0 && dTime > 0) {
        const rpm = (dRevs * 60 * 1024) / dTime;
        if (rpm < 250) this.rpm = rpm;
        this.changedAt = nowMs;
      }
    }
    this.revs = revs;
    this.time = time;
  }

  value(nowMs: number): number | null {
    if (this.revs === null) return null;
    if (nowMs - this.changedAt > 2500) return 0;
    return this.rpm;
  }

  reset(): void { this.revs = null; this.rpm = null; }
}

/** Fitness Machine Feature (0x2ACC), second 32-bit word: which targets the trainer accepts. */
function parseTargetFeatures(view: DataView): { level: boolean; power: boolean; grade: boolean } | null {
  if (view.byteLength < 8) return null;
  const bits = view.getUint32(4, true);
  return { level: (bits & (1 << 2)) !== 0, power: (bits & (1 << 3)) !== 0, grade: (bits & (1 << 13)) !== 0 };
}

function parseRange(view: DataView, resolution: number): Span | null {
  if (view.byteLength < 6) return null;
  const range = {
    min: view.getInt16(0, true) * resolution,
    max: view.getInt16(2, true) * resolution,
    step: view.getUint16(4, true) * resolution,
  };
  return range.max > range.min ? range : null;
}

// ---------------------------------------------------------------- control point

const CONTROL = { requestControl: 0x00, resistance: 0x04, power: 0x05, start: 0x07, simulation: 0x11, response: 0x80 };

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Bytes to write to the FTMS control point for a resistance target. */
function encodeCommand(cmd: TrainerCommand): Uint8Array<ArrayBuffer> {
  if (cmd.mode === 'level') {
    return new Uint8Array([CONTROL.resistance, clamp(Math.round(cmd.value * 10), 0, 255)]);
  }
  if (cmd.mode === 'power') {
    const bytes = new Uint8Array(3);
    bytes[0] = CONTROL.power;
    new DataView(bytes.buffer).setInt16(1, clamp(Math.round(cmd.value), 0, 2000), true);
    return bytes;
  }
  // Indoor bike simulation: wind 0 m/s, grade, rolling resistance (default 0.004) and wind resistance
  // coefficient (default 0.51 kg/m). The race sets the last two to make the trainer feel like the gear.
  const bytes = new Uint8Array(7);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, CONTROL.simulation);
  view.setInt16(1, 0, true);
  view.setInt16(3, Math.round(clamp(cmd.value, -10, 20) * 100), true);
  view.setUint8(5, clamp(Math.round((cmd.crr ?? 0.004) * 10000), 0, 255));
  view.setUint8(6, clamp(Math.round((cmd.cw ?? 0.51) * 100), 0, 255));
  return bytes;
}

function parseControlResponse(view: DataView): { opcode: number; result: number } | null {
  if (view.byteLength < 3 || view.getUint8(0) !== CONTROL.response) return null;
  return { opcode: view.getUint8(1), result: view.getUint8(2) };
}

function resultText(result: number): string {
  const names: Record<number, string> = {
    1: 'accepted', 2: 'not supported by this trainer', 3: 'invalid value', 4: 'failed', 5: 'control not permitted',
  };
  return names[result] ?? `unknown result ${result}`;
}

const hex = (view: DataView) =>
  Array.from(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), b => b.toString(16).padStart(2, '0')).join(' ');

// ---------------------------------------------------------------- rider profile

type EffortKey = 'p5s' | 'p30s' | 'p5m';
type ProfileKey = 'ftp' | 'weight' | 'height' | EffortKey;

interface Profile {
  ftp: number;
  weight: number;
  height: number | null;
  p5s: number | null;
  p30s: number | null;
  p5m: number | null;
  savedAt: string;
}

const PROFILE_FIELDS: Record<ProfileKey, { label: string; unit: string; min: number; max: number; required: boolean }> = {
  ftp:    { label: 'FTP', unit: 'W', min: 80, max: 500, required: true },
  weight: { label: 'Body weight', unit: 'kg', min: 35, max: 200, required: true },
  height: { label: 'Height', unit: 'cm', min: 120, max: 220, required: false },
  p5s:    { label: 'Best 5 seconds', unit: 'W', min: 100, max: 2500, required: false },
  p30s:   { label: 'Best 30 seconds', unit: 'W', min: 100, max: 1800, required: false },
  p5m:    { label: 'Best 5 minutes', unit: 'W', min: 80, max: 700, required: false },
};

// Rough placeholders until real values are entered.
const ESTIMATE_FACTORS: Record<EffortKey, number> = { p5s: 3.5, p30s: 2.0, p5m: 1.18 };
const DEFAULT_HEIGHT = 175;

function validateProfile(input: Record<string, string>, savedAt: string):
    { profile: Profile | null; errors: Partial<Record<ProfileKey, string>> } {
  const errors: Partial<Record<ProfileKey, string>> = {};
  const values: Partial<Record<ProfileKey, number | null>> = {};
  for (const key of Object.keys(PROFILE_FIELDS) as ProfileKey[]) {
    const f = PROFILE_FIELDS[key];
    const raw = (input[key] ?? '').trim().replace(',', '.');
    if (raw === '') {
      if (f.required) errors[key] = `Enter your ${key === 'ftp' ? 'FTP' : f.label.toLowerCase()}.`;
      values[key] = null;
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < f.min || n > f.max) {
      errors[key] = `Enter a number from ${f.min} to ${f.max} ${f.unit}.`;
      continue;
    }
    values[key] = key === 'weight' ? Math.round(n * 10) / 10 : Math.round(n);
  }
  if (Object.keys(errors).length) return { profile: null, errors };
  return { profile: { ...(values as Omit<Profile, 'savedAt'>), savedAt }, errors };
}

function effort(profile: Profile, key: EffortKey): { value: number; estimated: boolean } {
  const entered = profile[key];
  return entered === null
    ? { value: Math.round(profile.ftp * ESTIMATE_FACTORS[key]), estimated: true }
    : { value: entered, estimated: false };
}

/** Shorter efforts should be at least as powerful as longer ones. */
function profileWarnings(profile: Profile): string[] {
  const order: [string, number][] = [
    ['5 second', effort(profile, 'p5s').value],
    ['30 second', effort(profile, 'p30s').value],
    ['5 minute', effort(profile, 'p5m').value],
    ['FTP', profile.ftp],
  ];
  const out: string[] = [];
  for (let i = 0; i < order.length - 1; i++) {
    if (order[i][1] < order[i + 1][1]) {
      const longer = order[i + 1][0] === 'FTP' ? 'FTP' : `${order[i + 1][0]} power`;
      out.push(`Your ${order[i][0]} power is lower than your ${longer}. Check both values.`);
    }
  }
  return out;
}

// ---------------------------------------------------------------- resistance

const LIGHT: TrainerCommand = { mode: 'grade', value: 0 };

/** Moves the trainer towards the chosen target gradually, with at most two updates a second. */
class ResistanceController {
  mode: TargetMode = 'grade';
  targets: Record<TargetMode, number> = { grade: 0, level: 0, power: 100 };
  private current: number | null = null;
  private steppedAt = 0;
  private sentAt = -Infinity;
  private sent: string | null = null;
  rates: Record<TargetMode, number> = { grade: 1.5, level: 10, power: 50 };  // units per second

  setMode(mode: TargetMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.reset();
  }

  /** Call after the trainer was released: the next target ramps up from light again. */
  reset(): void { this.current = null; this.sent = null; }

  private startValue(): number {
    if (this.mode === 'grade') return 0;
    if (this.mode === 'level') return 0;
    return Math.min(100, this.targets.power);
  }

  tick(nowMs: number): TrainerCommand | null {
    if (this.current === null) { this.current = this.startValue(); this.steppedAt = nowMs; }
    if (nowMs - this.sentAt < 500) return null;
    const dt = Math.min(1, (nowMs - this.steppedAt) / 1000);
    const limit = this.rates[this.mode] * dt;
    this.current += clamp(this.targets[this.mode] - this.current, -limit, limit);
    this.steppedAt = nowMs;
    const value = Math.round(this.current * 10) / 10;
    const key = `${this.mode}:${value}`;
    if (key === this.sent) return null;
    this.sent = key;
    this.sentAt = nowMs;
    return { mode: this.mode, value };
  }

  /** Forget the last send so a failed command is tried again. */
  retry(): void { this.sent = null; }
}

// ---------------------------------------------------------------- resistance test

const TEST_GRADES = [0, 0.5, 1, 1.5, 0];
const TEST_STEP_MS = 20000;
const TEST_MEASURE_MS = 12000;  // only the end of each step is measured

interface TestResult { outcome: 'passed' | 'inconclusive' | 'failed'; message: string; steps: { grade: number; power: number; cadence: number }[] }

class ResistanceTest {
  private elapsed = 0;
  private sums = TEST_GRADES.map(() => ({ power: 0, cadence: 0, n: 0 }));
  private commandFailures: string[] = [];
  private acks = 0;

  get step(): number { return Math.min(TEST_GRADES.length - 1, Math.floor(this.elapsed / TEST_STEP_MS)); }
  get grade(): number { return TEST_GRADES[this.step]; }
  get progress(): number { return Math.min(1, this.elapsed / (TEST_STEP_MS * TEST_GRADES.length)); }
  get done(): boolean { return this.elapsed >= TEST_STEP_MS * TEST_GRADES.length; }

  /** Call at a steady rate with the latest trainer reading. */
  tick(dtMs: number, reading: Reading): void {
    if (this.done) return;
    const step = this.step;
    if (this.elapsed - step * TEST_STEP_MS >= TEST_STEP_MS - TEST_MEASURE_MS &&
        reading.power !== undefined && reading.cadence !== undefined) {
      const s = this.sums[step];
      s.power += reading.power; s.cadence += reading.cadence; s.n++;
    }
    this.elapsed += dtMs;
  }

  commandResult(ok: boolean, message: string): void {
    if (ok) this.acks++; else this.commandFailures.push(message);
  }

  result(): TestResult {
    const steps = this.sums.map((s, i) => ({
      grade: TEST_GRADES[i],
      power: s.n ? Math.round(s.power / s.n) : 0,
      cadence: s.n ? Math.round(s.cadence / s.n) : 0,
    }));
    if (this.commandFailures.length || this.acks === 0) {
      return { outcome: 'failed', steps, message: `The trainer did not accept the resistance changes (${this.commandFailures[0] ?? 'no reply'}).` };
    }
    const light = steps[0];
    const hard = steps[TEST_GRADES.indexOf(Math.max(...TEST_GRADES))];
    if (light.cadence < 40 || hard.cadence < 40) {
      return { outcome: 'inconclusive', steps, message: 'Not enough pedalling to measure. Run it again and keep the pedals turning above 40 rpm.' };
    }
    // Power divided by cadence tracks pedalling force, so it still works if you slow down on the hard step.
    const ratio = (hard.power / hard.cadence) / Math.max(0.1, light.power / light.cadence);
    const percent = Math.round((ratio - 1) * 100);
    return ratio >= 1.15
      ? { outcome: 'passed', steps, message: `Resistance responds. Pedalling force rose ${percent}% from the lightest step to the hardest.` }
      : { outcome: 'inconclusive', steps, message: `Pedalling force changed by only ${percent}%. Stay in one gear and run the test again.` };
  }
}

// ---------------------------------------------------------------- ride session

type DeviceKind = 'trainer' | 'hr' | 'sensor';
type SessionState = 'idle' | 'running' | 'paused' | 'countdown' | 'finished';

interface Dropout { device: DeviceKind; atRideMs: number; startedAt: number; recoveredAfterMs: number | null }

const RIDE_TARGET_MS = 20 * 60 * 1000;
const COUNTDOWN_MS = 3000;

class RideSession {
  state: SessionState = 'idle';
  pauseReason: 'user' | 'signal' | null = null;
  elapsedMs = 0;
  countdownMs = 0;
  dropouts: Dropout[] = [];
  private lastTick = 0;
  private lost = new Set<DeviceKind>();

  get active(): boolean { return this.state === 'running' || this.state === 'paused' || this.state === 'countdown'; }
  get lostDevices(): DeviceKind[] { return [...this.lost]; }
  get unrecovered(): number { return this.dropouts.filter(d => d.recoveredAfterMs === null).length; }

  start(now: number): boolean {
    if (this.active || this.lost.size) return false;
    this.elapsedMs = 0;
    this.dropouts = [];
    this.state = 'running';
    this.pauseReason = null;
    this.lastTick = now;
    return true;
  }

  pause(now: number): void {
    if (!this.active) return;
    this.tick(now);
    this.state = 'paused';
    this.pauseReason = 'user';
  }

  resume(): boolean {
    if (this.state !== 'paused' || this.lost.size) return false;
    this.beginCountdown();
    return true;
  }

  private beginCountdown(): void {
    this.state = 'countdown';
    this.pauseReason = null;
    this.countdownMs = COUNTDOWN_MS;
  }

  /** Report each device's signal on every update. */
  signal(device: DeviceKind, ok: boolean, now: number): void {
    const wasLost = this.lost.has(device);
    if (!ok && !wasLost) {
      this.tick(now);
      this.lost.add(device);
      if (!this.active) return;
      this.dropouts.push({ device, atRideMs: this.elapsedMs, startedAt: now, recoveredAfterMs: null });
      if (this.state !== 'paused') { this.state = 'paused'; this.pauseReason = 'signal'; }
    } else if (ok && wasLost) {
      this.lost.delete(device);
      for (const d of this.dropouts) {
        if (d.device === device && d.recoveredAfterMs === null && this.active) d.recoveredAfterMs = now - d.startedAt;
      }
      if (this.state === 'paused' && this.pauseReason === 'signal' && !this.lost.size) {
        this.lastTick = now;
        this.beginCountdown();
      }
    }
  }

  tick(now: number): void {
    // Cap the step so that time asleep is not counted as riding.
    const dt = clamp(now - this.lastTick, 0, 5000);
    this.lastTick = now;
    if (this.state === 'running') {
      this.elapsedMs += dt;
    } else if (this.state === 'countdown') {
      this.countdownMs -= dt;
      if (this.countdownMs <= 0) this.state = 'running';
    }
  }

  end(now: number): void {
    if (!this.active) return;
    this.tick(now);
    this.state = 'finished';
    this.pauseReason = null;
  }
}

function formatTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const mm = Math.floor(s / 60).toString().padStart(2, '0');
  return `${mm}:${(s % 60).toString().padStart(2, '0')}`;
}
