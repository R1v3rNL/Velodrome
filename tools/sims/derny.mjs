// Derny race: riders, speeds, gaps and shelter; and you on fixed watts with no steering (do you lose the pocket?).
import { Track, TRACKS, Race, buildField, buildPlayer, dernyShelter } from '../../build/sim.mjs';
console.log('shelter on the roller', dernyShelter(0.3, 0).toFixed(2), '1 m', dernyShelter(1, 0).toFixed(2), '2 m', dernyShelter(2, 0).toFixed(2), '4 m', dernyShelter(4, 0).toFixed(2), '0.3 m wide', dernyShelter(0.3, 0.3).toFixed(2), '0.6 m wide', dernyShelter(0.3, 0.6).toFixed(2));
const track = new Track(TRACKS.standard);
const p = { ftp: 420, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };
const field = buildField(p, { size: 15, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 4 });
const me = buildPlayer(p, 54, 14); me.isPlayer = false;
const race = new Race(track, [me, ...field], { type: 'derny', laps: 32, sprintEvery: 0, seed: 4 });
console.log('riders', race.riders.length, 'dernies', race.dernies.length);
let k = 0, sumV = 0, n = 0, pw = 0, dr = 0;
while (!race.finished && race.t < 1500) { race.step(1 / 20); if (race.started && ++k % 20 === 0) { for (const r of race.riders) if (r.finishedAt === null) { sumV += r.v; pw += r.power / r.cp; dr += r.draft; n++; } } }
console.log('avg km/h', (sumV / n * 3.6).toFixed(1), 'avg power/cp', (pw / n).toFixed(2), 'avg shelter', (dr / n).toFixed(2), 'time', race.t.toFixed(0), race.standings().slice(0, 3).map(s => s.rider.spec.name).join(', '));
