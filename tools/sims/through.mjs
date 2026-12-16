// Madison: how often does a rider in the race go through or under someone else's change?
// A change = a resting rider dropping in (or holding hands) with his partner close by.
// Allowed: going over the top (above both riders), or under a high change (both above 2.2 m) from the black/red line (lat <= 1.0).
import { Track, TRACKS, Race, buildField, buildPlayer } from '../../build/sim.mjs';
const seeds = Number(process.argv[2] ?? 3), laps = Number(process.argv[3] ?? 80), verbose = !!process.argv[4];
let total = 0, totalChanges = 0, totalUnderHigh = 0;
for (let i = 0; i < seeds; i++) {
  const track = new Track(TRACKS.standard);
  const player = { ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };
  const field = buildField(player, { size: 23, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 1000 + i, pairs: true });
  const you = buildPlayer(player, 50, 15); you.isPlayer = false; you.name = 'Stand-in'; you.ratings.strength = 50;
  const race = new Race(track, [you, ...field], { type: 'madison', laps, sprintEvery: 10, seed: 77 + i });
  const tr = race.track, dt = 1 / 20;
  const seen = new Set(); let bad = 0, under = 0, passive = 0;
  while (!race.finished && race.t < 3600) {
    race.step(dt);
    for (const o of race.riders) {
      if (o.role !== 'resting' || o.out) continue;
      const p = race.partner(o); if (!p || p.role !== 'racing' || p.out) continue;
      const inChange = o.handWith >= 0 || (o.restPhase === "drop" && Math.abs(race.gapTo(p, o)) < 1.5 && o.lat < 4.0);
      if (!inChange) continue;
      const lo = Math.min(o.lat, p.lat), hi = Math.max(o.lat, p.lat);
      const sA = Math.min(0, tr.delta(p.s, o.s)), sB = Math.max(0, tr.delta(p.s, o.s));   // relative to p
      for (const x of race.riders) {
        if (x === o || x === p || x.out || x.role !== 'racing' || x.finishedAt !== null) continue;
        const d = tr.delta(p.s, x.s);
        if (d < sA - 0.8 || d > sB + 0.8) continue;      // not alongside the change
        if (x.lat > hi + 0.45) continue;                // over the top: fine
        const highOk = lo >= 2.2 && x.lat <= 1.0;        // under a high change, from the black/red line
        const key = `${x.spec.id}:${o.spec.id}:${Math.floor(race.t / 6)}`;
        if (seen.has(key)) continue; seen.add(key);
        if (highOk) { under++; continue; }
        if (x.v > p.v + 0.3) bad++; else if (x.lat > lo - 0.3) { passive++; if (verbose && passive < 12) console.log(`P t${race.t.toFixed(1)} x${x.spec.id} ${x.mode} lat${x.lat.toFixed(2)} v${(x.v*3.6).toFixed(0)} | ${o.spec.id}(lat${o.lat.toFixed(2)} ${o.restPhase} v${(o.v*3.6).toFixed(0)}) & ${p.spec.id}(lat${p.lat.toFixed(2)} v${(p.v*3.6).toFixed(0)}) d${d.toFixed(1)} xchg ${(race.t - x.changeSeen).toFixed(1)}/${x.changeTop.toFixed(2)} tgt ${x.targetLat.toFixed(2)} wheel ${x.wheelId} block ${x.blockId}`); }
        if (verbose && x.v > p.v + 0.3 && bad < 12) console.log(`t${race.t.toFixed(1)} x${x.spec.id} ${x.mode} lat${x.lat.toFixed(2)} v${(x.v*3.6).toFixed(0)} | change ${o.spec.id}(lat${o.lat.toFixed(2)} ${o.restPhase} hand${o.handWith}) & ${p.spec.id}(lat${p.lat.toFixed(2)}) d${d.toFixed(1)} vChange ${(p.v*3.6).toFixed(0)}`);
      }
    }
  }
  const changes = race.events.filter(e => e.kind === 'change').length;
  console.log(`seed ${i}: overtaking through/under-low ${bad}, in the gap, not overtaking ${passive}, under-high ${under}, changes ${changes}`);
  total += bad; totalChanges += changes; totalUnderHigh += under;
}
console.log(`TOTAL through ${total} per 100 changes ${(100 * total / totalChanges).toFixed(1)}  under-high ${totalUnderHigh}`);
