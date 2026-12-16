// A velodrome track: plan shape, banking and positions on the surface.
// Pure maths, no graphics, so the race engine and the tests share it.
//
// Coordinates: y is up. `u` is distance along the inner edge of the racing surface
// (the top of the blue band), `lat` is distance up the surface from that edge, in metres.
// The measurement line (black line) sits at lat 0.2 and is the lap length (250 m on a standard track).

export const TRACK_WIDTH = 7;          // racing surface, inner edge to fence
export const BAND_WIDTH = 0.9;         // blue band below the racing surface
/** The blue band is nearly flat: this share of the track's banking. */
const BAND_TILT = 0.12;
export const MEASURE_LAT = 0.2;        // black line
export const SPRINTER_LAT = 0.85;      // red line
export const STAYER_LAT = 2.45;        // blue line
export const TARGET_LAP = 250;

const DEG = Math.PI / 180;

export type TrackId = 'standard' | 'gent' | 'hernehill' | 'redhook';
/** What the venue around the track looks like. */
export type VenueStyle = 'hall' | 'kuipke' | 'outdoor' | 'street';

export interface TrackSpec {
  id: TrackId;
  name: string;
  place: string;
  /** Lap on the black line, metres. */
  lap: number;
  /** Inner edge radius in the bends, and the length of each easement into them. */
  radius: number;
  transition: number;
  /** Banking in degrees: on the straights, and at its steepest in the bends. */
  bankStraight: number;
  bankBend: number;
  /** Distance over which the banking eases in and out, metres. */
  bankEase: number;
  surface: 'wood' | 'oldwood' | 'tarmac' | 'street';
  venue: VenueStyle;
  blurb: string;
  /** A street circuit instead of a velodrome: the centre line, traced from the course map (x, y
   *  pairs in map pixels, in the direction of travel, starting at the finish line). It is scaled so
   *  the centre line is `lap` metres. The road is flat; `lat` is measured from its left edge. */
  path?: number[];
  /** Road width for a street circuit, metres (a velodrome is TRACK_WIDTH). */
  width?: number;
}

export const TRACKS: Record<TrackId, TrackSpec> = {
  standard: {
    id: 'standard', name: 'Velodrome', place: '250 m indoor', lap: 250, radius: 22.5, transition: 18,
    bankStraight: 17, bankBend: 44, bankEase: 30, surface: 'wood', venue: 'hall',
    blurb: 'A modern 250 m indoor track in Siberian pine, the size used for world championships.',
  },
  gent: {
    id: 'gent', name: "'t Kuipke", place: 'Gent, Belgium', lap: 166.67, radius: 15.5, transition: 10,
    bankStraight: 24, bankBend: 52, bankEase: 18, surface: 'oldwood', venue: 'kuipke',
    blurb: "Home of the Gent Six Days: a 166.67 m wooden bowl with 52° bends, the crowd right on top of you.",
  },
  hernehill: {
    id: 'hernehill', name: 'Herne Hill', place: 'London', lap: 450, radius: 34, transition: 28,
    bankStraight: 8, bankBend: 30, bankEase: 60, surface: 'tarmac', venue: 'outdoor',
    blurb: 'The 1948 Olympic track: a 450 m open-air bowl, now surfaced in dark tarmac, with long straights and shallow bankings.',
  },
  redhook: {
    id: 'redhook', name: 'Red Hook Crit', place: 'Brooklyn, New York', lap: 1000, radius: 10, transition: 0,
    bankStraight: 0, bankBend: 0, bankEase: 10, surface: 'street', venue: 'street', width: 9,
    blurb: 'The 2018 Brooklyn No.11 course at the Cruise Terminal: a 1 km fixed-gear criterium with 9 corners (6 right, 3 left), raced at night on track bikes with no brakes.',
    // Traced from the official course map (Brooklyn No.11, April 2018).
    path: [228,212, 195,180, 165,150, 135,128, 95,123, 60,122, 40,110, 33,85, 37,62, 52,50, 85,47, 150,49, 215,54, 255,58, 272,66, 280,85, 283,120, 285,165, 290,205, 300,232, 318,247, 340,247, 356,233, 364,200, 366,150, 366,100, 370,65, 385,45, 410,38, 437,42, 452,58, 458,85, 458,130, 456,180, 450,225, 435,265, 410,300, 390,330, 384,360, 387,390, 391,420, 395,450, 401,490, 408,530, 417,570, 431,610, 445,640, 462,668, 485,698, 508,722, 520,742, 516,760, 498,770, 470,768, 452,757, 440,738, 426,710, 411,670, 400,630, 389,570, 382,530, 377,490, 372,450, 367,420, 362,390, 354,350, 345,330, 325,300, 295,268, 262,242],
  },
};
const STEP = 0.05;                     // sampling step along u

