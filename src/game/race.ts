// The race engine: physics, energy, AI and referee. No graphics, so races can run headless.

import { Track, SPRINTER_LAT } from './track';
import { RiderSpec, development, rng } from './roster';

/**
 * scratch, points and madison are the bunch races. A madison with no sprints (sprintEvery 0) is a
 * madison chase: laps gained, then the line. elimination: the last rider over the line every
 * sprintEvery laps is out. ttt: you and your partner, who leads you in for a flying two laps,
 * against the clock. derny: each rider behind a derny pacer, first over the line wins.
 */
export type RaceType = 'scratch' | 'points' | 'madison' | 'elimination' | 'ttt' | 'derny';

export interface RaceConfig {
  type: RaceType;
  laps: number;
  sprintEvery: number;           // points race only
  seed: number;
  /** Madison team elimination: after `elimStart` laps, the last team over the line every `elimEvery`
   *  laps is out, until two teams are left; they sprint it out over the last lap or so. */
  elimEvery?: number;
  elimStart?: number;
  /** Madison: which sprint (1-based) is the Golden Sprint, worth a bonus to the team that wins it. */
  goldenSprint?: number;
}

export interface PlayerInput {
  effort: number;                // fraction of FTP the legs aim for
  sprint: boolean;               // all-out
  steer: number;                 // -1 down the track .. +1 up
  follow: boolean;               // hold the wheel ahead
  /** Measured power from a trainer. When set, it replaces the simulated legs. */
  power?: number;
  /** Madison, resting at the top: steering down takes you off the automatic roll, and you ride the change yourself. */
  dropIn?: boolean;
  /** On a trainer: pedalling slower than the gear is turning resists the pedals, 0 (none) to 1 (stopped). */
  brake?: number;
  /** On a trainer: your cadence, rpm. Your speed then follows your gear (see move). */
  cadence?: number;
}

type Mode = 'neutral' | 'ride' | 'moveUp' | 'attack' | 'break' | 'chase' | 'sprint' | 'recover' | 'swing' | 'rest' | 'done';
/** Madison: a resting rider has just been relieved, is rolling round the top, or is dropping in for a change. */
export type RestPhase = 'out' | 'roll' | 'drop';

const G = 9.81;
const RHO = 1.18;
const CRR = 0.0022;
const BIKE_KG = 7.6;
const INERTIA_KG = 1.3;          // rotating wheels as extra mass
const DRIVETRAIN = 0.977;
const BIKE_LENGTH = 1.75;        // closest wheel-to-wheel spacing allowed
const SIDE_GAP = 0.55;           // closest side-by-side spacing allowed
const NEUTRAL_SPEED = 30 / 3.6;
/** Where each line of a wide bunch rides: just above the black line, then a bike's width further up each time. */
const LANE_LATS = [0.45, 1.25, 2.05];
/** How far the bunch drifts up the straights: the black-line rider gets up to about the red line. */
const DRIFT = 0.5;
const OPT_CADENCE = 125;
/** Madison: resting riders roll round in two lines near the top of the track. */
const REST_LATS = [4.7, 5.5];
/** How far behind the partner is when the resting rider drops down and starts to accelerate. */
const DROP_AT = 15;
/** In a madison, riders in the race keep below this, clear of the resting riders up at the top. */
const RACE_TOP = 3.3;
/** Madison: the incoming rider takes the sling just ahead of, and to the right of (up the track from), the rider in the race. */
const CHANGE_AHEAD = 1.0;
const CHANGE_SIDE = 0.65;
/** How long the two riders hold hands before the throw, and where the incoming rider sits while they do. */
const HOLD_TIME = 1.2;
/**
 * Madison pace, as shares of threshold power. A madison rider races only a lap or so at a time and
 * rests between, so the racing goes well above what one could hold for the hour: on the front, closing
 * a gap, away in a break, chasing one.
 */
const MADISON = { lead: 1.1, close: 1.45, break: 1.22, chase: 1.32 };
/** Madison: how much slower (m/s) the incoming rider arrives, and how hard the hand-hold pulls them up (per second). */
const SLOW_IN = 2.2, PULL = 4.5;
/** Your partner coming in to you: this much slower (m/s) as you arrive, so you catch him quickly. */
const SLOW_IN_YOU = 3.6;
// Hand in hand: hands are taken with the incoming rider a little ahead; the rider in the race,
// faster, carries on past, so by the throw they are ahead with the arm straight out behind and the
// incoming rider's arm straight out in front.
const HOLD_START = 0.35, HOLD_END = -0.7, HOLD_SIDE = 0.6;
/** How long the arms follow through after the throw before letting go. */
export const SLING_FOLLOW = 0.45;

export class Rider {
  readonly spec: RiderSpec;
  readonly mass: number;
  readonly dev: number;
  s: number;                     // distance along the inner edge since the start line, can be negative before the gun
  lat: number;
  v = NEUTRAL_SPEED;
  accel = 0;                     // last step, m/s^2, used by riders behind
  latV = 0;
  power = 0;
  wbal: number;
  workAbove = 0;
  cadence = 0;
  crank = 0;
  draft = 0;                     // 0-1, share of drag saved
  laps = 0;                      // laps gained minus laps lost
  points = 0;
  out = false;                   // pulled from the race
  finishedAt: number | null = null;
  finishOrder = 0;
  /** Place in the result as it stands when crossing the line: laps gained count first, then the line. */
  finishPlace = 0;
  mode: Mode = 'neutral';
  /** When this rider last bumped into someone (you glance off; see separate()). */
  bumpAt = -10;
  /** Position before the last race step, for drawing smoothly between steps. */
  prevS = NaN;
  prevLat = 0;
  /** Street circuits: resisting the pedals for a corner, on top of the rider's own power (W, negative). */
  resist = 0;
  // AI working state
  modeUntil = 0;
  modeTarget = 0;
  chaseUntil = 0;
  swingBack: Mode | null = null;   // what to go back to after a turn on the front
  turnLength = 0;                // metres this rider leads before swinging
  latAcc = 0;                    // sideways acceleration, for the lean
  targetLat: number;
  launch = 0;                    // metres before a sprint line where this rider goes
  sprintFor = -1;                // sprint index this rider is contesting
  frontSince = -1;
  wheelId = -1;                  // whose wheel this rider is on
  gap = Infinity;                // to the rider ahead in the same lane, metres
  aheadId = -1;                  // nearest rider ahead in any lane
  blockId = -1;                  // a lapped rider in the way, to be passed rather than followed
  blockGap = Infinity;
  /** The rider in the way is a madison change or a rider just relieved: go over the top of it, never under. */
  blockChange = false;
  /** Madison, you resting: riding down for the change yourself (steering and pedalling), not rolled round by the computer. */
  manual = false;
  /** In the race: moving up the track to meet your partner, who is coming down for a change. */
  meeting = false;
  /** In the race: the highest rider in the changes just ahead, and how far ahead they are (go over the top of them). */
  changeTop = 0;
  changeGap = Infinity;
  /** When a change ahead was last seen: still going round it while drawing level and passing. */
  changeSeen = -10;
  aheadGap = Infinity;
  inBunch = true;
  lanePref = 0;                  // 0 inside line, 1 second line, 2 third line
  lane = 0;
  sprinting = false;             // for animation
  lastU = 0;
  // Madison
  partnerId = -1;
  role: 'racing' | 'resting' = 'racing';
  restPhase: RestPhase = 'roll';
  restLane = 0;
  racingSince = 0;               // s when this rider last came into the race
  changes = 0;
  restGroup = -1;                // resting riders whose partners are in the same break roll round together
  restRank = 0;
  outSince = 0;
  /**
   * Madison hand sling, for drawing the arms: the partner whose hand this rider holds (-1 for none),
   * when the hold began, and when the throw happened (-1 until it does). After the throw the arms
   * follow through for a moment, then let go.
   */
  handWith = -1;
  handSince = 0;
  handThrown = -1;
  /** When this rider was last slung into the race (madison), for the right of way just after. */
  slungAt = -100;
  /** Madison: the speed you had when your partner started coming in, held right into the change. */
  holdV = 0;
  /** Madison: alone just in front of the main line on the road, not meaning to be away: let it catch you. */
  waitLine = false;
  /** When the current swing off the front began (-1: not swinging). */
  swingSince = -1;
  /** Madison: your partner told to take it easy this turn: sits in, swings straight off the front, no attacks. */
  easyUntil = -1;
  /** For the tests: the closest a change came (along the track), and the gap across and speed difference then. */
  minD?: number; bestSide?: number; bestDv?: number;

  constructor(spec: RiderSpec, s: number, lat: number) {
    this.spec = spec;
    this.mass = spec.weight + BIKE_KG;
    this.dev = development(spec.ring, spec.sprocket);
    this.s = s;
    this.lat = lat;
    this.targetLat = lat;
    this.wbal = spec.wPrime;
  }

  /** Effective critical power after fatigue. */
  get cp(): number {
    const fade = (1 - this.spec.ratings.endurance / 100) * 0.10 * Math.min(1, this.workAbove / (8 * this.spec.wPrime));
    return this.spec.ftp * (1 - fade);
  }

  /** Most the legs can give right now, from cadence and reserve. */
  available(): number {
    const x = this.cadence / OPT_CADENCE;
    const curve = x < 1 ? Math.max(0.3, 2 * x - x * x) : Math.max(0.05, 2 * x - x * x);
    const top = this.spec.peak * curve;
    const cp = this.cp;
    if (this.wbal <= 0) return Math.min(top, cp * 0.97);
    // Near-peak power stays available until the reserve runs low, then fades.
    const share = Math.min(1, Math.sqrt(Math.max(0, this.wbal) / (0.3 * this.spec.wPrime)));
    return Math.max(Math.min(top, cp), cp + (top - cp) * share);
  }

  get reserve(): number { return Math.max(0, this.wbal / this.spec.wPrime); }
}

export interface RaceEvent { t: number; kind: 'gun' | 'bell' | 'sprint' | 'lapGained' | 'lapLost' | 'attack' | 'chase' | 'finish' | 'pulled' | 'change' | 'eliminated' | 'go' | 'split' | 'pace'; rider?: number; text: string }

export interface Standing { rider: Rider; place: number; laps: number; points: number; note: string; partner?: Rider }

/** Derny: from the pacer's reference point back to its roller, plus from a rider's to their front wheel. */
const DERNY_TAIL = 1.9;
/** The gap a paced rider holds behind the roller, metres: a few centimetres. */
const DERNY_GAP = 0.07;
/** A computer rider is never further off the roller than this, metres (unless out of strength). */
const DERNY_MAX_GAP = 0.1;

/**
 * A derny: a small motorbike with a pilot sitting up, pacing one rider round. The rider in its slipstream
 * saves much more than behind another rider. The pilot sets the speed (the AI pilots by the race, yours
 * by what you ask for) and goes round the outside of slower pairs.
 */
export class Derny {
  readonly rider: Rider;
  s: number;
  lat: number;
  v: number;
  latV = 0;
  accel = 0;
  targetV: number;
  targetLat: number;
  prevS = NaN;
  prevLat = 0;
  /** An AI pilot's burst to move up, until when, and how much quicker (m/s). */
  surgeUntil = 0;
  surge = 0;
  /** Going round the pair ahead. */
  passing = false;
  /** Your pilot looks back every half lap: where he last looked (track distance), and the most he
   *  will ride at until he next looks (m/s; Infinity before the first look). */
  lookAt = NaN;
  capV = Infinity;
  /** What he saw: 'on' (on the roller), 'gapped' (easing up for you), 'dropped' (waiting for you). */
  seen: 'on' | 'gapped' | 'dropped' = 'on';
  constructor(rider: Rider, s: number, lat: number, v: number) {
    this.rider = rider; this.s = s; this.lat = lat; this.v = v; this.targetV = v; this.targetLat = lat;
  }
  /** Metres from the roller back to the paced rider's front wheel. */
  gap(): number { return this.s - this.rider.s - DERNY_TAIL; }
}

/** Most dernies on the track at once (more pairs than this and the track is too full). */
export const MAX_DERNIES = 9;

/**
 * The shelter behind a derny: the pilot sits up on a motorbike, a wall of air. A paced rider sits a few
 * centimetres off the roller: there he saves about four fifths of the air. It goes quickly as the gap
 * opens: about two thirds of it at 30 cm, half at 50 cm (much harder work), a quarter at a metre,
 * a little out to a few metres. And off the pilot's line: half gone 0.4 m to one side, all at 0.8 m.
 */
export function dernyShelter(gap: number, offset: number): number {
  if (gap < -0.2 || gap > 10) return 0;
  const g = Math.max(0, gap - 0.05);
  const along = 0.75 * Math.exp(-g / 0.45) + 0.25 * Math.exp(-g / 3);
  const x = Math.abs(offset) / 0.8;
  const across = x >= 1 ? 0 : 1 - x * x * (3 - 2 * x);
  return 0.8 * along * across;
}

function dernyDraft(dernies: Derny[], r: Rider, mine: Derny, g: number): number {
  let best = 0;
  for (const o of dernies) {
    const og = o === mine ? g : o.s - r.s - DERNY_TAIL;
    best = Math.max(best, dernyShelter(og, o.lat - r.lat));
  }
  return best;
}

/** The flying two laps a rider can do alone, led in at speed and emptying the reserve on the line (seconds). */
export function flyingTime(spec: RiderSpec, lap: number, laps = 2): number {
  const m = spec.weight + BIKE_KG;
  let lo = 6, hi = 26;
  for (let i = 0; i < 50; i++) {
    const v = (lo + hi) / 2;
    const T = laps * lap / v;
    // The reserve model overrates efforts this short: no more than three quarters of the 5 s best.
    const P = Math.min(spec.ftp + spec.wPrime / T, spec.peak * 0.75);
    const need = (0.5 * RHO * spec.cda * v * v * v + CRR * m * G * v) / DRIVETRAIN;
    if (need > P) hi = v; else lo = v;
  }
  return laps * lap / ((lo + hi) / 2);
}

/** Where the rider in the race should ride to for a change with a partner who is dropping in. */
export interface ChangeGuide { u: number; lat: number; distance: number; ready: boolean; partner: Rider }

export class Race {
  readonly track: Track;
  readonly riders: Rider[];
  readonly config: RaceConfig;
  readonly player: Rider | null;
  readonly lap: number;
  /** A street circuit (a crit): flat, corners both ways, riders follow the racing line. */
  readonly street: boolean;
  /** You, on a street circuit: how far off the racing line you have steered (metres, + to the right). */
  private lineOffset = 0;
  /** Into the barriers on a street circuit: the time it happened, for the HUD. */
  barrierAt = -10;
  t = 0;
  started = false;               // after the neutral lap
  finished = false;
  events: RaceEvent[] = [];
  /** Contacts the referee had to separate, for tests. */
  overlaps = 0;
  /** For the tests: the state of missed changes where the partner rode past. */
  passLog: { side: number; dv: number; rlat: number; plat: number; minD: number; bestSide: number }[] = [];
  /** How many lines wide the bunch rides right now (1 = single file). */
  lanes = 1;
  /** Speed a typical rider holds alone at threshold, for judging how hard the pace is. */
  private readonly vRef: number;
  private lastSteer = -10;
  bigOverlaps = 0;
  bigLog: string[] = [];
  aborts: Record<string, number> = {};
  syncLog: [number, number][] = [];
  worstOverlap = 0;
  sprintResults: number[][] = [];
  private finishCount = 0;
  private pulledCount = 0;
  private rand: () => number;
  private order: Rider[] = [];
  private bellRung = new Set<number>();
  private sprintCount: number;
  private lastDecision = 0;
  private groupsCache: Rider[][] = [];
  input: PlayerInput = { effort: 0.75, sprint: false, steer: 0, follow: true };
  /**
   * Madison: what you have told your partner for his next turn: 'hard' (attack, or keep it going
   * fast), 'easy' (sit in, we can relax), or null (he judges it from how you come in to the change).
   */
  teamCall: 'hard' | 'easy' | null = null;
  /** Your power, smoothed over about ten seconds (for your partner to read how hard you are going). */
  private youAvg = 0;
  /** For the tests and the HUD: how your partner took his last turn. */
  lastTurn: 'hard' | 'easy' | 'normal' | null = null;

  /** Madison: tell your partner how to ride his next turn. */
  callPartner(call: 'hard' | 'easy'): void { this.teamCall = call; }
  /** Elimination: where the next rider goes out (metres of race distance). */
  private elimLine = 0;
  /** Madison: who won the Golden Sprint (-1: not ridden yet). */
  goldenWinner = -1;
  /** Team elimination: teams out so far, first out first. */
  teamsOut: number[] = [];
  /** Team time trial: when you crossed the line into the flying laps, your lap 1 time and your time. */
  tttStart: number | null = null;
  tttSplit: number | null = null;
  tttTime: number | null = null;
  /** Team time trial: the speed your partner leads you up to (m/s). */
  private tttTop = 15;
  /** Derny race: the pacers, and the speed you have asked yours for (m/s). */
  dernies: Derny[] = [];
  dernyAsk = 50 / 3.6;
  constructor(track: Track, specs: RiderSpec[], config: RaceConfig) {
    this.track = track;
    this.config = config;
    this.lap = track.length;
    this.street = track.isStreet;
    this.rand = rng(config.seed ^ 0x5bd1e995);
    this.sprintCount = (config.type === 'points' || config.type === 'madison') && config.sprintEvery > 0 ? Math.max(1, Math.floor(config.laps / config.sprintEvery)) : 0;
    // Line up for the neutral lap: two files above the black line, starting one lap before the line.
    const shuffled = [...specs].sort(() => this.rand() - 0.5);
    if (config.type === 'ttt') {
      // You and your partner only; the other teams' times are worked out (see tttResults).
      const me = specs.find(sp => sp.id === 0) ?? specs[0];
      const mate = specs.find(sp => sp !== me && sp.kit.team === me.kit.team) ?? specs.find(sp => sp !== me)!;
      const lead = new Rider(mate, -this.lap * 1.6, 0.45);
      const you = new Rider(me, -this.lap * 1.6 - 2.0, 0.45);
      lead.v = you.v = 5;
      lead.partnerId = me.id; you.partnerId = mate.id;
      lead.mode = 'ride'; you.mode = 'ride';
      this.riders = [lead, you];
      // Led up to a little over the speed you can hold for the two laps.
      this.tttTop = this.tttLaps * this.lap / flyingTime(me, this.lap, this.tttLaps) * 1.02;
    } else if (config.type === 'derny') {
      // One rider per team, each behind a derny, in single file for a neutral lap. No more than
      // MAX_DERNIES pairs: you (rider 0) and the first of the others.
      const riding = shuffled.filter(sp => sp.id === 0).concat(shuffled.filter(sp => sp.id !== 0)).slice(0, MAX_DERNIES)
        .sort((a, b) => shuffled.indexOf(a) - shuffled.indexOf(b));
      this.riders = riding.map((spec, i) => {
        const r = new Rider(spec, -this.lap - 6 - i * 7, 0.6);
        this.dernies.push(new Derny(r, r.s + DERNY_TAIL + DERNY_GAP, 0.6, NEUTRAL_SPEED));
        return r;
      });
    } else if (config.type === 'madison') {
      // Pairs share a team kit. One of each pair lines up for the neutral lap; the other rolls round the top.
      const byTeam = new Map<string, RiderSpec[]>();
      for (const sp of shuffled) byTeam.set(sp.kit.team, [...(byTeam.get(sp.kit.team) ?? []), sp]);
      const riders: Rider[] = [];
      let line = 0, top = 0;
      for (const pair of byTeam.values()) {
        if (pair.length < 2) continue;
        const [a0, b0] = pair;
        // You start in the race; otherwise either partner may.
        const [a, b] = b0.isPlayer || (!a0.isPlayer && this.rand() < 0.5) ? [b0, a0] : [a0, b0];
        const ra = new Rider(a, -this.lap - 6 - line++ * 2.4, 0.45);
        const rb = new Rider(b, -this.lap * 0.55 - top * 9, REST_LATS[top % 2]);
        rb.role = 'resting'; rb.mode = 'rest'; rb.restPhase = 'roll'; rb.restLane = top % 2; top++;
        rb.v = 7.5;
        ra.partnerId = b.id; rb.partnerId = a.id;
        riders.push(ra, rb);
      }
      this.riders = riders;
    } else {
      this.riders = shuffled.map((spec, i) => {
        // A crit lines up four across, a little way back from the line, and rolls off together.
        const r = this.street
          ? new Rider(spec, -40 - Math.floor(i / 4) * 2.4, 1.0 + (i % 4) * 1.6)
          : new Rider(spec, -this.lap - 6 - i * 2.4, 0.45);
        r.launch = 0;
        return r;
      });
    }
    this.player = this.riders.find(r => r.spec.isPlayer) ?? null;
    const avgFtp = specs.reduce((a, x) => a + x.ftp, 0) / specs.length;
    const avgCda = specs.reduce((a, x) => a + x.cda, 0) / specs.length;
    this.vRef = Math.cbrt(avgFtp * DRIVETRAIN / (0.5 * RHO * avgCda));
    for (const r of this.riders) r.lanePref = this.pickLane();
    this.order = [...this.riders];
    for (const r of this.riders) r.lastU = track.wrap(r.s);
  }

