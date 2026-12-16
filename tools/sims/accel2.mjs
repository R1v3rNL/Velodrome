// You lead the madison line at steady watts on the black line, then go up by a factor. Does the line hold?
import { Track, TRACKS, Race, buildField, buildPlayer } from '../../build/sim.mjs';
const up = Number(process.argv[2] ?? 1.1), seeds = Number(process.argv[3] ?? 6), verbose = !!process.argv[4];
const out = [];
for (let i = 0; i < seeds; i++) {
  const track = new Track(TRACKS.standard);
  const player = { ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };
  const field = buildField(player, { size: 23, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 3000 + i, pairs: true });
  const race = new Race(track, [buildPlayer(player, 50, 15), ...field], { type: 'madison', laps: 120, sprintEvery: 10, seed: 60 + i });
  const you = race.riders.find(r => r.spec.isPlayer);
  const dt = 1 / 20;
  while (race.t < 100 || you.role !== 'racing') race.step(dt);
  const bunch = race.mainBunch();
  const F = bunch[0];
  const vs = race.mainBunch().map(o => o.v).sort((a, b) => a - b); const vmed = vs[vs.length >> 1];
  you.s = F.s + 4; you.lat = 0.45; you.targetLat = 0.45; you.v = F.v; you.latV = 0;
  race.input.follow = false;
  you.v = vmed; const P0 = race.needed(you, vmed, 0);
  race.input.power = P0;
  const behind = () => race.riders.filter(o => o !== you && o.role === 'racing' && !o.out).map(o => ({ o, g: race.gapTo(o, you) })).filter(x => x.g > 0 && x.g < 80).sort((a, b) => a.g - b.g);
  let t0 = race.t;
  while (race.t < t0 + 15) race.step(dt);
  const line = behind().slice(0, 6).map(x => x.o);
  const spacing = () => { const arr = [you, ...line].map(o => race.rel(o)); const d = []; for (let k = 1; k < arr.length; k++) d.push(arr[k - 1] - arr[k]); return d; };
  const before = spacing();
  race.input.power = P0 * up;
  t0 = race.t; let worstMax = 0; const rows = [];
  while (race.t < t0 + 20) {
    race.step(dt);
    const sp = spacing(); worstMax = Math.max(worstMax, Math.max(...sp.slice(0, 4)));
    if (verbose && Math.round((race.t - t0) * 20) % 40 === 0) rows.push(`${(race.t - t0).toFixed(0)}s you ${(you.v * 3.6).toFixed(1)} | ${sp.map(g => g.toFixed(1)).join(' ')} | ${line.map(o => (o.power / o.cp).toFixed(2) + o.mode[0] + (o.wheelId === -1 ? '-' : '') + ' r' + o.reserve.toFixed(2)).join(' ')}`);
  }
  if (verbose) console.log(`seed ${i}\n` + rows.join('\n'));
  out.push({ seed: i, kmh0: (F.v * 3.6).toFixed(1), P0: P0.toFixed(0), kmh: (you.v * 3.6).toFixed(1), before: before.map(g => g.toFixed(1)).join(' '), after: spacing().map(g => g.toFixed(1)).join(' '), worst4: worstMax.toFixed(1), within: line.filter(o => { const g = race.gapTo(o, you); return g < 15; }).length });
}
console.table(out);
