// Resting riders up at the top: are they in a line (single file, spaced) or bunched?
import { Track, TRACKS, Race, buildField, buildPlayer } from '../../build/sim.mjs';
const seeds = Number(process.argv[2] ?? 3);
const tags = {};
let tot = { samples: 0, sideBySide: 0, close: 0, pairs: 0, gapSum: 0, gapN: 0, under4: 0 };
for (let i = 0; i < seeds; i++) {
  const track = new Track(TRACKS[process.argv[3] ?? 'standard']);
  const player = { ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };
  const field = buildField(player, { size: 23, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 1000 + i, pairs: true });
  const sb = buildPlayer(player, 50, 15); sb.isPlayer = false; sb.name = 'Stand-in';
  const race = new Race(track, [sb, ...field], { type: 'madison', laps: 60, sprintEvery: 10, seed: 77 + i });
  const tr = race.track; let k = 0;
  while (!race.finished && race.t < 1500) {
    race.step(1 / 20);
    if (++k % 20 || race.t < 60) continue;
    const rs = race.riders.filter(r => r.role === 'resting' && r.restPhase !== 'drop' && r.lat > 2.8 && !r.out);
    tot.samples++;
    const u = rs.map(r => tr.wrap(r.s)).sort((a, b) => a - b);
    for (let a = 0; a < rs.length; a++) for (let b = a + 1; b < rs.length; b++) {
      const d = Math.abs(tr.delta(rs[a].s, rs[b].s)), dl = Math.abs(rs[a].lat - rs[b].lat);
      if (d < 1.8 && dl > 0.35 && dl < 1.4) { tot.sideBySide++; const tag = [rs[a], rs[b]].map(r => `${r.restPhase}${r.restGroup >= 0 ? 'G' : ''}${race.wantsChange(race.partner(r)) ? 'W' : ''}L${r.restLane}`).sort().join('+'); tags[tag] = (tags[tag] ?? 0) + 1; if (tag.startsWith('outL0+roll') && (tags[tag] < 6)) { const [o, q] = rs[a].restPhase === 'out' ? [rs[a], rs[b]] : [rs[b], rs[a]]; console.log(`out ${o.spec.id} lat${o.lat.toFixed(2)} v${(o.v*3.6).toFixed(0)} since ${(race.t-o.outSince).toFixed(1)} | roll ${q.spec.id} lat${q.lat.toFixed(2)} v${(q.v*3.6).toFixed(0)} | g(out->roll) ${tr.delta(o.s, q.s).toFixed(2)}`); } }
    }
    for (let a = 0; a < u.length; a++) { const g = (u[(a + 1) % u.length] - u[a] + race.lap) % race.lap; if (u.length > 1) { tot.gapSum += g; tot.gapN++; if (g < 4) tot.under4++; } }
  }
}
console.log(Object.entries(tags).sort((a,b)=>b[1]-a[1]).slice(0,8));
console.log(`side-by-side pairs per second ${(tot.sideBySide / tot.samples).toFixed(2)}, gaps between resting riders under 4 m: ${(100 * tot.under4 / tot.gapN).toFixed(0)}%, mean gap ${(tot.gapSum / tot.gapN).toFixed(1)} m`);