  /** Race distance in metres of inner edge, after laps gained or lost. */
  rel(r: Rider): number { return r.s - r.laps * this.lap; }
  get distance(): number { return this.config.laps * this.lap; }
  get active(): Rider[] { return this.riders.filter(r => !r.out); }
  /** Riders in the race right now: everyone, except madison partners who are resting. */
  get racers(): Rider[] { return this.riders.filter(r => !r.out && r.role === 'racing'); }
  get madison(): boolean { return this.config.type === 'madison'; }
  /** A madison team elimination. */
  /** Elimination races: laps until the next rider (or team) is eliminated, counted for the leader (null: none to come). */
  elimIn(): number | null {
    if (!(this.config.type === 'elimination' || this.teamElim) || !this.started) return null;
    const left = this.racers.filter(r => r.finishedAt === null);
    if (left.length < 2) return null;
    const every = (this.teamElim ? this.config.elimEvery ?? 5 : Math.max(1, this.config.sprintEvery)) * this.lap;
    const line = this.elimLine || (this.config.elimStart ?? (this.teamElim ? 5 : 0)) * this.lap + every;
    const lead = Math.max(...left.map(r => this.rel(r)));
    return Math.max(1, Math.ceil((line - lead) / this.lap));
  }
  /** Where you are from the back of those still in (0: last), for the elimination's danger warning. */
  fromBack(r: Rider): number {
    return this.racers.filter(o => o !== r && o.finishedAt === null && this.rel(o) < this.rel(r)).length;
  }

  /** Flying laps against the clock: one (the six-day flying lap) or two. */
  get tttLaps(): number { return this.config.laps === 1 ? 1 : 2; }
  get teamElim(): boolean { return this.madison && (this.config.elimEvery ?? 0) > 0; }
  /** Points races and madisons score sprints and laps (a madison chase: laps only). */
  get scored(): boolean { return this.config.type === 'points' || this.config.type === 'madison'; }
  /** Intermediate sprints: none in a madison chase. */
  get hasSprints(): boolean { return this.sprintCount > 0; }
  partner(r: Rider): Rider | undefined { return r.partnerId < 0 ? undefined : this.byId(r.partnerId); }

  /** Laps to go for the race leader on the road (bunch distance). */
  lapsToGo(): number {
    const lead = Math.max(...this.racers.filter(r => r.finishedAt === null).map(r => this.rel(r)), 0);
    return Math.max(0, Math.ceil((this.distance - lead) / this.lap));
  }

  nextSprintIn(): number | null {
    if (!this.hasSprints) return null;
    const lead = Math.max(0, ...this.racers.map(r => this.rel(r)));
    const every = this.config.sprintEvery * this.lap;
    const next = (Math.floor(lead / every) + 1) * every;
    if (next > this.distance + 1) return null;
    return Math.ceil((next - lead) / this.lap);
  }

  private log(kind: RaceEvent['kind'], text: string, rider?: Rider): void {
    this.events.push({ t: this.t, kind, text, rider: rider?.spec.id });
  }

  // ------------------------------------------------------------------ main step

  step(dt: number): void {
    if (this.finished) return;
    if (this.config.type === 'ttt') { this.stepTtt(dt); return; }
    if (this.config.type === 'derny') { this.stepDerny(dt); return; }
    this.t += dt;
    this.neighbours();
    if (this.t - this.lastDecision >= 0.5) { this.lastDecision = this.t; this.decide(); }
    if (this.madison) { this.changes(dt); this.roadLine(); }
    if (this.player) this.youAvg += (Math.max(0, this.player.power) - this.youAvg) * Math.min(1, dt / 10);
    for (const r of this.riders) if (!r.out) this.control(r, dt);
    // Where everyone was before this step: the screen draws in between steps (see main.ts).
    for (const r of this.riders) { r.prevS = r.s; r.prevLat = r.lat; }
    for (const r of this.riders) if (!r.out) this.move(r, dt);
    this.separate();
    this.referee();
  }

  // ------------------------------------------------------------------ neighbours

  /** Sort by position on the track and find each rider's wheel. */
  private neighbours(): void {
    const tr = this.track;
    const act = this.riders.filter(r => !r.out);
    act.sort((a, b) => tr.wrap(a.s) - tr.wrap(b.s));
    this.order = act;
    const n = act.length;
    for (let i = 0; i < n; i++) {
      const r = act[i];
      r.gap = Infinity; r.wheelId = -1; r.draft = 0; r.aheadId = -1; r.aheadGap = Infinity; r.blockId = -1; r.blockGap = Infinity; r.blockChange = false;
      r.changeGap = Infinity;
      if (this.t - r.changeSeen > 1.5) r.changeTop = 0;
      // Your own change coming up: that one you ride into, not round.
      const own = this.madison && r.role === 'racing' ? this.partner(r) : undefined;
      const changingMyself = r.handWith >= 0 || (!!own && own.role === 'resting' && own.restPhase === 'drop' && Math.abs(this.gapTo(r, own)) < 25);
      const relR = this.rel(r);
      let bestDraft = 0, shelter = 0;
      for (let j = 1; j < Math.min(n, 12); j++) {
        const o = act[(i + j) % n];
        const d = tr.delta(r.s, o.s) * tr.scale(tr.wrap(r.s), (r.lat + o.lat) / 2);
        if (d <= 0 || d > 150) break;
        // A rider swinging off the front is not a wheel to follow, and nor is a rider you are lapping:
        // they are in the way, to be passed on the outside.
        const racingPair = r.role === 'racing' && o.role === 'racing';
        const lapped = this.started && racingPair && this.rel(o) < relR - 40;
        // Riders in the race follow riders in the race; resting madison riders follow each other round the top.
        const sameRole = r.role === 'racing' ? o.role === 'racing' : o.role === 'resting' && o.restPhase === 'roll';
        // In a madison, a rider in the middle of a change (or about to be) is no wheel to follow either.
        const inChange = this.madison && this.changing(o);
        const wheel = sameRole && o.mode !== 'swing' && o.finishedAt === null && !lapped && !(r.role === 'racing' && inChange);
        // Changes just ahead: note the highest rider in them, to go round the top.
        if (inChange && r.role === 'racing' && !changingMyself && o.spec.id !== r.partnerId && d < 15 && o.lat < 3.2 && !this.roomUnder(o, r)) {
          r.changeTop = this.t - r.changeSeen > 0.1 ? o.lat : Math.max(r.changeTop, o.lat);
          r.changeGap = Math.min(r.changeGap, d);
          r.changeSeen = this.t;
        }
        // In the way: a rider being lapped, or a madison rider out of the race (except your own partner coming in).
        // Your own partner coming in is only in the way when straight ahead in your line, not up to your right for the sling.
        // Resting riders up at the top are no concern; one coming in or just relieved, down in the race, is.
        const outOfRace = r.role === 'racing' && o.role !== 'racing';
        // Anyone far slower straight ahead is in the way too, whoever they are.
        const crawling = o.v < r.v - 3 && o.v < 10 && o.spec.id !== r.partnerId && (r.role === 'racing' || r.lat < 3.2) && !(this.madison && r.role === 'racing' && o.role !== 'racing');
        const obstacle = lapped || crawling || (outOfRace && (o.spec.id !== r.partnerId || Math.abs(o.lat - r.lat) < SIDE_GAP));
        // A change, or a rider just relieved, still down in the race: riders behind always go over it, to the right,
        // so it counts as in the way for riders in the line below it as well as in its own line.
        const change = outOfRace && o.spec.id !== r.partnerId && o.lat < 3.2;
        const dl = o.lat - r.lat;
        const inLine = change ? dl > -0.75 && dl < 1.3 : Math.abs(dl) < 0.75;
        if (obstacle && inLine && d - BIKE_LENGTH < r.blockGap) { r.blockId = o.spec.id; r.blockGap = d - BIKE_LENGTH; r.blockChange = change; }
        if (r.aheadId < 0 && wheel) { r.aheadId = o.spec.id; r.aheadGap = d - BIKE_LENGTH; }
        if (d > 30) continue;
        const side = Math.abs(o.lat - r.lat);
        if (wheel && side < 0.7 && d < r.gap) { r.gap = d - BIKE_LENGTH; r.wheelId = o.spec.id; }
        // Draft: strongest close behind and in line, fading with distance and offset.
        // About half the drag saved on a wheel, reaching a few metres back, so a bunch is much cheaper to
        // ride in than the wind (and a line more so: see below).
        // (0.36: the wake reaches further back and wider, as measured behind riders: full to about a
        // metre's gap, still a third at four metres, a little out to twelve.)
        if (side < 1.1 && d < 14 && !(this.madison && r.role === 'racing' && o.role !== 'racing')) {
          const along = Math.max(0, Math.min(1, (14 - d) / 11.2));
          const across = Math.max(0, 1 - (side / 1.1) ** 1.5);
          const here = 0.55 * along * along * across;
          bestDraft = Math.max(bestDraft, here);
          // The bunch around you: riders ahead in the lanes either side shelter you too.
          if (side >= 0.5 && side < 1.6 && d < 6) shelter += 0.05;
        }
      }
      r.draft = Math.min(0.72, bestDraft + (bestDraft > 0.2 ? Math.min(0.12, shelter) : 0));
    }
    // A long line saves more than a single wheel: each rider in it pushes the air along for the next.
    for (const r of act) {
      if (r.draft > 0.3) {
        const w = this.byId(r.wheelId);
        if (w && w.draft > 0.3) r.draft = Math.min(0.72, r.draft + 0.09);
      }
    }
  }

  byId(id: number): Rider | undefined { return this.riders.find(r => r.spec.id === id); }

  private aheadInLane(r: Rider, maxD = 30): { rider: Rider; d: number } | null {
    const tr = this.track;
    let best: { rider: Rider; d: number } | null = null;
    for (const o of this.order) {
      if (o === r) continue;
      const d = tr.delta(r.s, o.s);
      if (d <= 0 || d > maxD || Math.abs(o.lat - r.lat) > 0.7) continue;
      if (!best || d < best.d) best = { rider: o, d };
    }
    return best;
  }

  // ------------------------------------------------------------------ groups

  /** Groups on the road, front first, split where the gap is over 15 m. */
  groups(): Rider[][] {
    const act = this.racers.filter(r => r.finishedAt === null);
    act.sort((a, b) => this.rel(b) - this.rel(a));
    const out: Rider[][] = [];
    for (const r of act) {
      const g = out.at(-1);
      if (g && this.rel(g[g.length - 1]) - this.rel(r) < 15) g.push(r); else out.push([r]);
    }
    this.groupsCache = out;
    return out;
  }

  mainBunch(): Rider[] {
    const gs = this.groupsCache.length ? this.groupsCache : this.groups();
    let best: Rider[] = [];
    for (const g of gs) if (g.length > best.length) best = g;
    return best;
  }

  // ------------------------------------------------------------------ AI decisions (twice a second)

  private decide(): void {
    const groups = this.groups();
    const bunch = this.mainBunch();
    const bunchFront = bunch.length ? this.rel(bunch[0]) : 0;
    // How far the leading group is ahead of the bunch, when the bunch is not in front.
    const lead = groups[0];
    const breakAhead = lead && lead !== bunch ? this.rel(lead[lead.length - 1]) - bunchFront : 0;
    const lapsToGo = this.lapsToGo();
    const nextSprintLine = this.nextSprintLine();
    const rand = this.rand;
    this.formation(bunch, lapsToGo, nextSprintLine);
    if (this.madison) this.restGroups(groups, bunch);
    for (const r of this.riders) {
      // Riders drift between lines now and then, so the bunch keeps moving.
      if (rand() < 0.008) r.lanePref = this.pickLane();
      r.lane = Math.min(r.lanePref, this.lanes - 1);
    }

    for (const r of this.riders) {
      if (r.out || r.spec.isPlayer) continue;
      const rt = r.spec.ratings;
      if (r.finishedAt !== null) { r.mode = 'done'; continue; }
      if (r.role === 'resting') { if (r.mode !== 'done') r.mode = 'rest'; continue; }
      if (!this.started) { r.mode = 'neutral'; continue; }
      const rel = this.rel(r);
      const inBunch = bunch.includes(r);
      r.inBunch = inBunch;
      const posInBunch = inBunch ? bunch.indexOf(r) : -1;
      const group = groups.find(x => x.includes(r)) ?? [r];
      const posInGroup = group.indexOf(r);
      const toFinish = this.distance - rel;
      const toSprint = nextSprintLine === null ? Infinity : nextSprintLine - rel;

      // Finish: everyone goes for the line in the last lap or so. Riders further back must go earlier.
      if (toFinish < r.launch + Math.max(0, posInBunch) * 6 && r.mode !== 'sprint') { r.mode = 'sprint'; r.sprintFor = -2; continue; }
      // In the last lap, answer a sprint that starts just ahead or comes past.
      // A sprinter waits on the wheel until close to their own distance.
      if (toFinish < Math.min(this.lap, r.launch * 1.4 + 40) && r.mode !== 'sprint' && r.reserve > 0.15) {
        const near = this.order.some(o => o !== r && o.sprinting && Math.abs(this.track.delta(r.s, o.s)) < 12);
        if (near && rand() < 0.35 + rt.craft / 200) { r.mode = 'sprint'; r.sprintFor = -2; continue; }
      }
      if (r.mode === 'sprint') {
        if (r.sprintFor >= 0 && toSprint > this.lap * 0.5) { r.mode = 'recover'; r.modeUntil = this.t + 8; }
        continue;
      }
      // Intermediate sprints in a points race.
      if (this.hasSprints && toSprint < r.launch * 0.85 && toSprint > 0 && toFinish > this.lap) {
        const keen = (rt.sprint + rt.craft) / 200 + (r.spec.type === 'sprinter' ? 0.25 : 0);
        if (posInBunch >= 0 && posInBunch < 7 && r.reserve > 0.45 && rand() < keen) {
          r.mode = 'sprint'; r.sprintFor = Math.round(nextSprintLine! / (this.config.sprintEvery * this.lap));
          continue;
        }
      }

      if (r.mode === 'attack' && this.t <= r.modeUntil) continue;
      if (r.mode !== 'swing') r.swingSince = -1;
      else if (r.swingSince < 0) r.swingSince = this.t;
      if (r.mode === 'swing') {
        // Done once the line has come past: drop in at the back.
        const chasers = bunch.filter(o => o.mode === 'chase').length;
        const passed = r.swingBack === 'chase' ? posInBunch > chasers : posInGroup >= group.length - (group.length > 4 ? 2 : 1);
        // Madison: done as soon as nobody is left behind to let past (no drifting back alone to wait).
        // (And never for long: a few seconds' swing, then back in.)
        const clear = this.madison && (!this.someoneBehind(r, 12) || this.t - r.swingSince > 8);
        if (this.t > r.modeUntil || passed || group.length < 2 || clear) {
          // Through and off: a chaser or a breakaway rider drops in at the back and keeps working.
          if (r.swingBack === 'chase' && this.t < r.chaseUntil) { r.mode = 'chase'; r.modeUntil = r.chaseUntil; }
          else if (r.swingBack === 'break' && this.t < r.chaseUntil) { r.mode = 'break'; r.modeUntil = r.chaseUntil; }
          else r.mode = 'ride';
          r.swingBack = null;
        } else continue;
      }
      if (r.mode === 'attack' && this.t > r.modeUntil) { r.mode = 'break'; r.modeUntil = this.t + 120 + rand() * 300 * (rt.endurance / 60); }
      if (r.mode === 'break') {
        // Still in the bunch after the jump means it did not stick.
        const caught = inBunch && bunch.length > 3;
        if (caught || r.reserve < 0.1 || this.t > r.modeUntil) { r.mode = 'ride'; r.frontSince = -1; continue; }
        // A break of two or more shares the work: short turns, then swing off.
        if (this.takeTurn(r, group, posInGroup, 35 + rand() * 30)) { r.swingBack = 'break'; r.chaseUntil = r.modeUntil; r.modeUntil = this.t + 15; r.mode = 'swing'; }
        continue;
      }
      if (r.mode === 'chase') {
        if (this.t > r.modeUntil || r.reserve < 0.25 || breakAhead < 8) { r.mode = 'ride'; r.frontSince = -1; continue; }
        // Short turns when several are chasing: pull through, then swing off.
        const leadingChase = posInBunch === 0 && r.gap > 20 && bunch.filter(o => o.mode === 'chase').length > 1;
        if (!leadingChase) r.frontSince = -1;
        else if (r.frontSince < 0) r.frontSince = r.s;
        else if (r.s - r.frontSince > 45 && !this.holdFront(r)) { r.mode = 'swing'; r.swingBack = 'chase'; r.modeUntil = this.t + 12; r.frontSince = -1; }
        continue;
      }
      if (r.mode === 'moveUp') {
        // Sprinters want a wheel near the front, not the front itself.
        const wanted = r.spec.type === 'sprinter' || rt.craft > 70 ? 3 : 0;
        if (this.t > r.modeUntil || r.reserve < 0.35 || (posInBunch >= 0 && posInBunch <= wanted)) r.mode = 'ride';
        continue;
      }
      if (r.mode === 'recover') { if (this.t > r.modeUntil) r.mode = 'ride'; else continue; }
      r.mode = 'ride';

      // Turns on the front. In the bunch: hit the front going into a bend, lead for half a lap, then swing
      // up the banking at the next bend (strong engines sometimes stay on for a full lap).
      // In a dropped group chasing back on: short, hard turns, and swing off wherever they end.
      const mainBunch = group === bunch && bunch.length > 3;
      // A rider who has been lapped doesn't lead the bunch: they swing straight off and sit in.
      const lappedRider = r.laps < 0 && mainBunch;
      const turn = lappedRider ? 0 : mainBunch ? this.lap * (rand() < rt.endurance / 400 ? 0.85 : 0.35) : 30 + rand() * 30;
      if (this.takeTurn(r, group, posInGroup, turn, lappedRider || !mainBunch || (this.atBendEntry(r) && lapsToGo > 2))) {
        r.mode = 'swing'; r.swingBack = null; r.modeUntil = this.t + 30; r.frontSince = -1; continue;
      }

      // Late in the race, good riders move up towards the front.
      const late = lapsToGo <= 3;
      if (inBunch && posInBunch > (late ? 3 : 8) && rand() < (late ? 0.06 : 0.0025) * (0.4 + rt.craft / 100) * (late && r.spec.type === 'sprinter' ? 2 : 1) && r.reserve > 0.5) {
        r.mode = 'moveUp'; r.modeUntil = this.t + 25; continue;
      }
      const sinceGun = this.t - (this.events.find(e => e.kind === 'gun')?.t ?? this.t);
      const racing = sinceGun > 25 && toFinish > this.lap * 0.8;
      // How well this rider finishes a sprint, 0..1. Riders who can't would rather not arrive with the bunch.
      const sprintSkill = (rt.sprint + rt.explosive) / 200;
      const breakUp = !!lead && lead !== bunch;

      if (breakUp && inBunch && racing) {
        // Riders with endurance go across to the group on their own.
        const pBridge = 0.008 * (rt.endurance / 60) * (0.5 + rt.aggression / 100) * (sprintSkill < 0.55 ? 1.5 : 0.5);
        if (rt.endurance >= 55 && posInBunch < 10 && r.reserve > 0.6 && breakAhead > 15 && breakAhead < 220 && rand() < pBridge) {
          this.startAttack(r, 1.3 + 0.2 * rand(), 15 + rand() * 15, `${r.spec.name} attacks to get across to the break`);
          continue;
        }
        // A madison break is a lap in the making: the front of the line rides hard after it, whoever they are.
        if (this.madison && posInBunch >= 0 && posInBunch < 4 && r.reserve > 0.3 && breakAhead > 8 && rand() < 0.12 * (0.5 + rt.aggression / 100)) {
          if (!this.riders.some(o => o.mode === 'chase' || o.swingBack === 'chase')) this.log('chase', `${r.spec.name} leads the chase`, r);
          r.mode = 'chase'; r.chaseUntil = r.modeUntil = this.t + 30 + rand() * 30; continue;
        }
        // Sprinters want the race back together: they ride through and off at the front of the bunch.
        if (sprintSkill > 0.6 && posInBunch < 8 && r.reserve > 0.4 && breakAhead > 10 && rand() < 0.04 * (0.5 + rt.craft / 100)) {
          if (!this.riders.some(o => o.mode === 'chase' || o.swingBack === 'chase')) this.log('chase', `${r.spec.name} leads the chase`, r);
          r.mode = 'chase'; r.chaseUntil = r.modeUntil = this.t + 40 + rand() * 40; continue;
        }
      }

      // Attacks off the front. Attackers and engines go most, and riders who can't sprint go a lot.
      const typeBoost = r.spec.type === 'attacker' ? 2.2 : r.spec.type === 'engine' ? 1.6 : r.spec.type === 'madison' ? 1.1 : r.spec.type === 'sprinter' ? 0.2 : 1;
      const cantSprint = 1 + 2 * Math.max(0, 0.6 - sprintSkill) / 0.6;
      const pAttack = 0.0075 * (rt.aggression / 100) * typeBoost * cantSprint * (lapsToGo <= 3 ? 2 : 1) * (breakUp ? 0.6 : 1) * (this.madison ? 1.6 : 1);
      if (racing && inBunch && posInBunch < 10 && r.reserve > 0.65 && this.t >= r.easyUntil && rand() < pAttack) {
        this.startAttack(r, 1.35 + 0.25 * rand(), 10 + rand() * 15, `${r.spec.name} attacks`);
        continue;
      }
      // Anyone near the front may decide a break has gone far enough.
      // A big group up the road is a threat to everyone; a lone attacker can be left a while.
      const threat = lead && lead !== bunch ? (lead.length >= 3 ? 3 : 1) : 1;
      const pChase = (0.002 + Math.min(1, breakAhead / 150) * 0.015 + (lapsToGo <= 4 ? 0.03 : 0)) * (0.5 + rt.craft / 100) * threat;
      if (inBunch && posInBunch < 6 && breakAhead > 25 && r.reserve > 0.5 && rand() < pChase) {
        r.mode = 'chase'; r.chaseUntil = r.modeUntil = this.t + 30 + rand() * 40; continue;
      }
    }
  }

