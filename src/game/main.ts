// The Race tab: race setup, the 3D race with its HUD, and results.

import { Track, BAND_WIDTH, TRACK_WIDTH, TRACKS, TrackId } from './track';
import { RideRecorder, rideFit, rideFileName } from './fitFile';
import { buildField, buildPlayer, development, FieldSettings, PlayerNumbers, RiderSpec, WHEEL_CIRCUMFERENCE } from './roster';
import { Race, RaceType, ordinal, Rider, RaceEvent } from './race';
import { VeloScene, Quality, LeaderMark } from './scene';
import { Sound } from './sound';
import { Announcer, naturalVoice, voiceFor } from './announcer';
import { streetCrowd } from './street';
import { devices, gearResistance, gearPower, TargetSender, TrainerGearing, ResistanceSender } from './trainerLink';
import { EVENTS, ONE_HOUR, SIX_DAY, EventKind, Program, ProgramEvent, Team, EventResult, WHO_TEXT, raceFor, eventMinutes, lengthText, makeTeams, ridersFor, scoreEvent, classification } from './sixday';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

interface Setup {
  type: RaceType; laps: number; sprintEvery: number; size: number;
  /** A six-day event ridden on its own (a single race), at its usual length; null: the race type above. */
  event?: EventKind | null;
  rangeLo: number; rangeHi: number; aggression: number; ring: number; sprocket: number;
  autopilot: boolean; quality: 'high' | 'medium' | 'low'; mirror: boolean; track: TrackId;
  /** Race at professional speed: everyone (you included) scaled up to a pro's power, your real watts shown. */
  proSpeed: boolean;
  /** 'standard': the fixed field you measure yourself against; 'matched': built round your FTP each race. */
  field: 'standard' | 'matched';
  /** How heavy the trainer feels, percent of what the gear and the air would charge (100: exact). */
  feel: number;
  /** 2: the 0.38 defaults (a pro's gear) have been applied once. */
  gearVersion?: number;
  /** One race, or a six-day night: a programme of events. */
  mode: 'single' | 'sixday';
  program: Program;
  /** Which built-in programme the saved one started from (2: the six-day programme of 0.36). */
  programVersion?: number;
  /** The announcer: a natural (neural) voice, the classic eSpeak one, or none. */
  voice: 'natural' | 'classic' | 'off';
}

/** A six-day night in progress. */
interface Evening {
  program: Program;
  /** Which built-in programme the saved one started from (2: the six-day programme of 0.36). */
  programVersion?: number;
  teams: Team[];
  /** The event being ridden (or next up). */
  idx: number;
  phase: 'race' | 'break' | 'done';
  /** Seconds since the evening began, for the one ride file. */
  clock: number;
  breakLeft: number;
  lastTick: number;
  recorder: RideRecorder;
  start: Date;
  saved: boolean;
  /** What happened in the last break's events (yours, and your partner's simulated ones). */
  shown: { ev: ProgramEvent; results: EventResult[] }[];
  /** Your partner's events raced before your first one: shown at the first break. */
  carry: { ev: ProgramEvent; results: EventResult[] }[];
}
const SETUP_KEY = 'velodrome.raceSetup';
/** A touch screen (phone, tablet): on-screen controls and tilt steering, a compact HUD, lighter graphics. */
const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

const DEFAULT_SETUP: Setup = { type: 'scratch', laps: 20, sprintEvery: 10, size: 16, rangeLo: 92, rangeHi: 106, aggression: 50, ring: 54, sprocket: 14, autopilot: false, quality: TOUCH ? 'low' : 'high', mirror: true, track: 'standard', mode: 'single', proSpeed: true, field: 'standard', feel: 125, gearVersion: 2, program: structuredClone(SIX_DAY), programVersion: 2, voice: 'natural' };
// Longest races, in km (full UCI distances), turned into laps for each track.
const MAX_KM: Record<RaceType, number> = { scratch: 15, points: 40, madison: 60, elimination: 15, ttt: 1, derny: 30 };
const maxLaps = (type: RaceType, track: TrackId) => TRACKS[track].path ? 40   // a crit final: up to 40 km
  : Math.max(20, Math.floor(MAX_KM[type] * 1000 / TRACKS[track].lap / 10) * 10);
const RACE_NAMES: Record<RaceType, string> = { scratch: 'Scratch race', points: 'Points race', madison: 'Madison', elimination: 'Elimination', ttt: 'Team time trial', derny: 'Derny race' };

function loadSetup(): Setup {
  try {
    const s: Setup = { ...DEFAULT_SETUP, ...JSON.parse(localStorage.getItem(SETUP_KEY) ?? '{}') };
    if (!(s.track in TRACKS)) s.track = 'standard';
    if (!['single', 'sixday'].includes(s.mode)) s.mode = 'single';
    if (!['natural', 'classic', 'off'].includes(s.voice)) s.voice = 'natural';
    // A programme saved before the six-day programme came in (0.36): start from the real evening.
    if (typeof s.proSpeed !== 'boolean') s.proSpeed = true;
    if (s.field !== 'matched') s.field = 'standard';
    s.feel = Math.max(80, Math.min(200, Number(s.feel) || 125));
    // Before 0.38 the default gear was 50 x 15: too small for the race at pro speed (125 rpm in the
    // bunch). Move an untouched default up to a pro's 54 x 14 once.
    if (s.gearVersion !== 2) { if (s.ring === 50 && s.sprocket === 15) { s.ring = 54; s.sprocket = 14; } s.gearVersion = 2; }
    if (!s.program || !Array.isArray(s.program.events) || s.programVersion !== 2) { s.program = structuredClone(SIX_DAY); s.programVersion = 2; }
    s.program.events = s.program.events.filter(e => e && e.kind in EVENTS);
    s.program.warmDown = Math.max(0, Math.min(10, Number(s.program.warmDown) || 0));
    return s;
  } catch { return { ...DEFAULT_SETUP }; }
}

function loadProfile(): PlayerNumbers | null {
  try {
    const p = JSON.parse(localStorage.getItem('velodrome.profile') ?? 'null');
    if (p && typeof p.ftp === 'number' && typeof p.weight === 'number') return p;
  } catch { /* fall through */ }
  return null;
}

// ---------------------------------------------------------------- the standard field
//
// For measuring yourself over the weeks: the computer riders' strength is fixed once, in watts (from
// your numbers on the day you set it up), and so is the pro-speed scale. After that, only you change:
// get stronger and your watts go further against the same field. Kept in its own storage (not the race
// setup), so new versions of the game keep it; the race physics may still be tuned now and then.

const STANDARD_KEY = 'velodrome.standard';
const HISTORY_KEY = 'velodrome.history';
/** Bumped only if the way the standard field is built has to change (results are kept per version). */
const STANDARD_VERSION = 1;

interface StandardField {
  version: number;
  created: string;
  /** Your numbers on the day: the field is built round these, never your current ones. */
  ref: PlayerNumbers;
  /** The pro-speed scale fixed on the day (1: off). */
  scale: number;
  rangeLo: number; rangeHi: number; aggression: number;
}

interface HistoryEntry { date: string; kind: string; track: string; place: number; of: number; watts: number; ftp: number; standard: number | null }

function loadStandard(): StandardField | null {
  try {
    const x = JSON.parse(localStorage.getItem(STANDARD_KEY) ?? 'null');
    if (x && x.ref && typeof x.ref.ftp === 'number' && typeof x.scale === 'number') return x;
  } catch { /* fall through */ }
  return null;
}

function makeStandard(p: PlayerNumbers, s: Setup): StandardField {
  const f: StandardField = {
    version: STANDARD_VERSION, created: new Date().toISOString(),
    ref: { ftp: p.ftp, weight: p.weight, height: p.height, p5s: p.p5s ?? null, p30s: p.p30s ?? null, p5m: p.p5m ?? null },
    scale: proScale(p, s.proSpeed), rangeLo: s.rangeLo, rangeHi: s.rangeHi, aggression: s.aggression,
  };
  try { localStorage.setItem(STANDARD_KEY, JSON.stringify(f)); } catch { /* storage blocked */ }
  return f;
}

function loadHistory(): HistoryEntry[] {
  try { const h = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]'); return Array.isArray(h) ? h : []; } catch { return []; }
}

function addHistory(e: HistoryEntry): void {
  const h = loadHistory();
  h.push(e);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(h.slice(-500))); } catch { /* storage full */ }
}

/** How fast the trainer's load may build, watts a second (it drops at once). */
const RAMP = 200;
/** How much of the draft your legs feel on the trainer (the race itself counts all of it). */
const DRAFT_FEEL = 0.6;
/** A six-day professional's threshold, watts per kilo: the level the race is scaled up to. */
const PRO_WKG = 5.6;
/** How much the race scales your power (and the field's) to race at pro speed: 1 if you are already there or it is off. */
function proScale(p: PlayerNumbers, on: boolean): number {
  return on ? Math.max(1, PRO_WKG * p.weight / Math.max(50, p.ftp)) : 1;
}
/** Your numbers as the race sees them: every power figure times the scale. */
function scaledProfile(p: PlayerNumbers, k: number): PlayerNumbers {
  const x = (w: number | null | undefined) => (typeof w === 'number' ? w * k : w ?? null);
  return { ...p, ftp: p.ftp * k, p5s: x(p.p5s), p30s: x(p.p30s), p5m: x(p.p5m) };
}

const QUALITY: Record<Setup['quality'], Quality> = {
  high: { pixelRatio: Math.min(2, window.devicePixelRatio || 1), bloom: true, shadows: true },
  medium: { pixelRatio: Math.min(1.5, window.devicePixelRatio || 1), bloom: true, shadows: true },
  low: { pixelRatio: 1, bloom: false, shadows: false },
};

/** Running as the shared web version, inside Claude's page viewer: no Bluetooth, downloads or outside
 *  downloads (the natural voice) there. Opened as a file in Chrome, everything works. */
const WEB_VERSION = (() => { try { return window.self !== window.top; } catch { return true; } })();
const NO_FILES = 'The web version can\'t save ride files. To keep your rides, open the velodrome.html file itself in Chrome.';

class Game {
  setup = loadSetup();
  track = new Track(TRACKS[this.setup.track]);
  scene: VeloScene | null = null;
  race: Race | null = null;
  sound = new Sound();
  running = false;
  paused = false;
  private last = 0;
  private acc = 0;
  private keys = new Set<string>();
  private effort = 0.75;
  private follow = true;
  private seenEvents = 0;
  private ticker: { text: string; until: number }[] = [];
  private banner = { text: '', until: 0 };
  private fps = { frames: 0, since: 0, value: 0, samples: [] as number[] };
  private mapPts: [number, number][] = [];
  private mapBox = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  private hudTimer = 0;
  private resultsShown = false;
  /** This race's ride, for the file saved at the end. */
  private ride: { recorder: RideRecorder; start: Date; saved: boolean } | null = null;
  private powerAvg = 0;
  /** Your real watts over the race, for the record. */
  private raceWatts = { sum: 0, n: 0 };
  /** Pro speed: race watts per real watt (1: off). Your power is multiplied by it going in, divided coming out. */
  private scale = 1;
  /** The paired trainer and strap, as used in this race. */
  private gearing = new TrainerGearing();
  private targetSender = new TargetSender();
  /** The watts the trainer is being held at (ERG), building up at most RAMP a second. */
  private ergWatts = 0;
  private sender = new ResistanceSender();
  private draftFelt = 0;
  private onTrainer = false;
  private trainerLostAt = 0;
  private hr: number | null = null;
  private realCadence: number | null = null;
  /** Braking from your cadence on the trainer, 0 to 1. */
  private brake = 0;
  /** The leaders overlay (L): arrows over the front rider, the points leader and the most laps gained. */
  private showLeaders = false;
  private leaderList: (LeaderMark & { what: string; team: Rider[] })[] = [];
  /** The stadium announcer, over the loudspeakers. */
  private announcer: Announcer | null = null;
  /** In a six-day programme: the event's name on the HUD (e.g. "Madison chase"). */
  private eventLabel: string | null = null;

