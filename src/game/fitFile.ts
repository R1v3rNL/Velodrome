// Ride files: a Garmin FIT activity file for each race, the format Zwift uploads, which Strava and
// Garmin Connect both import. It holds one record a second (GPS position, altitude, distance,
// speed, power, cadence and heart rate when there is one), a lap, a session with the totals, and
// the race title as the sport name.
//
// The GPS track is the track itself, laid over the real velodrome's location, so the map on
// Strava shows the laps round that velodrome.

import { Track, TrackId } from './track';

/** Where each velodrome is, and which way its home straight points (degrees clockwise from north). */
const PLACES: Record<TrackId, { lat: number; lon: number; heading: number; alt: number }> = {
  standard: { lat: 52.2117, lon: 5.9536, heading: 0, alt: 20 },       // Omnisport, Apeldoorn
  gent: { lat: 51.0436, lon: 3.7262, heading: 20, alt: 10 },          // 't Kuipke, Gent
  hernehill: { lat: 51.4469, lon: -0.0866, heading: 160, alt: 30 },   // Herne Hill, London
  redhook: { lat: 40.6835, lon: -74.0140, heading: 135, alt: 3 },     // Brooklyn Cruise Terminal (course orientation estimated from the map)
};

export interface RideSample {
  t: number;          // seconds since the start
  u: number;          // distance along the track's inner edge (the race's own coordinate), metres
  lat: number;        // metres up the track
  distance: number;   // metres ridden
  speed: number;      // m/s
  power: number;      // W
  cadence: number;    // rpm
  hr: number | null;  // bpm
}

/** Collects one sample a second during a race. */
export class RideRecorder {
  readonly samples: RideSample[] = [];
  private next = 0;
  private dist = 0;
  private lastT = 0;
  add(t: number, u: number, lat: number, speed: number, power: number, cadence: number, hr: number | null): void {
    this.dist += Math.max(0, speed) * (t - this.lastT);
    this.lastT = t;
    if (t < this.next) return;
    this.next = Math.floor(t) + 1;
    this.samples.push({ t, u, lat, distance: this.dist, speed, power: Math.max(0, power), cadence, hr });
  }
}

// ---------------------------------------------------------------- FIT encoding

const FIT_EPOCH = 631065600;   // 1989-12-31 00:00 UTC, in Unix seconds
const CRC_TABLE = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];
function crc(bytes: Uint8Array, start = 0, end = bytes.length, seed = 0): number {
  let c = seed;
  for (let i = start; i < end; i++) {
    const b = bytes[i];
    let tmp = CRC_TABLE[c & 0xf]; c = (c >> 4) & 0x0fff; c = c ^ tmp ^ CRC_TABLE[b & 0xf];
    tmp = CRC_TABLE[c & 0xf]; c = (c >> 4) & 0x0fff; c = c ^ tmp ^ CRC_TABLE[(b >> 4) & 0xf];
  }
  return c;
}

// Base types: [id, size].
const T = {
  enum: [0x00, 1], uint8: [0x02, 1], sint32: [0x85, 4], uint16: [0x84, 2], uint32: [0x86, 4], uint32z: [0x8c, 4],
} as const;
type Field = [num: number, type: readonly [number, number] | ['string', number]];
const INVALID: Record<number, number> = { 0x00: 0xff, 0x02: 0xff, 0x85: 0x7fffffff, 0x84: 0xffff, 0x86: 0xffffffff, 0x8c: 0 };