  /**
   * Tracks a rider's time on the front of their group. Returns true once they have done their turn.
   * The turn length is fixed when they hit the front, so it doesn't change mid-turn.
   */
  private takeTurn(r: Rider, group: Rider[], pos: number, length: number, canSwing = true): boolean {
    const leading = pos === 0 && group.length >= 2 && r.gap > 20;
    if (!leading) { r.frontSince = -1; return false; }
    if (r.frontSince < 0) { r.frontSince = r.s; r.turnLength = this.t < r.easyUntil ? 0 : length; return false; }
    // Turn done; in the bunch, wait for the next bend before swinging.
    if (r.s - r.frontSince <= r.turnLength || !canSwing || this.holdFront(r)) return false;
    // Madison: swing off only with someone on your wheel to take over.
    if (this.madison && !this.someoneBehind(r, 6)) return false;
    r.frontSince = -1;
    return true;
  }

  /**
   * Madison: stay on the front rather than swing up across changes coming in. Your own change close:
   * make it from the front (your partner, fresh, does the next turn and swings off after). Others
   * dropping in around you: wait for a gap in them. Not forever: after a lap more, swing anyway.
   */
  private holdFront(r: Rider): boolean {
    if (!this.madison || r.role !== 'racing') return false;
    if (r.s - r.frontSince > r.turnLength + this.lap) return false;
    const p = this.partner(r);
    if (p && p.role === 'resting' && !p.out) {
      const d = this.gapTo(r, p);
      if (p.restPhase === 'drop' || (d > -5 && d < 70 && this.wantsChange(r))) return true;
    }
    for (const o of this.riders) {
      if (o === p || o.out || o.role !== 'resting' || o.restPhase !== 'drop' || o.lat > 3.8) continue;
      const g = this.gapTo(r, o);
      if (g > -25 && g < 45) return true;
    }
    return false;
  }

  private startAttack(r: Rider, effort: number, seconds: number, text: string): void {
    // Team elimination: nobody attacks. The bunch rides together and the race is about not being the
    // last team over the line on the elimination laps (see control: the fight at the back).
    if (this.teamElim) return;
    r.mode = 'attack';
    r.modeTarget = r.cp * effort;
    r.modeUntil = this.t + seconds;
    this.log('attack', text, r);
  }

  private pickLane(): number {
    const x = this.rand();
    return x < 0.45 ? 0 : x < 0.8 ? 1 : 2;
  }

  /**
   * Bunch formation: two or three wide at moderate pace, wider when a sprint is coming and everyone
   * wants position; single file only when the pace is very high and no sprint is near.
   */
  private formation(bunch: Rider[], lapsToGo: number, nextSprintLine: number | null): void {
    if (!this.started || bunch.length < 4) { this.lanes = 1; return; }
    const front = bunch.slice(0, 3);
    const ratio = front.reduce((a, r) => a + r.v, 0) / front.length / this.vRef;
    const leadRel = this.rel(bunch[0]);
    const sprintSoon = lapsToGo <= 3 || (nextSprintLine !== null && nextSprintLine - leadRel < this.lap * 2.2);
    const single = sprintSoon ? 1.07 : 0.95;
    const two = sprintSoon ? 0.97 : 0.87;
    // Change shape only once the pace is clearly past a threshold, so the bunch doesn't flicker.
    const m = this.lanes === 1 ? -0.015 : 0.015;
    const m2 = this.lanes === 3 ? 0.015 : -0.015;
    this.lanes = ratio > single + m ? 1 : ratio > two + m2 ? 2 : 3;
    // A madison bunch is a line on the black line, fast, leaving the track above for the changes.
    if (this.madison) this.lanes = 1;
  }

  /** In the first few metres of a bend, where riders swing up off the front. */
  private atBendEntry(r: Rider): boolean {
    const u = this.track.wrap(r.s);
    return this.track.bendEntryU.some(e => { const d = this.track.delta(e, u); return d >= -2 && d < 14; });
  }

  private nextSprintLine(): number | null {
    if (!this.hasSprints) return null;
    const every = this.config.sprintEvery * this.lap;
    const lead = Math.max(0, ...this.racers.map(r => this.rel(r)));
    const next = (Math.floor(lead / every) + 1) * every;
    return next > this.distance + 1 ? null : next;
  }

  // ------------------------------------------------------------------ madison

  /** Metres that b is ahead of a along the track (negative when behind). */
  gapTo(a: Rider, b: Rider): number {
    const tr = this.track;
    return tr.delta(a.s, b.s) * tr.scale(tr.wrap(a.s), (a.lat + b.lat) / 2);
  }

  /** Whether a rider in the race is ready to hand over: done a lap or so, not sprinting or attacking, not near the end. */
  wantsChange(p: Rider): boolean {
    if (p.role !== 'racing' || p.finishedAt !== null || p.out || !this.started) return false;
    if (p.spec.isPlayer ? this.input.sprint : p.mode === 'sprint' || p.mode === 'attack') return false;
    if (p.s - p.racingSince < this.lap * 0.8) return false;
    // Not while up the banking going round someone else's change: the change is made low, in the line.
    if (!p.spec.isPlayer && (p.lat > 2.0 || this.t - p.changeSeen < 1.0)) return false;
    return this.distance - this.rel(p) > this.lap * 1.2;
  }

  /**
   * Resting riders whose partners are in the same break roll round together near the top,
   * so the whole break can change at the same time.
   */
  private restGroups(groups: Rider[][], bunch: Rider[]): void {
    // Riders already dropping in keep their group, so the change still counts as the break changing together.
    for (const r of this.riders) if (r.role === 'resting' && r.restPhase !== 'drop') { r.restGroup = -1; r.restRank = 0; }
    for (const g of groups) {
      if (g === bunch || g.length < 2) continue;
      const resters = g.map(x => this.partner(x)).filter((x): x is Rider => !!x && x.role === 'resting' && x.restPhase !== 'drop' && x.mode !== 'done');
      if (resters.length < 2) continue;
      // The anchor is the middle one, counting round from the break, so the others meet him from both
      // sides (those behind ride up a little quicker, those ahead roll easier) in the least time.
      const tr = this.track, front = g[0];
      const ahead = (x: Rider) => ((tr.wrap(x.s) - tr.wrap(front.s)) % this.lap + this.lap) % this.lap;
      const byPos = [...resters].sort((a, b) => ahead(a) - ahead(b));
      const anchor = byPos[byPos.length >> 1];
      const others = resters.filter(o => o !== anchor).sort((a, b) => Math.abs(this.gapTo(a, anchor)) - Math.abs(this.gapTo(b, anchor)));
      anchor.restGroup = anchor.spec.id; anchor.restRank = 0;
      others.forEach((o, i) => { o.restGroup = anchor.spec.id; o.restRank = i + 1; o.restLane = anchor.restLane; });
    }
  }

  /** Madison changes, every step: resting riders drop in when their partner comes round, and take the hand sling. */
  private changes(dt: number): void {
    if (!this.started) return;
    // Let go once the arms have followed through the throw, or if the change was called off.
    for (const r of this.riders) {
      if (r.handWith < 0) continue;
      const o = this.byId(r.handWith);
      if ((r.handThrown >= 0 && this.t - r.handThrown > SLING_FOLLOW) || !o || o.handWith !== r.spec.id ||
          (r.handThrown < 0 && r.role === 'resting' && r.restPhase !== 'drop')) { r.handWith = -1; r.handThrown = -1; }
    }
    for (const r of this.riders) {
      if (r.out || r.role !== 'resting' || r.mode === 'done') continue;
      const p = this.partner(r);
      if (!p) continue;
      const d = this.gapTo(p, r);                       // how far ahead of the partner this rider is
      if (r.spec.isPlayer && r.restPhase === 'out') {
        // You just threw your partner in: you ride where you like, and you are resting again once you
        // are up the track or after a while.
        if (r.lat > REST_LATS[0] - 0.7 || this.t - r.outSince > 30) r.restPhase = 'roll';
        else if (this.t - r.outSince > 6 && this.playerDropping(r, p, d)) { r.restPhase = 'drop'; r.manual = true; }
      }
      if (r.restPhase === 'roll') {
        // You: steer down and you ride the change yourself, choosing your own moment and line.
        if (r.spec.isPlayer) {
          if (this.playerDropping(r, p, d)) { r.restPhase = 'drop'; r.manual = true; }
        // The partner is coming up from behind, quicker: drop down and get going when they are about
        // 15 m back, as real Madison riders do.
        // Coming in to you (the player), a little earlier, so there's time to get round any traffic.
        } else if (d > 4 && d <= (p === this.player ? DROP_AT + 5 : DROP_AT) && p.v > r.v + 1 && this.t - r.outSince > 3 && this.wantsChange(p)) { r.restPhase = 'drop'; r.minD = undefined; }
      } else if (r.restPhase === 'drop') {
        if (r.manual) {
          // Riding it yourself: back up at the top, and the computer rolls you round again.
          if (r.handWith < 0 && !this.playerDropping(r, p, d)) { r.restPhase = 'roll'; r.manual = false; continue; }
        } else {
        // Called off only while still up the track; once down by the partner, the change goes ahead (even into a sprint).
        // Coming in to you (the player): keep trying whatever you are doing; only give up if you are
        // well past, or finished.
        const why = p === this.player
          ? (d < -8 ? 'passed' : p.finishedAt !== null ? 'fin' : '')
          : d < -3.5 ? 'passed' : d > 110 ? 'far' : p.finishedAt !== null ? 'fin' : p.v < 8 ? 'slow' : (!this.wantsChange(p) && r.lat > p.lat + 1.8) ? 'busy:' + p.mode : '';
        if (why === 'passed' && this.passLog.length < 300) this.passLog.push({ side: r.lat - p.lat, dv: r.bestDv ?? 99, rlat: r.lat, plat: p.lat, minD: r.minD ?? 99, bestSide: r.bestSide ?? 99 });
        if (why === 'slow' && this.bigLog.length < 400) this.bigLog.push(`slow t${this.t.toFixed(0)} p ${p.mode} v${p.v.toFixed(1)} lat${p.lat.toFixed(2)} blk${p.blockId}/${p.blockGap.toFixed(1)} gap${p.gap.toFixed(1)} r v${r.v.toFixed(1)} lat${r.lat.toFixed(2)} d${d.toFixed(1)}`);
        if (why) { this.aborts[why] = (this.aborts[why] ?? 0) + 1; r.restPhase = 'out'; r.outSince = this.t; continue; }
        }
        const side = r.lat - p.lat;
        if (Math.abs(d) < (r.minD ?? 99)) { r.minD = Math.abs(d); r.bestSide = side; r.bestDv = p.v - r.v; }
        // Hands are taken as the partner comes alongside, within arm's reach. Riding it yourself, a
        // little more room either way: your partner reaches for you.
        const placed = r.manual || p === this.player
          // You in the change: your partner reaches out for you, arm outstretched, up to about 1.6 m across.
          ? d > -1.4 && d < 1.4 && side > 0.2 && side < 1.6 && Math.abs(r.v - p.v) < 6.5
          : d > -2.5 && d < 1.0 && side > 0.25 && side < 1.5 && Math.abs(r.v - p.v) < 6.5;
        if (r.handWith !== p.spec.id) {
          // In place: take hands. The hold runs for a moment before the throw.
          if (placed) { r.handWith = p.spec.id; p.handWith = r.spec.id; r.handSince = p.handSince = this.t; r.handThrown = p.handThrown = -1; }
        } else if (d < -2 || d > 2.8 || side < 0.1 || side > ((r.manual || p === this.player) ? 1.9 : 1.5)) {
          // Lost each other: let go and try again.
          r.handWith = p.handWith = -1;
        } else if (this.t - r.handSince >= HOLD_TIME || (d <= HOLD_END && this.t - r.handSince > 0.4)) this.sling(p, r);   // the throw comes as the arms come straight
        else {
          // Hand in hand, the rider in the race hauls the incoming one up to speed through the arms,
          // quickly, and pays a little for it.
          const dv = p.v - r.v;
          if (dv > 0) { const k = Math.min(dv, dv * PULL * dt); r.v += k * 0.8; p.v -= k * 0.2; }
        }
      }
    }
    // A break changes together: when one resting rider of a group drops in, the others go too.
    for (const r of this.riders) {
      if (r.role !== 'resting' || r.restPhase !== 'drop' || r.restGroup < 0) continue;
      for (const o of this.riders) {
        if (o === r || o.spec.isPlayer || o.role !== 'resting' || o.restGroup !== r.restGroup || o.restPhase !== 'roll') continue;
        const p = this.partner(o);
        const d = p ? this.gapTo(p, o) : -1;
        if (p && d > 4 && d < 100 && this.wantsChange(p)) o.restPhase = 'drop';
      }
    }
  }

  /** You, resting: coming down for a change? Either the drop-in key, or riding below the resting
   *  lines with your partner coming up behind and ready for you. */
  private playerDropping(r: Rider, p: Rider, d: number): boolean {
    if (this.input.dropIn) return true;
    // An attempt starts with your partner behind you, and carries on even if he gets a little past.
    const from = r.restPhase === 'drop' ? -15 : -3;
    return r.lat < REST_LATS[0] - 0.8 && d > from && d < 60 && p.role === 'racing' && p.finishedAt === null;
  }

  /** Drag area: a resting madison rider sits up on the tops (about 1.7 times the racing tuck), so they
   *  roll round slowly at little power; coming down for the change they get back down on the drops. */
  cda(r: Rider): number {
    const sittingUp = r.role === 'resting' && r.restPhase !== 'drop' && r.handWith < 0;
    return r.spec.cda * (sittingUp ? 1.7 : 1);
  }

