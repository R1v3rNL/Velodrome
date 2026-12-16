// Runs many races headless and prints what happened.  node build.mjs && node tests/race-stats.mjs [count] [type]
import { Track, TRACKS, Race, buildField, buildPlayer } from '../build/sim.mjs';

export function runRaces(count, type = 'scratch', laps = type === 'scratch' ? 40 : 80, opts = {}) {
  const track = new Track(TRACKS[opts.track ?? 'standard']);
  const player = { ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };
  const out = [];
  for (let i = 0; i < count; i++) {
    const field = buildField(player, { size: type === 'madison' ? 23 : 24, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 1000 + i, pairs: type === 'madison' });
    // A computer-ridden stand-in for you, so the field has 24 riders.
    const you = buildPlayer(player, 50, 15);
    you.isPlayer = false; you.name = 'Stand-in'; you.ratings.strength = 50;
    const race = new Race(track, opts.withPlayer ? [buildPlayer(player, 50, 15), ...field] : [you, ...field], { type, laps, sprintEvery: 10, seed: 77 + i });
    const dt = 1 / 20;
    while (!race.finished && race.t < 3600) race.step(dt);
    const st = race.standings();
    const strengths = race.riders.map(r => r.spec.ratings.strength);
    const winner = st[0].rider;
    out.push({
      t: race.t, winner, winnerStrength: winner.spec.ratings.strength,
      winnerRank: [...strengths].sort((a, b) => b - a).indexOf(winner.spec.ratings.strength) + 1,
      attacks: race.events.filter(e => e.kind === 'attack').length,
      lapGains: race.events.filter(e => e.kind === 'lapGained').length,
      lapLosses: race.events.filter(e => e.kind === 'lapLost').length,
      overlaps: race.overlaps, worst: race.worstOverlap,
      avgKmh: race.distance / (race.t - (race.events.find(e => e.kind === 'gun')?.t ?? 0)) * 3.6 * track.spec.lap / race.lap,
      changes: race.events.filter(e => e.kind === 'change').length,
      finished: race.riders.filter(r => r.finishedAt !== null).length,
      types: winner.spec.type, race,
    });
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] ?? 20), type = process.argv[3] ?? 'scratch', trackId = process.argv[4] ?? 'standard';
  const t0 = Date.now();
  // Same distance in km on every track.
  const km = type === 'scratch' ? 10 : 20;
  const rs = runRaces(n, type, Math.round(km * 1000 / TRACKS[trackId].lap), { track: trackId });
  const mean = f => rs.reduce((a, r) => a + f(r), 0) / rs.length;
  const topHalf = rs.filter(r => r.winnerStrength >= 50).length;
  if (type === 'madison') console.log(`changes per race ${mean(r => r.changes).toFixed(0)}`);
  console.log(`${n} ${type} races on ${trackId} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  console.log(`winner in top half of strength: ${topHalf}/${n}; strongest won ${rs.filter(r => r.winnerRank === 1).length}; mean winner strength rank ${mean(r => r.winnerRank).toFixed(1)}`);
  console.log(`attacks/race ${mean(r => r.attacks).toFixed(1)}, lap gains/race ${mean(r => r.lapGains).toFixed(2)}, lap losses ${mean(r => r.lapLosses).toFixed(2)}, races with lap gain ${rs.filter(r => r.lapGains > 0).length}`);
  console.log(`overlaps (separations) ${mean(r => r.overlaps).toFixed(1)}, worst ${Math.max(...rs.map(r => r.worst)).toFixed(2)} m, avg speed ${mean(r => r.avgKmh).toFixed(1)} km/h, finishers ${mean(r => r.finished).toFixed(1)}`);
  const types = {}; for (const r of rs) types[r.types] = (types[r.types] ?? 0) + 1; console.log('winner types', types);
}