class Writer {
  private buf = new Uint8Array(1 << 16);
  private len = 0;
  private defined = new Map<number, Field[]>();
  private grow(n: number) {
    if (this.len + n <= this.buf.length) return;
    const b = new Uint8Array(Math.max(this.buf.length * 2, this.len + n));
    b.set(this.buf); this.buf = b;
  }
  private u8(v: number) { this.grow(1); this.buf[this.len++] = v & 0xff; }
  private put(v: number, size: number) { for (let i = 0; i < size; i++) this.u8(Math.floor(v / 2 ** (8 * i)) & 0xff); }
  /** A definition message for a local message type. */
  define(local: number, global: number, fields: Field[]): void {
    this.u8(0x40 | local); this.u8(0); this.u8(0);       // little-endian
    this.put(global, 2);
    this.u8(fields.length);
    for (const [num, type] of fields) {
      this.u8(num);
      if (type[0] === 'string') { this.u8(type[1]); this.u8(0x07); }
      else { this.u8(type[1]); this.u8(type[0]); }
    }
    this.defined.set(local, fields);
  }
  /** A data message: values in the order of the definition; null writes the field's "invalid" value. */
  data(local: number, values: (number | string | null)[]): void {
    const fields = this.defined.get(local)!;
    this.u8(local);
    fields.forEach(([, type], i) => {
      const v = values[i];
      if (type[0] === 'string') {
        const bytes = new TextEncoder().encode(String(v ?? '')).slice(0, type[1] - 1);
        for (let k = 0; k < type[1]; k++) this.u8(k < bytes.length ? bytes[k] : 0);
        return;
      }
      let n = v === null || v === undefined || Number.isNaN(v as number) ? INVALID[type[0]] : Math.round(v as number);
      if (type[0] === 0x85 && n < 0) n += 2 ** 32;     // two's complement for signed 32-bit
      this.put(n, type[1]);
    });
  }
  bytes(): Uint8Array { return this.buf.slice(0, this.len); }
}

const semicircles = (deg: number) => Math.round(deg * 2 ** 31 / 180);