  /** The hand sling: the rider in the race throws the incoming partner forward and drops out of the race. */
  private sling(p: Rider, r: Rider): void {
    const tr = this.track;
    // Momentum passes forwards through the arms: the incoming rider is thrown clear.
    const vIn = p.v;
    r.v = Math.max(r.v, p.v) + 1.6;
    // You, throwing: the throw takes more of your speed than an AI rider's (they ease off on their own).
    p.v = Math.max(6.5, p.v - (p === this.player ? 3.2 : 2.4));
    r.handThrown = p.handThrown = this.t;
    r.slungAt = this.t;
    r.manual = false;
    // The incoming rider takes over the team's place in the race.
    r.s = p.s + tr.delta(p.s, r.s);
    r.laps = p.laps;
    r.points = p.points;
    r.role = 'racing';
    r.racingSince = r.s;
    r.changes++;
    r.mode = p.mode === 'break' || p.mode === 'chase' ? p.mode : 'ride';
    r.modeUntil = p.modeUntil; r.chaseUntil = p.chaseUntil;
    r.swingBack = null; r.inBunch = p.inBunch;
    // A change made on the front: the fresh rider does a short turn and swings off, not the tired one.
    if (p.frontSince >= 0) { r.frontSince = r.s; r.turnLength = 25 + this.rand() * 20; } else r.frontSince = -1;
    r.lanePref = p.lanePref; r.lane = p.lane; r.sprintFor = -1;
    if (r.restGroup >= 0) this.syncLog.push([this.t, r.restGroup]);
    r.restGroup = -1;
    // The relieved rider eases off on their line; riders behind go over the top of the change.
    p.role = 'resting'; p.restPhase = 'out'; p.mode = 'rest'; p.outSince = this.t;
    p.restLane = 0;
    p.latV = 0;
    p.frontSince = -1; p.swingBack = null; p.sprinting = false;
    if (p === this.player && r.spec.id !== 0) this.partnerTurn(p, r, vIn);
    if (p.spec.id === 0 || r.spec.id === 0) this.log('change', r.spec.id === 0 ? 'Change: you are in the race' : `Change: ${r.spec.name} takes over`, r);
    else this.events.push({ t: this.t, kind: 'change', rider: r.spec.id, text: '' });
  }

  /**
   * A change up high (near or above the blue line, counting the partner in the race if he is part of
   * it) with nobody else changing below it: the race stays low, below the red line, and goes under.
   * A low change, or a high one stacked over other changes with no room below, is gone round the top.
   */
  roomUnder(o: Rider, r?: Rider): boolean {
    const p = this.partner(o);
    // The partner counts once the two are together (holding hands or within a few metres).
    const inIt = (x: Rider | undefined) => !!x && !x.out && (x === o || (x === p && this.changing(x) && (o.handWith >= 0 || Math.abs(this.gapTo(o, x)) < 4)));
    const low = Math.min(o.lat, inIt(p) ? p!.lat : Infinity);
    // A change made above the line: riders in the line on the black or red line, well below it, carry
    // on underneath (they are not in the change's gap); anyone level with it goes over.
    // Only a change high on the banking (both riders up at the blue line) leaves room below: the race
    // goes under it on the black line. Anything lower is gone round over the top.
    if (low < 2.2) return false;
    if (r && r.role === 'racing' && r.lat > 1.0) return false;
    const tr = this.track;
    for (const x of this.riders) {
      if (inIt(x) || x.out || x.lat >= 2.2 || !this.changing(x)) continue;
      if (Math.abs(tr.delta(o.s, x.s)) < 8) return false;
    }
    return true;
  }

  /**
   * Madison: you have just thrown your partner in. He rides his turn as you asked (right brake: hard;
   * left: easy), or, if you said nothing, as you came in: arriving fast (well quicker than the race
   * around you) or having ridden hard (above about 135% of threshold lately), he keeps it going hard.
   */
  private partnerTurn(you: Rider, r: Rider, vIn: number): void {
    const racing = this.riders.filter(o => o.role === 'racing' && !o.out && o !== r && o !== you).map(o => o.v).sort((a, b) => a - b);
    const ref = racing.length ? racing[Math.floor(racing.length / 2)] : you.v;
    const fast = vIn > ref + 1.5 || this.youAvg > you.spec.ftp * 1.35;
    const call = this.teamCall ?? (fast ? 'hard' : null);
    if (call === 'hard') {
      this.lastTurn = 'hard';
      r.easyUntil = -1;
      this.startAttack(r, 1.5, 25, `${r.spec.name} goes hard for his turn`);
    } else if (call === 'easy') {
      this.lastTurn = 'easy';
      r.mode = 'ride'; r.easyUntil = this.t + 45; r.frontSince = -1;
    } else this.lastTurn = 'normal';
  }

  /**
   * Madison: are you in the gap of someone else's change, alongside their rider in the race (within a
   * few metres) and below the team-mate coming down to him? Returns the one coming down.
   */
  inChangeSlot(r: Rider): Rider | null {
    for (const o of this.riders) {
      if (o === r || o.out || o.role !== 'resting' || o.restPhase !== 'drop' || o.handWith >= 0 || o.lat > 3.6) continue;
      const p = this.partner(o);
      if (!p || p === r || o.spec.id === r.partnerId) continue;
      const dp = this.gapTo(p, o);                      // the one coming down, ahead of his partner by
      if (dp < -2 || dp > 25) continue;
      const gp = this.gapTo(p, r);                      // you, ahead of his partner by
      if (gp < -8 || gp > 3) continue;                  // coming up on his partner from behind, or level with him
      // Between the partner's line and where the one coming down will be (just up to his right).
      const top = Math.max(o.lat, p.lat + 1.3) + 0.4;
      if (r.lat > p.lat + 0.25 && r.lat < top) return o;
    }
    return null;
  }

  /** A rider taking part in a madison change: holding hands, dropping in close to the partner, the
   * rider in the race whose partner is dropping in close by, or just relieved and still down in the race. */
  changing(o: Rider): boolean {
    if (o.out || o.finishedAt !== null) return false;
    if (o.handWith >= 0) return true;
    const p = this.partner(o);
    if (o.role === 'resting') {
      // Just relieved: part of the change for a moment; after that he's climbing out of the race.
      if (o.restPhase === 'out') return o.lat < 3.2 && this.t - o.outSince < 0.4;
      if (o.restPhase !== 'drop' || !p || o.lat > 3.9) return false;
      const d = this.gapTo(p, o);
      return Math.abs(d) < 12;
    }
    return !!p && p.role === 'resting' && p.restPhase === 'drop' && p.lat < 3.6 && Math.abs(this.gapTo(o, p)) < 12;
  }

  /** For a resting rider: how far behind the partner is, and whether the partner is ready to hand over. */
  restInfo(r: Rider): { behind: number; closing: number; ready: boolean; phase: RestPhase; /** riding it yourself */ armed: boolean } | null {
    if (!this.madison || r.role !== 'resting') return null;
    const p = this.partner(r);
    if (!p) return null;
    return { behind: this.gapTo(p, r), closing: p.v - r.v, ready: this.wantsChange(p), phase: r.restPhase, armed: r.manual };
  }

  /** For the rider in the race: where to ride to for the change, once the partner is dropping in. */
  changeGuide(r: Rider): ChangeGuide | null {
    if (!this.madison || r.role !== 'racing') return null;
    const p = this.partner(r);
    if (!p || p.role !== 'resting' || p.restPhase !== 'drop') return null;
    const tr = this.track;
    const d = this.gapTo(r, p);
    const lat = Math.max(0.3, p.lat - CHANGE_SIDE);
    const u = tr.wrap(p.s - CHANGE_AHEAD / tr.scale(tr.wrap(p.s), lat));
    const side = p.lat - r.lat;
    return { u, lat, distance: d - CHANGE_AHEAD, partner: p, ready: d > -0.2 && d < 1.4 && side > 0.3 && side < 1.25 };
  }

  /** A resting madison rider: easy round the top, then down into the race when the partner comes by. */
  private restControl(r: Rider, dt: number): void {
    const p = this.partner(r);
    const avail = r.available();
    let want: number;
    let lat = REST_LATS[r.restLane];
    let latMax = 0.6;
    r.sprinting = false;
    if (r.mode === 'done' || !p || !this.started) {
      want = this.started ? r.cp * 0.35 : this.needed(r, r.v, (7.5 - r.v) * 0.5);
    } else if (r.restPhase === 'drop') {
      // Arrive just ahead of the partner at the same speed, coming down from above.
      // Always a little slower than the partner until they are alongside, so they come up steadily.
      const d = this.gapTo(p, r);
      // Close the last few metres only once up to the partner's right; until then hold their speed.
      const placed = r.lat - p.lat > 0.45;
      // Dropping from 15 m: dive down and wind it up, so as the partner arrives you are only about
      // 4 km/h slower (the speed difference falls as the gap closes).
      // Coming in slow (about 10 km/h under the partner): the sling does the accelerating.
      // Coming in to you: slower still, so you catch him quickly and the change is done in a moment
      // (you have the speed; the sling gives it to him).
      const you = p.spec.isPlayer;
      let closing = d > CHANGE_AHEAD ? Math.min(you ? 6 : 4, (you ? SLOW_IN_YOU : SLOW_IN) + (you ? 0.25 : 0.15) * (d - CHANGE_AHEAD)) : 0.3 * (d - CHANGE_AHEAD);
      if (d < 6 && !placed) closing = Math.min(closing, 0);
      // In place up to the right: ease off so the partner comes past a little quicker (about 4 km/h),
      // takes the hand going by, and is ahead by the throw.
      if (placed && d < 4) closing = you ? SLOW_IN_YOU : SLOW_IN;
      let a = Math.max(-2.5, Math.min(2.5, 0.9 * (p.v - closing - r.v) + 0.8 * p.accel));
      // Someone alongside just below, in the way of the dive: push on past them (or, if they are
      // already mostly ahead, drop back behind them), then dive.
      if (r.handWith < 0) {
        const tr = this.track;
        for (const o of this.riders) {
          if (o === r || o === p || o.out) continue;
          const dl = r.lat - o.lat, g = tr.delta(r.s, o.s) * tr.scale(tr.wrap(r.s), r.lat);
          if (dl <= 0 || dl > 1.1 || Math.abs(g) > BIKE_LENGTH + 0.3) continue;
          a = g > 1.3 ? Math.min(a, -1.5) : Math.max(a, 2.0);
        }
      }
      want = Math.min(avail, this.needed(r, r.v, a));
      lat = p.lat + CHANGE_SIDE;
      latMax = 2.4;
      // Nobody slower in the way on that line (another resting rider rolling round, a rider just
      // relieved): take a line clear of them, below them if that's still on the partner's right.
      if (r.handWith < 0) {
        const tr = this.track;
        for (const o of this.riders) {
          if (o === r || o === p || o.out) continue;
          const g = tr.delta(r.s, o.s) * tr.scale(tr.wrap(r.s), r.lat);
          if (g < -0.5 || g > 8 || o.v > r.v + 1 || Math.abs(o.lat - lat) >= SIDE_GAP + 0.1) continue;
          const below = o.lat - SIDE_GAP - 0.1, above = o.lat + SIDE_GAP + 0.1;
          lat = below - p.lat >= 0.25 ? below : above - p.lat <= 1.5 ? above : Math.max(p.lat + 0.25, below);
        }
      }
      // Racers coming up close behind, quicker, ahead of the partner: come down in front of them onto a
      // line just above theirs (they go by underneath before the change, or over the top of it), not
      // into their path and not hovering high until the last moment.
      if (r.handWith < 0 && d > (p === this.player ? 9 : 3)) {
        for (const o of this.riders) {
          if (o === r || o === p || o.out || o.role !== 'racing' || o.finishedAt !== null) continue;
          const behind = this.gapTo(o, r);            // how far ahead of them this rider is
          if (behind <= -0.5 || behind > 6 || o.v < r.v + 0.5 || this.gapTo(p, o) < 0) continue;
          lat = Math.max(lat, o.lat + 0.85);
        }
        lat = Math.min(lat, 2.6);
      }
      if (r.handWith === p.spec.id) {
        // Hand in hand: ride linked to the partner, just ahead and up to their right.
        const k = Math.min(1, (this.t - r.handSince) / HOLD_TIME);
        const aim = HOLD_START + (HOLD_END - HOLD_START) * k * k * (3 - 2 * k);
        const a2 = Math.max(-2, Math.min(2, 3.0 * (aim - d) + 2.0 * (p.v - r.v) + p.accel));
        want = Math.min(avail, this.needed(r, r.v, a2));
        lat = p.lat + HOLD_SIDE;
        latMax = 0.4;
      }
    } else if (r.restPhase === 'out') {
      // Just relieved: climb up out of the race, and resist the pedals to slow down. The riders behind
      // below you go by underneath; any going over the top of the change, just above and behind, go by
      // first (hold your line for a moment, up to 1.5 s, so you don't climb into them).
      const over = r.lat < 3.2 && this.t - r.outSince < 1.5 && this.order.some(o => o.role === 'racing' && o !== p && o.lat > r.lat + 0.3 && o.lat < r.lat + 2.2 && (() => { const g = this.gapTo(o, r); return g > -1 && g < 10; })());
      if (over) { lat = r.lat; latMax = 0.15; }
      else latMax = 1.0;
      // The throw has taken his momentum: he sits up and eases right off (holding the pedals back a
      // little), so the race goes away from him.
      // Still down among the racing riders: freewheel up out of their way (no brakes in their path).
      want = r.lat < 2.6 ? 0 : r.v > 8.5 ? Math.max(-150, this.needed(r, r.v, -1.0)) : r.cp * 0.3;
      // Someone alongside just above, in the way of the climb: sit up and drop back behind them.
      if (r.lat < 3.2 && this.t - r.outSince > 0.3) {
        const tr = this.track;
        const boxed = this.order.some(o => o !== r && !o.out && o.lat > r.lat && o.lat - r.lat < 1.0 && Math.abs(tr.delta(r.s, o.s)) < 2.4);
        if (boxed && r.v > 8) want = -200;
      }
      // Coming up into the resting line: in behind anyone already rolling there, never alongside them.
      // Climbing out alongside one already rolling up there: stay below him and drop in behind, so the
      // resting riders are always one line, never two abreast.
      if (r.lat > 2.4) {
        const tr = this.track;
        for (const o of this.riders) {
          if (o === r || o.out || o.role !== 'resting' || o.restPhase === 'drop' || o.lat < 3.2) continue;
          const g = tr.delta(r.s, o.s) * tr.scale(tr.wrap(r.s), r.lat);
          if (g < -2.5 || g > BIKE_LENGTH + 2.5) continue;
          if (g > -1.0) { lat = Math.min(lat, o.lat - 1.5); latMax = Math.min(latMax, 0.3); if (r.v > Math.max(6.5, o.v - 1.5)) want = Math.min(want, -200); }
        }
      }
      if (r.lat > REST_LATS[0] - 0.4 || this.t - r.outSince > 30) r.restPhase = 'roll';
    } else {
      // As slow as the banking allows: a little quicker in the bends, where a slow rider slides down.
      // As slow as the banking allows at the top of the bend, and whatever the drop gives on the way
      // down: the bank slows a rider climbing into the bend and speeds them up coming out, so rolling
      // round high costs little (holding one speed would mean pushing up every bend and braking after).
      const vRest = this.restSpeed(r, Math.max(6.6, p.v * 0.45));
      const anchor = r.restGroup >= 0 && r.restGroup !== r.spec.id ? this.byId(r.restGroup) : undefined;
      let a: number;
      if (anchor && anchor.role === 'resting' && anchor.restPhase === 'roll') {
        // Roll up to the other resting riders from the break and sit in line with them, at resting
        // speed: not after them when they wind up for their own change.
        // (Well back: ride across to them at a few km/h more, not creep up over a lap.)
        const d = this.gapTo(r, anchor);
        const err = d - 8 * r.restRank;
        const vt = anchor.v + Math.max(-2, Math.min(3.5, 0.12 * err));
        a = Math.max(-1.2, Math.min(0.7, 0.8 * (vt - r.v)));
        if (r.v < vRest - 1.5) a = Math.max(a, 0.3);
      } else if (r.restGroup === r.spec.id) {
        // The front of the break's resting riders: roll easy and let the others come up to you.
        const mates = this.riders.filter(o => o !== r && o.role === 'resting' && o.restGroup === r.spec.id && o.restPhase === 'roll');
        const strung = mates.some(o => this.gapTo(o, r) > 8 * o.restRank + 12);
        a = Math.max(-0.8, Math.min(0.8, 0.5 * ((strung ? vRest - 1.2 : vRest) - r.v)));
      } else {
        // Spread out round the top in a line, well apart, rather than rolling round as a bunch: hold
        // back from the resting rider ahead, and move on a little from one close behind.
        const resting = this.riders.filter(o => !o.out && o.role === 'resting').length;
        const spread = Math.max(8, Math.min(22, this.lap * 0.5 / Math.max(1, resting)));
        a = Math.max(-0.8, Math.min(0.8, 0.5 * (vRest - r.v)));
        const w = r.gap < 30 && r.lat > 3.5 ? this.byId(r.wheelId) : undefined;
        if (w && r.gap < spread) a = Math.max(-1.0, Math.min(0.3, 0.15 * (r.gap - spread) + 0.6 * (w.v - r.v)));
        else {
          const tr = this.track;
          const close = this.riders.some(o => o !== r && !o.out && o.role === 'resting' && o.restPhase === 'roll' && o.lat > 3.5
            && Math.abs(o.lat - r.lat) < 0.7 && (() => { const g = tr.delta(o.s, r.s); return g > 0 && g < spread * 0.6; })());
          if (close) a = Math.max(a, 0.25);
        }
      }
      if (r.v < Math.min(5.6, vRest - 1.5)) a = Math.max(a, 0.5);
      // The partner coming round and ready to hand over: start rolling faster at the top, so the drop
      // from 15 m only has to make up about 3.5 m/s.
      const dp = this.gapTo(r, p);
      if (dp > 0 && dp < 120 && this.wantsChange(p)) {
        const wind = Math.max(0, Math.min(1, (120 - dp) / 90));
        a = Math.max(a, Math.max(-0.8, Math.min(1.5, 0.6 * ((p.v - (p.spec.isPlayer ? 5 : 3.5) * (2 - wind)) - r.v))));
      }
      // Resting riders roll round in single file on the lower resting line, never stacked side by side.
      // The line above is only for going by: winding up for the partner with someone slower ahead.
      // Two alongside sort themselves out: the one behind eases off, the one in front rolls on.
      if (r.restGroup < 0 || r.restGroup === r.spec.id) {
        const tr = this.track, winding = dp > 0 && dp < 120 && this.wantsChange(p);
        let passing = false;
        for (const o of this.riders) {
          if (o === r || o.out || o.role !== 'resting' || o.restPhase === 'drop' || o.lat < 3.5) continue;
          const g = tr.delta(r.s, o.s) * tr.scale(tr.wrap(r.s), r.lat);
          if (winding && g > -1 && g < 6 && o.v < r.v + 0.5 && Math.abs(o.lat - REST_LATS[0]) < 0.5) passing = true;
        }
        r.restLane = passing ? 1 : 0;
        lat = REST_LATS[r.restLane];
        for (const o of this.riders) {
          // (Including one climbing up out of the race just below: he is coming into the line too.)
          if (o === r || o.out || o.role !== 'resting' || o.restPhase === 'drop' || o.lat < (o.restPhase === 'out' ? 2.6 : 3.5)) continue;
          const g = tr.delta(r.s, o.s) * tr.scale(tr.wrap(r.s), r.lat);
          if (Math.abs(g) > BIKE_LENGTH + (o.restPhase === 'out' ? 1.8 : 0.8) || Math.abs(o.lat - r.lat) > (o.restPhase === 'out' ? 1.6 : 1.1)) continue;
          if (passing) a = Math.max(a, 0.6);
          // (One climbing up out of the race gives way to you unless already well ahead.)
          else if (g > (o.restPhase === 'out' ? 1.0 : -0.3)) a = Math.min(a, -1.3);     // they're level or ahead: drop in behind them
          else a = Math.max(a, 0.6);                    // you're ahead: roll on clear of them
        }
        if (r.v < vRest - 1.2) a = Math.max(a, 0.3);    // never so slow as to slide down the banking
      }
      want = this.needed(r, r.v, a);
      // Still down among the riders in the race: no braking, just climb out.
      if (r.lat < 3.2) want = Math.max(want, r.cp * 0.5);
    }
    // In the gap of someone else's change: up out of it, over the one coming down, behind him if level.
    if (r.restPhase !== 'drop' && r.handWith < 0) {
      const slot = this.inChangeSlot(r);
      if (slot) {
        lat = Math.max(lat, slot.lat + 0.9); latMax = Math.max(latMax, 0.8);
        if (r.lat < slot.lat + 0.5 && Math.abs(this.gapTo(r, slot)) < 2.5) want = Math.min(want, this.needed(r, r.v, Math.max(-2, 1.5 * (slot.v - 0.8 - r.v))));
      }
    }
    // Down among the riders, go over anyone slow straight ahead.
    if (r.blockGap < 6 && r.lat < 3.2) { const b = this.byId(r.blockId); if (b) { lat = Math.max(lat, b.lat + 0.85); latMax = Math.max(latMax, 0.6); } }
    r.targetLat = Math.max(0.3, Math.min(this.track.width - 0.6, lat));
    // Dropping in: dive straight down the banking, rather than easing down.
    const drop = r.restPhase === 'drop' && r.handWith < 0;
    const wantLatV = Math.max(-latMax, Math.min(latMax, (r.targetLat - r.lat) * (drop ? 1.8 : 0.9)));
    this.steerTowards(r, wantLatV, drop ? 3.0 : r.restPhase === 'drop' ? 1.8 : 1.2, dt);
    // On a fixed gear a resting rider can hold the pedals back to slow down: up to 200 W of braking.
    r.power = Math.max(-200, Math.min(avail, want, r.power + 1500 * dt));
    this.energy(r, dt);
  }