export interface Frame {
  x: number; y: number; z: number;     // surface point
  tx: number; tz: number;              // plan tangent (unit)
  ix: number; iz: number;              // plan direction towards the infield (unit)
  bank: number;                        // surface angle at this lat, radians
  k: number;                           // plan curvature of the inner edge, 1/m
}

export class Track {
  readonly spec: TrackSpec;
  readonly radius: number;             // inner edge radius in the bends
  /** Width of the racing surface (or road), metres. */
  readonly width: number;
  readonly transition: number;         // length of each easement curve
  readonly bankStraight: number;
  /** Distance over which the banking is eased, so it rises well before the bend and falls well after it. */
  readonly bankEase: number;
  readonly bankBend: number;
  straight = 0;                        // solved so that the black line is the lap length
  length = 0;                          // inner edge lap length
  finishU = 0;                         // finish line position on the home straight
  /** Centre positions of the straights (pursuit lines) and of the bends. */
  pursuitU: [number, number] = [0, 0];
  bendCentreU: [number, number] = [0, 0];

  private n = 0;
  private xs!: Float64Array; private zs!: Float64Array; private phis!: Float64Array;
  private ks!: Float64Array; private banks!: Float64Array;
  /** How far a bunch rider drifts up off the black line here, 0..1: nothing through the bends, rising
   *  out of each bend, highest along the straight, back down by the next bend. */
  private drifts?: Float64Array;

  constructor(spec: TrackSpec = TRACKS.standard) {
    this.spec = spec;
    this.radius = spec.radius;
    this.width = spec.width ?? TRACK_WIDTH;
    this.transition = spec.transition;
    this.bankStraight = spec.bankStraight * DEG;
    this.bankBend = spec.bankBend * DEG;
    this.bankEase = spec.bankEase;
    if (spec.path) { this.buildStreet(spec.path, spec.lap); return; }
    // Solve the straight length so that the measurement line is exactly one lap.
    let lo = 1, hi = 200;
    for (let i = 0; i < 50; i++) {
      this.straight = (lo + hi) / 2;
      this.build();
      if (this.measureLength() > spec.lap) hi = this.straight; else lo = this.straight;
    }
    this.build();
    // Finish line near the end of the home straight, the start of u. Everything is
    // measured from it, so u = 0 is the finish line.
  }

  /** Curvature along the lap, u measured from the start of the home straight. */
  private rawCurvature(u: number): number {
    const { straight: S, transition: T, radius: R } = this;
    const arc = Math.PI * R - T;      // heading change of each bend is exactly pi
    const bend = 2 * T + arc;
    const half = S + bend;
    let a = ((u % (2 * half)) + 2 * half) % (2 * half);
    if (a >= half) a -= half;
    if (a < S) return 0;
    a -= S;
    if (a < T) return a / T / R;
    if (a < T + arc) return 1 / R;
    a -= T + arc;
    return Math.max(0, (T - a) / T / R);
  }

