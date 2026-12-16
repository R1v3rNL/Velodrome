// Race engine tests.  node build.mjs && node --test tests/race.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Track, TRACKS, Race, buildField, buildPlayer, MEASURE_LAT, development, RideRecorder, rideFit, gearResistance, TrainerGearing, cadenceBrake, ONE_HOUR, raceFor, makeTeams, ridersFor, scoreEvent } from '../build/sim.mjs';
import { runRaces } from './race-stats.mjs';

const track = new Track();
const you = { ftp: 250, weight: 75, height: 180, p5s: null, p30s: null, p5m: null };

test('track: black line is 250 m and the shape closes', () => {
  assert.ok(Math.abs(track.lineLength(MEASURE_LAT) - 250) < 0.05);
  const a = track.frame(0, 0), b = track.frame(track.length - 1e-6, 0);
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.05);
  // Banking: shallow on the straights, about 44 degrees in the bends.
  assert.ok(Math.abs(track.bank(track.pursuitU[0]) * 180 / Math.PI - 17) < 0.5);
  assert.ok(Math.abs(track.bank(track.bendCentreU[0]) * 180 / Math.PI - 44) < 0.5);
  // Riding high is a longer way round.
  assert.ok(track.lineLength(3) > track.lineLength(0.2) + 10);
});

test('gear: metres per pedal turn match the brief', () => {
  assert.equal(development(48, 15).toFixed(2), '6.71');
  assert.equal(development(52, 14).toFixed(2), '7.79');
  assert.equal(development(55, 14).toFixed(2), '8.23');
});

test('field: built around your FTP, inside the chosen range', () => {
  const field = buildField(you, { size: 24, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 5 });
  assert.equal(field.length, 23);
  for (const r of field) assert.ok(r.ftp >= 230 && r.ftp <= 265, `${r.name} ${r.ftp}`);
  assert.equal(new Set(field.map(r => r.name)).size, 23);
  // Same seed, same field.
  const again = buildField(you, { size: 24, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 5 });
  assert.deepEqual(again.map(r => r.name), field.map(r => r.name));
});

/** A race with only the given riders, placed by hand after the gun. */
function scripted(n, type, laps, sprintEvery = 10) {
  const specs = [buildPlayer(you, 50, 15), ...buildField(you, { size: n, rangeLo: 0.99, rangeHi: 1.01, spread: 0, aggression: 0, seed: 9 })];
  specs[0].isPlayer = false;
  const race = new Race(track, specs, { type, laps, sprintEvery, seed: 1 });
  race.started = true;
  race.events.push({ t: 0, kind: 'gun', text: '' });
  return race;
}

/** Brings the whole field up to a line together, then takes the listed riders over it in order. */
function crossInOrder(race, ids, line) {
  race.riders.forEach((r, i) => { if (!r.out) { r.s = line - 3 - i * 0.05 + r.laps * race.lap; r.v = 15; r.mode = 'done'; } });
  for (const id of ids) {
    const r = race.byId(id);
    r.s += 3.5;
    race.groups();
    race['referee']();
  }
}

test('points race: sprints score 5-3-2-1, the final sprint double, matching a hand-scored result', () => {
  const race = scripted(6, 'points', 20, 10);
  crossInOrder(race, [3, 1, 0, 5], 10 * race.lap);           // sprint 1
  crossInOrder(race, [1, 3, 2, 0], 20 * race.lap);           // sprint 2, the finish: double points
  const pts = Object.fromEntries(race.riders.map(r => [r.spec.id, r.points]));
  // Hand-scored: rider 1 = 3 + 10, rider 3 = 5 + 6, rider 0 = 2 + 2, rider 2 = 4, rider 5 = 1, rider 4 = 0.
  assert.deepEqual(pts, { 0: 4, 1: 13, 2: 4, 3: 11, 4: 0, 5: 1 });
  // Ties on points go to the better placing in the final sprint: rider 2 (3rd) beats rider 0 (4th).
  const order = race.standings().map(s => s.rider.spec.id);
  assert.deepEqual(order.slice(0, 4), [1, 3, 2, 0]);
});

