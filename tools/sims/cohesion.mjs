// How together the racing riders in a madison stay: before and while you (in the line) go up a little.
import { Track, TRACKS, Race, buildField, buildPlayer } from '../../build/sim.mjs';
const up = Number(process.argv[2] ?? 1.25), seeds = Number(process.argv[3] ?? 8);
const rows = [];
function share(race) {
  const tr = race.track, lap = race.lap;
  const on = race.riders.filter(r => r.role === 'racing' && !r.out && r.handWith < 0);
  const u = on.map(r => tr.wrap(r.s)).sort((a, b) => a - b);
  const n = u.length; if (n < 2) return { big: 1, groups: 1 };
  // groups by gaps > 8 m round the loop
  const gaps = u.map((x, i) => (u[(i + 1) % n] - x + lap) % lap);
  const splits = gaps.map((g, i) => g > 8 ? i : -1).filter(i => i >= 0);
  if (!splits.length) return { big: 1, groups: 1 };
  let best = 0;
  for (let k = 0; k < splits.length; k++) { const a = splits[k], b = splits[(k + 1) % splits.length]; const size = ((b - a + n) % n) || n; best = Math.max(best, size); }
  return { big: best / n, groups: splits.length };
}
let tot = { b0: 0, g0: 0, b1: 0, g1: 0, n0: 0, n1: 0, youOff: 0 };
for (let i = 0; i < seeds; i++) {
  const track = new Track(TRACKS.standard);
  const player = { ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };
  const field = buildField(player, { size: 23, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 4000 + i, pairs: true });
  const race = new Race(track, [buildPlayer(player, 50, 15), ...field], { type: 'madison', laps: 200, sprintEvery: 10, seed: 70 + i });
  const you = race.riders.find(r => r.spec.isPlayer);
  const dt = 1 / 20;
  let n = 0;
  // several cycles: follow 30 s, then a small surge 12 s
  const S = { b0: 0, g0: 0, b1: 0, g1: 0, n0: 0, n1: 0 };
  while (race.t < 90) race.step(dt);
  if (race.finished) continue;
  for (let c = 0; c < 4; c++) {
    let sumP = 0, k = 0; race.input.follow = true; race.input.power = undefined;
    const tA = race.t;
    while (race.t < tA + 30) { race.step(dt); if (you.role === 'racing') { sumP += you.power; k++; } if (++n % 20 === 0) { const s = share(race); S.b0 += s.big; S.g0 += s.groups; S.n0++; } }
    if (you.role !== 'racing') continue;
    race.input.follow = false; race.input.power = Math.max(sumP / Math.max(1, k), 0.8 * you.cp) * up;
    const tB = race.t;
    while (race.t < tB + 12) { race.step(dt); if (++n % 20 === 0) { const s = share(race); S.b1 += s.big; S.g1 += s.groups; S.n1++; } }
  }
  rows.push({ seed: i, bigBefore: (S.b0 / S.n0).toFixed(2), groupsBefore: (S.g0 / S.n0).toFixed(1), bigSurge: (S.b1 / S.n1).toFixed(2), groupsSurge: (S.g1 / S.n1).toFixed(1) });
  for (const k of Object.keys(S)) tot[k] += S[k];
}
console.table(rows);
console.log(`ALL big-group share before ${(tot.b0 / tot.n0).toFixed(2)} groups ${(tot.g0 / tot.n0).toFixed(2)} | in surge ${(tot.b1 / tot.n1).toFixed(2)} groups ${(tot.g1 / tot.n1).toFixed(2)}`);