  // ------------------------------------------------------------------ control (every step)

  /** Power needed to hold speed v, plus to accelerate at a. */
  private needed(r: Rider, v: number, a: number): number {
    const tr = this.track;
    const u = tr.wrap(r.s);
    const drag = 0.5 * RHO * this.cda(r) * (1 - r.draft) * v * v * v;
    const roll = CRR * r.mass * G * v;
    void u;
    // Near a standstill, still give enough to get going.
    return (drag + roll + (r.mass + INERTIA_KG) * a * Math.max(v, 2)) / DRIVETRAIN;
  }

  private follow(r: Rider, gapWanted: number, wheel?: Rider, gapNow?: number): number {
    const w = wheel ?? this.byId(r.wheelId);
    const gap = gapNow ?? r.gap;
    if (!w || gap > 25) return this.needed(r, r.v, 0.3);
    // Cooperative following: react to the wheel's own acceleration as well as gap and speed,
    // which keeps a long line from concertinaing.
    let a = 1.0 * w.accel + 0.35 * (gap - gapWanted) + 1.0 * (w.v - r.v);
    if (gap < 0.15) a = Math.min(a, -1.2);
    // Close a big gap steadily rather than with a jump that burns the reserve.
    // Close a big gap steadily, but go with a wheel that jumps.
    // (A madison line is tight: gaps there are shut quickly.)
    // (In a madison a gap is shut at once, with a short hard burst, before it grows: off the wheel
    // there is no shelter, and a few metres become many.)
    // (Every bunch race, not only the madison: a rider who lets a gap open behind a wheel that hasn't
    // attacked shuts it, as riders do; only a real attack gets away, see attack/chase.)
    const cap = w.sprinting && gap < 8 ? 3 : w.mode === 'attack' && !this.madison ? (gap < 2 ? 1.4 : gap < 6 ? 0.5 : 0.25) : gap < 8 ? 1.8 : 1.0;
    a = Math.max(-2.5, Math.min(cap, a));
    return this.needed(r, r.v, a);
  }

  /** The speed for rolling round at this height: `top` at the highest point of your line (the bend),
   *  more lower down, by what the drop gives (energy kept, not pedalled). */
  private restSpeed(r: Rider, top: number): number {
    const tr = this.track, lat = r.lat;
    const key = Math.round(lat * 10);
    let high = this.highAt.get(key);
    if (high === undefined) {
      high = -Infinity;
      for (let k = 0; k < 64; k++) high = Math.max(high, tr.height(this.lap * k / 64, lat));
      this.highAt.set(key, high);
    }
    const h = tr.height(tr.wrap(r.s), lat);
    return Math.sqrt(top * top + 2 * G * Math.max(0, high - h));
  }
  private highAt = new Map<number, number>();

  /**
   * Madison: the racing riders on the road, round the track, in groups (gaps under 20 m); the biggest
   * group is the line. A rider or group closer to the line's front behind them than to its back ahead
   * waits to be caught (unless away on purpose); the rest close up to it. Without this, riders spread
   * evenly round the track each chase the one ahead and never catch anyone.
   */
  private roadLine(): void {
    const tr = this.track, lap = this.lap;
    const on = this.riders.filter(r => r.role === 'racing' && !r.out && r.handWith < 0);
    for (const r of this.riders) r.waitLine = false;
    if (on.length < 3) return;
    const pos = on.map(r => ({ r, u: tr.wrap(r.s) })).sort((a, b) => a.u - b.u);
    // Split into groups where the gap to the next rider (round the loop) is over 20 m.
    const n = pos.length;
    let start = 0, biggest = 0;
    for (let i = 0; i < n; i++) { const gap = (pos[(i + 1) % n].u - pos[i].u + lap) % lap; if (gap > biggest) { biggest = gap; start = (i + 1) % n; } }
    if (biggest <= 20) return;   // all one group
    const groups: { r: Rider; u: number }[][] = [];
    for (let k = 0; k < n; k++) {
      const p = pos[(start + k) % n];
      const prev = k ? pos[(start + k - 1) % n] : null;
      if (!prev || (p.u - prev.u + lap) % lap > 20) groups.push([]);
      groups[groups.length - 1].push(p);
    }
    const line = groups.reduce((a, g) => g.length > a.length ? g : a);
    const back = line[0].u, front = line[line.length - 1].u;
    for (const g of groups) {
      if (g === line) continue;
      const tail = g[0].u;
      const aheadOfFront = (tail - front + lap) % lap;   // how far in front of the line's front
      const toBack = (back - g[g.length - 1].u + lap) % lap;   // how far behind the line's back
      if (aheadOfFront < toBack) for (const p of g) if (p.r.mode !== 'break' && p.r.mode !== 'attack' && p.r.mode !== 'sprint') p.r.waitLine = true;
    }
  }

  /** Is another racing rider within `m` metres behind you (a group about to catch you)? */
  private someoneBehind(r: Rider, m: number): boolean {
    return this.riders.some(o => o !== r && o.role === 'racing' && !o.out && o.handWith < 0 && (() => { const g = this.gapTo(o, r); return g > 0 && g < m; })());
  }

  /** A gap to the rider ahead that a bunch rider would close without thinking about it. */
  private shouldClose(r: Rider): boolean {
    const t = this.byId(r.aheadId);
    if (!t || r.aheadGap > 160) return false;
    if (t.mode === 'attack' || t.mode === 'break') return false;      // a decision to chase, made elsewhere
    // A group ahead of the bunch is chased only by choice; a dropped rider always tries to get back.
    if (r.waitLine) return false;
    if (!(r.inBunch && !t.inBunch)) return true;
    // In a madison nobody rides about on their own: a rider within half a lap of the next goes across.
    return this.madison && r.role === 'racing' && r.aheadGap < this.lap * 0.5 && !this.someoneBehind(r, 25);
  }