test('points race: catching the back of the bunch gains a lap and 20 points', () => {
  const race = scripted(6, 'points', 40, 10);
  // Five riders together, one rider a lap up the road minus 3 m: about to catch the tail.
  const [solo, ...bunch] = race.riders;
  bunch.forEach((r, i) => { r.s = 500 - i * 2.4; r.lat = 0.45; });
  solo.s = 500 - 4 * 2.4 + race.lap - 3.5; solo.lat = 1.5;
  race.groups();
  race['referee']();
  assert.equal(solo.laps, 1);
  assert.equal(solo.points, 20);
  assert.ok(race.events.some(e => e.kind === 'lapGained' && e.rider === solo.spec.id));
});

test('scratch race: a rider who gains a lap beats the bunch sprint winner; lapped riders are pulled', () => {
  const race = scripted(6, 'scratch', 20);
  const [a, b, c, d, e, f] = race.riders;
  [b, c, d, e].forEach((r, i) => { r.s = 1000 - i * 2.4; r.lat = 0.45; });
  a.s = 1000 - 3 * 2.4 + race.lap - 3; a.lat = 1.5;           // laps the field
  f.s = 1000 - race.lap - 4; f.lat = 0.45;                     // just passed by the front of the bunch: lapped
  race.groups();
  race['referee']();
  assert.equal(a.laps, 1);
  assert.equal(f.out, true);
  // Finish: b wins the bunch sprint, a crosses later in the bunch but is a lap up.
  crossInOrder(race, [b.spec.id, c.spec.id, a.spec.id, d.spec.id, e.spec.id], 20 * race.lap);
  const order = race.standings().map(s => s.rider.spec.id);
  assert.equal(order[0], a.spec.id);
  assert.equal(order[1], b.spec.id);
  assert.equal(order.at(-1), f.spec.id);
});

test('physics: harder pedalling is faster, drafting saves power, and the reserve drains above threshold', () => {
  const race = scripted(2, 'scratch', 40);
  const [lead, follow] = race.riders;
  lead.s = 300; follow.s = 300 - 2.2; lead.lat = follow.lat = 0.45;
  lead.v = follow.v = 12;
  const p = [];
  for (let i = 0; i < 60 * 30; i++) {
    lead.mode = follow.mode = 'ride';
    race.step(1 / 60);
    if (i > 600) p.push([lead.power, follow.power, follow.draft]);
  }
  const avg = k => p.reduce((s, x) => s + x[k], 0) / p.length;
  assert.ok(avg(2) > 0.25, `draft ${avg(2)}`);
  assert.ok(avg(1) < avg(0) * 0.8, `follower ${avg(1)} vs leader ${avg(0)}`);
  assert.ok(follow.gap < 3, 'stays on the wheel');

  // A solo rider at 150% FTP drains the reserve; at 60% it refills.
  const r2 = scripted(1, 'scratch', 40);
  const rider = r2.riders[0];
  rider.spec.isPlayer = true;
  Object.defineProperty(r2, 'player', { value: rider });
  r2.input = { effort: 1.5, sprint: false, steer: 0, follow: false };
  for (let i = 0; i < 60 * 20; i++) r2.step(1 / 60);
  assert.ok(rider.reserve < 0.85, `reserve ${rider.reserve}`);   // 125 W over for 20 s is about 2.5 kJ
  const fast = rider.v;
  r2.input = { effort: 0.6, sprint: false, steer: 0, follow: false };
  const low = rider.reserve;
  for (let i = 0; i < 60 * 60; i++) r2.step(1 / 60);
  assert.ok(rider.reserve > low, 'refills below threshold');
  assert.ok(rider.v < fast, 'slower at lower effort');
});

test('steering: the player moves up and down, and cannot move into a rider alongside', () => {
  const race = scripted(2, 'scratch', 40);
  const [me, other] = race.riders;
  me.spec.isPlayer = true;
  Object.defineProperty(race, 'player', { value: me });
  me.s = other.s = 400; me.lat = 0.45; other.lat = 1.6; other.v = me.v = 12;
  race.input = { effort: 0.8, sprint: false, steer: 1, follow: false };
  for (let i = 0; i < 120; i++) { other.mode = 'ride'; other.targetLat = 1.6; race.step(1 / 60); }
  assert.ok(Math.abs(other.lat - me.lat) >= 0.5, `kept apart: ${me.lat} vs ${other.lat}`);
  race.input = { effort: 0.8, sprint: false, steer: -1, follow: false };
  for (let i = 0; i < 120; i++) race.step(1 / 60);
  assert.ok(me.lat < 0.5, 'steers back down');
});

