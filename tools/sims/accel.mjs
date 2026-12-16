// Player riding a madison: settle in the line, then raise effort a little. Who stays on?
import { Track, TRACKS, Race, buildField, buildPlayer } from '../../build/sim.mjs';
const effortUp = Number(process.argv[2] ?? 1.1);
const seeds = Number(process.argv[3] ?? 5);
let summary = [];
for (let i = 0; i < seeds; i++) {
  const track = new Track(TRACKS.standard);
  const player = { ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };
  const field = buildField(player, { size: 23, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 2000 + i, pairs: true });
  const race = new Race(track, [buildPlayer(player, 50, 15), ...field], { type: 'madison', laps: 120, sprintEvery: 10, seed: 50 + i });
  const you = race.riders.find(r => r.spec.isPlayer);
  const dt = 1 / 20;
  const lap = race.lap;
  // ride in the line for 90 s
  while (race.t < 90) race.step(dt);
  // wait until racing and near front of a line (someone within 3 m behind)
  while (race.t < 400 && !(you.role === 'racing' && race.riders.some(o => o !== you && o.role === 'racing' && (() => { const g = race.gapTo(o, you); return g > 0 && g < 3; })()))) race.step(dt);
  const behind = () => race.riders.filter(o => o !== you && o.role === 'racing' && !o.out).map(o => ({ o, g: race.gapTo(o, you) })).filter(x => x.g > 0 && x.g < 40).sort((a, b) => a.g - b.g);
  const chain0 = behind().slice(0, 5).map(x => x.o);
  // average power over 10 s still following
  let sum = 0, nn = 0; const tA = race.t; while (race.t < tA + 10) { race.step(dt); sum += you.power; nn++; }
  const v0 = you.v;
  const base = Math.max(0.6, sum / nn / you.cp);
  race.input.follow = false;
  race.input.effort = Math.min(1.5, base * effortUp);
  const t0 = race.t; let worst = 0; const rows = [];
  while (race.t < t0 + 25) {
    race.step(dt);
    if (Math.round((race.t - t0) * 20) % 100 === 0) {
      const gs = chain0.map(o => race.gapTo(o, you));
      rows.push(`${(race.t - t0).toFixed(0)}s v=${(you.v * 3.6).toFixed(1)} P=${you.power.toFixed(0)} chain gaps ${gs.map(g => g.toFixed(1)).join(' ')} | ${chain0.map(o => (o.power / o.cp).toFixed(2) + o.mode[0] + (o.role[0])).join(' ')} || ${chain0.slice(0,3).map(o => `w${o.wheelId===you.id?'Y':o.wheelId} g${o.gap.toFixed(1)} a${o.aheadId===you.id?'Y':o.aheadId} ag${o.aheadGap.toFixed(1)} wl${+o.waitLine} res${o.reserve.toFixed(2)} lat${o.lat.toFixed(1)} v${(o.v*3.6).toFixed(0)}`).join(' / ')} you lat ${you.lat.toFixed(1)}`);
    }
  }
  const final = chain0.map(o => race.gapTo(o, you));
  // spacing between consecutive riders of the chain
  summary.push({ seed: i, base: base.toFixed(2), v0: (v0 * 3.6).toFixed(1), vEnd: (you.v * 3.6).toFixed(1), final: final.map(g => g.toFixed(0)).join(',') });
  if (process.argv[4]) console.log(rows.join('\n'));
}
console.table(summary);