/** Encodes a race as a FIT activity file. */
export function rideFit(opts: {
  title: string; start: Date; track: Track; trackId: TrackId; samples: RideSample[];
}): Uint8Array {
  const { samples, track } = opts;
  const place = PLACES[opts.trackId];
  const h = place.heading * Math.PI / 180;
  const mPerDegLat = 111320, mPerDegLon = 111320 * Math.cos(place.lat * Math.PI / 180);
  // The track's own frame (x along the home straight, z across) turned to the real heading.
  const gps = (u: number, lat: number) => {
    const f = track.frame(track.wrap(u), Math.max(0, lat));
    const north = f.x * Math.cos(h) + f.z * Math.sin(h), east = f.x * Math.sin(h) - f.z * Math.cos(h);
    return { lat: place.lat + north / mPerDegLat, lon: place.lon + east / mPerDegLon, alt: place.alt + f.y };
  };
  const t0 = Math.floor(opts.start.getTime() / 1000) - FIT_EPOCH;
  const end = samples.length ? samples[samples.length - 1].t : 0;
  const ts = (t: number) => t0 + Math.round(t);
  const w = new Writer();

  // File id.
  w.define(0, 0, [[0, T.enum], [1, T.uint16], [2, T.uint16], [3, T.uint32z], [4, T.uint32]]);
  w.data(0, [4, 255, 1, 1983, t0]);   // activity, development manufacturer
  // Sport, with the race as its name.
  w.define(1, 12, [[0, T.enum], [1, T.enum], [3, ['string', 48]]]);
  w.data(1, [2, 13, opts.title]);     // cycling, track cycling
  // Timer start.
  w.define(2, 21, [[253, T.uint32], [0, T.enum], [1, T.enum]]);
  w.data(2, [t0, 0, 0]);
  // Records.
  w.define(3, 20, [[253, T.uint32], [0, T.sint32], [1, T.sint32], [2, T.uint16], [5, T.uint32], [6, T.uint16], [7, T.uint16], [4, T.uint8], [3, T.uint8]]);
  for (const s of samples) {
    const p = gps(s.u, s.lat);
    w.data(3, [ts(s.t), semicircles(p.lat), semicircles(p.lon), (p.alt + 500) * 5, s.distance * 100, s.speed * 1000, s.power, Math.min(254, s.cadence), s.hr]);
  }
  // Timer stop.
  w.data(2, [ts(end), 0, 4]);
  // Totals.
  const n = Math.max(1, samples.length);
  const avg = (f: (s: RideSample) => number) => samples.reduce((a, s) => a + f(s), 0) / n;
  const max = (f: (s: RideSample) => number) => samples.reduce((a, s) => Math.max(a, f(s)), 0);
  const hrs = samples.filter(s => s.hr !== null);
  const avgHr = hrs.length ? hrs.reduce((a, s) => a + (s.hr as number), 0) / hrs.length : null;
  const maxHr = hrs.length ? Math.max(...hrs.map(s => s.hr as number)) : null;
  const dist = samples.length ? samples[samples.length - 1].distance : 0;
  const totals = { time: end * 1000, dist: dist * 100, avgSpeed: (end > 0 ? dist / end : 0) * 1000, maxSpeed: max(s => s.speed) * 1000, avgPower: avg(s => s.power), maxPower: max(s => s.power), avgCad: avg(s => s.cadence), maxCad: Math.min(254, max(s => s.cadence)) };
  // Lap.
  w.define(4, 19, [[253, T.uint32], [2, T.uint32], [7, T.uint32], [8, T.uint32], [9, T.uint32], [13, T.uint16], [14, T.uint16], [19, T.uint16], [20, T.uint16], [17, T.uint8], [18, T.uint8], [15, T.uint8], [16, T.uint8], [0, T.enum], [1, T.enum], [25, T.enum], [39, T.enum]]);
  w.data(4, [ts(end), t0, totals.time, totals.time, totals.dist, totals.avgSpeed, totals.maxSpeed, totals.avgPower, totals.maxPower, totals.avgCad, totals.maxCad, avgHr, maxHr, 9, 1, 2, 13]);
  // Session.
  w.define(5, 18, [[253, T.uint32], [2, T.uint32], [7, T.uint32], [8, T.uint32], [9, T.uint32], [14, T.uint16], [15, T.uint16], [20, T.uint16], [21, T.uint16], [18, T.uint8], [19, T.uint8], [16, T.uint8], [17, T.uint8], [25, T.uint16], [26, T.uint16], [0, T.enum], [1, T.enum], [5, T.enum], [6, T.enum]]);
  w.data(5, [ts(end), t0, totals.time, totals.time, totals.dist, totals.avgSpeed, totals.maxSpeed, totals.avgPower, totals.maxPower, totals.avgCad, totals.maxCad, avgHr, maxHr, 0, 1, 8, 1, 2, 13]);
  // Activity.
  const local = ts(end) - opts.start.getTimezoneOffset() * 60;
  w.define(6, 34, [[253, T.uint32], [0, T.uint32], [1, T.uint16], [2, T.enum], [3, T.enum], [4, T.enum], [5, T.uint32]]);
  w.data(6, [ts(end), totals.time, 1, 0, 26, 1, local]);

  // Header and CRCs.
  const body = w.bytes();
  const out = new Uint8Array(14 + body.length + 2);
  const dv = new DataView(out.buffer);
  out[0] = 14; out[1] = 0x20;
  dv.setUint16(2, 2132, true);
  dv.setUint32(4, body.length, true);
  out.set([0x2e, 0x46, 0x49, 0x54], 8);   // ".FIT"
  dv.setUint16(12, crc(out, 0, 12), true);
  out.set(body, 14);
  dv.setUint16(14 + body.length, crc(out, 0, 14 + body.length), true);
  return out;
}

/** A file name like "2026-11-30 Scratch race, 40 laps, Herne Hill.fit". */
export function rideFileName(title: string, start: Date): string {
  const d = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
  return `${d} ${title}`.replace(/[\\/:*?"<>|]/g, '-') + '.fit';
}
