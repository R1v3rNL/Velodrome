import { Track, TRACKS, Race, buildField, buildPlayer } from '../../build/sim.mjs';
const track = new Track(TRACKS.standard);
const player = { ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };
const field = buildField(player, { size: 23, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 1000, pairs: true });
const sb = buildPlayer(player, 50, 15); sb.isPlayer = false;
const race = new Race(track, [sb, ...field], { type: 'madison', laps: 80, sprintEvery: 10, seed: 77 });
let k = 0, printed = 0;
while (race.t < 900 && printed < 40) {
  race.step(1 / 20);
  if (++k % 20) continue;
  const g = race.riders.filter(r => r.role === 'resting' && r.restGroup >= 0);
  if (g.length < 2) continue;
  printed++;
  console.log(race.t.toFixed(0), g.map(r => { const a = race.byId(r.restGroup); return `${r.spec.id}(a${r.restGroup} k${r.restRank} ${r.restPhase} d${a ? race.gapTo(r, a).toFixed(0) : ''} v${(r.v*3.6).toFixed(0)} lat${r.lat.toFixed(1)} pdist${race.gapTo(race.partner(r), r).toFixed(0)})`; }).join(' '));
}