test('40 simulated scratch races: stronger riders win more often but not always, nobody rides through anyone, attacks and lap gains happen', () => {
  const rs = runRaces(40, 'scratch', 30);
  const winners = rs.map(r => r.winnerStrength);
  const strongHalf = winners.filter(s => s >= 50).length;
  assert.ok(strongHalf >= 24, `stronger half won ${strongHalf} of 40`);
  assert.ok(strongHalf < 40, 'weaker riders win sometimes');
  assert.ok(rs.filter(r => r.attacks > 0).length >= 38, 'nearly every race has attacks');
  assert.ok(rs.filter(r => r.lapGains > 0).length >= 3, 'lap gains happen');
  // Riders are kept a bike length apart; any correction over half a metre would look like a jump.
  const big = rs.reduce((a, r) => a + r.race.bigOverlaps, 0) / rs.length;
  assert.ok(big < 10, `large corrections per race ${big}`);
  assert.ok(rs.every(r => r.finished >= 10), 'races finish');
});

test('tracks: Gent is 166.67 m with 52° bends, Herne Hill 450 m with 30°, and both close', () => {
  for (const [id, lap, straight, bend] of [['gent', 166.67, 24, 52], ['hernehill', 450, 8, 30]]) {
    const t = new Track(TRACKS[id]);
    assert.ok(Math.abs(t.lineLength(MEASURE_LAT) - lap) < 0.05, `${id} lap ${t.lineLength(MEASURE_LAT)}`);
    const a = t.frame(0, 0), b = t.frame(t.length - 1e-6, 0);
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.05, `${id} closes`);
    assert.ok(Math.abs(t.bank(t.pursuitU[0]) * 180 / Math.PI - straight) < 1, `${id} straight banking`);
    assert.ok(Math.abs(t.bank(t.bendCentreU[0]) * 180 / Math.PI - bend) < 0.5, `${id} bend banking`);
  }
});

test('tracks: a scratch race runs cleanly on Gent and on Herne Hill', () => {
  for (const id of ['gent', 'hernehill']) {
    const laps = Math.round(8000 / TRACKS[id].lap);
    const [r] = runRaces(1, 'scratch', laps, { track: id });
    assert.ok(r.race.finished, `${id} finishes`);
    assert.ok(r.finished >= 10, `${id} finishers ${r.finished}`);
    assert.ok(r.avgKmh > 34 && r.avgKmh < 50, `${id} speed ${r.avgKmh}`);
    assert.ok(r.race.bigOverlaps < 10, `${id} big overlaps ${r.race.bigOverlaps}`);
  }
});

test('madison: pairs change every few laps, breaks change together, nobody rides through anyone', () => {
  const rs = runRaces(3, 'madison', 80);
  for (const r of rs) {
    const pairs = r.race.riders.length / 2;
    assert.ok(r.changes / pairs > 12, `changes per pair ${r.changes / pairs}`);
    assert.ok(r.race.syncLog.length > 20, `break changes together ${r.race.syncLog.length}`);
    assert.ok(r.race.bigOverlaps < 10, `big overlaps ${r.race.bigOverlaps}`);
    assert.ok(r.avgKmh > 36, `speed ${r.avgKmh}`);
    // Points and laps belong to the team: both partners carry the same totals.
    for (const x of r.race.riders) assert.equal(x.points, r.race.partner(x).points);
  }
});

