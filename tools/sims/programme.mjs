// Runs each event of the six-day programme headless (computer riders) and prints the results.
import { Track, TRACKS, Race, buildField, buildPlayer, SIX_DAY, raceFor, makeTeams, ridersFor, scoreEvent, classification, EVENTS } from '../../build/sim.mjs';
const track = new Track(TRACKS[process.argv[2] ?? 'standard']);
const player = { ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };
const field = buildField(player, { size: 15, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 11, pairs: true });
const me = buildPlayer(player, 50, 15); me.isPlayer = false;
me.kit = field[0].kit;
const specs = [me, ...field];
const teams = makeTeams(specs);
console.log('teams', teams.length);
for (const e of SIX_DAY.events) {
  const cfg = raceFor(e, track.length, teams.length);
  const race = new Race(track, ridersFor(e.kind, teams).map(sp => ({ ...sp, isPlayer: false })), { ...cfg, seed: 5 });
  const t0 = Date.now();
  while (!race.finished && race.t < 6000) race.step(1 / 20);
  const res = scoreEvent(e.kind, race, teams);
  const ev = race.events;
  console.log(`${EVENTS[e.kind].name}: ${JSON.stringify(cfg)} t=${race.t.toFixed(0)}s finished=${race.finished} (${((Date.now()-t0)/1000).toFixed(0)}s cpu)`);
  console.log('  ', res.slice(0, 6).map(r => `${r.place}. ${r.team.key} +${r.points}${r.laps ? ' ' + r.laps + 'L' : ''} ${r.note}`).join(' | '));
  const counts = {}; for (const x of ev) counts[x.kind] = (counts[x.kind] ?? 0) + 1;
  console.log('   events', JSON.stringify(counts), ev.filter(x => /Golden|eliminated|sprint it/.test(x.text)).slice(0, 3).map(x => x.text).join('; '));
}
console.log(classification(teams).map((t, i) => `${i + 1}. ${t.key} ${t.laps}L ${t.points}`).join('\n'));
