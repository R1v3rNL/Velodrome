// A six-day evening: your own programme of events, ridden in one session with a warm-down between
// them, and a six-day classification across them all: teams ranked on laps gained, then points.
//
// The usual evening: points race, elimination, team elimination, first Madison (with its Golden
// Sprint), derny race, flying lap, supersprint and the final Madison. Every event gives the top six
// teams 20, 12, 10, 8, 6 and 4 points; laps gained in the madisons count first.
//
// Who rides what: you ride the points race, the scratch and the derny for your team, you and your
// partner ride the madisons, the team elimination and the supersprint, your partner leads you in for
// the flying lap, and the elimination is your partner's (it is raced without you, in a few seconds,
// and the programme moves on).

import { MAX_DERNIES } from './race';
import type { RaceType, Race, Standing } from './race';
import type { RiderSpec } from './roster';

export type EventKind = 'points' | 'elimination' | 'teamElim' | 'madison1' | 'derny' | 'ttt' | 'supersprint' | 'finale'
  | 'scratch' | 'madison' | 'chase';

export interface ProgramEvent {
  kind: EventKind;
  /** Length: kilometres, or minutes for the madisons ridden to time (fixed events: 0). */
  length: number;
}

export interface Program {
  events: ProgramEvent[];
  /** Minutes of warm-down between events (0 for straight on). */
  warmDown: number;
}

interface EventInfo {
  name: string;
  /** Who rides it for your team. */
  who: 'you' | 'partner' | 'pair';
  unit: 'km' | 'min' | 'fixed';
  min: number; max: number; step: number; def: number;
  /** Typical speed, for the time it takes (m/s). */
  speed: number;
  blurb: string;
  /** Laps gained or lost count in the six-day classification (the madisons). */
  laps?: boolean;
}

export const EVENTS: Record<EventKind, EventInfo> = {
  points: { name: 'Points race', who: 'you', unit: 'km', min: 5, max: 20, step: 1, def: 12, speed: 12.8, blurb: 'A sprint every 10 laps for 5-3-2-1 points, double on the last; a lap gained is 20.' },
  elimination: { name: 'Elimination', who: 'partner', unit: 'fixed', min: 0, max: 0, step: 0, def: 0, speed: 0, blurb: 'After 3 neutral laps, the last rider over the line every two laps is out. Your partner rides it; you warm down.' },
  teamElim: { name: 'Team elimination', who: 'pair', unit: 'fixed', min: 0, max: 0, step: 0, def: 0, speed: 12.6, blurb: 'Madison changes as usual; after 5 laps, the last team over the line every 5 laps is out. The last two teams sprint for it.', laps: false },
  madison1: { name: 'First Madison', who: 'pair', unit: 'min', min: 10, max: 60, step: 5, def: 35, speed: 12.8, blurb: 'To time plus 10 laps: laps gained above all, sprints every 20 laps, and a Golden Sprint halfway worth 10 bonus points.', laps: true },
  derny: { name: 'Derny race', who: 'you', unit: 'km', min: 4, max: 30, step: 1, def: 8, speed: 14.2, blurb: 'Behind a motor pacer, one rider per team, first over the line. Ask your pilot for more or less pace.' },
  ttt: { name: 'Flying lap', who: 'pair', unit: 'fixed', min: 0, max: 0, step: 0, def: 0, speed: 0, blurb: 'Your partner leads you in over two and a half laps, then you ride one flying lap against the clock.' },
  supersprint: { name: 'Supersprint', who: 'pair', unit: 'km', min: 3, max: 8, step: 0.5, def: 5, speed: 13.4, blurb: 'A short, flat-out madison: hand slings at top speed, first team over the line.', laps: true },
  finale: { name: 'Final Madison', who: 'pair', unit: 'min', min: 15, max: 75, step: 5, def: 50, speed: 12.8, blurb: 'The big one: to time plus 10 laps, laps gained above all, sprints every 20 laps, double points on the last.', laps: true },
  scratch: { name: 'Scratch race', who: 'you', unit: 'km', min: 3, max: 15, step: 0.5, def: 7.5, speed: 12.6, blurb: 'First over the line. You ride it for your team.' },
  madison: { name: 'Madison (points)', who: 'pair', unit: 'km', min: 5, max: 50, step: 1, def: 10, speed: 12.8, blurb: 'Points race in pairs: sprints every 10 laps, laps gained.', laps: true },
  chase: { name: 'Madison chase', who: 'pair', unit: 'min', min: 10, max: 60, step: 5, def: 20, speed: 12.4, blurb: 'No sprints: laps gained, then the line.', laps: true },
};