  private build(): void {
    const half = this.straight + 2 * this.transition + (Math.PI * this.radius - this.transition);
    this.length = 2 * half;
    this.finishU = this.straight * 0.72;          // u of the finish line in raw terms
    this.n = Math.ceil(this.length / STEP);
    const n = this.n;
    this.xs = new Float64Array(n + 1); this.zs = new Float64Array(n + 1); this.phis = new Float64Array(n + 1);
    this.ks = new Float64Array(n + 1); this.banks = new Float64Array(n + 1);
    // Integrate heading and position. The finish line is u = 0, so raw u = u + finishU.
    let x = 0, z = 0, phi = 0;
    const kmax = 1 / this.radius;
    const step = this.length / n;
    for (let i = 0; i <= n; i++) {
      const raw = i * step + this.finishU;
      const k = this.rawCurvature(raw);
      this.xs[i] = x; this.zs[i] = z; this.phis[i] = phi; this.ks[i] = k;
      // midpoint rule for the next step
      const kMid = this.rawCurvature(raw + step / 2);
      const phiMid = phi + kMid * step / 2;
      x += Math.cos(phiMid) * step;
      z -= Math.sin(phiMid) * step;   // mirrored so that riders turn left (anticlockwise)
      phi += (k + 4 * kMid + this.rawCurvature(raw + step)) / 6 * step;
    }
    // Banking follows the curvature averaged over a long stretch, so the climb into each bend
    // and the drop out of it are spread along the straight rather than packed into the easement.
    const win = Math.max(1, Math.round(this.bankEase / 2 / step));
    let sum = 0;
    for (let j = -win; j <= win; j++) sum += this.ks[((j % n) + n) % n];
    for (let i = 0; i <= n; i++) {
      const avg = sum / (2 * win + 1) / kmax;
      const f = Math.min(1, avg);
      const smooth = f * f * (3 - 2 * f);
      this.banks[i] = this.bankStraight + (this.bankBend - this.bankStraight) * smooth;
      sum += this.ks[(i + win + 1) % n] - this.ks[((i - win) % n + n) % n];
    }
    this.drifts = Track.driftProfile(this.ks, kmax);
    // Centre the shape on the origin.
    let cx = 0, cz = 0;
    for (let i = 0; i < n; i++) { cx += this.xs[i]; cz += this.zs[i]; }
    cx /= n; cz /= n;
    for (let i = 0; i <= n; i++) { this.xs[i] -= cx; this.zs[i] -= cz; }
    const S = this.straight;
    this.pursuitU = [this.wrap(S / 2 - this.finishU), this.wrap(S / 2 + half - this.finishU)];
    this.bendCentreU = [this.wrap(S + half / 2 - S / 2 - this.finishU), this.wrap(S + half + half / 2 - S / 2 - this.finishU)];
  }

  /** Street circuits: metres per map pixel, and the shift that centres the circuit. */
  private mapScale = 1;
  private mapOffset: [number, number] = [0, 0];
  /** A point on the course map (pixels) in the world (x, z). */
  mapToWorld(px: number, py: number): [number, number] { return [px * this.mapScale - this.mapOffset[0], py * this.mapScale - this.mapOffset[1]]; }
  /** A world point (x, z) on the course map, in pixels. */
  worldToMap(x: number, z: number): [number, number] { return [(x + this.mapOffset[0]) / this.mapScale, (z + this.mapOffset[1]) / this.mapScale]; }

  /** A street circuit is flat and goes both ways round corners. */
  get isStreet(): boolean { return !!this.spec.path; }

