// You in the race, following: how long from your partner starting to drop in to the hand, and the speed gap.
import { Track, TRACKS, Race, buildField, buildPlayer } from '../../build/sim.mjs';
const rows = [];
for (let i = 0; i < 8; i++) {
  const track = new Track(TRACKS.standard);
  const player = { ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };
  const field = buildField(player, { size: 23, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 5000 + i, pairs: true });
  const race = new Race(track, [buildPlayer(player, 50, 15), ...field], { type: 'madison', laps: 60, sprintEvery: 10, seed: 90 + i });
  const you = race.player, mate = race.partner(you);
  let t0 = -1, dv = [], durs = [], n = 0;
  while (!race.finished && race.t < 1200) {
    race.step(1 / 20);
    if (you.role === 'racing' && mate.restPhase === 'drop' && t0 < 0) t0 = race.t;
    if (t0 >= 0 && mate.handWith >= 0) { durs.push(race.t - t0); dv.push((you.v - mate.v) * 3.6); break; }
    if (t0 === -2 && mate.role === 'racing') t0 = -1;
  }
  const m = a => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  rows.push({ seed: i, changes: durs.length, dropToHand: m(durs).toFixed(1), kmhFaster: m(dv).toFixed(1) });
}
console.table(rows);