test('madison: your partner comes in for a change, and you ride down yourself for yours', () => {
  const field = buildField(you, { size: 15, rangeLo: 0.92, rangeHi: 1.0, spread: 0.6, aggression: 0.5, seed: 1, pairs: true });
  const race = new Race(track, [buildPlayer(you, 50, 15), ...field], { type: 'madison', laps: 40, sprintEvery: 10, seed: 1 });
  const me = race.player, partner = race.partner(me);
  assert.ok(partner && partner.spec.kit.team === me.spec.kit.team, 'partner shares your kit');
  let guide = 0, ready = 0, riding = false, aim = 0, met = 0, autoDrops = 0;
  while (!race.finished && race.t < 1800) {
    const inp = { effort: 0.85, sprint: false, steer: 0, follow: true, dropIn: false };
    const info = race.restInfo(me);
    if (info) {
      // Nothing happens by itself: wait up top until your partner is about 15 m back.
      // Nothing steers you while resting: ride up to the top yourself and sit there.
      if (!riding) { inp.steer = me.lat < 4.6 ? 1 : me.lat > 5.0 ? -1 : 0; inp.effort = 0.5; }
      // (The tail of an attempt of your own that missed is still yours: armed.)
      if (!riding && info.phase === 'drop' && !info.armed) autoDrops++;
      if (!riding && me.lat > 4.0 && info.ready && info.behind > 4 && info.behind <= 15) { riding = true; inp.dropIn = true; aim = Math.min(partner.lat, 1.2) + 1.3; }
      if (riding) {
        // Ride down to a line a bit too high; your partner should come up to meet you.
        inp.steer = me.lat > aim + 0.15 ? -1 : me.lat < aim - 0.15 ? 1 : 0;
        inp.effort = me.v < partner.v - 1 ? 3.0 : me.v < partner.v ? 1.6 : 0.5;
        if (partner.meeting) met++;
        if (info.behind < -6) riding = false;
      }
    } else riding = false;
    race.input = inp;
    const g = race.changeGuide(me);
    if (g) { guide++; if (g.ready) ready++; }
    race.step(1 / 30);
  }
  const changes = race.events.filter(e => e.kind === 'change' && (e.rider === 0 || e.rider === partner.spec.id));
  assert.equal(autoDrops, 0, 'you never drop in on your own');
  assert.ok(me.lat > 0, 'still on the track');
  assert.ok(changes.filter(e => e.rider === 0).length >= 4, 'you came into the race by riding down');
  assert.ok(changes.filter(e => e.rider === partner.spec.id).length >= 4, 'your partner came in from you');
  assert.ok(met > 0, 'your partner moved up to meet you');
  assert.ok(guide > 0 && ready > 0, 'the change guide showed where to ride');
});

test('ride file: a FIT activity with one record a second, valid header and CRCs', () => {
  const t = new Track(TRACKS.gent);
  const field = buildField(you, { size: 8, rangeLo: 0.95, rangeHi: 1.0, spread: 0.6, aggression: 0.5, seed: 4 });
  const me = buildPlayer(you, 50, 15); me.isPlayer = false;
  const race = new Race(t, [me, ...field], { type: 'scratch', laps: 6, sprintEvery: 10, seed: 4 });
  const rec = new RideRecorder();
  const P = race.riders[0];
  while (!race.finished && race.t < 900) { race.step(1 / 60); if (P.finishedAt === null) rec.add(race.t, P.s, P.lat, P.v, P.power, P.cadence, null); }
  const n = rec.samples.length;
  assert.ok(Math.abs(n - rec.samples[n - 1].t) < 2, 'one sample a second');
  const f = rideFit({ title: 'Test', start: new Date('2026-11-30T09:00:00Z'), track: t, trackId: 'gent', samples: rec.samples });
  assert.equal(String.fromCharCode(...f.slice(8, 12)), '.FIT');
  const size = f[4] | (f[5] << 8) | (f[6] << 16) | (f[7] << 24);
  assert.equal(f.length, 14 + size + 2);
  // A FIT CRC run over the data and its own CRC comes out as zero.
  const table = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];
  const crc = (bytes) => { let c = 0; for (const b of bytes) { let x = table[c & 15]; c = (c >> 4) & 0xfff; c ^= x ^ table[b & 15]; x = table[c & 15]; c = (c >> 4) & 0xfff; c ^= x ^ table[(b >> 4) & 15]; } return c; };
  assert.equal(crc(f.slice(0, 14)), 0, 'header CRC');
  assert.equal(crc(f), 0, 'file CRC');
});

test('trainer: each cadence costs the same watts on the trainer as in your gear, and the draft makes it lighter', () => {
  const cda = 0.26, gameDev = development(50, 15), trainerDev = 5.2;
  const { cw } = gearResistance(cda, 0, gameDev, trainerDev);
  for (const rpm of [90, 110, 130]) {
    const vGame = gameDev * rpm / 60, vTrainer = trainerDev * rpm / 60;
    const game = 0.5 * 1.18 * cda * vGame ** 3, trainer = cw * vTrainer ** 3;
    assert.ok(Math.abs(trainer - game) / game < 0.03, `${rpm} rpm: trainer ${trainer.toFixed(0)} W, game ${game.toFixed(0)} W`);
  }
  assert.ok(gearResistance(cda, 0.4, gameDev, trainerDev).cw < cw * 0.65, 'lighter in the draft');
  assert.ok(gearResistance(cda, 0, development(54, 14), trainerDev).cw > cw, 'a bigger gear is heavier');
  // The trainer's own gearing, from the speed and cadence it reports (dropouts ignored).
  const g = new TrainerGearing();
  for (let i = 0; i < 60; i++) g.add(6.1 * 3.6 * 100 / 60, 100);
  g.add(0, 0); g.add(40, 20);
  assert.ok(Math.abs(g.dev - 6.1) < 0.05, `measured ${g.dev.toFixed(2)} m per turn`);
  // Then fixed: a trainer reporting speed from power (faster as the resistance drops) can't talk it down to nothing.
  for (let i = 0; i < 200; i++) g.add(10 * 3.6 * 100 / 60, 100);
  assert.ok(Math.abs(g.dev - 6.1) < 0.05, `still ${g.dev.toFixed(2)} m per turn`);
});