  private control(r: Rider, dt: number): void {
    if (r.role === 'resting' && !r.spec.isPlayer) { this.restControl(r, dt); return; }
    const avail = r.available();
    let want = 0;
    let lat = r.targetLat;
    r.sprinting = false;

    if (r.spec.isPlayer) {
      const inp = this.input;
      // On a trainer: your own watts. A big effort reads as a sprint (for the riding position).
      if (inp.power !== undefined) { want = inp.power; r.sprinting = inp.power > r.cp * 1.8; }
      else if (inp.sprint) { want = avail; r.sprinting = true; }
      else if (!this.started) want = r.gap < 25 ? this.follow(r, 0.5) : this.needed(r, r.v, (NEUTRAL_SPEED - r.v) * 0.5);
      else if (inp.follow && r.gap < 20 && r.role === 'racing') want = Math.min(this.follow(r, 0.4), r.cp * 1.6);
      // No wheel straight ahead in your line, but a rider just in front up or down the track: match his speed.
      else if (inp.follow && r.role === 'racing' && r.aheadId >= 0 && r.aheadGap < 30) {
        const w = this.byId(r.aheadId);
        want = w ? Math.min(this.follow(r, 0.6, w, r.aheadGap), r.cp * 1.6) : r.cp * inp.effort;
      }
      else want = r.cp * inp.effort;
      // Hold the wheel's line when following and not steering.
      // Following holds the wheel's line, but never fights your own steering or a sprint.
      let wantLatV = 0;
      if (this.street) {
        // A crit: you follow the racing line on your own, and steering moves you off it. Let go and you
        // drift back onto it over a couple of seconds.
        if (inp.steer !== 0) { this.lineOffset += inp.steer * 1.4 * dt; this.lastSteer = this.t; }
        else if (this.t - this.lastSteer > 0.6) this.lineOffset -= Math.sign(this.lineOffset) * Math.min(Math.abs(this.lineOffset), 0.6 * dt);
        const u = this.track.wrap(r.s);
        const line = this.track.racingLine(u + 3);
        // Can't steer through the barriers.
        this.lineOffset = Math.max(0.35 - line, Math.min(this.track.width - 0.35 - line, this.lineOffset));
        r.targetLat = line + this.lineOffset;
        wantLatV = this.lineFollow(r, r.targetLat);
        this.steerTowards(r, wantLatV, 4, dt);
        r.power = Math.max(0, Math.min(want, inp.power !== undefined ? 3000 : avail));
        this.energy(r, dt);
        return;
      }
      if (inp.steer !== 0) { wantLatV = inp.steer * 1.1; this.lastSteer = this.t; }
      else if (inp.follow && r.role === 'racing' && r.gap < 8 && !inp.sprint && this.t - this.lastSteer > 3) { const w = this.byId(r.wheelId); wantLatV = w ? Math.max(-0.6, Math.min(0.6, (w.lat - r.lat) * 1.2)) : 0; }
      this.steerTowards(r, wantLatV, 2.5, dt);
      r.power = Math.max(0, Math.min(want, inp.power !== undefined ? 3000 : avail));
      this.energy(r, dt);
      return;
    }

    const rt = r.spec.ratings;
    switch (r.mode) {
      case 'neutral': {
        // Hold formation at neutral speed.
        want = r.gap < 25 ? this.follow(r, 0.5) : this.needed(r, r.v, (NEUTRAL_SPEED - r.v) * 0.6);
        break;
      }
      case 'done': {
        // Roll on and move up out of the way of riders still finishing.
        const since = this.t - (r.finishedAt ?? this.t);
        want = r.cp * (since < 4 ? 0.9 : 0.35);
        lat = 3.5;
        break;
      }
      case 'ride': {
        const lastLap = this.distance - this.rel(r) < this.lap * 1.8;
        const laneLat = this.laneLat(r, r.lane);
        const wide = this.lanes > 1;
        if (r.gap < 20) {
          // In a madison a wheel that goes is followed at once, whatever it takes: off it there is no
          // shelter, and one rider's small jump would otherwise leave the line in ones and twos.
          const wj = this.byId(r.wheelId);
          // (So in every bunch race, unless the wheel is a real attack: then it is down to the chase.)
          const going = !!wj && (this.madison || wj.mode !== 'attack') && (wj.accel > 0.15 || wj.v > r.v + 0.3 || r.gap > 1.2);
          want = Math.min(this.follow(r, 0.35 + (1 - rt.craft / 100) * 0.5), lastLap || going ? avail : r.cp * (this.madison && r.gap > 2 ? 2.5 : 1.8));
          const w = this.byId(r.wheelId);
          // In a wide bunch, hold your line; in single file, stay on the wheel and drift down to the black line.
          if (wide) lat = laneLat;
          else if (w) lat = this.towardLine(r, w.lat);
        } else if (r.aheadGap < 20) {
          const w = this.byId(r.aheadId)!;
          // Only ride alongside a rider who is in a different line; otherwise sit on their wheel.
          if (wide && r.lane > 0 && Math.abs(w.lat - laneLat) > 0.6) {
            // Head of an outside line: ride alongside, half a wheel back from the rider below.
            want = Math.min(this.follow(r, -1.1, w, r.aheadGap), lastLap ? avail : r.cp * 1.6);
            lat = laneLat;
          } else {
            // The wheel moved over: go with whoever is just ahead.
            want = Math.min(this.follow(r, 0.4, w, r.aheadGap), w.mode === 'attack' && !this.madison ? r.cp * 1.6 : Math.min(avail, r.cp * 2.5));
            lat = wide ? laneLat : this.towardLine(r, w.lat);
          }
        } else if (this.shouldClose(r)) {
          // Close a gap that opened in front, as a bunch rider would.
          const target = this.byId(r.aheadId)!;
          // With an empty reserve, ride just under threshold rather than give up.
          // (A madison rider only races a lap or so before resting, so goes much harder.)
          want = Math.min(avail, r.reserve < 0.2 ? r.cp * (this.madison ? 1.1 : 0.98) : r.cp * (this.madison ? MADISON.close : r.aheadGap > 40 ? 1.2 : 1.08));
          // Chase along the black line; take the rider's line only once up to their wheel.
          lat = r.aheadGap < 8 ? target.lat : this.laneLat(r, 0);
        } else {
          // Leading: set a tempo that a bunch can hold.
          const lapsToGo = this.lapsToGo();
          // A madison rider only does a lap or two before handing over, so the pace is higher.
          const tempo = this.madison ? MADISON.lead : this.config.type === 'points' ? 0.9 : 0.84;
          want = r.cp * (tempo + (lapsToGo <= 3 ? 0.08 : 0) + (rt.aggression - 50) / 1000);
          lat = this.laneLat(r, 0);
          // A madison rider alone in front of the line, not meaning to be away, waits for it to come up
          // and then takes the front of it, so the race rides as one fast line, not scattered riders.
          if (r.waitLine) want = Math.min(want, r.cp * 0.55);
          // On the front of the line in a madison: hard, but never riding away from it. With the line
          // behind broken (riders coming, none on your wheel), ease off until it is back on.
          else if (this.madison && r.role === 'racing' && !this.someoneBehind(r, 4) && this.someoneBehind(r, 60)) want = Math.min(want, r.cp * 0.9);

        }
        break;
      }
      case 'moveUp': {
        // Come past on the outside, staying as low as the riders allow.
        const late = this.lapsToGo() <= 2;
        want = Math.min(avail, r.cp * (late ? 1.5 : 1.1));
        const ahead = this.aheadInLane(r, 6);
        lat = ahead ? this.passLat(r, ahead.rider.lat, 0.75, 2.0) : this.street ? this.laneLat(r, 0) : Math.max(0.45, r.lat - 0.4);
        break;
      }
      case 'attack': {
        want = Math.min(avail, r.modeTarget);
        const ahead = this.aheadInLane(r, 8);
        lat = ahead ? this.passLat(r, ahead.rider.lat, 0.85, 3.5) : this.laneLat(r, 0);
        r.sprinting = want > r.cp * 1.5;
        break;
      }
      case 'break': {
        // Solo or small group: share the work, slightly above threshold.
        want = r.gap < (this.madison ? 25 : 10) ? Math.min(this.follow(r, 0.3), r.cp * (this.madison ? (r.gap > 2 ? 2.5 : 1.8) : 1.4)) : r.cp * ((this.madison ? MADISON.break : 1.0) + 0.06 * (r.reserve - 0.5));
        const w = this.byId(r.wheelId);
        lat = r.gap < (this.madison ? 25 : 10) && w ? Math.max(w.lat, this.laneLat(r, 0)) : this.laneLat(r, 0);
        break;
      }
      case 'chase': {
        want = r.gap < (this.madison ? 25 : 10) ? Math.min(this.follow(r, 0.3), r.cp * (this.madison ? (r.gap > 2 ? 2.5 : 1.8) : 1.4)) : r.cp * (this.madison ? MADISON.chase : 1.08);
        const w = this.byId(r.wheelId);
        lat = r.gap < (this.madison ? 25 : 10) && w ? Math.max(w.lat, this.laneLat(r, 0)) : this.laneLat(r, 0);
        break;
      }
      case 'sprint': {
        want = avail;
        r.sprinting = true;
        // Come round the rider in front, but no higher than needed: height costs distance.
        const ahead = this.aheadInLane(r, 6);
        lat = ahead ? this.passLat(r, ahead.rider.lat, 0.8, 2.2) : this.street ? this.laneLat(r, 0) : Math.max(0.45, r.lat - 0.3);
        break;
      }
      case 'swing': {
        // Up the banking, easing off, so the line passes underneath.
        want = r.cp * 0.55;
        lat = this.laneLat(r, Math.min(2, this.lanes - 1)) + 1.0;
        // A madison line is single file on the black line: swing clear up the track, so the line goes
        // by underneath rather than getting stuck behind you.
        if (this.madison) { lat = Math.max(lat, 2.1); want = r.cp * 0.75; }
        break;
      }
      case 'recover': {
        want = r.gap < 20 ? Math.min(this.follow(r, 0.6), r.cp * (this.madison ? 1.8 : 1.2)) : r.cp * 0.75;
        const w = this.byId(r.wheelId);
        if (w && r.gap < 20) lat = Math.max(w.lat, this.laneLat(r, 0));
        break;
      }
    }
    // Team elimination, the elimination lap: nobody wants to be the last team over the line, so the
    // riders at the back of the line fight their way up it.
    // (And the same in the elimination, the devil: the last two or three in the lap before the line
    // come round the outside, and the closer the line, the harder.)
    if ((this.teamElim || this.config.type === 'elimination') && r.role === 'racing' && r.mode !== 'done' && this.elimLine) {
      const toLine = this.elimLine - this.rel(r);
      if (toLine > 0 && toLine < this.lap * 1.1) {
        const behind = this.racers.filter(o => o !== r && o.finishedAt === null && this.rel(o) < this.rel(r)).length;
        const danger = this.config.type === 'elimination' ? 3 : 2;
        if (behind < danger) {
          want = Math.max(want, Math.min(avail, r.cp * (toLine < this.lap * 0.5 ? 2.2 : 1.5)));
          const ahead = this.aheadInLane(r, 6);
          if (ahead) lat = this.passLat(r, ahead.rider.lat, 0.8, 2.4);
        }
      }
    }
    // A lapped rider in your line: go round them on the outside rather than sit behind.
    // Madison: your partner riding down for the change themselves (you, the player, resting): move up to
    // meet them if they are a little high.
    r.meeting = false;
    const pm = this.madison ? this.partner(r) : undefined;
    if (pm && pm.role === 'resting' && pm.restPhase === 'drop' && pm.manual && r.mode !== 'done') {
      const d = this.gapTo(r, pm);
      // Line up just below you, wherever you come down (up to meet you if you are high, down if you
      // come in below his line), so you are on his right for the sling.
      if (d > -15 && d < 60 && pm.lat < 4.4) {
        lat = Math.max(0.3, Math.min(pm.lat - CHANGE_SIDE, 4.6)); r.meeting = true;
        // Nobody in the way: a slower rider just ahead on that line would hold him on their wheel, so he
        // takes a line clear of them, above them if there is room under you, else below them.
        const tr = this.track;
        for (const o of this.riders) {
          if (o === r || o === pm || o.out) continue;
          const g = tr.delta(r.s, o.s) * tr.scale(tr.wrap(r.s), r.lat);
          if (g < -0.5 || g > 8 || o.v > r.v + 0.5 || Math.abs(o.lat - lat) >= SIDE_GAP + 0.1) continue;
          const above = o.lat + SIDE_GAP + 0.1, below = o.lat - SIDE_GAP - 0.1;
          // Below is no way through with someone alongside down there (a relieved rider, say): over the top then.
          const shut = this.riders.some(x => x !== r && x !== o && x !== pm && !x.out && x.lat < r.lat && x.lat > below - SIDE_GAP &&
            Math.abs(tr.delta(r.s, x.s) * tr.scale(tr.wrap(r.s), r.lat)) < BIKE_LENGTH + 0.5);
          lat = shut ? above : pm.lat - above >= 0.2 || below < 0.3 ? Math.min(above, pm.lat - 0.2) : below;
        }
      }
    }
    // Changes just ahead: swing up and go round the top of them all.
    // The bunch shifts up as a block, keeping its lines, so the lower line isn't squeezed by the line above.
    let goingRound = this.t - r.changeSeen < 1.5 && r.changeTop > 0;
    // Your partner coming in for the change (computer riders): get down on the black line, so the
    // change is made low with them on the red line just above you. Only higher if a change in front
    // leaves no room down there.
    if (pm && pm.role === 'resting' && pm.restPhase === 'drop' && !pm.manual && r.mode !== 'done' && !goingRound) {
      const d = this.gapTo(r, pm);
      // Come up under him for the hand, out of the line if he had to land above it.
      if (d > -3 && d < 40) lat = d < 20 && pm.lat < 3.0 ? Math.max(LANE_LATS[0], Math.min(pm.lat - CHANGE_SIDE, 3.0)) : Math.min(lat, LANE_LATS[0]);
    }
    // Someone riding down for a change in front, partner further back: get above their line early and
    // go round the top, so they have the space below to come down into. Riders swinging off the front
    // swing up over them too, rather than drifting back into the line they're coming down to.
    if (this.madison && r.role === 'racing' && !r.meeting && r.mode !== 'neutral' && r.mode !== 'done') {
      for (const o of this.riders) {
        if (o.role !== 'resting' || o.restPhase !== 'drop' || o.handWith >= 0 || o.spec.id === r.partnerId || o.lat > 3.2) continue;
        if (this.roomUnder(o, r)) continue;                // a high change with room under it: stay low (above)
        const op = this.partner(o);
        if (!op || op === r) continue;
        const g = this.gapTo(r, o), dp = this.gapTo(op, o);
        if (dp < 2 || dp > 60) continue;                 // their partner already there, or nowhere near
        if (this.gapTo(op, r) < -1) continue;            // you are behind their partner: the change is ahead of you both
        const catching = g > 2 && g < 15 && r.v > o.v - 0.5;
        const swinging = r.mode === 'swing' && g > -15 && g <= 2;
        if (!catching && !swinging) continue;
        lat = Math.max(lat, o.lat + 0.9);
        r.changeTop = Math.max(r.changeTop, o.lat); r.changeSeen = this.t; goingRound = true;
      }
    }
    // In the gap between two team-mates changing (alongside the rider in the race, below the one coming
    // down to him): get out of it, up over the top of the one coming down, dropping back behind him if
    // level. Never stay in there, and never try to get under the change.
    if (this.madison && !r.meeting && r.mode !== 'neutral' && r.mode !== 'done' && r.handWith < 0) {
      const slot = this.inChangeSlot(r);
      if (slot) {
        lat = Math.max(lat, slot.lat + 0.9);
        r.changeTop = Math.max(r.changeTop, slot.lat); r.changeSeen = this.t; goingRound = true;
      }
    }
    // Just over the top of it, by a bike's width, and back down to the black line once past.
    if (goingRound && !r.meeting && r.mode !== 'neutral') lat = Math.max(lat, r.changeTop + 0.85);
    // Nobody rides under a change (only under one very high, above the blue line, from the black or
    // red line). Close behind and below a rider in a change: over the top, and until there is room to
    // get over, sit behind at their speed rather than come through underneath.
    let holdTo = Infinity;
    if (this.madison && r.role === 'racing' && !r.meeting && r.mode !== 'neutral' && r.mode !== 'done' && r.handWith < 0) {
      const tr = this.track;
      for (const o of this.riders) {
        if (o === r || o.out || o.spec.id === r.partnerId || o.finishedAt !== null) continue;
        // A rider relieved and climbing out, already up near the blue line: stay low, below the red line, under him.
        if (o.role === 'resting' && o.restPhase === 'out' && o.lat >= 2.2 && o.lat < 4.0 && r.lat < o.lat) {
          const g0 = this.track.delta(r.s, o.s);
          if (g0 > -1 && g0 < 15 && this.roomUnder(o, r)) lat = Math.min(lat, LANE_LATS[0]);
          if (!this.changing(o)) continue;
        }
        if (!this.changing(o)) continue;
        if (o.role === 'racing' && this.partner(o)?.spec.id === r.spec.id) continue;
        // Steer over a resting one still waiting for his partner, but never slow for him; once the two
        // are together (holding hands, or level), it is a change: nobody goes through it.
        const op0 = this.partner(o);
        const together = o.handWith >= 0 || (!!op0 && !op0.out && Math.abs(this.gapTo(op0, o)) < 3);
        const ghost = o.role === 'resting' && !together;
        const g = tr.delta(r.s, o.s) * tr.scale(tr.wrap(r.s), r.lat);
        if (g < -0.5 || g > 20 || r.lat > o.lat + 0.6) continue;
        // A change waiting very high (above the blue line): get down on the red line and go under it.
        if (this.roomUnder(o, r)) { if (g < 15) lat = Math.min(lat, LANE_LATS[0]); continue; }
        lat = Math.max(lat, o.lat + 0.85);
        r.changeTop = Math.max(r.changeTop, o.lat); r.changeSeen = this.t; goingRound = true;
        // Still under them as you come up to them: ease off in time to go over rather than through
        // underneath (at the change's speed by the time you are on them).
        // (A change goes at the speed of the rider in the race: the incoming one is only slower for a
        // moment, before the sling. Holding back to his speed would brake the whole line behind.)
        if (!ghost && r.lat < o.lat + 0.6 && g < 10) {
          const op = this.partner(o);
          // Up alongside the rider in the race, level with the one coming down to him: you are in the
          // change's gap. Drop back at the slower one's speed and let it happen in front of you.
          const inGap = o.role === 'resting' && !!op && op.role === 'racing' && r.lat > op.lat + 0.3 && this.gapTo(op, r) > -3;
          const vc = inGap ? Math.min(o.v, r.v) - 0.5 : Math.max(o.v, op && op.role === 'racing' && !op.out ? op.v : o.v, r.v - 2);
          holdTo = Math.min(holdTo, vc - 0.2 + Math.max(0, g - 2) * 0.35);
        }
      }
    }
    // (Fixed gear: holding the pedals back slows you quicker than freewheeling would.)
    const holding = holdTo < Infinity && r.v > holdTo;
    if (holding) want = Math.min(want, Math.max(-200, this.needed(r, r.v, Math.max(-2, 1.5 * (holdTo - r.v)))));
    // Meeting you for the change, nothing else moves him off your line (the riders round him are kept
    // apart by the rules of the road anyway).
    if (!r.meeting && r.blockGap < (r.blockChange ? 14 : 10) && r.mode !== 'done' && r.mode !== 'neutral') {
      const b = this.byId(r.blockId);
      // A lapped rider, or a madison change and the rider just relieved: always go over the top, to the right.
      // Your own partner straight ahead is the exception: drop under them, so they are on your right for the sling.
      // A resting rider already up near the top: stay underneath them.
      if (b && b.spec.id === r.partnerId) lat = Math.max(0.3, Math.min(lat, b.lat - CHANGE_SIDE));
      // A resting rider not in a change (rolling, or relieved and climbing out): stay low, on the black
      // or red line, and go by underneath. (If he is right down on the black line, he is about to climb.)
      // (Already above him, going over the change he was in: carry on over.)
      else if (b && b.role === 'resting' && b.restPhase === 'out' && r.lat > b.lat + 0.2) lat = Math.max(lat, b.lat + 0.85);
      else if (b && b.role === 'resting' && !this.changing(b) && (b.lat - 0.85 >= 0.3 || (b.restPhase === 'out' && b.latV > 0.3))) lat = Math.min(lat, Math.max(0.3, b.lat - 0.85));
      // One right down on the black line and not climbing away: round him, over the top.
      else if (b && b.role === 'resting' && !this.changing(b)) lat = Math.max(lat, b.lat + 0.85);
      // A relieved rider already climbing out (or up at the top): pass underneath, down on the black line.
      // (Or one relieved a moment ago and on the way out: they need the space above to climb into.)
      // Only from below, though: a rider already above them goes on over the top, not through them.
      // Under a change only when it is very high (above the blue line) and you are on the black or red line.
      else if (b && b.role !== 'racing' && this.roomUnder(b, r)) lat = Math.min(lat, LANE_LATS[0]);
      // A relieved rider climbing out of the race (after the change): pass underneath, leaving him the room above.
      else if (b && b.role === 'resting' && b.restPhase === 'out' && this.t - b.outSince > 1.5 && r.lat < b.lat) lat = Math.min(lat, b.lat - 0.85);
      else if (b) lat = Math.max(lat, b.lat + 0.85);
    }
    // Below the black line only when moving through. In a madison, below the resting riders' lanes,
    // a little higher only while going over a change.
    const top = !this.madison || r.role !== 'racing' ? this.track.width - 0.6
      : r.meeting ? 4.6
      : Math.max(r.blockChange && r.blockGap < 14 ? 3.8 : RACE_TOP, goingRound ? Math.min(4.4, r.changeTop + 0.85 + 0.8) : 0);
    r.targetLat = this.street ? Math.max(0.6, Math.min(this.track.width - 0.6, lat)) : Math.max(0.3, Math.min(top, lat));
    const latErr = r.targetLat - r.lat;
    const latMax = r.mode === 'sprint' || r.mode === 'attack' || r.mode === 'done' || goingRound ? 1.0 : 0.7;
    if (this.street) {
      // On a street circuit the line sweeps across the road from corner to corner: steer along it.
      this.steerTowards(r, this.lineFollow(r, r.targetLat), 4, dt);
      // A crit is ridden in bursts: whoever has no wheel to follow sprints back up to speed out of
      // every corner, then settles at their pace.
      const pacing = r.mode === 'ride' || r.mode === 'chase' || r.mode === 'break' || r.mode === 'moveUp' || r.mode === 'attack';
      if (pacing && r.gap >= 10 && want < avail) {
        const cruise = Math.cbrt(Math.max(want, r.cp * 0.95) * DRIVETRAIN / (0.5 * RHO * this.cda(r)));
        if (r.v < cruise - 0.5) want = Math.max(want, Math.min(avail, r.cp * 1.7, this.needed(r, r.v, Math.min(1.2, (cruise - r.v) * 0.6))));
      }
      // Through the corners: ease off, and resist the pedals if need be, to make the corners ahead.
      want = Math.min(want, this.cornerPower(r));
    } else {
    // Ease towards the line: the sideways speed builds and fades gradually, so moves are smooth curves.
    const wantLatV = Math.max(-latMax, Math.min(latMax, latErr * 0.9));
    this.steerTowards(r, wantLatV, r.mode === 'sprint' || r.mode === 'attack' ? 2.2 : 1.3, dt);
    }
    // Meeting you for the change: ride to come up alongside you, a little quicker than you until level
    // (speeding up if you are ahead, easing off if he has run past you), whatever he was doing.
    if (r.meeting && pm) {
      const d = this.gapTo(r, pm);
      const vt = pm.v + Math.max(-1.5, Math.min(2.5, 0.35 * (d - 0.3)));
      want = Math.max(0, Math.min(avail, this.needed(r, r.v, Math.max(-2, Math.min(1.2, (vt - r.v) * 1.5)))));
      r.sprinting = false;
    }
    // Your own change coming in: hold your speed right into it (resting comes after the throw), unless
    // there is someone slow straight ahead.
    if (this.madison && r.role === 'racing' && !r.spec.isPlayer && pm && pm.role === 'resting' && pm.restPhase === 'drop' && !pm.manual && Math.abs(this.gapTo(r, pm)) < 45) {
      if (r.holdV <= 0) r.holdV = r.v;
      if (r.gap > 3 && r.blockGap > 4) want = Math.max(want, Math.min(avail, this.needed(r, r.v, Math.max(0, Math.min(1, (r.holdV - r.v) * 1.2)))));
    } else if (r.handWith < 0) r.holdV = 0;
    // A jump arrives faster for explosive riders.
    const rise = (r.sprinting ? 900 + rt.explosive * 18 : 1500) * dt;
    // Fixed gear: easing off goes down to resisting the pedals (negative power) when slowing for a corner.
    r.power = Math.max(this.street ? -this.maxResist(r) : holding ? -200 : 0, Math.min(avail, want, r.power + rise));
    this.energy(r, dt);
  }

  // ---------------------------------------------------------------- street circuits

  /** Where a line of the bunch rides: on a velodrome up from the black line, on the street out from the
   *  racing line (to whichever side has the room). */
  private laneLat(r: Rider, lane: number): number {
    // On a velodrome the whole bunch drifts up towards the red line out of the bends and along the
    // straights, keeping its lines, and back down to the black line into the next bend.
    if (!this.street) return LANE_LATS[lane] + DRIFT * this.track.drift(this.track.wrap(r.s) + 3);
    const line = this.track.racingLine(this.track.wrap(r.s) + 6);
    const off = LANE_LATS[lane] - LANE_LATS[0];
    return line + (line + off <= this.track.width - 0.5 ? off : -off);
  }

  /** Following a wheel: on a velodrome drift down from a high wheel, on the street towards the racing line. */
  private towardLine(r: Rider, wheelLat: number): number {
    // On a wheel you still drift up the straights with the bunch (each where you are on the lap).
    if (!this.street) return Math.max(wheelLat > 1.0 ? wheelLat - 0.3 : wheelLat, this.laneLat(r, 0));
    const line = this.track.racingLine(this.track.wrap(r.s) + 6);
    return wheelLat + Math.max(-0.3, Math.min(0.3, line - wheelLat));
  }

  /** Coming past a rider: over the top on a velodrome; on the street on whichever side has room. */
  private passLat(r: Rider, otherLat: number, gap: number, cap: number): number {
    if (!this.street) return Math.min(cap, otherLat + gap);
    return otherLat + gap <= this.track.width - 0.5 ? otherLat + gap : otherLat - gap;
  }

  /** Sideways speed to follow a target lat on the street: the racing line's own sweep across the road,
   *  plus a correction towards the target. */
  private lineFollow(r: Rider, target: number): number {
    const u = this.track.wrap(r.s);
    const slope = (this.track.racingLine(u + 3) - this.track.racingLine(u - 1)) / 4;   // lat per metre
    return Math.max(-2.5, Math.min(2.5, slope * r.v + (target - r.lat) * 1.6));
  }

  /** Hardest a fixed-gear rider resists the pedals, as negative watts: enough to slow by a little over
   *  the 1.5 m/s^2 the corner speeds allow for (legs are strong pushing back against the pedals). */
  private maxResist(r: Rider): number { return (r.mass + INERTIA_KG) * 1.6 * Math.max(r.v, 2); }

  /** Off the racing line the corner is tighter: a little slower for each metre off it. */
  private offLine(r: Rider, u: number): number {
    return Math.max(0.8, 1 - 0.05 * Math.abs(r.lat - this.track.racingLine(u)));
  }

  /** The power that keeps a rider at or under the speed for the corners ahead (may be negative: resisting). */
  private cornerPower(r: Rider): number {
    const u = this.track.wrap(r.s);
    let cap = Infinity;
    // The tightest of the speed caps over the next second or so, a little under it.
    for (const ahead of [0, 4, 8, 12]) cap = Math.min(cap, this.track.speedCap(u + ahead) * this.offLine(r, u + ahead));
    cap -= 0.3;
    if (r.v < cap) return Infinity;
    return this.needed(r, r.v, Math.max(-Track.SLOWING, (cap - r.v) * 2));
  }

  /** You on the street: resist the pedals for the corners as a rider does (you can't do that on a trainer),
   *  and carry too much speed into a corner and you run wide and scrub off speed. Called each step. */
  private cornering(r: Rider, dt: number): void {
    const u = this.track.wrap(r.s);
    const limit = this.track.cornerSpeed(u) * this.offLine(r, u);
    // Resisting the pedals for you: the speed for the corners ahead, as the computer riders hold it.
    if (r === this.player && r.role === 'racing') {
      const p = this.cornerPower(r);
      if (p < r.power) r.resist = Math.max(-this.maxResist(r) - Math.max(0, r.power), p - r.power);
      else r.resist = 0;
    } else r.resist = 0;
    // Too fast for the corner: run wide (to the outside of it) and scrub speed.
    const over = r.v - limit;
    if (over > 0) {
      const k = this.track.lineCurvature(u);
      const outside = k > 0 ? 1 : -1;   // left turn: the outside is to the right (higher lat)
      r.latV += outside * Math.min(3, over * 1.2) * dt * 4;
      r.v = Math.max(0, r.v - Math.min(3, over * 1.5) * dt);
      if (r.lat < 0.35 || r.lat > this.track.width - 0.35) {
        // Into the barriers.
        r.v *= Math.pow(0.4, dt);
        if (r === this.player && this.t - this.barrierAt > 3) { this.barrierAt = this.t; this.log('pulled', 'Into the barriers!', r); }
      }
    }
  }

  /** Changes sideways speed towards a target, no faster than `accel` m/s². Slows early so a move doesn't overshoot. */
  private steerTowards(r: Rider, target: number, accel: number, dt: number): void {
    const before = r.latV;
    r.latV += Math.max(-accel * dt, Math.min(accel * dt, target - r.latV));
    // For the lean: the sideways acceleration, smoothed over about a third of a second, so small
    // steering corrections don't make the rider twitch from side to side.
    const raw = Math.max(-2, Math.min(2, (r.latV - before) / dt));
    r.latAcc += (raw - r.latAcc) * Math.min(1, dt / 0.35);
  }

  private energy(r: Rider, dt: number): void {
    const cp = r.cp;
    const rec = 0.75 + r.spec.ratings.recovery / 100 * 0.6;
    if (r.power > cp) {
      r.wbal -= (r.power - cp) * dt;
      r.workAbove += (r.power - cp) * dt;
    } else {
      r.wbal += (cp - Math.max(0, r.power)) * (1 - r.wbal / r.spec.wPrime) * rec * dt;
    }
    r.wbal = Math.min(r.spec.wPrime, Math.max(-1000, r.wbal));
  }

  // ------------------------------------------------------------------ physics

