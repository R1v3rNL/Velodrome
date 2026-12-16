import { Track, TRACKS, Race, buildField, buildPlayer } from '../../build/sim.mjs';
let n = 0, spreadSum = 0, tight = 0, groupsSeen = 0, sync = 0, changes = 0;
for (let i = 0; i < 3; i++) {
  const track = new Track(TRACKS[process.argv[2] ?? 'standard']);
  const player = { ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };
  const field = buildField(player, { size: 23, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 1000 + i, pairs: true });
  const sb = buildPlayer(player, 50, 15); sb.isPlayer = false; sb.name = 'Stand-in';
  const race = new Race(track, [sb, ...field], { type: 'madison', laps: 80, sprintEvery: 10, seed: 77 + i });
  let k = 0;
  while (!race.finished && race.t < 2400) {
    race.step(1 / 20);
    if (++k % 20) continue;
    const by = new Map();
    for (const r of race.riders) if (r.role === 'resting' && r.restPhase === 'roll' && r.restGroup >= 0) by.set(r.restGroup, [...(by.get(r.restGroup) ?? []), r]);
    for (const g of by.values()) {
      if (g.length < 2) continue;
      const a = g.find(r => r.spec.id === g[0].restGroup) ?? g[0];
      const sp = Math.max(...g.map(r => Math.abs(race.gapTo(r, a))));
      n++; spreadSum += sp; if (sp < 25) tight++;
    }
  }
  sync += race.syncLog.length; changes += race.events.filter(e => e.kind === 'change').length;
}
console.log(`rest groups samples ${n}, mean spread ${(spreadSum / n).toFixed(1)} m, within 25 m ${(100 * tight / n).toFixed(0)}%, break changes together ${sync}, changes ${changes}`);