  /**
   * A street circuit from its traced centre line: smoothed, scaled to the lap length, and offset to
   * the road's left edge, which is the reference line (u) as the inner edge is on a velodrome.
   * Curvature is positive turning left, negative turning right.
   */
  private buildStreet(path: number[], lap: number): void {
    // Catmull-Rom through the traced points, densely.
    const P: [number, number][] = [];
    for (let i = 0; i < path.length; i += 2) P.push([path[i], path[i + 1]]);
    const N = P.length, dense: [number, number][] = [];
    for (let i = 0; i < N; i++) {
      const p0 = P[(i - 1 + N) % N], p1 = P[i], p2 = P[(i + 1) % N], p3 = P[(i + 2) % N];
      for (let k = 0; k < 24; k++) {
        const t = k / 24, t2 = t * t, t3 = t2 * t;
        const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        dense.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
      }
    }
    // Resample by arc length at 1 m (after scaling to the lap), then smooth out the tracing wobble.
    const resample = (pts: [number, number][], spacing: number, total?: number): [number, number][] => {
      const cum = [0];
      for (let i = 1; i <= pts.length; i++) {
        const a = pts[i - 1], b = pts[i % pts.length];
        cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
      }
      const L = cum[pts.length], n = Math.round((total ?? L) / spacing), out: [number, number][] = [];
      let j = 0;
      for (let k = 0; k < n; k++) {
        const s = k / n * L;
        while (cum[j + 1] < s) j++;
        const a = pts[j], b = pts[(j + 1) % pts.length], t = (s - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
      return out;
    };
    const perimeter = (pts: [number, number][]) => pts.reduce((sum, a, i) => { const b = pts[(i + 1) % pts.length]; return sum + Math.hypot(b[0] - a[0], b[1] - a[1]); }, 0);
    let centre = dense.map(([x, y]) => [x, y] as [number, number]);
    const s0 = lap / perimeter(centre);
    centre = resample(centre.map(([x, y]) => [x * s0, y * s0]), 1);
    // The map draws the corners tighter than the road (rebuilt for Formula E) really is: smooth well.
    for (let pass = 0; pass < 70; pass++) {
      centre = centre.map((p, i) => {
        const a = centre[(i - 1 + centre.length) % centre.length], b = centre[(i + 1) % centre.length];
        return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4];
      });
    }
    // Scale again so the smoothed centre line is exactly the lap.
    const s1 = lap / perimeter(centre);
    centre = centre.map(([x, y]) => [x * s1, y * s1]);
    // The left edge: half the road's width to the left of the centre line (map x east, y south;
    // here x east, z south, so left of a heading (tx, tz) is (tz, -tx)).
    const half = this.width / 2, M = centre.length;
    const edge: [number, number][] = centre.map((p, i) => {
      const a = centre[(i - 1 + M) % M], b = centre[(i + 1) % M];
      const tx = b[0] - a[0], tz = b[1] - a[1], l = Math.hypot(tx, tz);
      return [p[0] + tz / l * half, p[1] - tx / l * half];
    });
    const L = perimeter(edge);
    this.length = L;
    this.finishU = 0;
    this.n = Math.ceil(L / STEP);
    const n = this.n;
    const pts = resample(edge, L / n);
    pts.push(pts[0]);
    this.xs = new Float64Array(n + 1); this.zs = new Float64Array(n + 1); this.phis = new Float64Array(n + 1);
    this.ks = new Float64Array(n + 1); this.banks = new Float64Array(n + 1);
    let phi = 0, prev = 0;
    for (let i = 0; i <= n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n, i + 1)];
      const raw = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);   // tx = cos(phi), tz = -sin(phi)
      if (i === 0) phi = raw;
      else { let d = raw - prev; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; phi += d; }
      prev = raw;
      this.xs[i] = pts[i][0]; this.zs[i] = pts[i][1]; this.phis[i] = phi;
    }
    // Curvature from the heading, over a short window so the table is smooth.
    const w = Math.max(1, Math.round(1 / (L / n)));
    for (let i = 0; i <= n; i++) {
      const a = Math.max(0, i - w), b = Math.min(n, i + w);
      this.ks[i] = (this.phis[b] - this.phis[a]) / ((b - a) * L / n);
    }
    // Centre the shape on the origin.
    let cx = 0, cz = 0;
    for (let i = 0; i < n; i++) { cx += this.xs[i]; cz += this.zs[i]; }
    cx /= n; cz /= n;
    for (let i = 0; i <= n; i++) { this.xs[i] -= cx; this.zs[i] -= cz; }
    this.mapScale = s0 * s1; this.mapOffset = [cx, cz];
    this.straight = 0;
    this.pursuitU = [0, L / 2];
    this.bendCentreU = [L / 4, 3 * L / 4];
    this.buildRacingLine();
  }

  // ---------------------------------------------------------------- street circuits: the racing line

  /** Lat of the racing line, its curvature, the fastest speed through each point and the speed to hold
   *  there so the corners ahead can be made (1 m apart along u). */
  private lineLat: Float64Array | null = null;
  private lineK: Float64Array | null = null;
  private lineVmax: Float64Array | null = null;
  private lineVcap: Float64Array | null = null;

  /** Grip through a corner: crit riders on short cranks lean to about 35 degrees before the pedal strikes. */
  static readonly CORNER_GRIP = Math.tan(35 * DEG);
  /** How hard a rider on a fixed gear can slow by resisting the pedals, m/s^2. */
  static readonly SLOWING = 1.5;
  /** How close to the barriers the line goes, metres. */
  static readonly LINE_MARGIN = 0.8;

  /**
   * The racing line: the path with the least bending that stays on the road within the margins, found
   * by relaxing a line across the road. It runs wide into a corner, clips the apex and runs wide out,
   * like riders do.
   */
  private buildRacingLine(): void {
    const L = this.length, n = Math.round(L);
    const lat = new Float64Array(n).fill(this.width / 2);
    const ex = new Float64Array(n), ez = new Float64Array(n), rx = new Float64Array(n), rz = new Float64Array(n);
    const f = {} as Frame;
    for (let i = 0; i < n; i++) {
      this.frame(i * L / n, 0, f);
      ex[i] = f.x; ez[i] = f.z; rx[i] = -f.ix; rz[i] = -f.iz;   // across the road, to the right
    }
    const lo = Track.LINE_MARGIN, hi = this.width - Track.LINE_MARGIN;
    const px = new Float64Array(n), pz = new Float64Array(n);
    for (let it = 0; it < 12000; it++) {
      for (let i = 0; i < n; i++) { px[i] = ex[i] + rx[i] * lat[i]; pz[i] = ez[i] + rz[i] * lat[i]; }
      for (let i = 0; i < n; i++) {
        // Least curvature: each point where the smooth curve through its neighbours puts it
        // (minimising the bend, not the length, so the line uses the whole road).
        const a = (i - 1 + n) % n, b = (i + 1) % n, a2 = (i - 2 + n) % n, b2 = (i + 2) % n;
        const qx = (-px[a2] + 4 * px[a] + 4 * px[b] - px[b2]) / 6, qz = (-pz[a2] + 4 * pz[a] + 4 * pz[b] - pz[b2]) / 6;
        const want = (qx - ex[i]) * rx[i] + (qz - ez[i]) * rz[i];
        lat[i] = Math.max(lo, Math.min(hi, lat[i] + (want - lat[i]) * 0.5));
      }
    }
    // Curvature of the line, smoothed over a few metres.
    for (let i = 0; i < n; i++) { px[i] = ex[i] + rx[i] * lat[i]; pz[i] = ez[i] + rz[i] * lat[i]; }
    const k = new Float64Array(n);
    const h = 3;
    for (let i = 0; i < n; i++) {
      const a = (i - h + n) % n, b = (i + h) % n;
      const ax = px[i] - px[a], az = pz[i] - pz[a], bx = px[b] - px[i], bz = pz[b] - pz[i];
      const cross = ax * bz - az * bx, la = Math.hypot(ax, az), lb = Math.hypot(bx, bz), lc = Math.hypot(px[b] - px[a], pz[b] - pz[a]);
      k[i] = -2 * cross / Math.max(1e-6, la * lb * lc);   // left turns positive, as for the road
    }
    const ks = new Float64Array(n);
    for (let i = 0; i < n; i++) { let sum = 0; for (let j = -2; j <= 2; j++) sum += k[(i + j + n) % n]; ks[i] = sum / 5; }
    // Fastest through each point, then the speed to hold so the corners ahead can be made by
    // resisting the pedals (two passes backwards round the lap so it wraps).
    const vmax = new Float64Array(n), vcap = new Float64Array(n);
    for (let i = 0; i < n; i++) vmax[i] = Math.min(25, Math.sqrt(Track.CORNER_GRIP * 9.81 / Math.max(1e-4, Math.abs(ks[i]))));
    vcap.set(vmax);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const next = vcap[(i + 1) % n], ds = L / n;
        vcap[i] = Math.min(vmax[i], Math.sqrt(next * next + 2 * Track.SLOWING * ds));
      }
    }
    this.lineLat = lat; this.lineK = ks; this.lineVmax = vmax; this.lineVcap = vcap;
  }

  private lineSample(arr: Float64Array, u: number): number {
    const n = arr.length, f = this.wrap(u) / this.length * n;
    const i = Math.floor(f) % n, t = f - Math.floor(f);
    return arr[i] + (arr[(i + 1) % n] - arr[i]) * t;
  }
  /** Lat of the racing line at u (street circuits; the black line on a velodrome). */
  racingLine(u: number): number { return this.lineLat ? this.lineSample(this.lineLat, u) : MEASURE_LAT; }
  /** Curvature of the racing line at u, left turns positive. */
  lineCurvature(u: number): number { return this.lineK ? this.lineSample(this.lineK, u) : this.curvature(u); }
  /** Fastest a rider can go through u on the racing line. */
  cornerSpeed(u: number): number { return this.lineVmax ? this.lineSample(this.lineVmax, u) : 99; }
  /** The speed to hold at u, so that every corner ahead can be made by resisting the pedals. */
  speedCap(u: number): number { return this.lineVcap ? this.lineSample(this.lineVcap, u) : 99; }

  /** Length of the line at a given lat, for checking the 250 m figure. */
  lineLength(lat: number): number {
    let total = 0;
    const step = this.length / this.n;
    for (let i = 0; i < this.n; i++) total += step * this.scale((i + 0.5) * step, lat);
    return total;
  }

  private measureLength(): number { return this.lineLength(MEASURE_LAT); }

  wrap(u: number): number { const L = this.length; return ((u % L) + L) % L; }

  private sample(u: number, arr: Float64Array): number {
    const f = this.wrap(u) / this.length * this.n;
    const i = Math.min(this.n - 1, Math.floor(f));
    const t = f - i;
    return arr[i] + (arr[i + 1] - arr[i]) * t;
  }

  curvature(u: number): number { return this.sample(u, this.ks); }
  /** How far a bunch rider drifts up off the black line here (0 in the bends, up to 1 on the straights). */
  drift(u: number): number { return this.drifts ? this.sample(u, this.drifts) : 0; }

  /**
   * Riders hold the black line through the bends, then drift up coming out of them and along the
   * straight, and come back down into the next bend: a lap that is a rounded lozenge rather than the
   * oval of the line. From each point, the distance back to the last bend and on to the next one.
   */
  private static driftProfile(ks: Float64Array, kmax: number): Float64Array {
    const n = ks.length - 1;
    const out = new Float64Array(n + 1);
    // Up as soon as the bend starts to open out; back down before it starts to tighten into the next.
    const leaving = (i: number) => ks[i] > 0.85 * kmax, entering = (i: number) => ks[i] > 0.2 * kmax;
    let any = false;
    for (let i = 0; i < n; i++) if (!entering(i)) any = true;
    if (!any) return out;
    const since = new Float64Array(n), until = new Float64Array(n);
    let c = 0;
    for (let k = 0; k < 2 * n; k++) { const i = k % n; c = leaving(i) ? 0 : c + 1; since[i] = c; }
    c = 0;
    for (let k = 2 * n - 1; k >= 0; k--) { const i = k % n; c = entering(i) ? 0 : c + 1; until[i] = c; }
    const sm = (x: number) => { const f = Math.max(0, Math.min(1, x)); return f * f * (3 - 2 * f); };
    for (let i = 0; i < n; i++) {
      const span = since[i] + until[i];
      // Up out of the bend and along the straight, down over the last part of it.
      out[i] = span > 0 ? sm(since[i] / (0.5 * span)) * sm(until[i] / (0.3 * span)) : 0;
    }
    out[n] = out[0];
    return out;
  }
  bank(u: number): number { return this.sample(u, this.banks); }

  /** Surface angle at a lat: the blue band is shallower than the racing surface. */
  surfaceAngle(u: number, lat: number): number {
    const b = this.bank(u);
    return lat >= 0 ? b : b * 0.3;
  }

  /** Path length along u per metre of u, at a given lat. */
  scale(u: number, lat: number): number {
    const k = this.curvature(u);
    const b = this.bank(u);
    const plan = lat >= 0 ? lat * Math.cos(b) : lat * Math.cos(b * 0.3);
    return 1 + k * plan;
  }

  /** Height of the surface at (u, lat). */
  height(u: number, lat: number): number {
    const b = this.bank(u);
    return lat >= 0 ? lat * Math.sin(b) : lat * Math.sin(b * BAND_TILT);
  }

  /** Surface point and directions. Writes into `out` to avoid garbage in the render loop. */
  frame(u: number, lat: number, out: Frame = {} as Frame): Frame {
    const i = this.wrap(u) / this.length * this.n;
    const j = Math.min(this.n - 1, Math.floor(i));
    const t = i - j;
    // Heading is continuous except for the 2 pi wrap at the end of the table.
    let p0 = this.phis[j], p1 = this.phis[j + 1];
    if (p1 - p0 > Math.PI) p1 -= 2 * Math.PI;
    const phi = p0 + (p1 - p0) * t;
    const x0 = this.xs[j] + (this.xs[j + 1] - this.xs[j]) * t;
    const z0 = this.zs[j] + (this.zs[j + 1] - this.zs[j]) * t;
    const b = this.banks[j] + (this.banks[j + 1] - this.banks[j]) * t;
    const tx = Math.cos(phi), tz = -Math.sin(phi);
    const ix = -Math.sin(phi), iz = -Math.cos(phi);
    const angle = lat >= 0 ? b : b * BAND_TILT;
    const plan = lat * Math.cos(angle);
    out.x = x0 - ix * plan;
    out.z = z0 - iz * plan;
    out.y = lat * Math.sin(angle);
    out.tx = tx; out.tz = tz; out.ix = ix; out.iz = iz;
    out.bank = angle;
    out.k = this.ks[j] + (this.ks[j + 1] - this.ks[j]) * t;
    return out;
  }

  /** Closest lap distance between two u values, signed (b ahead of a is positive). */
  delta(a: number, b: number): number {
    let d = this.wrap(b - a);
    if (d > this.length / 2) d -= this.length;
    return d;
  }

  /** Where each bend begins (start of the easement), as u. */
  get bendEntryU(): [number, number] {
    const S = this.straight;
    const half = this.length / 2;
    return [this.wrap(S - this.finishU), this.wrap(S + half - this.finishU)];
  }

  /** Lowest point of the blue band, where the infield floor meets it. */
  get infieldHeight(): number { return -BAND_WIDTH * Math.sin(this.bankBend * 0.3) - 0.02; }
}
