import { Track, TRACKS, Race, buildField, buildPlayer } from '../../build/sim.mjs';
const i = Number(process.argv[2] ?? 3), idx = Number(process.argv[3] ?? 3), up = 1.1;
const track = new Track(TRACKS.standard);
const player = { ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };
const field = buildField(player, { size: 23, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 3000 + i, pairs: true });
const race = new Race(track, [buildPlayer(player, 50, 15), ...field], { type: 'madison', laps: 120, sprintEvery: 10, seed: 60 + i });
const you = race.riders.find(r => r.spec.isPlayer);
const dt = 1 / 20;
while (race.t < 100 || you.role !== 'racing') race.step(dt);
const F = race.mainBunch()[0];
const vs = race.mainBunch().map(o => o.v).sort((a, b) => a - b); const vmed = vs[vs.length >> 1];
  you.s = F.s + 4; you.lat = 0.45; you.targetLat = 0.45; you.v = vmed; you.latV = 0;
race.input.follow = false; const P0 = race.needed(you, vmed, 0); race.input.power = P0;
const behind = () => race.riders.filter(o => o !== you && o.role === 'racing' && !o.out).map(o => ({ o, g: race.gapTo(o, you) })).filter(x => x.g > 0 && x.g < 80).sort((a, b) => a.g - b.g);
let t0 = race.t; while (race.t < t0 + 15) race.step(dt);
const line = behind().slice(0, 6).map(x => x.o);
console.log('line', line.map(o => o.spec.id).join(','), 'you', you.spec.id);
race.input.power = P0 * up; t0 = race.t;
const R = line[idx];
while (race.t < t0 + 16) {
  race.step(dt);
  if (Math.round((race.t - t0) * 20) % 10 === 0) {
    const w = race.byId(R.wheelId), a = race.byId(R.aheadId), b = race.byId(R.blockId);
    console.log(`${(race.t - t0).toFixed(1)} R${R.spec.id} ${R.mode} P/cp ${(R.power / R.cp).toFixed(2)} v${(R.v * 3.6).toFixed(1)} lat${R.lat.toFixed(2)}->${R.targetLat.toFixed(2)} wheel ${R.wheelId}(${w ? w.role[0] + w.mode : ''} v${w ? (w.v * 3.6).toFixed(1) : ''}) gap ${R.gap.toFixed(1)} ahead ${R.aheadId} ${R.aheadGap.toFixed(1)} block ${R.blockId}(${b ? b.role + '/' + b.restPhase + ' lat' + b.lat.toFixed(1) : ''}) ${R.blockGap.toFixed(1)} chg ${(race.t - R.changeSeen).toFixed(1)}/${R.changeTop.toFixed(1)} wl${+R.waitLine} draft ${R.draft.toFixed(2)} res ${R.reserve.toFixed(2)} | you v${(you.v*3.6).toFixed(1)} gapToYou ${race.gapTo(R, you).toFixed(1)}`);
  }
}