  init(): void {
    this.renderSetup();
    for (const type of ['scratch', 'points', 'madison'] as RaceType[]) $(`type-${type}`).onclick = () => { this.setup.type = type; this.setup.event = null; this.renderSetup(); };
    for (const b of document.querySelectorAll<HTMLButtonElement>('#single-events button')) b.onclick = () => {
      const kind = b.dataset.event as EventKind;
      this.setup.event = kind; this.setup.type = raceFor({ kind, length: EVENTS[kind].def }, this.track.length).type;
      this.renderSetup();
    };
    for (const id of Object.keys(TRACKS) as TrackId[]) if ($(`track-${id}`)) $(`track-${id}`).onclick = () => {
      // Keep roughly the same distance in km on the new track.
      const km = this.setup.laps * TRACKS[this.setup.track].lap;
      this.setup.track = id;
      const step = TRACKS[id].path ? 5 : 10;
      this.setup.laps = Math.round(km / TRACKS[id].lap / step) * step;
      this.renderSetup();
    };
    const bind = (id: keyof Setup, el: string, num = true) => {
      const input = $<HTMLInputElement | HTMLSelectElement>(el);
      input.oninput = () => {
        const val = input instanceof HTMLInputElement && input.type === 'checkbox' ? input.checked : num ? Number(input.value) : input.value;
        (this.setup as unknown as Record<string, unknown>)[id] = val;
        this.renderSetup();
      };
    };
    bind('laps', 'set-laps'); bind('sprintEvery', 'set-sprints'); bind('size', 'set-size');
    bind('rangeLo', 'set-lo'); bind('rangeHi', 'set-hi'); bind('aggression', 'set-aggr');
    bind('ring', 'set-ring'); bind('sprocket', 'set-sprocket'); bind('autopilot', 'set-auto'); bind('proSpeed', 'set-pro'); bind('feel', 'set-feel');
    for (const id of ['set-field-std', 'set-field-match']) $(id).addEventListener('change', e => { this.setup.field = (e.target as HTMLInputElement).value === 'matched' ? 'matched' : 'standard'; this.renderSetup(); });
    $('set-field-new').onclick = () => {
      const prof = loadProfile();
      if (!prof) return;
      if (!confirm(`Set a new standard field from today's numbers (${Math.round(prof.ftp)} W)? Your results so far stay in the list, but races from now on are against the new field.`)) return;
      makeStandard(prof, this.setup);
      this.renderSetup();
    }; bind('quality', 'set-quality', false);
    bind('voice', 'set-voice', false);
    $('race-start').onclick = () => this.start();
    // Six-day night.
    for (const m of ['single', 'sixday'] as const) $(`mode-${m}`).onclick = () => { this.setup.mode = m; this.renderSetup(); };
    $('sd-events').addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('button');
      const li = b?.closest('li');
      if (!b || !li) return;
      const i = Number(li.dataset.i), ev = this.setup.program.events;
      if (b.dataset.act === 'up' && i > 0) [ev[i - 1], ev[i]] = [ev[i], ev[i - 1]];
      else if (b.dataset.act === 'down' && i < ev.length - 1) [ev[i + 1], ev[i]] = [ev[i], ev[i + 1]];
      else if (b.dataset.act === 'remove') ev.splice(i, 1);
      this.renderSetup();
    });
    $('sd-events').addEventListener('input', e => {
      const input = e.target as HTMLInputElement;
      const li = input.closest('li');
      if (!li) return;
      this.setup.program.events[Number(li.dataset.i)].length = Number(input.value);
      this.renderSetup();
    });
    document.querySelectorAll<HTMLButtonElement>('[data-add]').forEach(b => b.onclick = () => {
      const kind = b.dataset.add as EventKind;
      this.setup.program.events.push({ kind, length: EVENTS[kind].def });
      this.renderSetup();
    });
    $('sd-preset').onclick = () => { this.setup.program = structuredClone(SIX_DAY); this.renderSetup(); };
    $('sd-preset-short').onclick = () => { this.setup.program = structuredClone(ONE_HOUR); this.renderSetup(); };
    $('sd-clear').onclick = () => { this.setup.program.events = []; this.renderSetup(); };
    $<HTMLInputElement>('sd-warm').oninput = () => { this.setup.program.warmDown = Number($<HTMLInputElement>('sd-warm').value); this.renderSetup(); };
    $('sd-go').onclick = () => { if (this.evening?.phase === 'break') this.runNext(); };
    $('sd-end').onclick = () => this.endEvening();
    $('sd-save').onclick = () => this.saveEvening();
    // The profile can change on the Rider tab.
    $('tab-race').addEventListener('click', () => this.renderSetup());
    $('pause-resume').onclick = () => this.setPaused(false);
    // In a six-day night, Restart runs the event again (not the whole evening).
    $('pause-restart').onclick = () => { if (this.evening) this.runNext(); else this.start(); };
    $('pause-quit').onclick = () => this.quit();
    $('results-again').onclick = () => this.start();
    $('results-save').onclick = () => this.saveRide();
    $('results-back').onclick = () => this.quit();
    $('hud-help-toggle').onclick = () => $('hud-help').toggleAttribute('hidden');
    this.wireTouch();
    document.addEventListener('keydown', e => this.key(e, true));
    document.addEventListener('keyup', e => this.key(e, false));
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('resize', () => this.resize());
    this.buildMap();
  }

  /** Track outline for the map. */
  private buildMap(): void {
    this.mapPts = [];
    for (let i = 0; i <= 120; i++) {
      const f = this.track.frame(i / 120 * this.track.length, 1);
      this.mapPts.push([f.x, f.z]);
    }
    const xs = this.mapPts.map(p => p[0]), zs = this.mapPts.map(p => p[1]);
    this.mapBox = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
  }

  // ---------------------------------------------------------------- setup screen

  private voiceUnlisten: (() => void) | null = null;
  /** The natural voice's download, under the Announcer setting; it starts as soon as it's chosen. */
  private showVoice(): void {
    const el = $('voice-status');
    this.voiceUnlisten?.(); this.voiceUnlisten = null;
    if (this.setup.voice !== 'natural') { el.hidden = true; return; }
    if (WEB_VERSION) { el.hidden = false; el.dataset.state = 'failed'; el.textContent = 'The web version can\'t download the natural voice, so the classic voice announces. Open the velodrome.html file in Chrome for the natural one.'; return; }
    const lang = voiceFor(this.setup.track);
    const v = naturalVoice(lang);
    const who = lang === 'nl' ? 'a Flemish voice, for Gent' : lang === 'en-us' ? 'an American voice, for Red Hook' : 'a British voice';
    const draw = () => {
      const st = v.status;
      el.hidden = false;
      el.dataset.state = st.state;
      const mb = (n: number) => Math.round(n / 1e6);
      el.textContent = st.state === 'ready' ? `Natural announcer ready (${who}).`
        : st.state === 'failed' ? `The natural voice couldn't be downloaded (${st.reason ?? 'no connection'}), so the classic voice will announce. It tries again next time.`
        : st.total ? `Getting the natural announcer (${who}): ${mb(st.loaded)} of ${mb(st.total)} MB. Only the first time; the classic voice fills in until it's ready.`
        : `Getting the natural announcer (${who})…`;
    };
    draw();
    this.voiceUnlisten = v.listen(draw);
  }

  private renderSetup(): void {
    const s = this.setup;
    const profile = loadProfile();
    $('race-profile-missing').hidden = !!profile;
    // Where your power comes from in the race.
    const devs = devices(), t = devs?.trainer(), hr = devs?.heartRate();
    $('race-devices').textContent = s.autopilot ? 'The computer rides your bike.'
      : t ? `Power from ${t.name}${t.simulated ? ' (simulated)' : ''}: the trainer feels like your gear, lighter in the draft.${hr ? ` Heart rate from ${hr.name}.` : ''}`
      : `No trainer paired: ride with W/S for power and Space to sprint. Pair your trainer on the Devices tab.${hr ? ` Heart rate from ${hr.name}.` : ''}`;
    $<HTMLButtonElement>('race-start').disabled = !profile;
    // A street circuit (the crit) has no madison: there is nowhere to rest above the race.
    const street = !!TRACKS[s.track].path;
    if (street && s.type === 'madison') s.type = 'scratch';
    $<HTMLButtonElement>('type-madison').disabled = street;
    $('type-madison').title = street ? 'No madison on a street circuit' : '';
    // A six-day event on its own: not on a street circuit; its length is the event's usual one.
    if (street) s.event = null;
    const ev = s.event ?? null;
    $('type-scratch').setAttribute('aria-pressed', String(!ev && s.type === 'scratch'));
    $('type-points').setAttribute('aria-pressed', String(!ev && s.type === 'points'));
    $('type-madison').setAttribute('aria-pressed', String(!ev && s.type === 'madison'));
    for (const b of document.querySelectorAll<HTMLButtonElement>('#single-events button')) { b.setAttribute('aria-pressed', String(b.dataset.event === ev)); b.disabled = street; }
    $('single-event-blurb').textContent = ev ? `${EVENTS[ev].blurb} ${lengthText({ kind: ev, length: EVENTS[ev].def }, TRACKS[s.track].lap, Math.floor(s.size / 2))}.` : '';
    $('laps-row').hidden = !!ev;
    for (const id of Object.keys(TRACKS) as TrackId[]) $(`track-${id}`)?.setAttribute('aria-pressed', String(s.track === id));
    const spec = TRACKS[s.track];
    $('track-blurb').textContent = street ? `${spec.name}, ${spec.place}. ${spec.blurb}`
      : `${spec.name}, ${spec.place}. ${spec.blurb} Banking ${spec.bankStraight}° on the straights, ${spec.bankBend}° in the bends.`;
    const laps = $<HTMLInputElement>('set-laps');
    const max = maxLaps(s.type, s.track);
    // A 1 km crit lap: anything from 5 laps to a full final, in steps of 5.
    const minLaps = street ? 5 : 20, stepLaps = street ? 5 : 10;
    laps.min = String(minLaps); laps.step = String(stepLaps);
    laps.max = String(max);
    s.laps = Math.max(minLaps, Math.min(max, Math.round(s.laps / stepLaps) * stepLaps));
    laps.value = String(s.laps);
    const km = s.laps * spec.lap / 1000;
    $('set-laps-out').textContent = `${s.laps} laps, ${km.toFixed(Math.abs(km - Math.round(km)) < 0.05 ? 0 : 1)} km`;
    $('sprint-row').hidden = s.type === 'scratch' || !!ev;
    s.sprintEvery = Math.max(5, Math.min(s.laps, s.sprintEvery));
    const sprints = $<HTMLInputElement>('set-sprints');
    sprints.max = String(Math.min(20, s.laps));
    sprints.value = String(s.sprintEvery);
    const count = Math.floor(s.laps / s.sprintEvery);
    $('set-sprints-out').textContent = `every ${s.sprintEvery} laps, ${count} sprint${count === 1 ? '' : 's'}`;
    // A madison is ridden in pairs, so the field (with you) is an even number.
    const pairs = s.type === 'madison' || s.mode === 'sixday' || (!!ev && EVENTS[ev].who === 'pair');
    if (pairs && s.size % 2) s.size = Math.min(24, s.size + 1);
    $<HTMLInputElement>('set-size').step = pairs ? '2' : '1';
    $<HTMLInputElement>('set-size').value = String(s.size);
    $('set-size-out').textContent = s.type === 'madison' ? `${s.size / 2} pairs` : `${s.size} riders`;
    if (s.rangeHi < s.rangeLo + 2) s.rangeHi = s.rangeLo + 2;
    $<HTMLInputElement>('set-lo').value = String(s.rangeLo);
    $<HTMLInputElement>('set-hi').value = String(s.rangeHi);
    const ftp = profile?.ftp ?? 250;
    $('set-range-out').textContent = `${s.rangeLo}–${s.rangeHi}% of your FTP: ${Math.round(ftp * s.rangeLo / 100)}–${Math.round(ftp * s.rangeHi / 100)} W`;
    $<HTMLInputElement>('set-aggr').value = String(s.aggression);
    $('set-aggr-out').textContent = s.aggression < 35 ? 'Calm' : s.aggression < 65 ? 'Normal' : 'Aggressive';
    $<HTMLSelectElement>('set-ring').value = String(s.ring);
    $<HTMLSelectElement>('set-sprocket').value = String(s.sprocket);
    $<HTMLInputElement>('set-auto').checked = s.autopilot;
    // The computer riders: the standard field (fixed, to measure yourself against) or matched to you.
    $<HTMLInputElement>('set-field-std').checked = s.field === 'standard';
    $<HTMLInputElement>('set-field-match').checked = s.field === 'matched';
    const std = loadStandard();
    $('set-field-new').hidden = s.field !== 'standard';
    $('set-strength').hidden = s.field === 'standard' && !!std;
    $('set-field-out').textContent = s.field === 'matched'
      ? 'Built round your FTP every race: always a close race, but you can\'t see yourself improve.'
      : !std ? 'Set up the first time you race: the computer riders are fixed from your numbers on that day, and stay the same as you get stronger. New versions of the game keep it.'
      : `Fixed on ${new Date(std.created).toLocaleDateString()} from ${Math.round(std.ref.ftp)} W at ${std.ref.weight} kg (${std.rangeLo}–${std.rangeHi}% of it${std.scale > 1 ? `, racing at ×${std.scale.toFixed(2)} pro speed` : ''}).` +
        (profile ? ` Your FTP now: ${Math.round(profile.ftp)} W (${profile.ftp >= std.ref.ftp ? '+' : ''}${Math.round((profile.ftp / std.ref.ftp - 1) * 100)}%).` : '');
    const hist = loadHistory().slice(-12).reverse();
    $('history-list').innerHTML = hist.length ? hist.map(h => `${new Date(h.date).toLocaleDateString()} · ${h.kind} · <b>${ordinal(h.place)}</b> of ${h.of} · ${h.watts} W avg${h.standard ? '' : ' · matched field'}`).join('<br>') : 'No races yet.';
    $<HTMLInputElement>('set-pro').checked = s.proSpeed;
    // (The standard field keeps the pro-speed scale it was set up with.)
    $<HTMLInputElement>('set-pro').disabled = s.field === 'standard' && !!std;
    $<HTMLInputElement>('set-feel').value = String(s.feel);
    $('set-feel-out').textContent = `${s.feel}%${s.feel === 100 ? ': exactly what the gear and the air charge' : s.feel > 100 ? ': heavier than the race, more to push against' : ': lighter than the race'}`;
    const prof = loadProfile();
    const k = prof ? proScale(prof, true) : 1;
    $('set-pro-out').textContent = s.field === 'standard' && std ? (std.scale > 1 ? `Fixed with the standard field: every watt of yours counts ×${std.scale.toFixed(2)} in the race. The screen and your ride file show your real watts.` : 'Off for the standard field.') : !prof ? '' : k <= 1 ? 'You are at pro level already: nothing to scale.'
      : s.proSpeed ? `Your ${Math.round(prof.ftp)} W races as ${Math.round(prof.ftp * k)} W, and the field with you. The screen and your ride file show your real watts.`
      : `Off: the field is built around your ${Math.round(prof.ftp)} W, at your speed.`;
    $<HTMLSelectElement>('set-quality').value = s.quality;
    $<HTMLSelectElement>('set-voice').value = s.voice;
    this.showVoice();
    const dev = development(s.ring, s.sprocket);
    const rpm = (kmh: number) => Math.round(kmh / 3.6 / dev * 60);
    $('gear-figures').innerHTML =
      `<div><span>Metres per pedal turn</span><strong>${dev.toFixed(2)}</strong></div>` +
      `<div><span>Gear inches</span><strong>${(s.ring / s.sprocket * 27).toFixed(1)}</strong></div>` +
      `<div><span>rpm at 40 / 50 / 60 km/h</span><strong>${rpm(40)} · ${rpm(50)} · ${rpm(60)}</strong></div>`;
    this.renderProgram(street);
    try { localStorage.setItem(SETUP_KEY, JSON.stringify(s)); } catch { /* storage full or blocked */ }
    void WHEEL_CIRCUMFERENCE;
  }

  /** The six-day programme builder on the Race tab. */
  private renderProgram(street: boolean): void {
    const s = this.setup, six = s.mode === 'sixday';
    $('mode-single').setAttribute('aria-pressed', String(!six));
    $('mode-sixday').setAttribute('aria-pressed', String(six));
    $('single-rows').hidden = six;
    $('sixday-rows').hidden = !six;
    $('race-start').textContent = six ? 'Start the evening' : 'Start race';
    if (!six) return;
    const lap = TRACKS[s.track].lap;
    const evs = s.program.events;
    $('sd-events').innerHTML = evs.map((e, i) => {
      const info = EVENTS[e.kind];
      const slider = info.unit === 'fixed' ? `<span>${lengthText(e, lap, s.size / 2)}</span>`
        : `<input type="range" min="${info.min}" max="${info.max}" step="${info.step}" value="${e.length}" aria-label="${info.name} length"><span>${lengthText(e, lap, s.size / 2)}</span>`;
      return `<li data-i="${i}"><span class="n">${i + 1}</span>
        <div class="what"><b>${info.name}<span class="who" data-who="${info.who}">${WHO_TEXT[info.who]}</span></b><small>${info.blurb}</small></div>
        <div class="len">${slider}</div>
        <div class="moves"><button data-act="up" aria-label="Earlier" ${i === 0 ? 'disabled' : ''}>↑</button><button data-act="down" aria-label="Later" ${i === evs.length - 1 ? 'disabled' : ''}>↓</button><button data-act="remove" aria-label="Remove">✕</button></div></li>`;
    }).join('');
    $('sd-empty').hidden = evs.length > 0;
    $<HTMLInputElement>('sd-warm').value = String(s.program.warmDown);
    $('sd-warm-out').textContent = s.program.warmDown ? `${s.program.warmDown} min between events` : 'None: straight on to the next';
    const riding = evs.reduce((a, e) => a + eventMinutes(e, lap, s.size / 2), 0);
    const breaks = Math.max(0, evs.filter(e => e.kind !== 'elimination').length - 1) * s.program.warmDown;
    $('sd-total').textContent = evs.length ? `About ${Math.round(riding + breaks)} min` : '';
    $('sd-total').title = `${Math.round(riding)} min racing, ${breaks} min warm-down`;
    $('sd-street').hidden = !street;
    const profile = loadProfile();
    $<HTMLButtonElement>('race-start').disabled = !profile || street || !evs.length;
    $('set-size-out').textContent = `${s.size / 2} teams of two`;
  }

  // ---------------------------------------------------------------- six-day night

  private evening: Evening | null = null;

  private startEvening(): void {
    const profile = loadProfile();
    if (!profile || !this.setup.program.events.length) return;
    const s = this.setup;
    if (this.track.spec.id !== s.track) { this.track = new Track(TRACKS[s.track]); this.buildMap(); }
    const size = s.size + (s.size % 2);
    const field: FieldSettings = { size, rangeLo: s.rangeLo / 100, rangeHi: s.rangeHi / 100, spread: 0.6, aggression: s.aggression / 100, seed: Date.now() & 0xffffff, pairs: true, venue: s.track };
    const specs: RiderSpec[] = this.buildRiders(profile, field);
    if (s.autopilot) { specs[0].isPlayer = false; specs[0].name = 'You (computer)'; }
    this.evening = {
      program: structuredClone(s.program), teams: makeTeams(specs), idx: 0, phase: 'race', clock: 0, breakLeft: 0,
      lastTick: performance.now(), recorder: new RideRecorder(), start: new Date(), saved: false, shown: [], carry: [],
    };
    // An evening that opens with your partner's event: it is raced first, and shown at the first break.
    this.partnersFirst();
    this.evening.carry = this.evening.shown;
    this.runNext();
  }

  /** Your partner's events coming up next are raced straight away (without you), and scored. */
  private partnersFirst(): boolean {
    const ev = this.evening!;
    let any = false;
    while (ev.idx < ev.program.events.length && EVENTS[ev.program.events[ev.idx].kind].who === 'partner') {
      const e = ev.program.events[ev.idx];
      const cfg = raceFor(e, this.track.length, ev.teams.length);
      const race = new Race(this.track, ridersFor(e.kind, ev.teams).map(sp => ({ ...sp, isPlayer: false })), { ...cfg, seed: Date.now() & 0xffffff });
      while (!race.finished && race.t < 3600) race.step(1 / 30);
      ev.shown.push({ ev: e, results: scoreEvent(e.kind, race, ev.teams) });
      ev.idx++;
      any = true;
    }
    return any;
  }

  /** Starts the evening's next event that you ride. */
  private runNext(): void {
    const ev = this.evening;
    if (!ev) return;
    if (ev.idx >= ev.program.events.length) { this.finishEvening(); return; }
    const e = ev.program.events[ev.idx];
    const cfg = raceFor(e, this.track.length, ev.teams.length);
    const specs = ridersFor(e.kind, ev.teams).map(sp => sp.id === 0 ? { ...sp, isPlayer: !this.setup.autopilot } : sp);
    ev.phase = 'race';
    ev.shown = [];
    $('sd-break').hidden = true;
    const label = `${EVENTS[e.kind].name} · ${ev.idx + 1} of ${ev.program.events.length}`;
    this.start({ ...cfg, specs, label });
  }

  /** Your event is over: score it, race any of your partner's events that come next, and warm down. */
  private eventDone(): void {
    const ev = this.evening!, race = this.race!;
    const e = ev.program.events[ev.idx];
    ev.clock += race.t;
    const scored = scoreEvent(e.kind, race, ev.teams);
    const mineEv = scored.find(r => r.team.you);
    if (mineEv && EVENTS[e.kind].who !== 'partner') this.logResult(race, mineEv.place, scored.length, `Six-day: ${EVENTS[e.kind].name}`);
    ev.shown = [{ ev: e, results: scored }, ...ev.carry];
    ev.carry = [];
    ev.idx++;
    this.partnersFirst();
    if (ev.idx >= ev.program.events.length) { setTimeout(() => this.finishEvening(), 2500); return; }
    setTimeout(() => this.showBreak(Math.max(12, ev.program.warmDown * 60)), 2500);
  }

  private teamName(t: Team): string {
    return t.riders.map(r => (r.id === 0 ? 'You' : r.name)).join(' & ');
  }

  /** The table of one event's result. */
  private resultRows(results: EventResult[], kind: EventKind): string {
    const madison = !!EVENTS[kind].laps;
    return `<thead><tr><th>#</th><th>Team</th><th class="num">${kind === 'ttt' ? 'Time' : madison ? 'Laps' : ''}</th><th class="num">Pts</th></tr></thead><tbody>` +
      results.map(r => `<tr data-me="${r.team.you}"><td>${r.place}</td><td><i style="background:${r.team.riders[0].kit.primary}"></i>${this.teamName(r.team)}</td>` +
        `<td class="num">${kind === 'ttt' ? r.note : madison && r.laps ? (r.laps > 0 ? '+' : '') + r.laps : ''}</td><td class="num">${r.points ? '+' + r.points : ''}</td></tr>`).join('') + '</tbody>';
  }

  private overallRows(): string {
    const ev = this.evening!;
    return `<thead><tr><th>#</th><th>Team</th><th class="num">Laps</th><th class="num">Points</th></tr></thead><tbody>` +
      classification(ev.teams).map((t, i) => `<tr data-me="${t.you}"><td>${i + 1}</td><td><i style="background:${t.riders[0].kit.primary}"></i>${this.teamName(t)}</td>` +
        `<td class="num">${t.laps > 0 ? '+' : ''}${t.laps || ''}</td><td class="num">${t.points}</td></tr>`).join('') + '</tbody>';
  }

  /** Between events: the result, the classification, and a warm-down countdown to the next event. */
  private showBreak(seconds: number, final = false): void {
    const ev = this.evening;
    if (!ev) return;
    ev.phase = final ? 'done' : 'break';
    ev.breakLeft = seconds;
    ev.lastTick = performance.now();
    $('results').hidden = true;
    const n = ev.program.events.length;
    const [main, ...rest] = ev.shown;
    const mineIn = (x: { results: EventResult[] }) => x.results.find(r => r.team.you);
    $('sd-kicker').textContent = `Event ${Math.min(n, ev.idx)} of ${n} done`;
    $('sd-title').textContent = main ? EVENTS[main.ev.kind].name : 'Six-day night';
    const you = main && mineIn(main);
    const extra = rest.map(x => { const m = mineIn(x); const mate = ev.teams.find(t => t.you)!.riders[1]; return `${mate.name} rode the ${EVENTS[x.ev.kind].name.toLowerCase()}: ${m ? ordinal(m.place) : '-'}.`; }).join(' ');
    $('sd-you').textContent = [you ? `You ${main.ev.kind === 'ttt' ? `stopped the clock at ${you.note}, ` : ''}placed ${ordinal(you.place)}${you.points ? `, +${you.points} points` : ''}${you.laps ? `, ${you.laps > 0 ? '+' : ''}${you.laps} lap${Math.abs(you.laps) > 1 ? 's' : ''}` : ''}.` : '', extra].filter(Boolean).join(' ');
    $('sd-result-title').textContent = main ? `${EVENTS[main.ev.kind].name}: result` : 'Result';
    $('sd-result').innerHTML = main ? this.resultRows(main.results, main.ev.kind) : '';
    // Your partner's events in this break, under yours.
    $('sd-sim').hidden = !rest.length;
    $('sd-sim').innerHTML = rest.map(x => `<li>${EVENTS[x.ev.kind].name}: won by ${this.teamName(x.results[0].team)}</li>`).join('');
    $('sd-overall').innerHTML = this.overallRows();
    const next = ev.program.events[ev.idx];
    $('sd-next').innerHTML = next ? `Next: ${EVENTS[next.kind].name}, ${lengthText(next, this.track.length, ev.teams.length)}<small>${WHO_TEXT[EVENTS[next.kind].who]}. ${EVENTS[next.kind].blurb}</small>` : '';
    $('sd-warm-box').hidden = false;
    $('sd-go').hidden = false;
    $('sd-save').hidden = true;
    $('sd-end').textContent = 'End the evening';
    $('sd-saved').textContent = '';
    $('sd-count-label').textContent = ev.program.warmDown ? 'warm-down' : 'next event in';
    $('sd-break').hidden = false;
    if (!final) this.breakTick(performance.now());
  }

  /** Every frame in a break: the countdown, your live numbers, and the ride file keeps recording. */
  private breakTick(now: number): void {
    const ev = this.evening;
    if (!ev || ev.phase !== 'break') return;
    const dt = Math.min(1, (now - ev.lastTick) / 1000);
    ev.lastTick = now;
    ev.breakLeft -= dt;
    ev.clock += dt;
    const devs = devices(), t = devs?.trainer(), hr = devs?.heartRate();
    const power = t?.live ? t.power : null, cad = t?.live ? t.cadence : null, bpm = hr?.bpm ?? null;
    $('sd-power').textContent = power !== null ? String(Math.round(power)) : '--';
    $('sd-cad').textContent = cad !== null ? String(Math.round(cad)) : '--';
    $('sd-hr').textContent = bpm !== null ? String(bpm) : '--';
    // Warm-down in the ride file: your trainer's numbers (speed from the trainer, or from the power).
    const speed = t?.speed ? t.speed / 3.6 : power ? Math.cbrt(Math.max(0, power) / 0.18) : 0;
    ev.recorder.add(ev.clock, 0, 0.5, speed, power ?? 0, cad ?? 0, bpm);
    const left = Math.max(0, Math.ceil(ev.breakLeft));
    $('sd-count').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    if (ev.breakLeft <= 0) this.runNext();
  }

  private finishEvening(): void {
    const ev = this.evening;
    if (!ev) return;
    if (ev.phase === 'done') return;
    this.showBreak(0, true);
    const top = classification(ev.teams);
    const mine = top.findIndex(t => t.you) + 1;
    $('sd-kicker').textContent = 'Six-day night over';
    $('sd-title').textContent = `${this.teamName(top[0])} win${top[0].you ? '' : ' the night'}`;
    $('sd-you').textContent = `${$('sd-you').textContent} You and ${ev.teams.find(t => t.you)!.riders[1].name} finish ${ordinal(mine)} of ${top.length}.`.trim();
    $('sd-warm-box').hidden = true;
    $('sd-go').hidden = true;
    $('sd-save').hidden = false;
    $('sd-end').textContent = 'Back to the menu';
    this.saveEvening();
  }

  /** One ride file for the whole evening: every event and every warm-down. */
  private saveEvening(): void {
    const ev = this.evening;
    if (!ev || ev.recorder.samples.length < 2) return;
    if (WEB_VERSION) { ev.saved = true; $('sd-saved').textContent = NO_FILES; return; }
    const title = `Six-day night at ${this.track.spec.name}`;
    const bytes = rideFit({ title, start: ev.start, track: this.track, trackId: this.track.spec.id, samples: ev.recorder.samples });
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/vnd.ant.fit' }));
    const a = document.createElement('a');
    a.href = url; a.download = rideFileName(title, ev.start);
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    ev.saved = true;
    $('sd-saved').textContent = `The evening's ride is in your Downloads as “${a.download}”.`;
  }

  private endEvening(): void {
    const ev = this.evening;
    if (ev && !ev.saved && ev.recorder.samples.length > 60) this.saveEvening();
    this.evening = null;
    $('sd-break').hidden = true;
    this.quit();
  }

  // ---------------------------------------------------------------- race lifecycle

  start(event?: { type: RaceType; laps: number; sprintEvery: number; elimEvery?: number; elimStart?: number; goldenSprint?: number; specs: RiderSpec[]; label: string }): void {
    const profile = loadProfile();
    if (!profile) return;
    const s = this.setup;
    if (!event && s.mode === 'sixday') { this.startEvening(); return; }
    if (!event) this.evening = null;
    this.eventLabel = event?.label ?? null;
    $('sd-break').hidden = true;
    // A different track means new geometry, and a new scene for it.
    if (this.track.spec.id !== s.track) { this.track = new Track(TRACKS[s.track]); this.buildMap(); }
    // A six-day event on its own: its race at its usual length, in pairs where it is ridden in pairs.
    const single = !event && s.mode === 'single' && s.event && !this.track.isStreet ? s.event : null;
    const madison = s.type === 'madison' || (!!single && EVENTS[single].who === 'pair');
    const size = madison ? s.size + (s.size % 2) : s.size;
    const singleCfg = single ? raceFor({ kind: single, length: EVENTS[single].def }, this.track.length, size / 2) : null;
    if (single) this.eventLabel = EVENTS[single].name;
    const field: FieldSettings = { size, rangeLo: s.rangeLo / 100, rangeHi: s.rangeHi / 100, spread: 0.6, aggression: s.aggression / 100, seed: Date.now() & 0xffffff, pairs: madison, venue: s.track };
    // (A six-day event keeps the evening's riders, and its scale.)
    const specs: RiderSpec[] = event ? event.specs : this.buildRiders(profile, field);
    // With autopilot the computer rides your bike; the camera still follows it.
    if (!event && s.autopilot) { specs[0].isPlayer = false; specs[0].name = 'You (computer)'; }
    // (An event's whole race: the team elimination's eliminations, the Golden Sprint, the neutral laps.)
    this.raceWatts = { sum: 0, n: 0 };
    this.race = new Race(this.track, specs, event ? { type: event.type, laps: event.laps, sprintEvery: event.sprintEvery, elimEvery: event.elimEvery, elimStart: event.elimStart, goldenSprint: event.goldenSprint, seed: field.seed }
      : singleCfg ? { ...singleCfg, seed: field.seed } : { type: s.type, laps: s.laps, sprintEvery: s.sprintEvery, seed: field.seed });
    $('game').hidden = false;
    $('results').hidden = true;
    document.body.classList.add('racing');
    $('touch').hidden = !TOUCH;
    $('game').classList.toggle('touch', TOUCH);
    // A phone or tablet: the whole screen, where the browser allows it (started by your tap).
    if (TOUCH && !document.fullscreenElement) {
      try { const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void }; void (el.requestFullscreen?.() ?? el.webkitRequestFullscreen?.())?.catch?.(() => {}); } catch { /* not allowed here */ }
    }
    if (this.scene && this.scene.track !== this.track) { this.scene.dispose(); this.scene = null; }
    if (!this.scene) {
      this.scene = new VeloScene($<HTMLCanvasElement>('game-canvas'), this.track, QUALITY[s.quality]);
    } else this.scene.setQuality(QUALITY[s.quality]);
    this.scene.setRace(this.race);
    this.scene.focus = this.race.riders.find(r => r.spec.id === 0) ?? null;
    this.applyMirror();
    this.resize();
    this.effort = 0.75;
    this.follow = true;
    this.seenEvents = 0;
    this.resultsShown = false;
    this.ride = { recorder: new RideRecorder(), start: new Date(), saved: false };
    this.ticker = [];
    this.banner = { text: 'Neutral lap', until: performance.now() + 4000 };
    this.fps.samples = [];
    this.sound.start(this.track.spec.venue, this.track.isStreet ? streetCrowd(this.track) : undefined);
    // The announcer: Dutch at Gent, an American voice at Red Hook, English elsewhere; your name from the profile.
    this.announcer?.dispose();
    let you = 'Ryan Visser';
    try { you = localStorage.getItem('velodrome.name') || you; } catch { /* storage blocked */ }
    const id = this.track.spec.id;
    this.announcer = this.setup.voice === 'off' ? null
      : new Announcer(voiceFor(id), you, wav => this.sound.announce(wav), this.setup.voice === 'natural' && !WEB_VERSION);
    this.setPaused(false);
    this.running = true;
    this.last = performance.now();
    this.acc = 0;
    requestAnimationFrame(t => this.frame(t));
  }

  quit(): void {
    if (this.evening && this.evening.phase !== 'done' && !this.evening.saved && this.evening.recorder.samples.length > 60) this.saveEvening();
    this.evening = null;
    $('sd-break').hidden = true;
    this.running = false;
    this.letGo();
    this.announcer?.dispose(); this.announcer = null;
    this.sound.stop();
    $('game').hidden = true;
    document.body.classList.remove('racing');
  }

  setPaused(p: boolean): void {
    this.paused = p;
    if (p) this.letGo();
    $('pause-menu').hidden = !p;
    if (p) this.sound.mute(); else this.sound.unmute();
    this.last = performance.now();
  }

  resize(): void {
    if (!this.scene || $('game').hidden) return;
    this.scene.resize(window.innerWidth, window.innerHeight);
    this.applyMirror();
  }

  /** The mirror's place on screen comes from its frame in the HUD. */
  private applyMirror(): void {
    $('game').dataset.mirror = this.setup.mirror ? 'on' : 'off';
    if (!this.scene) return;
    if (!this.setup.mirror) { this.scene.setMirror(null); return; }
    const r = $('hud-mirror').getBoundingClientRect();
    // Inside the 3 px frame.
    this.scene.setMirror({ x: r.left + 3, y: r.top + 3, w: r.width - 6, h: r.height - 6 });
  }

  // ---------------------------------------------------------------- input

  /** More or less power, 5% of your threshold a step. Following a wheel, the first press lets go of it
   *  at the power you are riding, so the change is felt at once. Behind a derny it asks the pilot. */
  private effortStep(dir: 1 | -1): void {
    const race = this.race;
    if (race?.myDerny) { this.askPace(dir); return; }
    const me = race?.player;
    if (this.follow && me) {
      this.follow = false;
      if (me.cp > 0) this.effort = Math.max(0.3, Math.min(1.5, Math.round(Math.max(0, me.power) / me.cp * 20) / 20));
    }
    this.effort = dir > 0 ? Math.min(1.5, this.effort + 0.05) : Math.max(Math.min(0.3, this.effort), this.effort - 0.05);
  }

  /** One button: match the speed of the rider in front (sit on his wheel). */
  private matchWheel(): void {
    this.follow = true;
    this.say('Matching the rider in front');
  }

  /** On-screen buttons held down (steer, sprint, change). */
  private held = new Set<string>();

  /** Touch controls: hold the arrows to steer, tap or hold ▲ ▼ for power, Wheel to match the rider in front. */
  private wireTouch(): void {
    const hold = (id: string) => {
      const b = $(id);
      const up = (e: PointerEvent) => { e.preventDefault(); this.held.delete(id); b.dataset.held = 'false'; };
      b.addEventListener('pointerdown', e => { e.preventDefault(); try { b.setPointerCapture?.(e.pointerId); } catch { /* a pointer the browser no longer tracks */ } this.held.add(id); b.dataset.held = 'true'; });
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', () => { this.held.delete(id); b.dataset.held = 'false'; });
    };
    for (const id of ['t-steer-l', 't-steer-r', 't-sprint', 't-change']) hold(id);
    const repeat = (id: string, dir: 1 | -1) => {
      const b = $(id);
      let timer = 0;
      const stop = () => { clearInterval(timer); timer = 0; b.dataset.held = 'false'; };
      b.addEventListener('pointerdown', e => {
        e.preventDefault(); try { b.setPointerCapture?.(e.pointerId); } catch { /* a pointer the browser no longer tracks */ } b.dataset.held = 'true';
        this.effortStep(dir); stop(); b.dataset.held = 'true';
        timer = window.setInterval(() => this.effortStep(dir), 220);
      });
      b.addEventListener('pointerup', stop); b.addEventListener('pointercancel', stop); b.addEventListener('lostpointercapture', stop);
    };
    repeat('t-more', 1); repeat('t-less', -1);
    const tap = (id: string, f: () => void) => $(id).addEventListener('click', e => { e.preventDefault(); f(); });
    tap('t-wheel', () => { if (this.follow) { this.follow = false; this.say('Riding at your own power'); } else this.matchWheel(); });
    tap('t-tilt', () => void this.toggleTilt());
    tap('t-pause', () => this.setPaused(!this.paused));
    tap('t-cam', () => this.scene?.nextCamera());
    tap('t-mirror', () => this.toggleMirror());
    // No page scrolling, zooming or long-press menus while racing.
    $('game').addEventListener('touchmove', e => { if (TOUCH) e.preventDefault(); }, { passive: false });
    $('game').addEventListener('contextmenu', e => { if (TOUCH) e.preventDefault(); });
  }

  /** The touch controls' own read-outs: power asked for, the wheel on or off, the change button. */
  private touchHud(race: Race): void {
    const me = race.player;
    $('t-effort').textContent = race.myDerny ? 'pilot' : this.follow ? 'wheel' : `${Math.round(this.effort * 100)}%`;
    $('t-wheel').dataset.on = String(this.follow);
    $('t-tilt').dataset.on = String(this.tilt.on);
    $('t-change').hidden = !(race.madison && me?.role === 'resting');
  }

  // Tilt steering (iPhone, iPad, Android): turn the device like a steering wheel. Zero is how you hold it
  // when you switch it on; about 25 degrees either way is full lock.
  private tilt = { on: false, zero: NaN, steer: 0, got: false };
  private onTilt = (e: DeviceOrientationEvent): void => {
    if (e.beta === null || e.gamma === null) return;
    this.tilt.got = true;
    // Which way is down, in the device's own axes, then in the screen's (allowing for how it's turned).
    const b = e.beta * Math.PI / 180, g = e.gamma * Math.PI / 180;
    const dx = Math.sin(g) * Math.cos(b), dy = -Math.sin(b);
    const w = window as unknown as { orientation?: number };
    const th = ((screen.orientation?.angle ?? w.orientation ?? 0) * Math.PI) / 180;
    const right = dx * Math.cos(th) - dy * Math.sin(th);
    const up = dx * Math.sin(th) + dy * Math.cos(th);
    const ang = Math.atan2(right, -up) * 180 / Math.PI;
    if (Number.isNaN(this.tilt.zero)) this.tilt.zero = ang;
    let a = ang - this.tilt.zero;
    if (a > 180) a -= 360; else if (a < -180) a += 360;
    const dead = 3;
    const v = Math.abs(a) < dead ? 0 : Math.sign(a) * Math.min(1, (Math.abs(a) - dead) / 22);
    this.tilt.steer += (v - this.tilt.steer) * 0.4;
  };
  private async toggleTilt(): Promise<void> {
    if (this.tilt.on) {
      this.tilt.on = false; this.tilt.steer = 0;
      window.removeEventListener('deviceorientation', this.onTilt);
      this.say('Tilt off: steer with the arrows');
      return;
    }
    // iPhone and iPad ask first (this runs from your tap on the Tilt button).
    const DOE = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
    if (!DOE) { this.say('No tilt sensor here: steer with the arrows'); return; }
    try {
      if (DOE.requestPermission) {
        const r = await DOE.requestPermission();
        if (r !== 'granted') { this.say('Tilt needs motion access: allow it, or steer with the arrows'); return; }
      }
    } catch { this.say('Tilt isn\'t allowed here: steer with the arrows'); return; }
    this.tilt = { on: true, zero: NaN, steer: 0, got: false };
    window.addEventListener('deviceorientation', this.onTilt);
    this.say('Tilt on: turn the phone like a steering wheel (centred on how you hold it now)');
    window.setTimeout(() => {
      if (this.tilt.on && !this.tilt.got) {
        this.tilt.on = false; window.removeEventListener('deviceorientation', this.onTilt);
        this.say('No tilt readings here (the shared web page may block them): steer with the arrows');
      }
    }, 2000);
  }

  private key(e: KeyboardEvent, down: boolean): void {
    if (!this.running || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].includes(k)) e.preventDefault();
    if (down) {
      if (e.repeat && !['w', 's', 'q', 'a', 'ArrowUp', 'ArrowDown'].includes(k)) return;
      if (k === 'r') this.toggleMirror();
      this.keys.add(k);
      if (k === 'Escape' || k === 'p') this.setPaused(!this.paused);
      else if (k === 'c' && this.scene) this.scene.nextCamera();
      else if ((k === 'q' || k === 'a') && this.race?.myDerny) this.askPace(k === 'q' ? 1 : -1);
      else if ((k === 'q' || k === 'a') && this.race?.madison && !e.repeat) this.callPartner(k === 'q' ? 'hard' : 'easy');
      else if (k === 'f') { if (this.follow) { this.follow = false; this.say('Riding at your own power'); } else this.matchWheel(); }
      else if (k === 'w' || k === 'ArrowUp') this.effortStep(1);
      else if (k === 's' || k === 'ArrowDown') this.effortStep(-1);
      else if (k === 'h') $('hud-help').toggleAttribute('hidden');
      else if (k === 'm') this.sound.toggle();
      else if (k === 'l') { this.showLeaders = !this.showLeaders; this.say(this.showLeaders ? 'Leaders shown' : 'Leaders hidden'); }
      else if (k === 'o' && this.scene) this.scene.cameraMode = this.scene.cameraMode === 'orbit' ? 'chase' : 'orbit';
    } else this.keys.delete(k);
  }

  /**
   * The Zwift Ride controls. The orange paddles steer (left down the track, right up it) by how far
   * they are pushed, and brake when pushed the other way; the arrows steer like the arrow keys; the
   * drop buttons (LB/RB) sprint; B looks back. Presses: A pause, Y camera, Z leaders, right +/- effort,
   * left + follow wheels, left - mirror.
   */
  private padInput(): { steer: number; brake: number; brakeL: number; brakeR: number; sprint: boolean; lookBack: boolean; down: boolean } {
    const devs = devices();
    const c = devs?.controls?.() ?? null;
    for (const b of devs?.takePresses?.() ?? []) this.padPress(b);
    if (!c) return { steer: 0, brake: 0, brakeL: 0, brakeR: 0, sprint: false, lookBack: false, down: false };
    const held = new Set(c.held);
    const sign = c.swap ? -1 : 1, dead = 12;
    const part = (v: number) => Math.max(0, Math.min(1, (v - dead) / (100 - dead)));
    const steerL = part(sign * c.left), steerR = part(sign * c.right);
    const brakeL = part(-sign * c.left), brakeR = part(-sign * c.right);
    const brake = Math.max(brakeL, brakeR);
    const digital = (held.has('right') || held.has('up') ? 1 : 0) - (held.has('left') || held.has('down') ? 1 : 0);
    return {
      steer: Math.max(-1, Math.min(1, digital + steerR - steerL)),
      brake, brakeL, brakeR,
      sprint: held.has('dropLeft') || held.has('dropRight'),
      lookBack: held.has('b'),
      down: held.has('left') || held.has('down') || steerL > 0.3,
    };
  }

  private padPress(b: string): void {
    if (!this.running) return;
    if (b === 'a') this.setPaused(!this.paused);
    else if (this.paused) return;
    else if (b === 'y' && this.scene) this.scene.nextCamera();
    else if (b === 'z') { this.showLeaders = !this.showLeaders; this.say(this.showLeaders ? 'Leaders shown' : 'Leaders hidden'); }
    else if (b === 'shiftUpRight') this.effort = Math.min(1.5, this.effort + 0.05);
    else if (b === 'shiftDownRight') this.effort = Math.max(Math.min(0.3, this.effort), this.effort - 0.05);
    else if ((b === 'shiftUpLeft' || b === 'shiftDownLeft') && this.race?.myDerny) this.askPace(b === 'shiftUpLeft' ? 1 : -1);
    else if (b === 'shiftUpLeft') { this.follow = !this.follow; this.say(this.follow ? 'Following wheels' : 'Riding your own line'); }
    else if (b === 'shiftDownLeft') this.toggleMirror();
  }

  /** Derny race: the paddles' brakes ask the pilot for pace, right faster, left slower: once when
   *  pushed, then again every 0.35 s while held. */
  private paceFrom = 0;
  private paceNext = 0;
  private padPace(pad: { brakeL: number; brakeR: number }, now: number): void {
    const dir = pad.brakeR > 0.5 && pad.brakeR >= pad.brakeL ? 1 : pad.brakeL > 0.5 ? -1 : 0;
    if (dir !== this.paceFrom) { this.paceFrom = dir; if (dir) { this.askPace(dir as 1 | -1); this.paceNext = now + 450; } }
    else if (dir && now >= this.paceNext) { this.askPace(dir as 1 | -1); this.paceNext = now + 350; }
  }

  /** Madison: the paddles' brakes tell your partner how to ride his next turn: right, hard (attack, or
   *  keep it going fast); left, easy (sit in, we can relax). Once per push. */
  private callFrom = 0;
  private padCall(pad: { brakeL: number; brakeR: number }): void {
    const dir = pad.brakeR > 0.5 && pad.brakeR >= pad.brakeL ? 1 : pad.brakeL > 0.5 ? -1 : 0;
    if (dir !== this.callFrom) { this.callFrom = dir; if (dir) this.callPartner(dir > 0 ? 'hard' : 'easy'); }
  }
  private callPartner(call: 'hard' | 'easy'): void {
    if (!this.race) return;
    this.race.callPartner(call);
    this.say(call === 'hard' ? 'To your partner: go hard!' : 'To your partner: easy, sit in');
  }

  /** Derny race: ask your pilot for more (allez!) or less (ho!) pace, a km/h at a time. */
  private askPace(dir: 1 | -1): void {
    if (!this.race) return;
    const kmh = this.race.askPace(dir);
    this.say(`${dir > 0 ? 'Allez!' : 'Ho!'} ${Math.round(kmh)} km/h`);
  }

  private toggleMirror(): void {
    this.setup.mirror = !this.setup.mirror; this.applyMirror(); this.say(this.setup.mirror ? 'Mirror on' : 'Mirror off');
    try { localStorage.setItem(SETUP_KEY, JSON.stringify(this.setup)); } catch { /* ignore */ }
  }

  private say(text: string): void { this.ticker.unshift({ text, until: performance.now() + 4000 }); this.ticker.length = Math.min(this.ticker.length, 4); }

  // ---------------------------------------------------------------- loop

  private frame(now: number): void {
    if (!this.running || !this.race || !this.scene) return;
    requestAnimationFrame(t => this.frame(t));
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const race = this.race;
    const pad = this.padInput();
    if (this.scene) this.scene.lookBack = this.keys.has('v') || pad.lookBack;
    if (!this.paused && !race.finished) {
      const power = this.trainerPower(race, dt);
      if (race.myDerny) this.padPace(pad, now);
      else if (race.madison) this.padCall(pad);
      const keySteer = (this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('ArrowLeft') ? 1 : 0);
      const touchSteer = (this.held.has('t-steer-r') ? 1 : 0) - (this.held.has('t-steer-l') ? 1 : 0);
      if (TOUCH) this.touchHud(race);
      race.input = {
        power,
        // A brake only from the Zwift Ride paddles (never from how you pedal on the trainer).
        // (Behind a derny the paddles' brakes ask the pilot for pace instead.)
        brake: Math.max(this.brake, race.myDerny || race.madison ? 0 : pad.brake),
        effort: this.effort, sprint: this.keys.has(' ') || pad.sprint || this.held.has('t-sprint'), follow: this.follow,
        // Right steers up the track, left down it (keys, paddles, the on-screen arrows, or tilting the phone).
        steer: Math.max(-1, Math.min(1, keySteer + pad.steer + touchSteer + (this.tilt.on ? this.tilt.steer : 0))),
        // Resting in a madison: steering down takes you off the automatic roll to ride the change yourself.
        dropIn: this.keys.has('ArrowLeft') || pad.down || this.held.has('t-change') || this.held.has('t-steer-l'),
      };
      this.acc += dt;
      const step = 1 / 60;
      let n = 0;
      while (this.acc >= step && n < 8) { race.step(step); this.acc -= step; n++; this.record(race); }
      this.driveTrainer(race, dt);
      this.announcer?.update(performance.now() / 1000);
      if (n === 8) this.acc = 0;
      this.events();
    }
    if (race.finished && !this.resultsShown) {
      this.resultsShown = true; this.letGo();
      if (this.evening) this.eventDone(); else { this.showResults(); this.saveRide(); }
    }
    this.breakTick(now);
    // The race moves in fixed 1/60 s steps; the screen may refresh faster (120 Hz) or unevenly. Draw
    // everyone where they are between the last two steps, so motion is smooth and doesn't shudder.
    const alpha = this.paused || race.finished ? 1 : Math.min(1, this.acc / (1 / 60));
    const saved: [number, number][] = [];
    for (const r of race.riders) {
      saved.push([r.s, r.lat]);
      if (!Number.isNaN(r.prevS) && Math.abs(r.s - r.prevS) < 5) { r.s = r.prevS + (r.s - r.prevS) * alpha; r.lat = r.prevLat + (r.lat - r.prevLat) * alpha; }
    }
    const savedD: [number, number][] = race.dernies.map(d => [d.s, d.lat]);
    for (const d of race.dernies) if (!Number.isNaN(d.prevS) && Math.abs(d.s - d.prevS) < 5) { d.s = d.prevS + (d.s - d.prevS) * alpha; d.lat = d.prevLat + (d.lat - d.prevLat) * alpha; }
    this.scene.render(race, this.paused ? 0 : dt);
    race.riders.forEach((r, i) => { r.s = saved[i][0]; r.lat = saved[i][1]; });
    race.dernies.forEach((d, i) => { d.s = savedD[i][0]; d.lat = savedD[i][1]; });
    const focus = this.scene.focus;
    if (focus) {
      // What the crowd reacts to: sprinting near the camera's rider, a sprint lap, the last lap and the line.
      const L = this.track.length, u = this.track.wrap(focus.s);
      const toGo = race.started ? race.lapsToGo() : 99;
      let sprintingNear = 0;
      for (const r of race.riders) if (r !== focus && r.sprinting && r.role === 'racing' && Math.abs(race.gapTo(focus, r)) < 40) sprintingNear++;
      const next = race.nextSprintIn();
      this.sound.update({
        speed: focus.v, cadence: focus.cadence, paused: this.paused, u, lap: L,
        sprintingNear, focusSprinting: focus.sprinting, started: race.started && !race.finished,
        sprintLap: race.scored && next !== null && next <= 1,
        lastLap: race.started && toGo <= 1,
        toFinish: race.started && toGo <= 1 ? (L - u) % L : null,
        derny: race.dernies.length ? (() => {
          let best = Infinity, speed = 0;
          for (const d of race.dernies) { const g = Math.abs(this.track.delta(focus.s, d.s)); if (g < best) { best = g; speed = d.v; } }
          return { near: Math.max(0, 1 - best / 40), speed };
        })() : undefined,
      });
    }
    this.fps.frames++;
    if (now - this.fps.since > 500) {
      this.fps.value = this.fps.frames * 1000 / (now - this.fps.since);
      this.fps.frames = 0; this.fps.since = now;
      if (!this.paused) this.fps.samples.push(this.fps.value);
    }
    this.hudTimer += dt;
    if (this.hudTimer > 0.1) { this.hudTimer = 0; this.hud(now); }
  }

  private events(): void {
    const race = this.race!;
    const player = race.riders.find(r => r.spec.id === 0);
    while (this.seenEvents < race.events.length) {
      const e: RaceEvent = race.events[this.seenEvents++];
      this.announcer?.event(e, race, performance.now() / 1000);
      // The crowd: up for attacks, laps gained and sprints, and a roar at the finish.
      if (e.kind === 'attack') this.sound.cheer(0.55);
      else if (e.kind === 'lapGained') this.sound.cheer(0.85, 4);
      else if (e.kind === 'sprint') this.sound.cheer(0.75, 3);
      else if (e.kind === 'finish') {
        // The winner over the line, and you.
        const first = !race.events.slice(0, this.seenEvents - 1).some(x => x.kind === 'finish');
        if (first || e.rider === 0) this.sound.finish(true);
      }
      // Madison, riding on the keys: as soon as you have slung your partner in, ease right off to 90 W
      // (W brings it back up when you are ready).
      if (e.kind === 'change' && player && race.player === player && e.rider !== 0 && race.partner(player)?.spec.id === e.rider) {
        this.effort = Math.max(0.15, Math.min(1.5, 90 / player.cp));
      }
      if (e.kind === 'gun') { this.sound.gun(); this.banner = { text: 'Race on', until: performance.now() + 2000 }; }
      else if (e.kind === 'bell') { this.sound.bell(); this.banner = { text: e.text.replace('Bell: ', '').replace(/^./, c => c.toUpperCase()), until: performance.now() + 3000 }; }
      else if (e.kind === 'finish' && e.rider === 0) this.banner = { text: race.config.type === 'points' ? `You cross the line ${ordinal(player!.finishOrder)}` : `You finish ${ordinal(player!.finishPlace)}${player!.laps > 0 ? `, ${player!.laps} lap${player!.laps > 1 ? 's' : ''} up` : ''}`, until: performance.now() + 4000 };
      if (!e.text) continue;
      if (e.kind !== 'finish' || e.rider === 0 || (player && player.finishedAt === null && race.events.filter(x => x.kind === 'finish').length <= 3)) this.say(e.text);
    }
  }

  private hud(now: number): void {
    const race = this.race!;
    // The mirror moves for the first-person view: re-place it when the camera changes.
    const cam = this.scene!.cameraMode;
    if ($('game').dataset.cam !== cam) { $('game').dataset.cam = cam; this.applyMirror(); }
    const me = this.scene!.focus ?? race.riders[0];
    const type = race.config.type;
    const chase = race.madison && !race.hasSprints;
    $('hud-race').textContent = `${this.eventLabel ?? (chase ? 'Madison chase' : RACE_NAMES[type])}${type === 'ttt' ? ` · ${race.tttLaps} flying lap${race.tttLaps > 1 ? 's' : ''}` : type === 'elimination' ? '' : ` · ${race.config.laps} laps`} · ${this.track.spec.name}`;
    const toGo = race.started ? race.lapsToGo() : race.config.laps;
    if (type === 'ttt') {
      // The clock, from the line.
      const t = race.tttTime ?? (race.tttStart !== null ? race.t - race.tttStart : null);
      $('hud-laps').textContent = t === null ? 'Lead-in' : `${t.toFixed(1)} s`;
      $('hud-laps-label').textContent = t === null ? '' : race.tttTime !== null ? 'your time' : race.tttSplit !== null ? 'last lap' : 'lap 1';
      $('hud-sprint').textContent = race.tttSplit !== null ? `Lap 1: ${race.tttSplit.toFixed(2)} s` : t === null ? 'Stay on the wheel: your partner swings off at the line' : '';
    } else {
      const elimIn = race.elimIn();
      if (type === 'elimination' && race.started && !race.finished) {
        // The devil: riders left, not laps (the race runs until one is left).
        const left = race.riders.filter(r => r.finishedAt === null && !r.out).length;
        $('hud-laps').textContent = String(left);
        $('hud-laps-label').textContent = 'riders left';
      } else {
        $('hud-laps').textContent = race.finished ? 'Finished' : !race.started ? 'Neutral' : toGo <= 1 ? 'Last lap' : String(toGo);
        $('hud-laps-label').textContent = race.started && toGo > 1 && !race.finished ? 'laps to go' : '';
      }
      const nextSprint = race.nextSprintIn();
      const d = race.myDerny;
      this.dernyGauge(race);
      $('hud-sprint').textContent = d ? `Derny ${Math.round(d.v * 3.6)} km/h · asked ${Math.round(race.dernyAsk * 3.6)}${race.started && d.seen === 'dropped' ? ' · your pilot is waiting for you' : race.started && d.seen === 'gapped' ? ' · your pilot is easing up' : ''}${this.onTrainer ? '' : ' · faster: Q or right brake, slower: A or left brake'}`
        : elimIn !== null ? (() => {
          // Elimination this lap: and if it is you at the back, say so.
          const you = race.player, back = you && you.finishedAt === null && !you.out ? race.fromBack(you) : 99;
          const when = elimIn <= 1 ? 'Elimination this lap' : `Elimination in ${elimIn} laps`;
          return back === 0 ? `${when} · you are last!` : back <= 2 && elimIn <= 1 ? `${when} · you are near the back` : when;
        })()
        : nextSprint !== null && race.started ? (nextSprint <= 1 ? 'Sprint this lap' : `Sprint in ${nextSprint} laps`) : '';
      // Madison: what your partner has been told for his next turn.
      if (race.madison && race.started) {
        const call = race.teamCall === 'hard' ? 'partner: go hard' : race.teamCall === 'easy' ? 'partner: easy' : 'partner: reads your pace';
        const txt = $('hud-sprint').textContent;
        $('hud-sprint').textContent = (txt ? txt + ' · ' : '') + call + (this.onTrainer ? '' : ' (Q/right brake hard, A/left brake easy)');
      }
    }
    const nextSprint = race.nextSprintIn();
    const elimNext = race.elimIn();
    this.scene!.venue.lapBoard.draw(!race.started ? 'N' : type === 'elimination' ? String(race.riders.filter(r => r.finishedAt === null && !r.out).length) : String(Math.max(0, toGo)),
      elimNext !== null ? (elimNext <= 1 ? 'elimination' : `elim. in ${elimNext}`) : race.scored && nextSprint !== null ? `sprint in ${nextSprint}` : '');
    this.changeHud(race);

    // Power as a one-second average, as a head unit shows it.
    // Shown in real watts (at pro speed the race's watts are scaled up: see proScale).
    this.powerAvg += (Math.max(0, me.power) / this.scale - this.powerAvg) * 0.25;
    // (Your average for the record: racing, from the gun.)
    if (me === race.player && race.started && !race.finished && me.finishedAt === null) { this.raceWatts.sum += Math.max(0, me.power) / this.scale; this.raceWatts.n++; }
    $('hud-power').textContent = String(Math.round(this.powerAvg));
    $('hud-cadence').textContent = String(Math.round(me.cadence));
    $('hud-speed').textContent = (me.v * 3.6).toFixed(1);
    $('hud-gear').textContent = `${me.spec.ring}×${me.spec.sprocket}`;
    $('hud-effort').textContent = this.onTrainer && me === race.player
      ? (this.trainerLostAt ? 'No signal' : this.brake > 0.05 ? `Braking ${Math.round(this.brake * 100)}%` : `${Math.round(this.powerAvg * this.scale / me.spec.ftp * 100)}% FTP`)
      : me.role === 'resting' ? 'Resting' : race.player ? (this.keys.has(' ') ? 'Sprint' : this.follow && me.gap < 20 ? 'On a wheel' : `${Math.round(this.effort * 100)}% FTP`) : 'Computer';
    const trainerMode = this.onTrainer && me === race.player;
    $('game').dataset.trainer = String(trainerMode);
    if (this.scene) this.scene.guides = !trainerMode;
    // Race time, from the gun (the clock in the flying lap).
    const gun = race.events.find(e => e.kind === 'gun')?.t;
    const secs = race.config.type === 'ttt' ? race.tttTime ?? (race.tttStart !== null ? race.t - race.tttStart : 0) : gun === undefined ? 0 : (race.finished ? (race.riders.find(r => r.finishedAt !== null)?.finishedAt ?? race.t) : race.t) - gun;
    $('hud-time').textContent = `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
    $('hud-effort-box').dataset.alert = String(trainerMode && !!this.trainerLostAt);
    // Your real cadence on the trainer; the heart rate from the strap.
    if (this.onTrainer && me === race.player && this.realCadence !== null) $('hud-cadence').textContent = String(Math.round(this.realCadence));
    $('hud-hr-box').hidden = this.hr === null;
    if (this.hr !== null) $('hud-hr').textContent = String(Math.round(this.hr));
    const reserve = Math.round(me.reserve * 100);
    $('hud-reserve-bar').style.width = `${reserve}%`;
    $('hud-reserve-bar').dataset.low = String(reserve < 25);
    $('hud-reserve').textContent = `${reserve}%`;
    $('hud-draft').textContent = me.draft > 0.25 ? 'In the draft' : me.draft > 0.08 ? 'Partly sheltered' : 'In the wind';
    $('hud-draft').dataset.level = me.draft > 0.25 ? 'high' : me.draft > 0.08 ? 'mid' : 'low';
    const standings = race.standings();
    const mine = standings.find(s => s.rider === me || s.partner === me);
    $('hud-position').textContent = mine ? ordinal(mine.place) : '';
    $('hud-fps').textContent = `${Math.round(this.fps.value)} fps`;

    // Standings: top 6 and you.
    const rows = standings.filter(s => !s.rider.out).slice(0, 6);
    if (mine && !rows.includes(mine)) rows.push(mine);
    const nameOf = (r: Rider) => (r.spec.id === 0 ? 'You' : r.spec.short);
    $('hud-standings').innerHTML = rows.map(s => {
      const extra = race.scored ? `${s.points} pts${s.laps ? ` · ${s.note}` : ''}` : s.note;
      const mineRow = s === mine;
      // A madison pair: the rider in the race first, then the partner resting.
      const name = s.partner ? `${nameOf(s.rider)} <small>/ ${nameOf(s.partner)}</small>` : nameOf(s.rider);
      return `<li data-me="${mineRow}"><b>${s.place}</b><i style="background:${s.rider.spec.kit.primary}"></i><span>${name}</span><em>${extra}</em></li>`;
    }).join('');

    this.ticker = this.ticker.filter(t => t.until > now);
    $('hud-ticker').innerHTML = this.ticker.map(t => `<li>${t.text}</li>`).join('');
    const showBanner = this.banner.until > now;
    $('hud-banner').hidden = !showBanner;
    if (showBanner) $('hud-banner').textContent = this.banner.text;
    this.leaderList = this.showLeaders ? this.leaders(race) : [];
    this.scene!.setLeaders(this.leaderList);
    const lb = $('hud-leaders');
    lb.hidden = !this.showLeaders;
    if (this.showLeaders) {
      const tr = this.track;
      const gap = (team: Rider[]) => {
        if (team.some(r => r.spec.id === 0)) return '';
        const r = team[0];
        const d = tr.delta(me.s, r.s), m = Math.abs(d);
        if (m < 4) return 'with you';
        return `${Math.round(m)} m ${d > 0 ? 'ahead' : 'behind'} <small>${(m / Math.max(me.v, 5)).toFixed(1)} s</small>`;
      };
      const nameOf = (r: Rider) => (r.spec.id === 0 ? 'You' : r.spec.short);
      lb.innerHTML = this.leaderList.length
        ? this.leaderList.map(l => `<li><i style="background:${l.color}"></i><b>${l.what}</b><span>${l.team.map(nameOf).join(' / ')}</span><em>${gap(l.team)}</em></li>`).join('')
        : '<li><span>No leaders yet</span></li>';
    }
    this.drawMap(race, me);
  }

  /**
   * Who leads the race: the rider at the front on the road, and (in a points race or madison) the most
   * points and the most laps gained. In a madison, the arrow goes on whichever of the pair is racing.
   */
  private leaders(race: Race): (LeaderMark & { what: string; team: Rider[] })[] {
    const out: (LeaderMark & { what: string; team: Rider[] })[] = [];
    const inRace = race.riders.filter(r => !r.out && r.finishedAt === null && (!race.madison || r.role === 'racing'));
    if (inRace.length) {
      const front = inRace.reduce((a, b) => (b.s > a.s ? b : a));
      out.push({ rider: front.spec.id, text: 'Front', color: '#ffd400', what: 'Front', team: [front] });
    }
    const st = race.standings();
    const racing = (s: { rider: Rider; partner?: Rider }) => (s.partner && s.rider.role !== 'racing' && s.partner.role === 'racing' ? s.partner : s.rider);
    const team = (s: { rider: Rider; partner?: Rider }) => (s.partner ? [s.rider, s.partner] : [s.rider]);
    if (race.scored) {
      const best = st.reduce<typeof st[number] | null>((a, b) => (b.points > (a?.points ?? 0) ? b : a), null);
      if (best && best.points > 0 && !racing(best).out) out.push({ rider: racing(best).spec.id, text: `${best.points} pts`, color: '#2fa8ff', what: 'Points', team: team(best) });
    }
    const most = st.reduce<typeof st[number] | null>((a, b) => (b.laps > (a?.laps ?? 0) ? b : a), null);
    if (most && most.laps > 0 && !racing(most).out) out.push({ rider: racing(most).spec.id, text: `+${most.laps} lap${most.laps > 1 ? 's' : ''}`, color: '#3ddc84', what: 'Laps', team: team(most) });
    return out;
  }

  /** Madison: what you are doing in the change cycle, and what to do next. */
  private changeHud(race: Race): void {
    const el = $('hud-change');
    const me = race.riders.find(r => r.spec.id === 0);
    if (!race.madison || !me || !race.started || me.finishedAt !== null || race.finished) { el.hidden = true; return; }
    el.hidden = false;
    const you = !!race.player;
    let text = '', sub = '', tone = '';
    const rest = race.restInfo(me);
    if (rest) {
      const m = Math.round(rest.behind);
      if (rest.phase === 'drop' && rest.armed) {
        // Riding it yourself.
        const m2 = Math.round(rest.behind);
        text = m2 > 0 ? `Partner ${m2} m behind · ride down to the right of their line` : m2 > -2 ? 'Take the hand!' : 'Missed: ride on, or climb back up to rest';
        sub = 'W/S power · ←/→ steer · your partner moves up to meet you if you stay a bit high';
        tone = m2 > -2 && m2 < 20 ? 'go' : 'wait';
      } else if (rest.phase === 'drop') { text = 'Dropping in for the change'; tone = 'go'; }
      else if (rest.phase === 'out' || (you && me.lat < 4.0 && !(m > 4 && m < 25))) {
        // You steer yourself while resting too: nothing carries you up the track.
        text = rest.phase === 'out' ? 'Relieved: ride up the track to rest' : 'Resting: ride up out of the race';
        sub = you ? 'Steer up (→ or ↑) to the top, easy on the power' : '';
      }
      else if (!rest.ready) { text = 'Resting'; sub = `Partner ${m > 0 ? m + ' m behind' : 'ahead'}, not ready to hand over yet`; }
      else if (m > 4 && m < 120) {
        // You ride down yourself: about 15 m is the moment to go.
        text = m <= 18 ? `Go now! Partner ${m} m behind` : `Partner ${m} m behind`;
        sub = you ? 'Steer down (← or ↓) to ride down for the change yourself, at about 15 m' : '';
        tone = m <= 18 ? 'go' : 'wait';
      } else { text = 'Resting'; sub = `Partner ${m > 0 ? m + ' m behind' : 'coming round'}: watch the mirror`; }
    } else {
      const g = race.changeGuide(me);
      if (g) {
        const d = Math.max(0, Math.round(g.distance));
        text = g.ready ? 'Hold steady: change!' : `Change: ride up to the outline · ${d} m`;
        sub = g.ready ? '' : 'Your partner comes down on your right';
        tone = g.ready ? 'go' : 'wait';
      } else {
        const laps = (me.s - me.racingSince) / race.lap;
        text = 'In the race';
        sub = laps < 0.8 ? 'Partner resting at the top' : 'Partner will drop in when you come round';
      }
    }
    el.dataset.tone = tone;
    el.innerHTML = `${text}${sub ? `<small>${sub}</small>` : ''}`;
  }

  private drawMap(race: Race, me: Rider): void {
    const c = $<HTMLCanvasElement>('hud-map');
    const g = c.getContext('2d')!;
    const { minX, maxX, minZ, maxZ } = this.mapBox;
    const pad = 10;
    const scale = Math.min((c.width - pad * 2) / (maxX - minX), (c.height - pad * 2) / (maxZ - minZ));
    const px = (x: number) => pad + (x - minX) * scale + ((c.width - pad * 2) - (maxX - minX) * scale) / 2;
    const pz = (z: number) => pad + (z - minZ) * scale + ((c.height - pad * 2) - (maxZ - minZ) * scale) / 2;
    g.clearRect(0, 0, c.width, c.height);
    g.lineWidth = 7;
    g.strokeStyle = 'rgba(200,157,108,0.85)';
    g.beginPath();
    this.mapPts.forEach(([x, z], i) => (i ? g.lineTo(px(x), pz(z)) : g.moveTo(px(x), pz(z))));
    g.stroke();
    // Finish line.
    const f0 = this.track.frame(0, -BAND_WIDTH), f1 = this.track.frame(0, TRACK_WIDTH);
    g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(px(f0.x), pz(f0.z)); g.lineTo(px(f1.x), pz(f1.z)); g.stroke();
    for (const r of race.riders) {
      if (r.out) continue;
      const f = this.track.frame(this.track.wrap(r.s), r.lat);
      g.fillStyle = r === me ? '#ffffff' : r.spec.kit.primary;
      g.beginPath(); g.arc(px(f.x), pz(f.z), r === me ? 4.5 : 3, 0, Math.PI * 2); g.fill();
      if (r === me) { g.strokeStyle = '#ff5a1f'; g.lineWidth = 2; g.stroke(); }
    }
    // Leaders overlay: a ring round each leader on the map.
    for (const l of this.leaderList) {
      const r = race.riders.find(x => x.spec.id === l.rider);
      if (!r || r.out) continue;
      const f = this.track.frame(this.track.wrap(r.s), r.lat);
      g.strokeStyle = l.color; g.lineWidth = 2.5;
      g.beginPath(); g.arc(px(f.x), pz(f.z), 7, 0, Math.PI * 2); g.stroke();
    }
  }

  /** Your ride, sample by sample, until you cross the line. */
  private record(race: Race): void {
    const me = race.riders.find(r => r.spec.id === 0);
    if (!me || !this.ride || me.finishedAt !== null) return;
    // A six-day night keeps one ride file, on the evening's clock.
    if (this.evening) {
      this.evening.recorder.add(this.evening.clock + race.t, me.s, me.lat, me.v, me.power / this.scale, this.onTrainer && this.realCadence !== null ? this.realCadence : me.cadence, this.hr);
      return;
    }
    // On a trainer, the ride file has your real cadence; the heart rate comes from the strap.
    this.ride.recorder.add(race.t, me.s, me.lat, me.v, me.power / this.scale, this.onTrainer && this.realCadence !== null ? this.realCadence : me.cadence, this.hr);
  }

  // ---------------------------------------------------------------- trainer and strap

  /** Your power from the trainer, or undefined to ride on the keyboard. Also reads the strap. */
  private trainerPower(race: Race, dt: number): number | undefined {
    const devs = devices();
    const hr = devs?.heartRate();
    this.hr = hr?.bpm ?? null;
    const t = devs?.trainer();
    this.onTrainer = !!t && !!race.player && !this.setup.autopilot;
    if (!this.onTrainer || !t) { this.realCadence = null; this.brake = 0; return undefined; }
    this.realCadence = t.live ? t.cadence : null;
    // No brake from your pedalling: stop pedalling (to let the flywheel run down after a change, say)
    // and you roll on, legs just turning with the gear, as on a track bike you don't resist. Only the
    // Zwift Ride paddles brake.
    this.brake = 0;
    if (race.started) this.gearing.frozen = true;
    if (t.live) { this.trainerLostAt = 0; this.gearing.add(t.speed, t.cadence); return Math.max(0, t.power ?? 0) * this.scale; }
    // Signal lost: coast, and say so.
    if (!this.trainerLostAt) { this.trainerLostAt = performance.now(); this.banner = { text: 'Trainer signal lost', until: performance.now() + 3000 }; }
    this.brake = 0;
    return 0;
  }

  /**
   * You and the computer riders. Standard field: they are built round your numbers on the day it was
   * set up (fixed watts), at its fixed scale, and you ride at your numbers now, so you see yourself
   * improve against them. Matched: they are built round your FTP now, every race.
   */
  private buildRiders(profile: PlayerNumbers, field: FieldSettings): RiderSpec[] {
    const s = this.setup;
    if (s.field === 'standard') {
      const std = loadStandard() ?? makeStandard(profile, s);
      this.scale = std.scale;
      const f: FieldSettings = { ...field, rangeLo: std.rangeLo / 100, rangeHi: std.rangeHi / 100, aggression: std.aggression / 100 };
      return [buildPlayer(scaledProfile(profile, std.scale), s.ring, s.sprocket), ...buildField(scaledProfile(std.ref, std.scale), f)];
    }
    this.scale = proScale(profile, s.proSpeed);
    const racing = scaledProfile(profile, this.scale);
    return [buildPlayer(racing, s.ring, s.sprocket), ...buildField(racing, field)];
  }

  /** Derny race: the gap to your roller (0 to 1 m, green the first 15 cm, red past 50) and how far
   *  off the pilot's line you are (±0.8 m, green within 0.2 m), with the shelter they give you. */
  private dernyGauge(race: Race): void {
    const d = race.myDerny, me = race.player, el = $('hud-derny');
    const on = !!d && !!me && this.scene?.focus === me && me.finishedAt === null;
    el.hidden = !on;
    if (!on || !d || !me) return;
    const gap = d.gap(), off = me.lat - d.lat;
    // (The bar is a metre long: green the first 15 cm, red past 50 cm, where it gets much harder.)
    const gx = Math.max(0, Math.min(1, gap / 1));
    $('dg-gap').style.left = `${gx * 100}%`;
    $('dg-gap').dataset.bad = String(gap > 0.5 || gap < 0.02);
    $('dg-gap-text').textContent = gap > 3 ? 'off the back' : gap < 0.02 ? 'touching' : gap < 1 ? `${Math.round(gap * 100)} cm` : `${gap.toFixed(1)} m`;
    $('dg-lat').style.left = `${(0.5 + Math.max(-0.5, Math.min(0.5, off / 1.6))) * 100}%`;
    $('dg-lat').dataset.bad = String(Math.abs(off) > 0.35);
    $('dg-shelter').textContent = `shelter ${Math.round(me.draft * 100)}%`;
  }

  /** Sets the trainer to feel like your gear, with the draft you have now. */
  private driveTrainer(race: Race, dt: number): void {
    const devs = devices();
    if (!this.onTrainer || !devs || !race.player) return;
    const me = race.player;
    // The draft is felt as it builds and fades over a second or so, not in jumps.
    // Only part of the draft is felt in the legs, so even in the bunch there is something to push.
    // (Behind a derny the shelter is the whole point: most of it is felt, so drifting off the roller
    // is felt at once in your legs.)
    this.draftFelt += (me.draft * (race.myDerny ? 0.85 : DRAFT_FEEL) - this.draftFelt) * Math.min(1, dt / (race.myDerny ? 0.4 : 1.0));
    // The trainer is held at the watts your gear costs at the cadence you are pedalling (ERG, updated
    // as you speed up or slow down), so the resistance follows your speed like the air does, whatever
    // the trainer does with its own speed and gearing (a KICKR with a Zwift Cog and virtual shifting
    // reports a speed of its own, which left simulation mode spinning out). At pro speed the race
    // needs `scale` times your watts: the trainer asks for your share. Then as heavy as you asked.
    const rpm = this.realCadence;
    if (devs.target && rpm !== null) {
      // Your racing position's air (sitting up after a change costs speed in the race, but there is no
      // sitting up on a trainer: charged for it there, the change left you pushing twice as hard, at
      // the bottom of the banking, just as you eased off). And the load builds over a second or two,
      // never in a jump: down at once, up by at most RAMP watts a second.
      const want = rpm < 20 ? 0 : gearPower(me.spec.cda, this.draftFelt, me.dev, rpm, me.mass) * this.setup.feel / 100 / this.scale;
      this.ergWatts = Math.min(want, this.ergWatts + RAMP * dt);
      this.targetSender.update(performance.now(), Math.min(1500, this.ergWatts), w => devs.target!(w));
      return;
    }
    // No cadence from the trainer: simulation mode, its wind set to feel like your gear.
    const full = gearResistance(race.cda(me), this.draftFelt, me.dev, this.gearing.dev);
    // Then as heavy as you asked (Race tab: trainer resistance). Heavier than exact means a lower
    // cadence for the same watts.
    const k = this.setup.feel / 100 / this.scale;
    // Never down to nothing: at least a light road's worth of air, whatever the draft.
    const want = { cw: Math.min(2.55, Math.max(0.2, Math.round(full.cw * k * 100) / 100)), crr: Math.min(0.0255, Math.max(0.0005, Math.round(full.crr * k * 10000) / 10000)) };
    this.sender.update(performance.now(), want, (cw, crr) => devs.resist(cw, crr));
  }

  /** Light resistance again: paused, finished or left the race. */
  private letGo(): void {
    this.ergWatts = 0;
    this.sender.reset();
    this.targetSender.reset();
    devices()?.release();
  }

  /** The race title, as it goes on the ride file. */
  private rideTitle(): string {
    const race = this.race!;
    return `${this.eventLabel ?? RACE_NAMES[race.config.type]}, ${race.config.laps} laps, ${this.track.spec.name}`;
  }

  /** Saves the ride as a FIT file (downloads it), once automatically at the end and again on request. */
  private saveRide(): void {
    if (!this.ride || !this.race || this.ride.recorder.samples.length < 2) return;
    if (WEB_VERSION) { this.ride.saved = true; $('results-saved').textContent = NO_FILES; return; }
    const title = this.rideTitle();
    const bytes = rideFit({ title, start: this.ride.start, track: this.track, trackId: this.track.spec.id, samples: this.ride.recorder.samples });
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/vnd.ant.fit' }));
    const a = document.createElement('a');
    a.href = url; a.download = rideFileName(title, this.ride.start);
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    this.ride.saved = true;
    $('results-saved').textContent = `Ride saved to your Downloads as “${a.download}”. Upload it to Strava or Garmin Connect.`;
  }

  /** Your result, for the record (only races you rode yourself, not on autopilot). */
  private logResult(race: Race, place: number, of: number, kind: string): void {
    const me = race.player;
    if (!me || !me.spec.isPlayer || !place) return;
    const prof = loadProfile();
    const std = this.setup.field === 'standard' ? loadStandard() : null;
    addHistory({
      date: new Date().toISOString(), kind, track: this.track.spec.name, place, of,
      watts: Math.round(this.raceWatts.n ? this.raceWatts.sum / this.raceWatts.n : 0), ftp: Math.round(prof?.ftp ?? 0),
      standard: std ? std.version : null,
    });
  }

  private showResults(): void {
    const race = this.race!;
    const st = race.standings();
    const points = race.scored;
    $('results-title').textContent = `${this.eventLabel ?? RACE_NAMES[race.config.type]}${race.config.type === 'elimination' || race.config.type === 'ttt' ? '' : `, ${race.config.laps} laps`} at ${this.track.spec.name}`;
    const mine = st.find(s => s.rider.spec.id === 0 || s.partner?.spec.id === 0);
    $('results-you').textContent = mine ? `You placed ${ordinal(mine.place)} of ${st.length}.` : '';
    this.logResult(race, mine ? mine.place : 0, st.length, this.eventLabel ?? RACE_NAMES[race.config.type]);
    const avgFps = this.fps.samples.length ? this.fps.samples.reduce((a, b) => a + b, 0) / this.fps.samples.length : 0;
    $('results-fps').textContent = avgFps ? `Average frame rate ${Math.round(avgFps)} fps, lowest ${Math.round(Math.min(...this.fps.samples))} fps.` : '';
    $('results-table').innerHTML = `<thead><tr><th>Place</th><th>Rider</th><th>Team</th><th>${points ? 'Points' : 'Laps'}</th><th></th></tr></thead><tbody>` +
      st.map(s => `<tr data-me="${s === mine}"><td>${s.place}</td><td>${[s.rider, s.partner].filter((x): x is Rider => !!x).map(x => (x.spec.id === 0 ? 'You' : x.spec.name)).join(' & ')}</td><td><i style="background:${s.rider.spec.kit.primary}"></i>${s.rider.spec.kit.team}</td><td>${points ? s.points + (s.laps ? ` (${s.note})` : '') : s.laps > 0 ? '+' + s.laps : s.laps < 0 ? s.laps : ''}</td><td>${s.note === 'Pulled' ? 'Pulled' : ''}</td></tr>`).join('') + '</tbody>';
    setTimeout(() => { if (this.race === race) $('results').hidden = false; }, 2500);
  }
}

const game = new Game();
game.init();
(window as unknown as { veloGame: Game }).veloGame = game;