/** A real six-day evening, in the usual order, at full length (about two and a half hours). */
export const SIX_DAY: Program = {
  events: [
    { kind: 'points', length: 12 },
    { kind: 'elimination', length: 0 },
    { kind: 'teamElim', length: 0 },
    { kind: 'madison1', length: 35 },
    { kind: 'derny', length: 8 },
    { kind: 'ttt', length: 0 },
    { kind: 'supersprint', length: 5 },
    { kind: 'finale', length: 50 },
  ],
  warmDown: 4,
};

/** The same evening, shortened to about an hour. */
export const ONE_HOUR: Program = {
  events: [
    { kind: 'points', length: 6 },
    { kind: 'elimination', length: 0 },
    { kind: 'madison1', length: 12 },
    { kind: 'derny', length: 5 },
    { kind: 'ttt', length: 0 },
    { kind: 'supersprint', length: 3 },
    { kind: 'finale', length: 20 },
  ],
  warmDown: 2,
};

export const WHO_TEXT: Record<EventInfo['who'], string> = { you: 'You ride', partner: 'Your partner rides', pair: 'You and your partner' };

/** Team elimination: the laps it takes with this many teams (5 to start, 5 a team, 2 to finish). */
const teamElimLaps = (teams: number) => 5 + 5 * Math.max(1, teams - 2) + 2;

/** Madisons ridden to time: the minutes at race speed, plus the 10 final laps, in whole sprint intervals. */
function timedMadison(e: ProgramEvent, lap: number): { laps: number; sprintEvery: number } {
  const raw = e.length * 60 * EVENTS[e.kind].speed / lap + 10;
  const sprintEvery = raw >= 60 ? 20 : 10;
  return { laps: Math.max(sprintEvery, Math.round(raw / sprintEvery) * sprintEvery), sprintEvery };
}

/** The race an event becomes on a track with laps of `lap` metres, with this many teams. */
export function raceFor(e: ProgramEvent, lap: number, teams = 12): { type: RaceType; laps: number; sprintEvery: number; elimEvery?: number; elimStart?: number; goldenSprint?: number } {
  const km = (x: number) => Math.max(4, Math.round(x * 1000 / lap));
  switch (e.kind) {
    case 'scratch': return { type: 'scratch', laps: km(e.length), sprintEvery: 0 };
    case 'points': {
      const laps = Math.max(10, Math.round(e.length * 1000 / lap / 10) * 10);
      return { type: 'points', laps, sprintEvery: 10 };
    }
    case 'ttt': return { type: 'ttt', laps: 1, sprintEvery: 0 };
    case 'elimination': return { type: 'elimination', laps: 999, sprintEvery: 2, elimStart: 3 };
    case 'teamElim': return { type: 'madison', laps: teamElimLaps(teams), sprintEvery: 0, elimEvery: 5, elimStart: 5 };
    case 'derny': return { type: 'derny', laps: km(e.length), sprintEvery: 0 };
    case 'supersprint': return { type: 'madison', laps: km(e.length), sprintEvery: 0 };
    case 'madison1': {
      const m = timedMadison(e, lap);
      const sprints = Math.floor(m.laps / m.sprintEvery);
      return { type: 'madison', ...m, goldenSprint: sprints >= 3 ? Math.ceil(sprints / 2) : undefined };
    }
    case 'finale': return { type: 'madison', ...timedMadison(e, lap) };
    case 'madison': {
      const laps = Math.max(10, Math.round(e.length * 1000 / lap / 10) * 10);
      return { type: 'madison', laps, sprintEvery: 10 };
    }
    case 'chase': {
      // The length in minutes, at a typical chase speed.
      const laps = Math.max(10, Math.round(e.length * 60 * EVENTS.chase.speed / lap / 5) * 5);
      return { type: 'madison', laps, sprintEvery: 0 };
    }
  }
}

/** Roughly how long an event takes you, minutes (the elimination: none, you warm down). */
export function eventMinutes(e: ProgramEvent, lap: number, teams = 12): number {
  if (e.kind === 'elimination') return 0;
  if (e.kind === 'ttt') return 2;
  if (e.kind === 'chase') return e.length;
  const r = raceFor(e, lap, teams);
  return r.laps * lap / EVENTS[e.kind].speed / 60 + 1;   // and the neutral lap
}