  private move(r: Rider, dt: number): void {
    const tr = this.track;
    // You, on a trainer: pedalling slower than the gear turns resists the pedals (a fixed gear's brake).
    if (r === this.player) {
      const brake = Math.max(0, Math.min(1, this.input.brake ?? 0));
      let braking = -brake * (r.mass + INERTIA_KG) * 2.5 * Math.max(r.v, 1);
      // Just thrown your partner in: you sit up and the speed goes, for a couple of seconds, whatever
      // you are pushing, so you don't leave the change still flying.
      if (this.madison && r.role === 'resting' && r.restPhase === 'out' && this.t - r.outSince < 2.2 && r.v > 8) {
        braking = Math.min(braking, -(r.mass + INERTIA_KG) * 1.3 * r.v - Math.max(0, r.power) * 0.6);
      }
      r.resist = this.street ? Math.min(r.resist, braking) : braking;
    }
    const u0 = tr.wrap(r.s);
    const h0 = tr.height(u0, r.lat);
    const M = r.mass + INERTIA_KG;
    let ke = 0.5 * M * r.v * r.v;
    const k = tr.curvature(u0) / tr.scale(u0, r.lat);
    const normal = Math.sqrt(1 + Math.pow(r.v * r.v * k / G, 2));
    const drag = 0.5 * RHO * this.cda(r) * (1 - r.draft) * r.v * r.v * r.v;
    const roll = CRR * r.mass * G * normal * r.v;
    ke += (r.power * DRIVETRAIN + r.resist - drag - roll) * dt;

    // Too slow for the banking: slide down towards the bottom.
    if (r.v < 6 && tr.bank(u0) > 0.4) r.latV = Math.max(-0.6, Math.min(r.latV, r.latV - 1.5 * dt));
    if (this.street && r.role === 'racing' && !r.out) this.cornering(r, dt);
    // On the street the barriers are at the edges of the road.
    // You can ride right down onto the blue band below the track (riders' centre 0.3 m from its edge).
    const floor = r === this.player ? -0.6 : -0.2;
    const newLat = this.street ? Math.max(0.3, Math.min(this.track.width - 0.3, r.lat + r.latV * dt)) : Math.max(floor, Math.min(this.track.width - 0.4, r.lat + r.latV * dt));
    r.lat = this.lateralRoom(r, newLat);
    r.s += r.v * dt / tr.scale(u0, r.lat);
    const u1 = tr.wrap(r.s);
    ke -= r.mass * G * (tr.height(u1, r.lat) - h0);
    const v0 = r.v;
    r.v = Math.sqrt(Math.max(0, 2 * ke / M));
    // You, pedalling on a trainer: a fixed gear. Your speed is your gear times your cadence (51 x 14
    // at 110 rpm: 50 km/h), followed within about half a second, so a sling's push or the banking's
    // pull shows for a moment and then your legs set the speed again. Stop pedalling (under 30 rpm)
    // and you roll on as before.
    const rpm = r === this.player ? this.input.cadence : undefined;
    if (rpm !== undefined && rpm >= 30) {
      const vGear = rpm / 60 * r.dev;
      r.v += (vGear - r.v) * Math.min(1, 2.2 * dt);
    }
    r.accel = (r.v - v0) / dt;
    r.cadence = r.v / r.dev * 60;
    r.crank = (r.crank + r.cadence / 60 * 2 * Math.PI * dt) % (2 * Math.PI);
    r.lastU = u1;
  }

  /**
   * Madison ghosting: a rider in the race is never stopped or slowed by a resting one. The two pass
   * through each other if they meet (the resting riders still keep out of the way when they can);
   * only partners in their own change ride together.
   */
  ghosts(a: Rider, b: Rider): boolean {
    if (!this.madison || a.role === b.role) return false;
    if (a.partnerId === b.spec.id && (a.handWith >= 0 || b.handWith >= 0 || a.meeting || b.meeting
      || (a.role === 'resting' && a.restPhase === 'drop') || (b.role === 'resting' && b.restPhase === 'drop'))) return false;
    return true;
  }

  /** Stops a sideways move into a rider alongside. */
  private lateralRoom(r: Rider, lat: number): number {
    if (lat === r.lat) return lat;
    const tr = this.track;
    // Dropping in for a change, or coming up to meet one: free to move out of a wheel.
    const changing = (r.role === 'resting' && r.restPhase === 'drop') || r.meeting;
    for (const o of this.order) {
      if (o === r || o.out) continue;
      // Resting and racing riders pass through each other (resting ones still keep out of the way when
      // they can, but a change is never stopped by someone in its gap).
      if (this.ghosts(r, o)) continue;
      const d = tr.delta(r.s, o.s) * tr.scale(tr.wrap(r.s), r.lat);
      // A rider alongside (wheels overlapping) is in the way of a sideways move, and so is one just
      // ahead or behind that you are closing on; one wheel to wheel at the same speed is not (moving
      // over is how you come out of their wheel).
      if (Math.abs(d) > BIKE_LENGTH + 0.4) continue;
      if (changing && Math.abs(d) > BIKE_LENGTH - 0.02 && (d > 0 ? r.v - o.v : o.v - r.v) < 0.3) continue;
      const before = r.lat - o.lat, after = lat - o.lat;
      // Already in line, one on the other's wheel: moving across can't run into them.
      if (Math.abs(before) < SIDE_GAP && Math.abs(d) > BIKE_LENGTH - 0.05) continue;
      if (Math.abs(after) < SIDE_GAP && Math.abs(after) <= Math.abs(before)) {
        // Blocked by a rider alongside: hold the line and let the sideways speed die away.
        r.latV *= 0.5;
        // Settle exactly at the minimum spacing if already overlapping.
        return Math.abs(before) < SIDE_GAP ? r.lat : o.lat + Math.sign(before || 1) * SIDE_GAP;
      }
    }
    return lat;
  }