test('scratch: a rider who has gained a lap is ahead of the bunch they joined, whatever the sprint', () => {
  const field = buildField(you, { size: 12, rangeLo: 0.95, rangeHi: 1.05, spread: 0.6, aggression: 0.5, seed: 3 });
  const me = buildPlayer(you, 50, 15); me.isPlayer = false;
  const race = new Race(track, [me, ...field], { type: 'scratch', laps: 20, sprintEvery: 10, seed: 3 });
  const P = race.riders[0];
  // Give the rider a lap on the field: a lap further round, sitting in the same bunch.
  let moved = false;
  while (!race.finished && race.t < 1200) {
    race.step(1 / 30);
    if (!moved && race.started) { P.laps = 1; P.s += race.lap; moved = true; }
  }
  assert.ok(P.finishedAt !== null, 'finished');
  assert.equal(P.finishPlace, 1, `first on laps (crossed the line ${P.finishOrder})`);
  assert.equal(race.standings()[0].rider, P, 'first in the result');
  const ev = race.events.find(e => e.kind === 'finish' && e.rider === P.spec.id);
  assert.match(ev.text, /finishes 1st/);
  // Everyone else: places run on from 2, by laps and then the order they crossed.
  const others = race.riders.filter(r => r !== P && r.finishedAt !== null && !r.out).sort((a, b) => b.laps - a.laps || a.finishOrder - b.finishOrder);
  others.forEach((r, i) => assert.equal(r.finishPlace, i + 2));
});

test('crit: the Red Hook course is a 1 km lap with 9 corners, 6 right and 3 left, and the racing line uses the road', () => {
  const t = new Track(TRACKS.redhook);
  assert.ok(Math.abs(t.lineLength(t.width / 2) - 1000) < 1, 'centre line is 1 km');
  const a = t.frame(0, 0), b = t.frame(t.length - 0.01, 0);
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.1, 'the lap closes');
  // Corners: stretches turning more than 25 degrees.
  const corners = [];
  let turn = 0, start = -1;
  for (let u = 0; u <= t.length; u += 1) {
    const k = t.curvature(u);
    if (Math.abs(k) > 1 / 70) { if (start < 0) { start = u; turn = 0; } turn += k; }
    else if (start >= 0) { if (Math.abs(turn) > 25 * Math.PI / 180) corners.push(turn > 0 ? 'L' : 'R'); start = -1; }
  }
  // Turns 1 and 2 run together into one long right-hander on the traced map; 5 and 6 likewise.
  assert.ok(corners.filter(c => c === 'R').length >= 4 && corners.filter(c => c === 'L').length === 3, `corners ${corners.join('')}`);
  // The line stays on the road, and is on the inside at the apex of each tight corner.
  for (let u = 0; u < t.length; u += 2) {
    const line = t.racingLine(u);
    assert.ok(line >= 0.79 && line <= t.width - 0.79, `line on the road at ${u}`);
  }
  const apex = [];
  for (let u = 0; u < t.length; u += 1) if (t.cornerSpeed(u) < 9 && t.cornerSpeed(u) <= t.cornerSpeed(u - 1) && t.cornerSpeed(u) <= t.cornerSpeed(u + 1)) apex.push(u);
  assert.ok(apex.length >= 5, 'several tight corners');
  // Corner speeds are those of a fixed-gear crit: about 25 to 40 km/h.
  for (const u of apex) assert.ok(t.cornerSpeed(u) * 3.6 > 22 && t.cornerSpeed(u) * 3.6 < 42, `corner at ${u}: ${(t.cornerSpeed(u) * 3.6).toFixed(0)} km/h`);
});

