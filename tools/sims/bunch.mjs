// How together the bunch stays (share of racers in the biggest group, groups split by gaps over 8 m),
// and the average draft of riders in it, in scratch, points and madison races (computer riders only).
import { Track, TRACKS, Race, buildField, buildPlayer } from '../../build/sim.mjs';
const seeds = Number(process.argv[2] ?? 2);
function groups(race) {
  const tr = race.track, lap = race.lap;
  const on = race.riders.filter(r => r.role === 'racing' && !r.out && r.finishedAt === null && r.handWith < 0);
  const sorted = on.map(r => ({ r, u: tr.wrap(r.s) })).sort((a, b) => a.u - b.u);
  const n = sorted.length; if (n < 2) return { big: 1, n, drafts: [] };
  const gaps = sorted.map((x, i) => (sorted[(i + 1) % n].u - x.u + lap) % lap);
  const splits = gaps.map((g, i) => g > 8 ? i : -1).filter(i => i >= 0);
  if (!splits.length) return { big: 1, n };
  let best = 0;
  for (let k = 0; k < splits.length; k++) { const a = splits[k], b = splits[(k + 1) % splits.length]; best = Math.max(best, ((b - a + n) % n) || n); }
  return { big: best / n, n };
}
for (const type of ['scratch', 'points', 'madison']) {
  let big = 0, k = 0, dr = 0, dn = 0, speed = 0;
  for (let i = 0; i < seeds; i++) {
    const track = new Track(TRACKS.standard);
    const p = { ftp: 420, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };
    const field = buildField(p, { size: type === 'madison' ? 23 : 15, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 700 + i, pairs: type === 'madison' });
    const me = buildPlayer(p, 54, 14); me.isPlayer = false; if (type === 'madison') me.kit = field[0].kit;
    const race = new Race(track, [me, ...field], { type, laps: type === 'scratch' ? 40 : 60, sprintEvery: type === 'scratch' ? 0 : 10, seed: 70 + i });
    let n = 0;
    while (!race.finished && race.t < 2400) {
      race.step(1 / 20);
      if (!race.started || ++n % 20) continue;
      const g = groups(race); big += g.big; k++;
      for (const r of race.riders) if (r.role === 'racing' && r.finishedAt === null && !r.out) { dr += r.draft; speed += r.v; dn++; }
    }
  }
  console.log(`${type}: biggest group ${(100 * big / k).toFixed(0)}% of riders, average draft ${(dr / dn).toFixed(2)}, ${(speed / dn * 3.6).toFixed(1)} km/h`);
}