/** How an event's length reads ("7.5 km, 30 laps", "35 min + 10 laps, 180 laps"). */
export function lengthText(e: ProgramEvent, lap: number, teams = 12): string {
  const r = raceFor(e, lap, teams);
  if (e.kind === 'ttt') return '1 flying lap';
  if (e.kind === 'elimination') return 'one out every 2 laps';
  if (e.kind === 'teamElim') return `one team out every 5 laps, about ${r.laps} laps`;
  if (e.kind === 'chase') return `${e.length} min, about ${r.laps} laps`;
  if (e.kind === 'madison1' || e.kind === 'finale') return `${e.length} min + 10 laps: ${r.laps} laps, sprints every ${r.sprintEvery}`;
  return `${e.length} km, ${r.laps} laps`;
}

// ---------------------------------------------------------------- the classification

/** Six-day points for a placing in any event: 20, 12, 10, 8, 6, 4 for the top six. */
export const PLACE_POINTS = [20, 12, 10, 8, 6, 4];
const placePoints = (place: number) => PLACE_POINTS[place - 1] ?? 0;
/** The bonus for winning the Golden Sprint in the first Madison. */
export const GOLDEN_BONUS = 10;

export interface Team {
  key: string;
  riders: RiderSpec[];
  you: boolean;
  laps: number;
  points: number;
  /** Per event: place, points won, laps won. */
  results: { kind: EventKind; place: number; points: number; laps: number }[];
}

export function makeTeams(specs: RiderSpec[]): Team[] {
  const by = new Map<string, RiderSpec[]>();
  for (const sp of specs) by.set(sp.kit.team, [...(by.get(sp.kit.team) ?? []), sp]);
  return [...by.entries()].filter(([, rs]) => rs.length >= 2).map(([key, riders]) => {
    // You first in your own team.
    riders.sort((a, b) => Number(b.id === 0) - Number(a.id === 0));
    return { key, riders, you: riders.some(r => r.id === 0), laps: 0, points: 0, results: [] };
  });
}

/** The riders for an event: the madisons and the team time trial take both; the others one per team. */
export function ridersFor(kind: EventKind, teams: Team[]): RiderSpec[] {
  if (EVENTS[kind].who === 'pair') return teams.flatMap(t => t.riders);
  // You ride the points race, the scratch and the derny; your partner the elimination. The other teams share their
  // events between their two riders the same way.
  const pick = kind === 'elimination' ? 1 : 0;
  const riders = teams.map(t => t.riders[pick]);
  // The derny: no more than nine pairs on the track (your team and the first eight others).
  return kind === 'derny' ? riders.slice(0, MAX_DERNIES) : riders;
}

/** Ranked: most laps, then most points. */
export function classification(teams: Team[]): Team[] {
  return [...teams].sort((a, b) => b.laps - a.laps || b.points - a.points || a.key.localeCompare(b.key));
}

export interface EventResult { team: Team; place: number; points: number; laps: number; note: string }

/**
 * Scores a finished event into the classification and returns its result, team by team: 20, 12, 10,
 * 8, 6 and 4 points for the top six in every event; in the madisons the laps gained or lost carry over
 * too, and the Golden Sprint is worth 10 more to the team that wins it.
 */
export function scoreEvent(kind: EventKind, race: Race, teams: Team[]): EventResult[] {
  const teamOf = (id: number) => teams.find(t => t.riders.some(r => r.id === id))!;
  let order: { team: Team; note: string; laps: number }[];
  if (kind === 'ttt') {
    order = race.tttResults(teams.map(t => t.riders)).map(x => ({
      team: teamOf(x.team[0].id), note: Number.isFinite(x.time) ? `${x.time.toFixed(2)} s` : 'No time', laps: 0,
    }));
  } else {
    const st: Standing[] = race.standings();
    order = st.map(s => ({ team: teamOf(s.rider.spec.id), laps: EVENTS[kind].laps ? s.laps : 0, note: s.note }));
  }
  const golden = race.goldenWinner >= 0 ? teamOf(race.goldenWinner) : undefined;
  return order.map((o, i) => {
    const place = i + 1;
    const bonus = golden === o.team ? GOLDEN_BONUS : 0;
    const pts = placePoints(place) + bonus;
    o.team.laps += o.laps;
    o.team.points += pts;
    o.team.results.push({ kind, place, points: pts, laps: o.laps });
    return { team: o.team, place, points: pts, laps: o.laps, note: bonus ? [o.note, 'Golden Sprint'].filter(Boolean).join(' · ') : o.note };
  });
}