test('crit: the bunch follows the line, slows for the corners on the pedals, and laps like a real crit', () => {
  const t = new Track(TRACKS.redhook);
  const prof = { ftp: 380, weight: 72, height: 180, p5s: null, p30s: null, p5m: null };
  const field = buildField(prof, { size: 20, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 1 });
  const me = buildPlayer(prof, 48, 15); me.isPlayer = false;
  const race = new Race(t, [me, ...field], { type: 'scratch', laps: 6, sprintEvery: 10, seed: 1 });
  let over = 0, frames = 0, barrier = 0;
  const lapAt = new Map(), laps = [];
  while (!race.finished && race.t < 900) {
    race.step(1 / 30);
    if (!race.started) continue;
    for (const r of race.riders) {
      if (r.finishedAt !== null) continue;
      frames++;
      if (r.v > t.cornerSpeed(t.wrap(r.s)) + 0.3) over++;
      if (r.lat < 0.4 || r.lat > t.width - 0.4) barrier++;
    }
    const lead = race.riders.reduce((a, b) => race.rel(a) > race.rel(b) ? a : b);
    const l = Math.floor(race.rel(lead) / race.lap);
    if (!lapAt.has(l)) { lapAt.set(l, race.t); if (lapAt.has(l - 1) && l >= 2) laps.push(race.t - lapAt.get(l - 1)); }
  }
  assert.ok(race.finished, 'finished');
  assert.ok(over / frames < 0.005, `nobody overcooks a corner (${(over / frames * 100).toFixed(2)}%)`);
  assert.ok(barrier / frames < 0.02, `off the barriers (${(barrier / frames * 100).toFixed(2)}%)`);
  assert.ok(race.overlaps < 40, `clean racing (${race.overlaps} overlaps)`);
  const med = [...laps].sort((a, b) => a - b)[laps.length >> 1];
  assert.ok(med > 80 && med < 105, `laps like a real crit (${med.toFixed(1)} s)`);
});

test('crit: you ride the racing line, steering moves you off it, and you drift back when you let go', () => {
  const t = new Track(TRACKS.redhook);
  const prof = { ftp: 300, weight: 72, height: 180, p5s: null, p30s: null, p5m: null };
  const field = buildField(prof, { size: 10, rangeLo: 0.92, rangeHi: 1.0, spread: 0.6, aggression: 0.5, seed: 2 });
  const race = new Race(t, [buildPlayer(prof, 48, 15), ...field], { type: 'scratch', laps: 5, sprintEvery: 10, seed: 2 });
  const me = race.player;
  const offs = [];
  let maxOff = 0, after = 0;
  while (race.t < 200) {
    const steer = race.t > 120 && race.t < 121 ? 1 : 0;
    race.input = { effort: 1, sprint: false, follow: true, steer, power: 300 };
    race.step(1 / 30);
    if (!race.started) continue;
    // How far off the line you are steering (the line is taken 3 m ahead, as you look into a corner).
    const off = me.targetLat - t.racingLine(t.wrap(me.s) + 3);
    if (race.t > 60 && race.t < 118) offs.push(Math.abs(me.lat - t.racingLine(t.wrap(me.s) + 3)));
    if (race.t > 121 && race.t < 123) maxOff = Math.max(maxOff, off);
    if (race.t > 127 && race.t < 129) after = Math.max(after, Math.abs(off));
  }
  offs.sort((a, b) => a - b);
  assert.ok(offs[offs.length >> 1] < 0.3, `on the line (${offs[offs.length >> 1].toFixed(2)} m)`);
  assert.ok(maxOff > 0.8, `steering moved you off it (${maxOff.toFixed(2)} m)`);
  assert.ok(after < 0.4, `and you drifted back (${after.toFixed(2)} m)`);
});

test('trainer: pedalling slower than the gear brakes, as on a fixed gear (50% at 100 to 40 rpm, 100% stopped)', () => {
  assert.equal(cadenceBrake(100, 100), 0);
  assert.equal(cadenceBrake(100, 85), 0, 'a little slower is just pedalling');
  assert.ok(Math.abs(cadenceBrake(100, 40) - 0.5) < 1e-9, '100 down to 40 rpm: half');
  assert.equal(cadenceBrake(100, 0), 1, 'stopped: full');
  assert.equal(cadenceBrake(100, 120), 0, 'faster is not braking');
  // In a race: braking slows you, on the velodrome and the street alike.
  for (const id of ['standard', 'redhook']) {
    const t = new Track(TRACKS[id]);
    const speedAfter = brake => {
      const field = buildField(you, { size: 6, rangeLo: 0.95, rangeHi: 1.0, spread: 0.6, aggression: 0.5, seed: 5 });
      const race = new Race(t, [buildPlayer(you, 50, 15), ...field], { type: 'scratch', laps: 10, sprintEvery: 10, seed: 5 });
      while (race.t < 60) { race.input = { effort: 1, sprint: false, steer: 0, follow: false, power: 250 }; race.step(1 / 30); }
      const v0 = race.player.v;
      for (let i = 0; i < 60; i++) { race.input = { effort: 1, sprint: false, steer: 0, follow: false, power: brake ? 0 : 250, brake }; race.step(1 / 30); }
      return v0 - race.player.v;
    };
    const coast = speedAfter(0), full = speedAfter(1);
    assert.ok(full > coast + 1.5, `${id}: full braking takes off much more speed in 2 s (${full.toFixed(1)} vs ${coast.toFixed(1)} m/s)`);
  }
});