  /** Keeps wheels apart: a rider can't ride into the back of another. */
  private separate(): void {
    const tr = this.track;
    const act = this.order;
    const n = act.length;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const r = act[i];
        for (let j = 1; j < Math.min(n, 6); j++) {
          const o = act[(i + j) % n];
          const sc = tr.scale(tr.wrap(r.s), r.lat);
          const d = tr.delta(r.s, o.s) * sc;
          if (d > BIKE_LENGTH + 0.5) break;
          // Slightly narrower than the steering limit, so riders settled side by side don't trip it.
          // Partners in a change ride right alongside, closer than anyone else would.
          const pairing = this.madison && r.partnerId === o.spec.id && (r.handWith >= 0 || r.meeting || o.meeting || (r.role === 'resting' && r.restPhase === 'drop') || (o.role === 'resting' && o.restPhase === 'drop'));
          if (d < -0.01 || Math.abs(o.lat - r.lat) >= (pairing ? 0.3 : SIDE_GAP - 0.05)) continue;
          if (this.ghosts(r, o)) continue;   // racing and resting riders pass through each other
          // Side by side (well alongside, not one behind the other) and drifted together: shoulders touch,
          // and they ease apart sideways rather than one being shunted back a bike length.
          if (d < BIKE_LENGTH - 0.4 && !pairing && Math.abs(o.lat - r.lat) > 0.2) {
            const push = (SIDE_GAP - 0.04 - Math.abs(o.lat - r.lat)) / 2, sd = Math.sign(r.lat - o.lat);
            const W = tr.width;
            r.lat = Math.max(0.3, Math.min(W - 0.3, r.lat + sd * push)); o.lat = Math.max(0.3, Math.min(W - 0.3, o.lat - sd * push));
            if (Math.sign(r.latV) === -sd) r.latV *= 0.3;
            if (Math.sign(o.latV) === sd) o.latV *= 0.3;
            continue;
          }
          if (d < BIKE_LENGTH) {
            const deficit = BIKE_LENGTH - d;
            if (deficit > 0.05) this.overlaps++;
            if (deficit > 0.5) { this.bigOverlaps++; this.bigLog.push(`${r.role}/${r.restPhase}/${r.mode} into ${o.role}/${o.restPhase}/${o.mode} ${deficit.toFixed(2)}`); }
            this.worstOverlap = Math.max(this.worstOverlap, deficit);
            if (r === this.player && r.v > o.v) {
              // You run into someone: glance off to the side and keep most of your speed (a little lost
              // per bump), rather than being stopped dead behind them.
              const W = tr.width;
              let side = Math.sign(r.lat - o.lat);
              if (side === 0) side = r.lat < W / 2 ? 1 : -1;
              if ((side > 0 && r.lat > W - 0.7) || (side < 0 && r.lat < 0.5)) side = -side;
              r.lat = Math.max(0.3, Math.min(W - 0.3, r.lat + side * Math.min(0.08, deficit)));
              r.latV = side * Math.max(Math.abs(r.latV), 1.4);
              // Out of their wheel (so you come clear rather than staying tangled with them).
              r.s -= deficit / sc;
              if (this.t - r.bumpAt > 0.6) { r.bumpAt = this.t; r.v = Math.max(o.v, r.v - 0.6); }
            } else if (this.t - r.slungAt < 3 && r.v > o.v && this.t - o.slungAt >= 3 && o !== this.player && this.moveAside(o, r)) {
              // Just slung into the race: he has the right of way. Whoever is in front (a rider just
              // relieved, another pair's change) is moved aside (above), and he keeps his speed.
              r.s -= deficit / sc;
            } else {
              r.s -= deficit / sc;
              r.v = Math.min(r.v, o.v);
            }
          }
        }
      }
    }
  }

  /**
   * Moves o sideways out of r's way, a little (to whichever side has room, not into anyone riding
   * alongside). False if there is no room either side.
   */
  private moveAside(o: Rider, r: Rider): boolean {
    const tr = this.track, W = tr.width;
    const pref = Math.sign(o.lat - r.lat) || (o.role === 'racing' ? -1 : 1);
    const push = Math.min(0.12, SIDE_GAP - Math.abs(o.lat - r.lat) + 0.02);
    for (const side of [pref, -pref]) {
      const lat = o.lat + side * push;
      if (lat < 0.3 || lat > W - 0.3) continue;
      let room = true;
      for (const x of this.riders) {
        if (x === o || x === r || x.out) continue;
        if (Math.abs(x.lat - lat) < SIDE_GAP && Math.abs(tr.delta(o.s, x.s) * tr.scale(tr.wrap(o.s), o.lat)) < BIKE_LENGTH + 0.2) { room = false; break; }
      }
      if (!room) continue;
      o.lat = lat;
      o.latV = side * Math.max(side * o.latV, 1.0);
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ referee

  private referee(): void {
    const lap = this.lap;
    const act = this.active;
    // The gun: one neutral lap, then the race starts when the front of the line reaches the start line.
    if (!this.started) {
      if (Math.max(...act.map(r => r.s)) >= 0) {
        this.started = true;
        for (const r of act) { r.mode = 'ride'; this.assignLaunch(r); }
        this.log('gun', 'The race is on');
      }
      return;
    }
    const groups = this.groupsCache.length ? this.groupsCache : this.groups();
    const bunch = this.mainBunch();
    const racers = this.racers;
    // Lap gains and losses, relative to the main bunch (not behind the dernies).
    if (bunch.length >= 2 && this.config.type !== 'derny' && !this.teamElim) {
      const tail = this.rel(bunch[bunch.length - 1]);
      const head = this.rel(bunch[0]);
      for (const r of racers) {
        if (r.finishedAt !== null || bunch.includes(r)) continue;
        const rel = this.rel(r);
        if (rel - tail >= lap - 4) {
          this.addLaps(r, 1);
          if (this.scored) this.award(r, 20);
          this.log('lapGained', `${r.spec.name} gains a lap`, r);
        } else if (head - rel >= lap + 3 && (groups.find(g => g.includes(r))?.length ?? 1) < Math.max(4, bunch.length * 0.6)) {
          // Lapped once the front of the bunch has gone past, so the rider then sits in the group, not ahead of it.
          // Only a rider or small group is lapped; a split into two big groups is just a split.
          this.addLaps(r, -1);
          if (this.scored) this.award(r, -20);
          this.log('lapLost', `${r.spec.name} loses a lap`, r);
          if (this.config.type === 'scratch' && !r.spec.isPlayer) {
            r.out = true; this.pulledCount++;
            this.log('pulled', `${r.spec.name} is pulled from the race`, r);
          }
        }
      }
    }

    if (this.config.type === 'elimination') { this.eliminate(); return; }
    if (this.teamElim) this.eliminateTeam();
    // Bell and sprints.
    const leadRel = Math.max(...racers.filter(r => r.finishedAt === null).map(r => this.rel(r)), -Infinity);
    if (this.hasSprints) {
      const every = this.config.sprintEvery * lap;
      for (let k = 1; k <= this.sprintCount; k++) {
        const line = k * every;
        if (!this.bellRung.has(k) && leadRel >= line - lap && leadRel < line) {
          this.bellRung.add(k);
          this.log('bell', k === this.sprintCount && line >= this.distance - 1 ? 'Bell: final lap' : `Bell: sprint ${k}`);
        }
      }
    } else if (!this.bellRung.has(0) && leadRel >= this.distance - lap) {
      this.bellRung.add(0);
      this.log('bell', 'Bell: final lap');
    }

    for (const r of racers) {
      if (r.finishedAt !== null) continue;
      const rel = this.rel(r);
      const prev = rel - r.v * 0.05;
      // Intermediate sprint lines.
      if (this.hasSprints) {
        const every = this.config.sprintEvery * lap;
        const k = Math.floor(rel / every);
        if (k >= 1 && k <= this.sprintCount && Math.floor(prev / every) < k) this.sprintCross(r, k);
      }
      // (A team elimination is only over once it is down to two teams.)
      if (rel >= this.distance && !(this.teamElim && this.riders.filter(o => !o.out && o.role === 'racing').length > 2)) {
        r.finishedAt = this.t;
        r.finishOrder = ++this.finishCount;
        r.mode = 'done';
        const pt = this.partner(r);
        if (pt) pt.mode = 'done';
        // A rider who has gained a lap is ahead of everyone in the bunch they joined, whoever wins
        // the sprint over the line: laps first, then the order across the line.
        r.finishPlace = this.placeAtFinish(r);
        this.log('finish', `${r.spec.name} ${this.config.type === 'points' ? 'crosses the line' : 'finishes'} ${ordinal(this.config.type === 'points' ? r.finishOrder : r.finishPlace)}`, r);
      }
    }
    const left = racers.filter(r => r.finishedAt === null);
    const first = racers.filter(r => r.finishedAt !== null).map(r => r.finishedAt!);
    if (!left.length || (first.length && this.t - Math.min(...first) > 90)) this.finished = true;
  }

  private sprintCross(r: Rider, k: number): void {
    while (this.sprintResults.length < k) this.sprintResults.push([]);
    const list = this.sprintResults[k - 1];
    if (list.includes(r.spec.id)) return;
    list.push(r.spec.id);
    const final = k === this.sprintCount;
    const golden = k === this.config.goldenSprint;
    const pts = [5, 3, 2, 1][list.length - 1];
    if (pts) {
      this.award(r, final ? pts * 2 : pts);
      if (list.length === 1) {
        if (golden) this.goldenWinner = r.spec.id;
        this.log('sprint', golden ? `${r.spec.name} wins the Golden Sprint` : `${r.spec.name} wins sprint ${k}${final ? ' (double points)' : ''}`, r);
      }
    }
  }

  /** Where a rider finishing now ends up: behind anyone on more laps (finished or not), behind those on
   *  the same laps who crossed first, ahead of everyone on fewer laps. */
  private placeAtFinish(r: Rider): number {
    if (this.madison) {
      const st = this.teamStandings();
      return (st.find(x => x.rider === r || x.partner === r)?.place) ?? r.finishOrder;
    }
    if (this.config.type === 'points') return r.finishOrder;
    let ahead = 0;
    for (const o of this.riders) {
      if (o === r || o.out || o.role !== 'racing') continue;
      if (o.laps > r.laps || (o.laps === r.laps && o.finishedAt !== null && o.finishOrder < r.finishOrder)) ahead++;
    }
    return ahead + 1;
  }

  /** Points and laps belong to the team in a madison, so both partners carry them. */
  private award(r: Rider, pts: number): void {
    r.points += pts;
    const p = this.partner(r);
    if (p) p.points += pts;
  }

  private addLaps(r: Rider, n: number): void {
    r.laps += n;
    const p = this.partner(r);
    if (p) p.laps += n;
  }

  private assignLaunch(r: Rider): void {
    const rt = r.spec.ratings;
    const rand = this.rand;
    // Sprinters wait for the last 200 m; others go long.
    const base = r.spec.type === 'sprinter' ? 210 : r.spec.type === 'engine' ? 330 : 250;
    r.launch = base + (rand() - 0.5) * 80 + (rt.explosive - 50) * -0.6 + (rt.endurance - 50) * 0.6;
  }

  // ------------------------------------------------------------------ elimination

  /** Every so many laps, once the whole field is over the line, the last rider across it is out. */
  private eliminate(): void {
    const every = Math.max(1, this.config.sprintEvery) * this.lap;
    // (After a few neutral laps, if asked for.)
    if (!this.elimLine) this.elimLine = (this.config.elimStart ?? 0) * this.lap + every;
    const left = this.racers.filter(r => r.finishedAt === null);
    if (left.length <= 1) {
      const w = left[0];
      if (w && w.finishedAt === null) {
        w.finishedAt = this.t; w.finishPlace = 1; w.finishOrder = 1; w.mode = 'done';
        this.log('finish', `${w.spec.name} wins the elimination`, w);
      }
      if (!w || this.t - (w.finishedAt ?? this.t) > 4) this.finished = true;
      return;
    }
    const lead = Math.max(...left.map(r => this.rel(r)));
    if (!this.bellRung.has(this.elimLine) && lead >= this.elimLine - this.lap && lead < this.elimLine) {
      this.bellRung.add(this.elimLine);
      this.log('bell', 'Bell: elimination');
    }
    const last = left.reduce((a, b) => (this.rel(b) < this.rel(a) ? b : a));
    if (this.rel(last) < this.elimLine) return;
    last.out = true; last.finishPlace = left.length; last.finishedAt = this.t; last.mode = 'done';
    this.log('eliminated', `${last.spec.name} is eliminated`, last);
    this.elimLine += every;
    if (left.length === 2) {
      const w = left.find(r => r !== last)!;
      w.finishedAt = this.t; w.finishPlace = 1; w.finishOrder = 1; w.mode = 'done';
      this.log('finish', `${w.spec.name} wins the elimination`, w);
    }
  }

  /**
   * Team elimination: once the race is going, every few laps the team whose rider in the race is last
   * over the line is out, both partners. With two teams left the race runs on to the end of the next
   * lap plus one, and they sprint it out.
   */
  private eliminateTeam(): void {
    const every = (this.config.elimEvery ?? 5) * this.lap;
    if (!this.elimLine) this.elimLine = (this.config.elimStart ?? 5) * this.lap + every;
    const teamsLeft = this.riders.filter(r => !r.out && r.role === 'racing').length;
    if (teamsLeft <= 2) return;
    const left = this.racers.filter(r => r.finishedAt === null);
    if (!left.length) return;
    const lead = Math.max(...left.map(r => this.rel(r)));
    if (!this.bellRung.has(-this.elimLine) && lead >= this.elimLine - this.lap && lead < this.elimLine) {
      this.bellRung.add(-this.elimLine);
      this.log('bell', 'Bell: elimination');
    }
    // The last team over: its rider in the race (or the one about to hand over) furthest back.
    const last = left.reduce((a, b) => (this.rel(b) < this.rel(a) ? b : a));
    if (this.rel(last) < this.elimLine) return;
    const p = this.partner(last);
    for (const x of [last, p]) {
      if (!x) continue;
      x.out = true; x.finishPlace = teamsLeft; x.finishedAt = this.t; x.mode = 'done'; x.handWith = -1;
    }
    this.teamsOut.push(last.spec.id);
    this.log('eliminated', `${last.spec.name}${p ? ` and ${p.spec.name}` : ''} are eliminated`, last);
    this.elimLine += every;
    if (teamsLeft - 1 === 2) {
      // Two teams left: the finish is the end of the lap after next, and they sprint for it.
      const laps = Math.ceil(lead / this.lap) + 2;
      this.config.laps = laps;
      this.log('bell', 'Two teams left: they sprint it out');
    }
  }

  // ------------------------------------------------------------------ team time trial

  /**
   * Your partner leads you round from a slow roll, winding it up over a lap and a half to a little over
   * the speed you can hold, then swings up the track just before the line: from there you are on your
   * own for one or two flying laps against the clock.
   */
  private stepTtt(dt: number): void {
    this.t += dt;
    this.neighbours();
    const you = this.riders.find(r => r.spec.id === 0) ?? this.riders[1];
    const lead = this.partner(you) ?? this.riders[0];
    const tr = this.track;
    // The partner.
    const swingAt = -Math.min(45, this.lap * 0.18);
    if (lead.mode !== 'swing' && lead.s >= swingAt) {
      lead.mode = 'swing';
      this.started = true;
      this.log('go', `${lead.spec.name} swings off: go!`, lead);
    }
    if (lead.mode === 'swing') {
      lead.power = Math.min(lead.available(), lead.cp * 0.3);
      this.steerTowards(lead, this.lineFollowLat(lead, 3.8), 2.5, dt);
    } else {
      const ramp = Math.max(0.35, Math.min(1, (lead.s + this.lap * 1.6) / (this.lap * 1.15)));
      let a = Math.max(-1, Math.min(1.5, 0.9 * (this.tttTop * ramp - lead.v)));
      // Don't ride away from you.
      const back = tr.delta(you.s, lead.s) * tr.scale(tr.wrap(lead.s), lead.lat) - BIKE_LENGTH;
      if (back > 4) a = Math.min(a, -0.4);
      // And go with you if you push on his wheel.
      if (back < 1.2 && you.v > lead.v - 0.3) a = Math.max(a, Math.min(2.0, (you.v + 0.5 - lead.v) * 1.5));
      lead.power = Math.max(0, Math.min(lead.available() * 1.05, this.needed(lead, lead.v, a)));
      this.steerTowards(lead, this.lineFollowLat(lead, 0.45), 2.5, dt);
    }
    this.energy(lead, dt);
    // You: your own legs (or the trainer); on the wheel until the swing, then hold the black line.
    if (you.spec.isPlayer) this.control(you, dt);
    else {
      // The computer riding your bike: on the wheel, then the speed you can hold for two laps.
      const v = lead.mode === 'swing' ? this.tttTop / 1.02 : lead.v;
      const g = tr.delta(you.s, lead.s) * tr.scale(tr.wrap(you.s), you.lat) - BIKE_LENGTH;
      const a = lead.mode === 'swing' ? 0.8 * (v - you.v) : 0.6 * (g - 0.4) + 0.9 * (lead.v - you.v);
      you.power = Math.max(0, Math.min(you.available(), this.needed(you, you.v, Math.max(-2, Math.min(2, a)))));
      this.energy(you, dt);
    }
    // Not steering: on your partner's line until the swing, then the black line.
    if (this.input.steer === 0) this.steerTowards(you, this.lineFollowLat(you, lead.mode === 'swing' ? 0.45 : lead.lat), 2.5, dt);
    for (const r of this.riders) { r.prevS = r.s; r.prevLat = r.lat; }
    const before = you.s;
    for (const r of this.riders) this.move(r, dt);
    this.separate();
    // The clock: interpolated to the moment you cross each line.
    const cross = (line: number) => before < line && you.s >= line ? this.t - dt * (you.s - line) / Math.max(1e-6, you.s - before) : null;
    const t0 = cross(0);
    if (t0 !== null && this.tttStart === null) this.tttStart = t0;
    const t1 = cross(this.lap);
    if (t1 !== null && this.tttLaps > 1 && this.tttStart !== null && this.tttSplit === null) {
      this.tttSplit = t1 - this.tttStart;
      this.log('split', `Lap 1: ${this.tttSplit.toFixed(2)} s`, you);
      this.log('bell', 'Bell: final lap');
    }
    const t2 = cross(this.tttLaps * this.lap);
    if (t2 !== null && this.tttStart !== null && this.tttTime === null) {
      this.tttTime = t2 - this.tttStart;
      you.finishedAt = this.t; you.finishOrder = 1; you.finishPlace = 1;
      this.log('finish', `${you.spec.name}: ${this.tttTime.toFixed(2)} s`, you);
    }
    if (this.tttTime !== null && this.t - you.finishedAt! > 3) this.finished = true;
    // Ease off after the line.
    if (this.tttTime !== null) you.mode = 'done';
  }

  /**
   * Team time trial results: your time against the other teams' (each team's stronger rider, worked out
   * from their power and reserve, give or take a little), fastest first.
   */
  tttResults(teams: RiderSpec[][]): { team: RiderSpec[]; time: number; you: boolean }[] {
    const rand = rng(this.config.seed ^ 0x7777);
    const out = teams.map(team => {
      const you = team.some(sp => sp.id === 0);
      if (you) return { team, time: this.tttTime ?? Infinity, you };
      // Nobody paces two laps perfectly, or rides exactly on the measurement line.
      const best = Math.min(...team.map(sp => flyingTime(sp, this.lap, this.tttLaps))) * 1.05;
      return { team, time: best * (1 + (rand() - 0.5) * 0.03), you };
    });
    return out.sort((a, b) => a.time - b.time);
  }

  /** The lateral speed that takes a rider to a line (for the simple controllers). */
  private lineFollowLat(r: Rider, target: number): number {
    return Math.max(-0.8, Math.min(0.8, (target - r.lat) * 1.2));
  }

  // ------------------------------------------------------------------ derny

  /** You ask your derny pilot for more (+) or less (-) pace, in km/h. Returns the pace now asked for. */
  askPace(kmh: number): number {
    this.dernyAsk = Math.max(30 / 3.6, Math.min(80 / 3.6, this.dernyAsk + kmh / 3.6));
    return this.dernyAsk * 3.6;
  }

  /** Your derny, in a derny race. */
  get myDerny(): Derny | undefined { return this.dernies.find(d => d.rider.spec.id === 0); }

  private stepDerny(dt: number): void {
    this.t += dt;
    this.neighbours();
    const tr = this.track;
    const lead = Math.max(...this.riders.map(r => this.rel(r)));
    const f = Math.max(0, Math.min(1, lead / this.distance));
    const avgCp = this.riders.reduce((a, r) => a + r.cp, 0) / this.riders.length;
    // The pilots.
    for (const d of this.dernies) {
      const r = d.rider;
      const mine = r.spec.isPlayer;     // yours answers to you; when the computer rides your bike, it pilots itself
      if (r.finishedAt !== null) { d.targetV = Math.max(6, r.v - 1); d.targetLat = 4.2; }
      else if (!this.started) { d.targetV = NEUTRAL_SPEED; d.targetLat = 0.6; }
      else {
        if (mine) d.targetV = this.dernyAsk;
        else {
          // The race winds up from about 50 to 64 km/h, faster for the stronger riders, with bursts to
          // move up, and flat out (about 70) over the last two laps.
          const strength = (r.cp / avgCp - 1) * 1.5;
          const lastLaps = this.distance - this.rel(r) < this.lap * 2.2 ? 5 : 0;
          d.targetV = (50 + 14 * f + lastLaps) / 3.6 * (1 + 0.04 * strength);
          if (this.t > d.surgeUntil + 12 && this.rand() < dt / 25) { d.surgeUntil = this.t + 8 + this.rand() * 8; d.surge = (2 + this.rand() * 3) / 3.6; }
          if (this.t < d.surgeUntil) d.targetV += d.surge;
          // Tiring: a rider with an empty reserve can't hold the top speeds.
          if (r.reserve < 0.15) d.targetV = Math.min(d.targetV, r.v + 0.2);
        }
        // Mind your rider. Yours looks back every half lap: you on the roller, and he lets the pace go
        // up towards what you asked, a little at a time (about 3 km/h a look); a gap opening and he
        // eases off a touch so you come back up; off the back and he sits up and waits for you, a
        // little slower than you are riding, until you are back on. He never just rides away.
        const g = d.gap();
        if (mine) {
          if (Number.isNaN(d.lookAt)) { d.lookAt = d.s; d.capV = d.v + 6 / 3.6; }
          if (d.s - d.lookAt >= this.lap / 2 || (g > 1.5 && d.seen !== 'dropped')) {
            d.lookAt = d.s;
            if (g <= 0.35) { d.seen = 'on'; d.capV = Math.max(d.v, d.capV) + 3 / 3.6; }
            else if (g <= 1.5) { d.seen = 'gapped'; d.capV = Math.min(d.capV, d.v) - 1 / 3.6; }
            else { d.seen = 'dropped'; d.capV = r.v - 1.5 / 3.6; }
          }
          // Waiting: once you are back on, he picks it up again at the next look.
          if (d.seen === 'dropped') d.capV = Math.min(d.capV, r.v - (g > 0.5 ? 1.5 / 3.6 : 0));
          d.targetV = Math.min(d.targetV, Math.max(6, d.capV));
        } else if (g > 1.4) d.targetV = Math.min(d.targetV, r.v + 0.2);
        // The pair ahead: go round it if quicker, otherwise sit behind it.
        d.passing = false;
        let ahead: { d: Derny; gap: number } | null = null;
        for (const o of this.dernies) {
          if (o === d || o.rider.finishedAt !== null) continue;
          const back = tr.delta(d.s, o.rider.s) * tr.scale(tr.wrap(d.s), d.lat) - 1.0;   // to the other rider's back wheel
          if (back < -1.5 || back > 8) continue;
          if (Math.abs(o.lat - d.lat) > 1.15 && Math.abs(o.rider.lat - d.lat) > 1.15) continue;
          if (!ahead || back < ahead.gap) ahead = { d: o, gap: back };
        }
        if (ahead) {
          if (d.targetV > ahead.d.v + 0.25) { d.passing = true; d.targetLat = Math.max(ahead.d.lat, ahead.d.rider.lat) + 1.35; }
          else d.targetV = Math.min(d.targetV, ahead.d.v - 0.1 + Math.max(0, ahead.gap - 2) * 0.3);
        }
        if (!d.passing) {
          // Back down to the black line once there is nobody below.
          // (Another pair anywhere alongside you or your rider, the pilot or the rider, keeps you up.)
          const below = this.dernies.some(o => {
            if (o === d) return false;
            const ds = tr.delta(d.s, o.s), rs = tr.delta(d.s, o.rider.s);
            return (o.lat < d.lat - 0.3 && Math.abs(ds) < 7) || (o.rider.lat < d.lat - 0.3 && rs > -DERNY_TAIL - 5 && rs < 3)
              || (Math.abs(o.lat - d.lat) < 0.8 && ds > -DERNY_TAIL - 4 && ds < 4) || (Math.abs(o.rider.lat - d.lat) < 0.8 && rs > -DERNY_TAIL - 4 && rs < 3);
          });
          d.targetLat = below ? d.lat : 0.6;
        }
      }
      const a = Math.max(-1.2, Math.min(0.8, (d.targetV - d.v) * 0.8));
      const v0 = d.v;
      d.v = Math.max(0, d.v + a * dt);
      d.accel = (d.v - v0) / dt;
      d.latV += (Math.max(-0.7, Math.min(0.7, (d.targetLat - d.lat) * 1.0)) - d.latV) * Math.min(1, dt * 3);
    }
    // The riders: on their derny's wheel (you: your legs or trainer, and your steering).
    for (const r of this.riders) {
      const d = this.dernies.find(x => x.rider === r)!;
      const g = d.gap();
      if (r.spec.isPlayer) {
        const inp = this.input;
        let want: number;
        if (inp.power !== undefined) { want = inp.power; r.sprinting = inp.power > r.cp * 1.8; }
        else if (inp.sprint) { want = r.available(); r.sprinting = true; }
        else if (inp.follow || !this.started) want = Math.min(this.dernyFollow(r, d, g), this.started ? r.cp * 1.6 : r.cp);
        else want = r.cp * inp.effort;
        r.power = Math.max(0, Math.min(want, inp.power !== undefined ? 3000 : r.available()));
        // On your own legs (a trainer, or your own effort) the steering is yours: keep yourself in the
        // pocket right behind the pilot, or lose the shelter. Riding the wheel automatically, it is kept.
        const auto = inp.follow && inp.power === undefined;
        const wantLatV = inp.steer !== 0 ? inp.steer * 0.7 : auto || !this.started ? Math.max(-0.8, Math.min(0.8, (d.lat - r.lat) * 1.5)) : 0;
        if (inp.steer !== 0) this.lastSteer = this.t;
        this.steerTowards(r, wantLatV, 2.5, dt);
      } else {
        r.sprinting = false;
        if (r.finishedAt !== null) { r.power = r.cp * 0.4; this.steerTowards(r, this.lineFollowLat(r, 4.0), 2, dt); }
        else {
          r.power = Math.max(0, Math.min(r.available(), this.dernyFollow(r, d, g)));
          // Pros sit right on the roller: a computer rider with the strength left holds it within
          // DERNY_MAX_GAP (and works out the watts that costs, so the reserve still pays for it).
          if (g > DERNY_MAX_GAP && r.reserve > 0.03) { r.s = d.s - DERNY_TAIL - DERNY_MAX_GAP; r.v = Math.max(r.v, d.v); }
          this.steerTowards(r, Math.max(-0.9, Math.min(0.9, (d.lat - r.lat) * 1.6)), 2.5, dt);
        }
      }
      this.energy(r, dt);
      r.draft = Math.max(r.draft, dernyDraft(this.dernies, r, d, g));
    }
    for (const r of this.riders) { r.prevS = r.s; r.prevLat = r.lat; }
    for (const d of this.dernies) { d.prevS = d.s; d.prevLat = d.lat; }
    for (const r of this.riders) this.move(r, dt);
    for (const d of this.dernies) {
      const u = tr.wrap(d.s);
      d.lat = Math.max(0.3, Math.min(tr.width - 0.6, d.lat + d.latV * dt));
      d.s += d.v * dt / tr.scale(u, d.lat);
    }
    this.separate();
    // Nobody rides into a derny's roller: their own or anyone else's.
    for (const r of this.riders) {
      for (const d of this.dernies) {
        const g = d.s - r.s - DERNY_TAIL;
        if (g > 0.02 || g < -2.5) continue;
        if (d.rider !== r && Math.abs(d.lat - r.lat) > 0.6) continue;
        // (Someone else's derny only when you come up onto its roller from behind, not one already
        // alongside or overlapping you: that is the pilots' business, sorted out by them.)
        if (d.rider === r || g > -0.3) { r.s = d.s - DERNY_TAIL - 0.02; r.v = Math.min(r.v, d.v); }
      }
    }
    this.referee();
  }

  /** What a paced rider pushes to sit just behind the roller. */
  private dernyFollow(r: Rider, d: Derny, g: number): number {
    let a = 0.8 * d.accel + 0.6 * (g - DERNY_GAP) + 1.0 * (d.v - r.v);
    if (g < 0.03) a = Math.min(a, -1);
    a = Math.max(-2.5, Math.min(g > 3 ? 1.2 : 2.5, a));
    return this.needed(r, r.v, a);
  }

  /** Madison: one line per pair, shown under whichever partner is in the race. */
  private teamStandings(): Standing[] {
    const finalSprint = this.sprintResults[this.sprintCount - 1] ?? [];
    const seen = new Set<number>();
    const teams: { rider: Rider; partner: Rider }[] = [];
    for (const r of this.riders) {
      if (seen.has(r.spec.id)) continue;
      const p = this.partner(r);
      if (!p) continue;
      seen.add(r.spec.id); seen.add(p.spec.id);
      const lead = r.finishedAt !== null || (r.role === 'racing' && p.finishedAt === null) ? r : p;
      teams.push({ rider: lead, partner: lead === r ? p : r });
    }
    const finishRank = (r: Rider) => (r.finishedAt !== null ? r.finishOrder : 1000 - this.rel(r) / 10);
    // (Team elimination: the teams still in first, in the order they finish; then the teams out, last out first.)
    const outPlace = (t: { rider: Rider }) => (t.rider.out ? t.rider.finishPlace || 999 : 0);
    teams.sort((a, b) => outPlace(a) - outPlace(b)
      || b.rider.points - a.rider.points
      || rank(finalSprint, a.rider, a.partner) - rank(finalSprint, b.rider, b.partner)
      || finishRank(a.rider) - finishRank(b.rider));
    return teams.map((t, i) => ({
      rider: t.rider, partner: t.partner, place: i + 1, laps: t.rider.laps, points: t.rider.points,
      note: t.rider.out ? 'Out' : t.rider.laps > 0 ? `+${t.rider.laps} lap${t.rider.laps > 1 ? 's' : ''}` : t.rider.laps < 0 ? `${t.rider.laps} lap${t.rider.laps < -1 ? 's' : ''}` : '',
    }));
  }

  standings(): Standing[] {
    if (this.madison) return this.teamStandings();
    if (this.config.type === 'elimination') {
      const rs = [...this.riders].sort((a, b) => (a.finishPlace || 0) - (b.finishPlace || 0) || this.rel(b) - this.rel(a));
      const still = rs.filter(r => !r.finishPlace);
      const done = rs.filter(r => r.finishPlace).sort((a, b) => a.finishPlace - b.finishPlace);
      return [...still, ...done].map((r, i) => ({ rider: r, place: i + 1, laps: 0, points: 0, note: r.out ? 'Out' : '' }));
    }
    if (this.config.type === 'ttt') {
      const you = this.riders.find(r => r.spec.id === 0) ?? this.riders[1];
      const t = this.tttTime ?? (this.tttStart !== null ? this.t - this.tttStart : null);
      return [{ rider: you, partner: this.partner(you), place: 1, laps: 0, points: 0, note: t === null ? 'Lead-in' : `${t.toFixed(2)} s` }];
    }
    const rs = [...this.riders];
    const finalSprint = this.sprintResults[this.sprintCount - 1] ?? [];
    const finishRank = (r: Rider) => (r.finishedAt !== null ? r.finishOrder : 1000 - this.rel(r) / 10);
    if (this.config.type === 'points') {
      rs.sort((a, b) => b.points - a.points
        || rank(finalSprint, a) - rank(finalSprint, b)
        || finishRank(a) - finishRank(b));
    } else {
      rs.sort((a, b) => Number(a.out) - Number(b.out) || b.laps - a.laps || finishRank(a) - finishRank(b));
    }
    return rs.map((r, i) => ({
      rider: r, place: i + 1, laps: r.laps, points: r.points,
      note: r.out ? 'Pulled' : r.laps > 0 ? `+${r.laps} lap${r.laps > 1 ? 's' : ''}` : r.laps < 0 ? `${r.laps} lap${r.laps < -1 ? 's' : ''}` : '',
    }));
  }
}

function rank(list: number[], r: Rider, partner?: Rider): number {
  if (partner) return Math.min(rank(list, r), rank(list, partner));
  const i = list.indexOf(r.spec.id);
  return i < 0 ? 999 : i;
}

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export { SPRINTER_LAT };