test('team elimination: a team out every 5 laps until two are left, who sprint it out', () => {
  const field = buildField(you, { size: 13, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 3, pairs: true });
  const me = buildPlayer(you, 50, 15); me.isPlayer = false; me.kit = field[0].kit;
  const race = new Race(track, [me, ...field], { type: 'madison', laps: 5 + 5 * 5 + 2, sprintEvery: 0, elimEvery: 5, elimStart: 5, seed: 3 });
  while (!race.finished && race.t < 2400) race.step(1 / 20);
  assert.ok(race.finished, 'finished');
  const n = makeTeams([me, ...field]).length;
  assert.equal(race.teamsOut.length, n - 2, 'all but two teams eliminated');
  const st = race.standings();
  assert.equal(st.length, n);
  assert.ok(!st[0].rider.out && !st[1].rider.out, 'the last two teams placed first and second');
  assert.ok(st.slice(2).every(s => s.rider.out), 'the eliminated teams after them');
  // Last out placed third, first out last.
  const lastOut = race.teamsOut[n - 3];
  assert.equal(st[2].rider.spec.id === lastOut || st[2].partner?.spec.id === lastOut, true);
  assert.ok(race.events.filter(e => e.kind === 'change').length > 20, 'changes as usual');
  assert.equal(race.events.filter(e => e.kind === 'attack').length, 0, 'no attacks: the bunch stays together');
});

test('six-day programme: every event runs, top six score 20-12-10-8-6-4, the Golden Sprint gives 10 more', () => {
  const field = buildField(you, { size: 13, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 8, pairs: true });
  const me = buildPlayer(you, 50, 15); me.isPlayer = false; me.kit = field[0].kit;
  const teams = makeTeams([me, ...field]);
  for (const e of ONE_HOUR.events) {
    const cfg = raceFor(e, track.length, teams.length);
    const race = new Race(track, ridersFor(e.kind, teams).map(sp => ({ ...sp, isPlayer: false })), { ...cfg, seed: 8 });
    while (!race.finished && race.t < 4000) race.step(1 / 20);
    assert.ok(race.finished, `${e.kind} finished`);
    const before = teams.reduce((a, t) => a + t.points, 0);
    const res = scoreEvent(e.kind, race, teams);
    const golden = e.kind === 'madison1' && race.goldenWinner >= 0 ? 10 : 0;
    assert.equal(teams.reduce((a, t) => a + t.points, 0) - before, 20 + 12 + 10 + 8 + 6 + 4 + golden, `${e.kind} points`);
    if (e.kind === 'madison1') assert.ok(race.events.some(x => /Golden Sprint/.test(x.text)), 'the Golden Sprint is ridden');
    assert.equal(res.length, teams.length);
  }
});

test('derny: nine pairs at most, a very strong pocket right on the roller that falls away with the gap and to the side', async () => {
  const { dernyShelter, MAX_DERNIES } = await import('../build/sim.mjs');
  assert.equal(MAX_DERNIES, 9);
  assert.ok(dernyShelter(0.05, 0) > 0.75, 'a few centimetres off the roller');
  assert.ok(dernyShelter(0.5, 0) < 0.45 && dernyShelter(0.5, 0) > 0.3, 'half a metre back: much harder');
  assert.ok(dernyShelter(1.5, 0) < 0.25, 'a metre and a half back');
  assert.ok(dernyShelter(4, 0) < 0.1, 'four metres back');
  assert.ok(dernyShelter(0.05, 0.4) < 0.45, 'off to the side');
  assert.equal(dernyShelter(0.05, 0.9), 0, 'out of the pocket');
  const field = buildField(you, { size: 15, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 4 });
  const me = buildPlayer(you, 54, 14);
  const race = new Race(track, [me, ...field], { type: 'derny', laps: 24, sprintEvery: 0, seed: 4 });
  assert.equal(race.dernies.length, 9);
  assert.ok(race.riders.some(r => r.spec.isPlayer), 'you are always in it');
  race.input.follow = true;
  let worst = 0;
  while (!race.finished && race.t < 900) {
    race.step(1 / 20);
    // (Riding in line behind the pilot: not for a moment while the pair is moving across, round another.)
    if (race.started) for (const d of race.dernies) if (!d.rider.spec.isPlayer && d.rider.finishedAt === null && d.rider.reserve > 0.05 && Math.abs(d.rider.lat - d.lat) < 0.3) worst = Math.max(worst, d.gap());
  }
  assert.ok(race.finished, 'finished');
  assert.ok(worst <= 0.13, `computer riders within 10 cm of the roller (worst ${worst.toFixed(3)} m)`);
});

test('elimination: every two laps the last rider is out, the warning counts down, and the last one left wins', () => {
  const field = buildField(you, { size: 9, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 6 });
  const me = buildPlayer(you, 54, 14); me.isPlayer = false;
  const race = new Race(track, [me, ...field], { type: 'elimination', laps: 999, sprintEvery: 2, elimStart: 3, seed: 6 });
  const seen = new Set();
  while (!race.finished && race.t < 900) { race.step(1 / 20); const e = race.elimIn(); if (e !== null) seen.add(e); }
  assert.ok(race.finished);
  assert.equal(race.events.filter(e => e.kind === 'eliminated').length, race.riders.length - 1);
  assert.ok(seen.has(1) && seen.has(2), `countdown ${[...seen]}`);
  const st = race.standings();
  assert.ok(!st[0].rider.out && st.slice(1).every(s => s.rider.out), 'winner first, then the eliminated, last out first');
});

test('derny: your pilot looks back every half lap, eases when you are gapped, waits when you are dropped, never rides away', () => {
  const field = buildField(you, { size: 8, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 9 });
  const me = buildPlayer(you, 54, 14);
  const race = new Race(track, [me, ...field], { type: 'derny', laps: 60, sprintEvery: 0, seed: 9 });
  const p = race.player, d = race.myDerny;
  race.input.follow = true;
  while (!race.started || race.t < 60) race.step(1 / 20);
  // Struggling: you can't hold it.
  race.input = { ...race.input, follow: false, power: p.cp * 0.35 };
  let worst = 0, sawDropped = false;
  const t0 = race.t;
  while (race.t < t0 + 30) { race.step(1 / 20); worst = Math.max(worst, d.gap()); sawDropped ||= d.seen === 'dropped'; }
  assert.ok(sawDropped, 'he saw you were dropped');
  assert.ok(worst < 25, `he waited: never more than ${worst.toFixed(1)} m ahead`);
  // Back on the power: back on the roller.
  race.input = { ...race.input, power: p.cp * 1.4 };
  let back = false;
  const t1 = race.t;
  while (race.t < t1 + 40 && !back) { race.step(1 / 20); back = d.gap() < 0.5; }
  assert.ok(back, 'you got back on');
});

test('on a trainer your fixed gear sets your speed: 51 x 14 at 110 rpm is about 50 km/h', () => {
  const field = buildField(you, { size: 6, rangeLo: 0.92, rangeHi: 1.06, spread: 0.6, aggression: 0.5, seed: 2 });
  const race = new Race(track, [buildPlayer(you, 51, 14), ...field], { type: 'scratch', laps: 40, sprintEvery: 0, seed: 2 });
  while (!race.started) race.step(1 / 60);
  race.input = { ...race.input, follow: false, power: 300, cadence: 110 };
  for (let i = 0; i < 60 * 8; i++) race.step(1 / 60);
  const kmh = race.player.v * 3.6;
  assert.ok(Math.abs(kmh - 50.4) < 1.2, `${kmh.toFixed(1)} km/h`);
  // Stop pedalling: you roll on, slowing gently, not to a halt.
  race.input = { ...race.input, power: 0, cadence: 0 };
  for (let i = 0; i < 60 * 2; i++) race.step(1 / 60);
  assert.ok(race.player.v * 3.6 > 42, `rolling at ${(race.player.v * 3.6).toFixed(1)} km/h`);
});
