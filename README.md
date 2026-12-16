# Velodrome, version 0.46: your gear sets your speed

A 3D velodrome game with AI riders built from your profile. You can ride scratch races, points races and the Madison, on three tracks: a modern 250 m indoor track, 't Kuipke in Gent and Herne Hill in London. The trainer pairing and test ride from milestone 1 are still on their own tabs.

## Play it on a Mac or a Windows PC

1. Unzip, then open `velodrome.html` in **Google Chrome** (Microsoft Edge works too on Windows).
   Mac: right-click it, Open With, Google Chrome. Windows: right-click it, Open with, Google Chrome.
   Bluetooth pairing needs Chrome or Edge on macOS or Windows 10/11. On Windows, turn Bluetooth on in
   Settings but don't pair the trainer or strap there: Chrome finds them itself.
2. If you haven't already, enter your numbers on the **Rider** tab and save. The field is built from your FTP and weight. Each browser keeps its own copy, so enter them again if you used a different file location before.
3. On the **Race** tab, choose the track, race, distance, field and gear, then press **Start race**.

Tick **Ride for me** to let the computer ride your bike while you watch and switch cameras.

### Keys

| Key | What it does |
| --- | --- |
| ← → | Steer down and up the track |
| W / S | More or less effort, in 5% steps of FTP |
| Space (hold) | Sprint |
| F | Follow wheels on or off. On: you hold the wheel in front automatically, but it leaves your line alone for 3 s after you steer and while you sprint |
| C | Change camera: chase, TV, helmet, first person (your arms and bars, with the mirror) |
| V (hold) | Look back |
| R | Rear-view mirror on or off |
| ← ↓ / → ↑ | Madison: you steer all the time. Ride down for your change, back up to rest |
| Q / A | Madison: tell your partner how to ride his next turn, Q hard (attack, or keep it going fast), A easy (sit in, we can relax). On the Zwift Ride, the right paddle's brake for hard, the left's for easy |
| Q / A | Derny race: ask your pilot for more or less pace (1 km/h a press; hold to keep asking). On the Zwift Ride, push the right paddle's brake for more and the left one's for less (hold to keep asking), or use the left shifters |
| O | Orbit the hall |
| M | Sound on or off |
| P or Esc | Pause |

With no trainer paired, your legs are simulated from your profile. You get the same threshold, sprint power and reserve the AI uses, so the reserve bar empties if you go too hard for too long.

### Riding the Madison

You and your partner share a kit, points and laps. One of you races while the other rolls round at the top of the track.

- **When you're in the race:** after about a lap your partner drops down to meet you. An outline of a rider appears on the boards just behind and below them: ride up to it and hold steady. It turns green when you're in place, and the hand sling happens by itself. Then you ease off on your line while the riders behind go over the top, and climb to the top to rest.
- **When you're resting:** the computer rides you round the top. Watch the mirror and the box under it, which shows how far behind your partner is. When they're 20 to 70 m back and closing, press ↓ to drop in. The computer takes you down to their right for the sling. Drop too late and they pass you; press ↑ to call the change off.

### Frame rate

The frame rate shows bottom right, and the results screen gives the average and lowest for the race. If it drops below 60, set **Graphics** to Medium or Low on the Race tab.

## Online

The game can be served from a website, so other people play it at an address instead of from a file.

- **Hosting**: Netlify, built from this repository on GitHub. `netlify.toml` tells it how:
  `npm ci && node build.mjs`, then publish `site/` (the game as `index.html`, `version.json`, and
  `_headers`, which tells browsers never to keep an old copy).
- **Updating**: push to `main`. Netlify builds the new version and switches the site over to it in
  one step, with no time offline; a failed build never replaces the version that's up. Anyone with
  the game open gets a bar: "Version X is ready … Reload now / Later" (never during a race). Put a
  line in `NOTES.txt` and it shows in that bar. Netlify keeps every earlier version, and one click
  (Deploys → a deploy → Publish deploy) puts one back.
- **Players' data** (profile, devices, settings, standard field, results) stays in each player's
  browser, under the site's address: an update never touches it. Keep the same address (a new
  address is a new, empty browser store). Stored data carries a version (`velodrome.dataVersion`);
  a change to its shape gets a migration step in `src/online.ts`, run when the new version opens.
- **Backup**: Race tab → "Save my data to a file" / "Load my data from a file", to keep a copy or
  move to another browser or computer.
- **Bluetooth** on the website: Chrome or Edge on a Mac, Windows PC, Chromebook or Android phone.
  Not on iPhone or iPad (Apple doesn't allow it in any browser) or in Safari or Firefox: there the
  game runs with the keyboard or touch controls.

## What's in this version

New in 0.46:

- **On a trainer, your gear and cadence set your speed**, as on a fixed gear: 51 × 14 at 110 rpm is
  50 km/h (7.6 m a pedal turn on a 700c wheel). Before, the speed came from your watts, and with the
  draft and the trainer resistance setting it could run well ahead of your legs (about 60 km/h at
  110 rpm in the bunch). A hand sling or the banking still shows for a moment; then your legs set the
  pace again, within about half a second. Stop pedalling and you roll on, as in 0.40.

New in 0.45.1:

- **Fewer words on the race screen.** "On a wheel" is now "Follow"; "In the race" is "Racing";
  "Relieved: ride up the track to rest" is "Resting". Gone: "partner reads your pace" and the
  Q/A key hints (your call to your partner shows only when you make one), "Partner will drop in
  when you come round", "Your partner comes down on your right", and every steering instruction.

New in 0.45:

- **Team elimination: no attacks.** The bunch rides together, hand slings as usual, and the race is
  about not being the last team over the line on the elimination laps: the riders at the back fight
  their way up in the lap before the line. In tests the biggest group held 89% of the riders in the
  race (a madison: 55%).

New in 0.44:

- **Ready to be a website**: the update bar, the data backup, the data version, and the site build
  (`site/`), as described under Online above. Opened from the file, nothing changes.

New in 0.43:

- **Any six-day event as a single race.** On the Race tab, under the race types: elimination, team
  elimination, first Madison, derny race, flying lap, supersprint and final Madison, each at its
  usual length and with its own rules (the points race is the Points button). Ridden in pairs where
  the event is. Your result goes in your results list under the event's name.
- **Your derny pilot looks after you.**
  - He looks back every half lap. With you on the roller he lifts the pace towards what you asked,
    about 3 km/h at a time; with a gap opening he eases off a touch so you come back up; and with you
    off the back (more than 1.5 m, which he notices at once) he sits up and waits, a little slower
    than you are riding, until you are back on. He never just rides away.
  - The screen says so: "your pilot is easing up", "your pilot is waiting for you".

New in 0.42:

- **The standard field** (Race tab → Computer riders, on by default). The first time you race, the
  computer riders are fixed from your numbers that day (FTP, weight and the field strength you had
  set), and so is the pro-speed scale. From then on only you change: get 20% stronger and you race
  20% stronger against the same field, so you can see yourself move up the results.
  - Kept in its own storage, not with the race settings: unzipping a new version of the game in
    Chrome keeps it, and your results.
  - The riders' names and kits change from race to race; their strength doesn't.
  - **Your results** (Race tab): date, race, place, and your real average watts, for every race you
    ride yourself (six-day events included).
  - **Set a new standard field from today** starts again from your numbers now (your results stay).
  - **Matched to me** is the old way: the field is built round your FTP every race.
  - The race physics may still be tuned in later versions, which can move results a little; the
    standard field itself only changes if you ask for a new one.
- **Derny: right on the roller.**
  - The shelter is now about four fifths a few centimetres off the roller, about two thirds at 30 cm,
    half at 50 cm (much harder work), a quarter at a metre.
  - Computer riders sit within 10 cm of the roller (unless they are out of strength).
  - The roller gauge is a metre long: green to 15 cm, red past 50 cm, the gap in centimetres.
  - Fixed: a derny could drop back down onto another pair alongside it, so a rider ended up behind
    the wrong roller.
- **Fixed: the six-day events lost their special rules in the real game** (the tests ran them
  correctly, the game didn't pass them on): the team elimination's eliminations, the Golden Sprint
  and the elimination's neutral laps now happen when you ride the evening.

New in 0.41:

- **The derny race, ridden on the roller.**
  - **At most nine dernies** on the track (the first nine pairs, you always among them; in the
    six-day evening your team and the first eight others).
  - **A very strong pocket.** Right on the roller you save about three quarters of the air; it falls
    away fast as the gap opens (about half at a metre and a half, a fifth at four metres) and as you
    move off the pilot's line (half gone 0.4 m to the side, all gone at 0.8 m). On the trainer most of
    it is felt, quickly, so drifting off the roller is felt in your legs at once.
  - **You hold the roller yourself.** On a trainer the gap is down to your pedalling, and the steering
    is yours: the pilot moves out to pass and back down to the black line, and you have to go with him.
    (With the keyboard and "ride the wheel" on, the game still holds the wheel and the line for you.)
  - **The roller gauge** (top left): the gap to the roller (green: the first half metre), your line
    behind the pilot (green: within 0.2 m), and the shelter you have now.
  - **Faster**: the pilots wind up from about 50 to 64 km/h, about 70 over the last two laps; you can
    ask yours for 30 to 80.
- **The elimination (the devil)**, to the UCI rules: after the neutral laps, at the end of every
  second lap the last rider over the line is out and leaves the track, until one is left; the
  eliminated are placed last out first. New: the screen counts the riders left and the laps to the
  next elimination ("Elimination this lap", "you are last!"), the lap board shows them too, and the
  riders at the back fight their way up the outside in the elimination lap.
- **A tighter bunch with a stronger draft** in every bunch race.
  - The wake reaches further: full to about a metre's gap, still about a third at four metres, a
    little out to twelve; wider to the side; riders in the lanes either side add shelter; a long line
    saves more. Average shelter in the race: scratch 0.27 → 0.44, points 0.20 → 0.42, madison
    0.16 → 0.26.
  - A gap behind a wheel that hasn't attacked is shut at once, in every bunch race (it was only the
    madison): the biggest group holds scratch 75 → 77% of the riders, points 56 → 71%, madison 51 → 55%.
    A real attack can still get away.

New in 0.40.1:

- **Fixed: a big spike in resistance after a change**, at the bottom of the banking, that nearly
  stopped you dead. Out of the race you sit up, and the trainer was charged for sitting up's extra
  air as well as for leaving the draft: about two and a half times the load at the same cadence
  (in the bunch at 100 rpm, about 205 W, then 490 W). The trainer now always charges your racing
  position (sitting up still costs you speed in the race), so it is about 300 W; and the load builds
  up by at most 200 W a second, so it never jumps (it drops at once).

New in 0.40:

- **No more braking when you stop pedalling on the trainer.** Before, pedalling slower than your
  gear was turning counted as holding a fixed gear back, so easing off after a change pulled the
  brakes on. Now your legs just turn with the gear: you roll on and slow only as the air and the
  track slow you, and the hand sling's own loss of speed. The Zwift Ride paddles still brake.

New in 0.39:

- **The trainer now runs in ERG mode, at the watts your gear costs at the cadence you pedal.**
  Simulation mode left a KICKR Core 2 with a Zwift Cog spinning out: it works the resistance out
  from a speed of its own, which doesn't match your gear in the race. Now the race works out what
  your fixed gear costs at your cadence (the speed it gives, against the air, less the part of the
  draft you feel, plus rolling resistance) and holds the trainer there, updating about once a
  second, sooner when it changes a lot. Pedal faster and it gets harder, steeply, like the air.
  - In 54 × 14 at pro speed with an FTP of 250 W and 125% resistance: about 295 W at 100 rpm on
    your own, about 205 W in the bunch, about 500 W at 120 rpm.
  - A trainer that sends no cadence still gets simulation mode, as before.

New in 0.38.1:

- **Fixed: the trainer resistance fading to nothing as you got up to speed.** The game measured
  your trainer's gearing all through the race from the speed it reports. A trainer in simulation
  mode can report a speed worked out from your power and its resistance, so as the resistance
  dropped the gear looked bigger, which asked for less resistance again, down to zero. The gearing is
  now measured only in the first few seconds, then held, and kept within a real trainer's range;
  and the resistance never drops below a light road's worth of air.

New in 0.38:

- **More to push against on the trainer.**
  - **A pro's gear by default: 54 × 14** (8.1 m a pedal turn), was 50 × 15. With pro speed the bunch
    rides at over 50 km/h; in 50 × 15 that was 125 rpm, so at a normal cadence the trainer felt
    almost empty. If your gear was still the old default, it moves up once.
  - **Trainer resistance** (Race tab, 80–200%, default 125%): heavier than the gear and the air
    alone. The trainer measures your watts, so this only changes how hard each pedal stroke feels.
  - **Only 60% of the draft is felt in your legs**, so the bunch is still work. The race itself
    still counts the full draft.
  - The resistance rises with speed, as the air does: the faster you go, the harder it gets.

New in 0.37:

- **Pro speed** (Race tab, on by default): the race is scaled up to a six-day professional's level
  (5.6 W/kg at threshold). With an FTP of 250 W at 75 kg, you race as 420 W and the field is
  built around that, so the bunch rides a madison at over 50 km/h instead of about 45. Everything is
  scaled together: your trainer asks for your real share of the race's watts, and the screen and
  your ride file show your **real** watts. Turn it off to race at your own speed.
- **A clean screen on a trainer.** With a trainer connected, the race shows only the race: laps to
  go, position, power, speed, the race time (new), the map, the standings and the mirror, plus heart
  rate if you wear a strap. No energy reserve, effort, gear or cadence, no keyboard help and no
  Madison change instructions or outline. Your partner keeps his red arrow.
  - If the trainer's signal drops, the effort box comes back to say "No signal".

New in 0.36:

- **The six-day evening** now follows a real programme, in the usual order: points race (you),
  elimination (your partner), team elimination, first Madison, derny race (you), flying lap,
  supersprint and the final Madison (you and your partner). **Load the full six-day evening** sets
  it up at real lengths (about two and a half hours); **Load a one-hour evening** is a shortened
  version. Any event can be added, moved, shortened or removed, as before.
  - **Points race**: a sprint every 10 laps for 5-3-2-1, double on the last; a lap gained is 20.
  - **Elimination**: 3 neutral laps, then the last rider over the line every 2 laps is out.
  - **Team elimination** (new): a madison with hand slings as usual; after 5 laps the last team
    over the line every 5 laps is out, both riders, until two teams are left, who sprint it out.
  - **First Madison**: to time (35 minutes) plus 10 laps, sprints every 20 laps, and a **Golden
    Sprint** halfway, worth 10 bonus points to the team that wins it.
  - **Flying lap**: your partner leads you in, then one flying lap against the clock (was two).
  - **Supersprint** (new): a short, flat-out madison (5 km), first team over the line.
  - **Final Madison**: to time (50 minutes) plus 10 laps, sprints every 20, double on the last.
  - **Scoring**: every event gives the top six teams 20, 12, 10, 8, 6 and 4 points. Laps gained or
    lost in the madisons count first in the classification, as in a real six-day.
  - A programme you saved before 0.36 is replaced by the six-day programme once.
- **Changes are never ridden through.** A change below the blue line is gone round over the top;
  only a change high up on the blue line may be passed underneath, on the black line. Riders who
  find themselves alongside a change drop back (holding the pedals back) rather than ride into it,
  and riders don't take their own change while they are up the banking going round another one.
- **The Madison line holds the wheel.** When the rider in front goes, the rider behind goes with
  him at once, whatever it takes, so a small acceleration no longer leaves the line in ones and twos.
- **Your partner comes in slower**, so you catch him quickly and the change is over in about 3
  seconds (was about 4.5).
- **Resting riders ride in one line.** A rider climbing out of the race after the change drops in
  behind the resting riders up there, never alongside them.
- **A break's resting riders roll round together**, so they are ready to change at about the same time.

New in 0.35:

- **Speed and cadence sensors** (Garmin Speed Sensor 2 and Cadence Sensor 2, Wahoo, Magene and other
  Bluetooth sensors using the standard speed and cadence profile): a new card on the Devices tab.
  Pair one sensor, or a speed and a cadence sensor (two devices: **Choose sensor**, then **Add
  another sensor**). It shows your speed, cadence and estimated power.
  - With no smart trainer (a basic trainer or rollers), the sensors stand in for one in a race:
    your power is estimated from wheel speed on the published Kurt Kinetic Road Machine fluid
    trainer curve, scaled by a percentage you set for other trainers; cadence shows on the HUD
    and goes in the ride file, and pedalling slower than the gear still brakes.
  - With a smart trainer, the trainer gives the power; a cadence sensor fills in cadence if the
    trainer sends none.
  - Set your wheel size (700×25c is 2105 mm round). Spin the wheel or cranks to wake a sensor
    first. A sensor already paired to a Garmin computer over Bluetooth can't connect here as well:
    pair it to the computer over ANT+ instead.

New in 0.34:

- **Phones and tablets:** on a touch screen the game gets on-screen controls and a compact HUD
  (position, power, speed and reserve along the top; a short standings list; the map and keys help
  hidden), lighter graphics by default, the whole screen where the browser allows it, and no page
  scrolling or zooming while racing. Best held sideways (it says so in portrait).
  - Left thumb: ◀ ▶ steer down and up the track. **Tilt** steers by turning the phone or tablet like a
    steering wheel, centred on how you hold it when you switch it on (iPhone and iPad ask for motion
    access the first time).
  - Right thumb: ▲ ▼ more or less power; **Wheel** matches the speed of the rider in front (it sits
    on his wheel, or matches the nearest rider just ahead up or down the track); **Sprint**.
  - Madison: a **Change** button (hold) rides you down for your change. Behind a derny, ▲ ▼ ask your
    pilot for more or less pace.
  - Along the top: camera, mirror on or off, and pause.
- **Keyboard:** ↑ ↓ are now more and less power (as W and S), ← → steer, ← also takes you down
  for a Madison change. More or less power while on a wheel lets go of it at the power you were
  riding, so the change is felt at once; F (or Wheel) goes back to matching the rider in front.
- **The mirror** is now a strip in the top-left corner on every camera, out of the way of the track
  ahead; the race card sits below it.
- The shared web page (in Claude's viewer) blocks the motion sensor, Bluetooth and downloads: there
  the arrows steer and Tilt says it can't get readings. Opened as its own page (from a web server, or
  on a computer from the file), everything works.

New in 0.33:

- **Ghosting:** in a Madison, a racing rider is never stopped or slowed by a resting one. They pass
  through each other if they meet (resting riders still keep out of the way when they can); only the
  two partners in their own change ride together.
- **Tell your partner how to ride:** the same controls as behind the derny. Right brake (or Q): hard,
  he attacks or keeps it going fast for his turn. Left brake (or A): easy, he sits in, swings straight
  off the front and doesn't attack. The HUD shows what he has been told. Say nothing, and he reads
  how you came in: thrown in fast (well quicker than the race) or after riding hard (above about 135%
  of your threshold), he goes hard; otherwise a normal turn. (In a Madison the brakes no longer
  brake the bike; the trainer's own resistance still does.)
- **A stronger draft:** about half the drag saved right on a wheel (was 42%), reaching 8 m back
  (was 6 m), and up to 60% deeper in a line.
- **The bunch holds together:** a rider who comes off a wheel shuts the gap at once with a short,
  hard burst; chasing and breakaway riders stay on wheels up to 25 m ahead; the front of the line
  rides at a pace a dropped rider can close on; a rider alone ahead of the line sits right up to be
  caught; riders in the line carry on underneath a change made clearly above it.
- **Changes work:** the incoming rider winds up faster on the way down (arriving about 8 km/h under
  his partner, not 15 to 20), his partner comes up to meet him, and hands can be taken with a bigger
  speed difference and a little more reach. In six test races, 97% of changes are made (was 86%).
- Riders side by side who drift together ease apart sideways, rather than one being shunted back.
- In the six test races, the main group now holds about 85% of the racing riders one to two minutes
  in and about two thirds after that (was about half and two fifths).

New in 0.32.3 (Madison riding rules):

- **Nobody in the gap of a change.** A rider coming up behind a change, in the gap between the rider in
  the race and the team-mate coming down to him, rides up over the top of it (easing off to get
  behind the incoming rider if level with him). Racing and resting riders alike.
- **The incoming rider comes down early,** onto a line just above the riders around his partner, rather
  than hovering high until the last moment; his partner comes up under him to take the hand.
- **The relieved rider gets out of the way:** he freewheels up out of the race (no braking in front of
  the line), holding his line only for a moment while riders going over the top of the change pass
  above him. Riders below him go by underneath on the black and red lines.
- **Racing riders go under resting riders** who are not in a change (on the black or red line), and
  over one only if he is right down on the black line.
- **Going round a change no longer brakes the line:** riders behind ease to the speed of the rider in
  the race, not that of the slower incoming one.
- **Swings off the front go clear up the track** (the line is single file, so a small swing left the
  rider in the way of everyone behind) and last a few seconds.
- **The front rider never rides away from the line:** with the line behind broken, he eases off until
  it is back on; a rider who has lost contact closes the gap hard.
- In six test races, compared with 0.32.2: missed changes fell from 148 to 74, those with a rider
  stuck in the gap from 88 to 27; the bunch stays together longer after the start (97% of racing
  riders in the main group 30 to 60 s after the gun, against 89%; 58% at one to two minutes, against
  54%).

New in 0.32.2:

- **First person:** your arms, bars and front wheel are now drawn from the same view as the track,
  so the bike points where it is going: along the bend as the track curves away ahead, and turning
  with you when you move up or down the track. Before, the bars always pointed straight up the
  screen, so the bike seemed to crab across the track.
- **A faster Madison.** A rider in a Madison races only a lap or so before resting, so the racing
  now goes well above threshold: about 1.25 times threshold on the front, 1.3 to 1.45 times closing
  gaps, chasing or in a break. In six test races the racing riders average 46.7 km/h at 112% of
  their threshold, against 46.1 km/h at 102% before.
- **Breaks get chased:** when a group goes away, the front of the line rides hard after it, as a
  break in a Madison is a lap in the making. Breaks were away 26% of the time; now 15%.
- **Single file:** the Madison bunch rides as one line on the black line, never two abreast.
- **No drifting about alone:** a rider swings off the front only with someone on their wheel, and
  is back in the line as soon as it has gone by. A rider alone just ahead of the line, not away on
  purpose, sits up and lets it catch them.
- **Resting riders roll round cheaply:** high up, the track climbs into each bend and drops into
  each straight. Resting riders now let the bank slow them going up and speed them up coming down,
  rather than pedalling hard up every bend and braking after. That was costing them a large share
  of their reserve (energy for efforts above threshold), which they now have for the racing.

New in 0.32.1:

- **Derny pace from the Zwift Ride:** behind a derny, the right paddle's brake asks your pilot for
  more pace and the left one's for less (once when pushed, then every third of a second while held).
  They don't brake the bike in a derny race.
- **Madison changes, the real way:**
  - The incoming rider comes in slow, about 8 to 12 km/h under the rider in the race, and the hand
    sling hauls them up to speed in a moment (the rider in the race pays a little for it).
  - The rider in the race holds their speed right into the change, even when chasing a group up
    the track, and only eases off after the throw. Before, about one in five slowed by more than
    3.6 km/h in the last few seconds; now one in ten, mostly where someone slow is straight ahead.
  - A rider on the front no longer swings up across changes coming in. With their own change close,
    they change from the front and the fresh rider does a short turn and swings off; with other
    changes dropping in around them, they wait for a gap (a lap at most). Swings into incoming
    changes went from 97 to 2 in four test races; more changes now complete (355 against 338) and
    fewer are called off (90 against 129).
  - Your partner, coming to meet you, goes over the top of riders just relieved rather than getting
    boxed in behind and beside them.

New in 0.32:

- **A six-day night.** On the Race tab, pick **Six-day night** and build your own programme (or
  load the one-hour evening), then ride it in one go, about an hour, with a warm-down between events:
  - Scratch race (you), elimination (your partner, simulated in a few seconds), team time trial
    (your partner leads you in, then you ride two flying laps on your own against the clock),
    derny race, Madison points race, and Madison chase (no sprints, laps only; 20 minutes, up to an hour).
  - Between events, a break screen shows the result, your partner's events, the overall six-day
    standings (laps first, then points, as at a real six-day), a warm-down countdown with your live
    power and heart rate, and the next event. Start the next one early, or end the night.
  - The whole evening is saved as one FIT file, warm-downs included.
- **Derny racing.** Each rider follows a motorbike paced by its pilot. Ask yours for more or less
  pace with Q and A (or the Zwift Ride's left shifters); the pilots overtake on the outside, and
  your pilot waits if you lose the wheel.
- **A natural announcer.** The robotic voice is replaced by a neural one (Piper): a British man,
  a Flemish man at Gent and an American at Red Hook, still over the loudspeakers. It downloads
  once, about 75 MB, the first time you open the Race tab (the line under **Announcer** shows
  progress), and is then kept in Chrome and works offline. Until it's ready, or if the download
  fails, the old voice announces. **Announcer** can also be set to the classic voice or off.
- **New music.** The clubhouse now plays funk, disco and soul, and Gent's party and the Red Hook
  festival play piano house, deep house, tech house and nu-disco. Each song picks its own tempo,
  key, chords, grooves and tunes (a verse melody and a chorus hook that come back varied), with
  proper sections, drum fills, crashes, risers, filter sweeps, horns, strings, clavinet, organ and
  arpeggios, and sometimes a key change for the last chorus.
- **Bluetooth retry fix.** A pairing attempt that failed or timed out could leave the device
  half-connected, so it vanished from Chrome's list the next time. Failed attempts now always hang
  up, even if the connection completes late.
- Resting riders in the Madison ride in a spread-out line round the top, not a bunch.
- Your speed drops more after you sling your partner in.
- First person: the bike points where you're going when you steer up or down the track, and on the
  blue band at the bottom (now nearly flat) the bike stands up straight. You can ride onto the band.

New in 0.31.1:

- Heart rate straps are also found by name (HRM-Pro, HRM-Dual, HRM-Fit, Polar, TICKR and others),
  for straps such as Garmin's that don't always put the heart rate service in their first advert.

New in 0.31:

- Zwift Ride controls: pair them on the Devices tab (pick "Zwift SF2" or "Zwift Ride", the left
  controller; it passes on the right one's buttons). No pairing in the Mac's or Windows' own
  settings, no Zwift app. In a race:
  - ZL / ZR paddles: steer down / up the track, by how far you push; pushed the other way they
    brake. If yours are the wrong way round, flip "Swap paddle steer and brake".
  - Arrow pad: steer like the arrow keys (◀ ▼ down, ▶ ▲ up; Madison: ride down for your change).
  - LB / RB: hold to sprint. B: hold to look back.
  - A: start the race (on the Race tab), pause and resume. Y: change camera. Z: show the leaders.
  - Right + / −: more or less effort (riding without a trainer). Left +: follow wheels on or off.
    Left −: mirror on or off.
- Controls test: a picture of both controllers lights up as you press buttons and move the
  paddles, with what each does in a race.
- Bluetooth check: test that this computer and Chrome can connect, away from the trainer, with any
  Bluetooth device nearby (the strap, the Zwift Ride, even headphones). It checks step by step
  (Chrome can use Bluetooth, it's switched on, a device is found, connects, its services and details
  can be read) and says where it stops if something is wrong. Then it lets the device go.
- The Devices tab is redesigned: a card per device with live readings, a Bluetooth on/off badge,
  and the connection log is now an activity list, colour-coded and newest first.
- The test report includes the controls and the last Bluetooth check.
- The Zwift Ride's Bluetooth protocol is from public reverse-engineering (Makinolo and others), not
  from Zwift. A future Zwift firmware update could change it.

New in 0.30:

- Press L to show the leaders: a labelled arrow over the rider at the front of the race (yellow),
  the most points (blue) and the most laps gained (green), in any camera view and through the
  bunch. When one rider is more than one, the labels join ("Front · 5 pts"). In a Madison the
  arrow goes on whichever of the pair is racing.
- With it, a panel under the track map names them and says how far ahead or behind you they are
  (metres and seconds), and each is ringed in its colour on the map, so you can find them when
  they're round the other side of the track. Press L again to hide it.

New in 0.29.2:

- First person in the bends: you lean with the bike. Your view takes 90% of its lean (was 45%) and
  the bars take the same tilt, so the bike sits square to the boards under you and the track tips
  around you, as in onboard footage, instead of the bike looking upright on the banking.

New in 0.29.1:

- Finding your trainer: the Bluetooth list now also shows trainers that only advertise their power
  service until something connects (as some Wahoo trainers do), and names starting "Wahoo".

New in 0.29:

- Resting riders roll round in single file on the lower resting line, never stacked side by
  side. The line above is only for going by, when a rider winds up for his partner. Two who end
  up alongside sort themselves out: the one behind eases off, the one in front rolls on. A
  relieved rider climbing up falls in behind riders already there rather than arriving alongside
  them. In test races resting riders were side by side 4–5% of the time (was about 10%), mostly
  while one is going by another.
- High changes: a change near or above the blue line (from 2.2 m), with room under it, keeps the
  race low. Racers drop below the red line and go under it. That includes you once you've changed
  and are climbing out high. They go round the top only when the change is low, or when it's high
  because other changes are stacked under it with no room below. A rider dropping in counts as
  low only once he is actually with his partner (within a few metres), not while still coming
  down from the top.
- Fixed a deadlock where a racer on a relieved rider's wheel just above him and the relieved rider
  couldn't get past each other (one wanting down, the other up) and rolled round together at
  25 km/h.
- Fewer aborted AI changes: about 25 per race (0.28 had up to about 150).
- Announcer: a Madison pair gets a plural verb ("Ryan Visser en Daan Verhoef winnen sprint 1!",
  "... win the race!").

New in 0.28.1:

- First person: the bars always point straight ahead. In the bends they used to turn to the right,
  because they followed your view round the bend; now they are fixed to the bike.

New in 0.28:

- Your partner makes the change: in test races about 96–98% of attempts became changes, whether
  he comes in to you or you ride down to him. It works on any line, from the black line to above
  the blue line. Misses are left for traffic (several riders in the way) or the last lap before
  a sprint finish.
  - Coming down to you, he takes a line clear of any slower rider in his way, starts from 20 m
    back instead of 15 m, and pushes past a resting rider alongside him rather than waiting
    stuck behind him.
  - When you come down to him on the black line, he can come right alongside, closer than other
    riders are allowed, so he can reach your hand.
- Nobody rides under a change. Racers go round it over the top and ease off in time if there's no
  room yet. The exception is a change waiting very high, above the blue line: then they go under it
  on the black or red line. A rider dropping in now waits up there while racers come by, rather
  than diving down in front of them.
- The sling takes the thrower's momentum: he loses 2.4 m/s at the throw (was 1.6), then sits up
  and eases right off, so the race goes away from him.
- Riding on your own, you count as dropping in for a change only below 3.9 m (was 4.2 m), so
  rolling just under the resting lanes no longer starts a change by itself.

New in 0.27:

- First person: the world is seen through an ordinary lens (78 degrees), so the banking up and to
  the left is no longer stretched like a fish-eye. Your arms and bars are drawn over it by a second
  camera looking further down (as first-person games show your hands), and lower still in a sprint.
  Your head takes only part of the bike's lean, so the view doesn't tip over in the bends.
- The bars sit low, just below your eyeline: you see their tops, your hands and forearms at the
  bottom of the screen, and the track ahead.
- Hand sling in first person: when you throw your partner in, your right arm follows through,
  thrown forward and pointing down the track, before going back to the bars.
- Bikes on the bankings sit square to the boards (with a little extra lean when fast or diving
  down, a little less when slow or climbing), instead of upright or leaning out.
- Madison on the keys: as soon as you've slung your partner in, your power drops to 90 W. Press W
  to build it back up. S now goes below 30% of FTP if you're already there.
- Madison: a rider just slung into the race has right of way for 3 seconds. A rider in front of
  him (one just relieved, or another pair changing) is moved aside, so he isn't blocked and keeps
  his speed. In test races he now keeps his speed after 99% of changes, up from 85%.

New in 0.26.1:

- Riders no longer ride the black line the whole way round. They hold it through the bends, drift
  up towards the red line coming out of each bend and along the straight, and come back down into
  the next bend, so a lap traces a rounded lozenge rather than the oval of the line. The whole bunch
  drifts together and keeps its lines; riders on a wheel drift too.

New in 0.26:

- A stadium announcer calls the race over the venue's loudspeakers, with the riders' names: the
  start, attacks, a lap taken, sprint winners, the bell and the winner (and where you finished).
  In Dutch at Gent ("Aanval van Lindsay De Vylder!", "Sprint 1 is voor ..."), English at Herne Hill
  and the Olympic-style track, an American voice at Red Hook.
- He is heard only through the loudspeakers, like the crowd and music: a narrow horn sound from
  several speakers round the venue with the hall's echo, the music dipping under him. At Herne Hill
  the speakers are by the clubhouse, so he's fainter on the back straight.
- Your name is on the profile form (Ryan Visser to start with) and the announcer uses it. Your
  Madison partner is Daan Verhoef.
- The bars are now aero track bars like a Skat or Auriga: flat wing tops, a flat stem and deep drops.
- Madison: when you ride down for a change, your partner takes a line clear of any slower rider
  in front of him, so he can't get stuck on someone's wheel and miss you.
- The voice is eSpeak (meSpeak, GPL-3.0), built into the game so it works offline on any computer.
  It sounds a bit robotic, a bit like an old PA. The sound setting mutes him with everything else.

New in 0.25.1:

- First person looks up the track: it follows the bend about 15 m ahead and tilts down 30 degrees
  (was 52), so you see well ahead with the bars at the bottom; a little more down when you sprint.
- In first person the mirror is smaller and up in the top-left corner, out of the way.
- Madison: a red arrow floats over your partner's head (seen through the bunch, and in the mirror),
  so you can always spot him.

New in 0.25:

- First-person camera (press C until you reach it): a helmet-camera view, with your forearms reaching
  in to the bars, the stem and front wheel below and the track ahead; it leans with the bike. When you
  sprint your head drops and you look down a little more, so you see more of your arms. The rear-view
  mirror stays on.
- Madison: your partner never gives up a change. He comes to meet you wherever you come down (up or
  down to you), rides to come alongside you (speeding up if you are ahead, easing off if he has gone
  past), and nothing else moves him off your line. If you can't quite reach the outline he reaches
  out: hands can be taken up to about 1.6 m apart. When he is the one coming in to you, he keeps
  trying until you are well past him.
- Resting riders get out of the racing line: a relieved rider holds his line for a moment only, then
  climbs straight out; if someone alongside is in the way he drops back behind them first. The bunch
  passes under a rider climbing out (but a rider already above goes on over the top).
- Bumping into a rider no longer stops you dead: you glance off to the side and keep most of your
  speed (about 2 km/h lost per bump).
- Riders: Herne Hill uses your British Cycling names only. Gent has the twelve pairs of the 2026 Gent
  Six Days (Van den Bossche/De Vylder, Ghys/Havik, Hesters/De Buyst and the rest), riding together
  as teams in the madison. The 250 m velodrome and Red Hook have invented fields.
- Music: a small composer writes it as it plays (music.ts): songs in sections (intro, verse, chorus,
  breakdown, build) with chord progressions, melodies built from motifs, and drum fills, changing
  progression, motifs and key as it goes. Herne Hill's clubhouse plays feel-good funk-pop; Gent's
  infield and the Red Hook festival play house with piano stabs and pads.
- No more cowbells.

New in 0.24:

- Brake with your legs, in every race: on a trainer, pedalling slower than your fixed gear is turning
  at your speed resists the pedals, as on a real fixed gear. Within 20 rpm of the gear is just
  pedalling; 100 rpm down to 40 rpm is 50% braking; stop pedalling for full braking (about 2.5 m/s^2).
  Use it into a crit corner or when you come up on the back of the bunch too fast. The Effort box on
  the HUD shows "Braking 50%" and so on.
- Madison: your partner now lines up to meet you wherever you come down for the change, just below
  you, so you are on his right for the sling: down to you if you come in below his line, up if you
  are high. Coming in below a partner riding high: 14 of 16 changes made (he used to hold his line).

New in 0.23.1:

- Smooth motion: the race moves in fixed 1/60 s steps, but a MacBook Pro screen refreshes at up to
  120 Hz, so riders moved on every other frame and shuddered against the camera. Riders are now drawn
  where they are between steps: at 120 Hz your rider moves the same distance every frame.
- Anti-aliasing stays on in High quality (the glow effect used to switch it off), so thin arms, legs
  and spokes no longer shimmer and look see-through.
- Riders' culling bounds no longer depend on the pose they happened to be in when first drawn, so parts
  of a rider can't vanish; and riders right by the camera are hidden and shown with a margin, so they
  don't flick on and off.

New in 0.23:

- A fixed-gear criterium: the Red Hook Crit, Brooklyn No.11 (April 2018), at the Brooklyn Cruise
  Terminal. Choose **Red Hook Crit** on the Race tab (scratch or points; no madison on the street).
  Laps go in steps of 5, from 5 to 40 (1 km a lap). Still track bikes: fixed gear, no brakes.
- The course is traced from the official map: a 1 km lap with 9 corners (6 right, 3 left), on a
  flat road 9 m wide. The map draws the corners tighter than the road is, so they are smoothed into
  the wide sweeping corners the course had.
- The racing line: the path with the least bending that stays on the road, so it runs wide into each
  corner, clips the apex and runs wide out. Every rider follows it on their own; the bunch's lines
  and moves are measured from it, and riders come past on whichever side has room.
- Corners on a fixed gear: the fastest speed through each point comes from how far a crit rider can
  lean before the pedal strikes (about 35 degrees). With no brakes, riders slow for the corners by
  resisting the pedals (up to about 1.5 m/s^2), and sprint back up to speed out of every corner.
- You: you follow the racing line by yourself. Steering (arrow keys) moves you off it; let go and you
  drift back onto it over a couple of seconds. On a trainer you can't resist the pedals, so the game
  does it for you going into corners. Steer far off the line and the corner is tighter: arrive too
  fast and you run wide and scrub speed, and you can end up in the barriers.
- At night under floodlights: tarmac between crowd barriers wrapped in (invented) sponsor banners,
  spectators packed by the festival area on the finish straight, the infield festival and the Pier
  11 festival, tents, food trucks and string lights, the finish arch, Red Hook's warehouses, the
  cruise terminal on its pier, the water, and the lit towers across it. The TV camera stands on a
  platform beside the road.
- Sound: the crowd follows the map (loud by the festivals, quieter elsewhere), and a DJ plays house
  music in the festival area that you hear as you ride past the finish straight.
- Lap times: a field around 380 W FTP laps in about 90 s, about 95-100 s at 300 W.
- The ride file puts the course at the Brooklyn Cruise Terminal (its orientation is estimated from
  the course map).

New in 0.22.2:

- Madison: resting riders sit up on the tops (about 1.7 times the drag of the racing tuck), so they
  roll round slowly: 90 W now gives about 23 km/h, not 30+. Coming down for the change they get back
  on the drops. On a trainer the resistance follows, so resting feels light. The riders are drawn
  sat up, hands on the tops, while they rest.

New in 0.22.1:

- Scratch race: a rider who has gained a lap finishes ahead of everyone in the bunch they joined,
  whoever wins the sprint over the line. The finish message and your banner now give your place in
  the result (laps first, then the line), e.g. "You finish 1st, 1 lap up", not the order across the
  line. (The final standings already worked this way.)

New in 0.22:

- Runs on Windows as well as the Mac: open velodrome.html in Chrome (or Edge). Bluetooth pairing
  works in Chrome on Windows 10/11 too. The build and test scripts now work on Windows.
- A new crowd, all synthesised (no audio files). A chatter of many voices that turns into a roar of
  long "aaah"s and whistles as the race gets exciting, applause after sprints, laps gained and the
  finish, spectators ringing cowbells, and people banging on the advertising hoardings in rhythm.
- It gets loud and excited with a sprint lap, riders sprinting near you (or you sprinting), attacks,
  laps gained, the last lap, and most of all the last 150 m and the finish.
- Each venue sounds different:
  - 250 m velodrome: the crowd all round you from every stand, with the hall's reverb.
  - Gent: the same, plus pounding house music from the party in the infield.
  - Herne Hill: the crowd is in a grandstand about 30 m wide in front of the clubhouse (now built,
    with seated spectators); the rest of the lap is quiet. The clubhouse plays music you hear coming
    up loud and clear as you ride past, muffled as you go away.
- Out of the saddle from 900 W for a club rider (FTP up to 300 W), up to 1000 W for an elite one.
- Tests: tests/sound.browser.mjs checks the crowd plays, the finish is louder, Herne Hill is loud by
  the grandstand and quiet on the back straight, and the right music plays at each track.

New in 0.21.1:

- Madison lines. Racing riders stay as close to the black line as they can. For a change in front
  they swing up just a bike's width over it and come back down once past; no more whole bunch moving
  up as a block. Only changes close ahead (15 m) and down in the race (below 2.2 m) count.
- A relieved rider who is already climbing out (above about 1.9 m) is passed underneath, on the
  black line, rather than over the top.
- Chasing a gap is done on the black line, not up at the line of a rider far ahead.
- A racer whose partner is coming in drops to the black line, so the change is made low with the
  incoming rider on the red line just above. Higher only if a change in front leaves no room.
- At Gent, racers spent 31% of the time above 3 m before this, now 4%; 66% of changes are now made
  with the racer on the black line (was 32%). Changes per team are up a little (18-20).

New in 0.21:

- Race on your smart trainer. Pair it (and your heart rate strap) on the Devices tab, then start a
  race: your power on the trainer drives your rider. W/S and Space are only used with no trainer.
  The race setup screen says where your power comes from. "Ride for me" still ignores the trainer.
- The trainer feels like your fixed gear. It runs in flat simulation mode (FTMS) and the race sets its
  wind resistance so each cadence costs the same watts on the trainer as in your gear on the track:
  cw = 0.5 x air density x CdA x (1 - draft) x (your gear's development / the trainer's)^3.
  The trainer's own gearing is measured from the speed and cadence it reports. The draft is felt as
  it builds and fades: lighter on a wheel, heavier in the wind. Updated at most twice a second.
- Pausing, finishing or leaving a race puts the trainer back to light resistance. If the trainer
  signal drops in a race, your rider coasts and the HUD says so.
- Heart rate on the HUD, and in the ride file. On a trainer the ride file has your real cadence.
- Out of the saddle from 900 W for a club rider (FTP up to 300 W), rising to 1000 W for an elite one
  (FTP 400 W and up).
- Tests: tests/devices.browser.mjs pairs the simulated trainer and strap and races on them.

New in 0.20.3:

- Out of the saddle is set by power: above 1000 W a rider stands, and sits again once the power has
  been under 900 W for a moment. Everything below that is ridden seated. This applies to you and to
  every computer rider.

New in 0.20.2:

- Sprints are ridden seated, as on the track. A rider only gets out of the saddle for the biggest
  accelerations: a jump started from a low cadence (below 85 rpm, as in a slow match-sprint start),
  for at most about 2.5 s, sitting down as soon as the gear is turning (above 95 rpm).

New in 0.20.1:

- Out-of-the-saddle sprinting: the bike rocks under the rider while the upper body stays square and
  centred over the wheels. The pelvis, spine, both shoulders and the head lean back against the rock as
  one piece, so the shoulders no longer swing round a fixed middle and the kit no longer stretches.

New in 0.20:

- Madison: you steer all the time, resting too. Nothing carries you up the track or drops you in.
  Ride up to rest. When your partner is about 15 m behind, ride down yourself (← or ↓, or just steer
  down) and match their speed. If you stay a bit high, your partner moves up to meet you.
- You can come down for a change whenever your partner is racing, sprints included.
- Riders between you and your partner see you coming down. They get above your line early and go
  round the top, so the space below is free for you to drop into. Riders swinging off the front
  swing up over you instead of drifting back into your line.
- When there are changes ahead, the bunch moves up as a block and goes round the top of the riders
  changing. It keeps doing so while it draws level and passes, not just while it approaches.

New in 0.19:

- **Dropping in at 15 m.** Resting riders, yours included, drop down and start to wind it up only when the partner is about 15 m behind.
  - Before that they roll a little faster at the top as the partner comes round.
  - Pressing ↓ early arms the change, and you drop in at 15 m.
  - Riders dive down the banking rather than easing down.
- **Racing riders stay out of the resting riders' lanes.** In a Madison, riders in the race keep below 3.3 m up the track, a little higher only while going over a change. Before, riders swinging off or going over a change could end up riding along among the resting riders.
- **No more twitching in sprints:**
  - The lean through the bends uses sideways acceleration smoothed over a third of a second, so small steering corrections no longer make the rider flick from side to side.
  - The bike rocks less as cadence rises.
- **Steadier arms in the sling.** The elbow blends smoothly between its forward and backward bends instead of flipping, and the hands follow the meeting point smoothly.

New in 0.18:

- **The change runs like a real one.**
  - The incoming rider waits about a metre ahead, up to the right, and eases off about 4 km/h.
  - The rider in the race comes past below and takes the hand as they draw level.
  - They carry on past, so their right arm ends up straight out behind them and the incoming rider's left arm straight out in front.
  - The throw comes as the arms come straight.
- **Elbows can't hyperextend:**
  - The elbow opens to about 168° at most and only ever bends one way.
  - On the bars it points down and out; reaching back or forward for a sling it points out to the side.

New in 0.17:

- **Hand sling** reworked from video of a real Madison change:
  - Hand in hand, the incoming rider is about half a bike ahead and alongside, rather than a full bike ahead.
  - The hands meet low, level with the incoming rider's hip, between the bikes: the thrower reaches forward with the right hand, the incoming rider back with the left.
- **Faces:** the nose and brow, which showed as spikes under the glasses, are removed; the lower face is narrower and smoother. Faces are still basic.
- **Lap times checked against real ones.** Speeds come from power, so lap times depend on the field's strength:

  | Field (FTP) | Gent Madison, typical lap | Gent, fast laps | 250 m, fastest laps |
  | --- | --- | --- | --- |
  | Elite (420 W) | 11.7 s (real: 12 s) | 10.4 s (real sprint lap: 10 s) | 14.5 s (real: 15 s) |
  | Club (260 W) | 13.7 s | 12.0 s | 18.0 s |

New in 0.16:

- **Ride files.** At the end of each race the game saves a `.fit` file to your Downloads, for uploading to Strava or Garmin Connect. Save ride file on the results screen saves it again.
  - It holds one record a second: GPS position, altitude, distance, speed, power and cadence, plus heart rate once a strap is connected.
  - The GPS track is the laps themselves, laid over the velodrome's real location, so the map shows the track. The 250 m track is placed at Omnisport Apeldoorn.
  - The race title, such as "Scratch race, 40 laps, Herne Hill", is in the file name and the file's sport name.
- **One continuous body.** Riders are a single smooth surface built from anatomy: pelvis and glutes, waist, ribcage, lats, shoulder blades, trapezius, pecs and deltoids; quads with the teardrop above the knee, hamstrings, kneecaps, calves and ankle bones; biceps, triceps and forearms; skull, jaw, brow, cheekbones, nose and ears. Shoulders flow into the chest and back, and the neck into the head, with no gaps.
- **Shading:** the creases between muscles and at the joints are darkened, giving depth even in flat light.
- **Kits** are painted onto the body without seams. They have panels, flatlock seams, shoulder ribbing, a chest band with the team name, sponsor lettering, a race number, a silicone leg gripper, a sleeve cuff and a fabric knit with a soft sheen.
- **Your kit is the TAAP Megamo skinsuit**, from the team's design:
  - teal with painted brushwork, a red left sleeve, white piping, and black from the hips down;
  - TAAP megamo across the chest and back, and TAAP down each leg;
  - the sponsors as lettering.
- **Sprint head:** standing in a sprint, the head drops forward, with the neck about 21° above level instead of 41°.

New in 0.15:

- **Elbows 30% narrower.** How far the elbows sit outside the shoulders is down about 30% in every position: 15 cm instead of 20 cm in a standing sprint.
- **Road shoes:**
  - A low, pointed upper with a heel cup, a stiff sole, a cleat under the ball of the foot on the pedal, and a closure dial on the outside.
  - The ankle sits above the heel and has a proper ankle and Achilles shape. The left shoe is the mirror of the right.
  - The foot tilts through the pedal stroke: nearly level at the front and toe-down at the back.
- **Helmets** fit the head, sitting just above the brow, just above the ears and down over the back of the skull. They have a visible rim, recessed vents (front, top, side and rear), and black straps in front of and behind each ear meeting under the chin.
- **Glasses:** a wraparound lens in dark, orange mirror, blue mirror or smoke, with arms back to the ears.
- **Fit:** the saddle is 3.5 cm higher to suit the new ankle position. The knee still opens to about 144° at the bottom of the stroke and closes to about 71° at the top.

New in 0.14:

- **The field is drawn from 31 riders in British Cycling track league results**, including Leo Hayter, Ryan Visser, Alec Briggs and Santiago Isaac CaDavid Rivera. The list is `ROSTER` in `src/game/roster.ts`, with a short name for each in the standings.
  - Each race picks its field at random from the list.
  - Ratings, rider types, kits and teams are still made up by the game. They don't reflect anyone's real form or club.
- Herne Hill: the infield gazebos no longer block the TV camera's view of the back straight.

New in 0.13:

- **Knees and elbows are hinges.** Arms and legs are built straight and bend only at the joint, so a knee or elbow makes a proper angle with a crease behind it. Before, the bend was spread over about 10 cm, so the joints looked rubbery. The knee has a flat kneecap and the elbow a point.
- **Leg angles:** the knee opens to about 145° at the bottom of the pedal stroke and closes to about 70° at the top. The saddle went up 2.5 cm to get this, and the shins are 44 cm.
- **Arm angles:**
  - Seated: a soft bend of about 160°, elbows a little outside the line from shoulder to hand.
  - Aero tuck: about 127°.
  - Sprinting out of the saddle: about 85°, elbows flared some 20 cm outside the shoulders, as in photos of track sprinters.
- The rider viewer prints the knee and elbow angles for each position, and has a straight-on front view.

New in 0.12:

- **Riders have one continuous body.** Torso, neck, arms and legs are a single skinned mesh that bends at the hips, lower back, knees, shoulders, elbows and neck. Before, each was a separate shape stuck onto the next.
  - The torso narrows from the glutes to a waist, then widens through the ribcage and lats to broad shoulders.
  - Legs have quads, a knee and a calf behind the shin; arms have a deltoid and a forearm tapering to the wrist.
- **Proportions:**
  - Upper arm 32 cm and elbow to grip 28 cm. The forearms were too long.
  - Shin 45.5 cm, a deeper chest and broader shoulders.
  - The head is egg-shaped rather than a ball.
- **Rider viewer** for checking the model: `node tools/viewer.mjs out.png "views=0,1,2,3&dist=0.85"` renders one rider in three positions from four angles.

New in 0.11:

- **Madison.** Pairs, hand-sling changes, team points and laps, and team standings and results.
  - Riders following a change always pass it on the right (over the top). The rider just relieved holds their line while they go by, then climbs to the top.
  - When pairs are in a break together, their resting partners gather at the top and roll round together, so the whole break changes at the same time.
  - The bunch rides at most two wide in a Madison, leaving room above for the changes.
- **Rear-view mirror** across the top of the screen, flipped like a real mirror. R turns it on and off.
- **Change outline:** a see-through rider and a footprint on the boards showing where to ride for your change.
- **Two new tracks:**
  - **'t Kuipke, Gent:** 166.67 m with 52° bends and 24° straights. Older, darker boards; big painted panels all round the banking; a red barrier; steep, packed stands right behind it; a red infield; and a small, low hall.
  - **Herne Hill, London:** 450 m outdoors with 30° bends and 8° straights. Dark tarmac, a pale-blue band, sponsor boards on a galvanised tube rail, a walkway and grass bank, trees all round, floodlight masts, the pavilion on the finish straight, gazebos in the grass infield, and spectators leaning on the rail. Sources disagree on the banking (18°, 30° and 34° are all quoted); 30° is the most common figure.
  - Race distances keep the same km when you switch tracks, so 20 laps of Herne Hill is 9 km.

From earlier versions:

- **Track:** 250 m on the black line, 7 m wide, with easement curves. Banking runs from 17° on the straights to 44° in the bends, eased over about 30 m so the climb into each bend is gradual. It has timber boards, a blue band, black, red and blue lines, finish, 200 m and pursuit lines, painted ads on the banking, and a fence with banners.
- **Hall:** stands with a crowd, steel roof trusses, LED lighting with reflections in the varnish, and a lap board with a bell.
- **Infield:** eleven team pens along both straights, each with a team banner, mats, chairs, a table with bottles and team staff. Riders warm up on rollers, in their pens and in a shared warm-up area in the middle, or rest on chairs. The commissaires sit at a table by the finish line next to the photo-finish post, and riders and staff walk about.
- **Riders:** shaped bodies with quads, calves and broad backs, sized from each rider's height and weight. Skinsuits have team panels, the team name on the chest and a race number on the back. Riders wear smooth aero road helmets (in the style of a Specialized Evade) with sports glasses, gloves, shoes and white, black or team-coloured socks. They ride with a rounded back over rolled-under hips, the head up just ahead of the shoulders, and near-straight arms reaching to low, far-out track drops. Bikes have aero frames, track drops, a decorated rear disc and a five-spoke, three-spoke or deep-rim front wheel. Pedalling matches cadence and riders lean in the bends. Riders stand to wind up a sprint from a low cadence: hips forward over the cranks, back low, head over the bars, elbows out, the bike rocking underneath. Then they sit with their head down and elbows out. In the wind they tuck: flatter back, head low, arms narrow.
- **Race engine:** physics from power with drag, drafting, rolling resistance, banking height and wheel inertia. The fixed gear limits power at very low and very high cadence. An energy model drains the reserve above threshold and refills it below.
- **AI:** each rider has the brief's ratings and one of five rider types. The bunch rides two or three wide at moderate pace, and wider still when a sprint is coming up and everyone wants position. It strings out into single file only when the pace is very high and no sprint is near. Riders follow wheels and close gaps. Dropped riders and breakaways share the work with short turns. Riders lapping someone pass on the outside, and a rider being lapped drops in at the back of the passing group and doesn't lead it. Moves up and down the track ease in and out smoothly, and riders lean by the physics: more when fast through the banking, upright when slow. Each hits the front going into a bend, leads for half a lap, then swings up the banking at the next bend, and strong engines sometimes do a full lap. Riders who can't sprint attack often. When a small group gets away, endurance riders attack to bridge across, and sprinters chase through and off to bring it back. Sprinters wait for their own distance before launching.
- **Rules:** a neutral lap, then a flying start. Lap gains and losses are judged against the main bunch, and lapped riders are pulled in a scratch race. A rider counts as lapped once the front of the bunch has passed them. A split into two big groups is not a lapping. Points races score sprints 5-3-2-1, with the final sprint doubled, and ±20 for a lap. Ties are settled by the final sprint order, and the bell rings before every sprint.

## Tested so far

- Gent's and Herne Hill's lap length and banking are checked, and a race on each runs cleanly. Madison tests check that:
  - pairs change every few laps and break pairs change together;
  - points are shared and nobody rides through anyone;
  - your partner comes in when you're racing, and you can drop in when you're resting.
- A browser check runs a Madison, shows the change outline and the mirror, and toggles the mirror.
- Unit tests for the track, gearing, field, physics and steering. A points race is scored by hand and checked against the game, including ties and lap points.
- A 40-race test runs in `npm test`; `npm run races` runs any number. In the last run of 40 scratch races:
  - riders from the stronger half of the field won 27, so the weaker riders sometimes win;
  - there were about 16 attacks per 10 km race;
  - 21 of the 40 races had a lap gain;
  - no rider passed through another.
- Browser checks: the race runs, cameras switch, keys steer and sprint, pause works and results appear, with no errors. Screenshots were reviewed. The milestone 1 checks still pass.
- Six-day night: a four-event programme is ridden on autopilot in the browser, with breaks, standings and one ride file; a one-hour evening is simulated in full.
- Natural announcer: with a stand-in voice served locally, it downloads with progress, is kept in Chrome (no second download), speaks through the loudspeakers, and falls back to the classic voice if the download fails.
- Music: each style was rendered offline at several points in the evening: no errors, steady levels, no clipping; 90 minutes of each style were written and checked for genres and instruments.
- Bluetooth: a unit test checks that failed, timed-out and abandoned connects always hang up.
- **Not yet measured on your Mac.** The frame rate in the test browser is software rendering, so it says nothing about the M5.

## Known gaps

- Sprinters win too rarely, about 5 races in 100. The type balance needs tuning once you've raced against them.
- Points races over 80 laps lose a lot of riders to lapping.
- Replay is not built yet.
- Madison: a group of five or more racing riders is together only about 45% of the time in tests; the rest of the time the biggest group is three or four, with others close by. Keeping five or more together all the time needs the line itself reworked.
- The natural announcer couldn't be heard in testing here (the voices are downloaded from Hugging Face, which the test machine can't reach); the whole chain was tested with a stand-in voice.
- The music is written by rules, not by a person: some songs will land better than others.
- **Riders:**
  - Faces have only basic features (brow, cheekbones, nose, jaw, ears), and hands are still simple shapes.
  - Sponsor logos on the TAAP kit are lettering, not the real logo artwork.
  - The riders sitting and walking in the infield still use the old simple figures; the ones on rollers use the new body.
- **Madison:**
  - The sling is a change of rider in the race, not yet an animation of the arms.
  - About one rider in seven still passes underneath a change, almost always a rider in the line below it.
- **All three tracks are 7 m wide.** Gent's real track is a little narrower and Herne Hill's wider.
- Herne Hill's bend radius and the pavilion's size are estimates from photos.

## For developers

Needs Node 20 or newer.

    npm install
    npm run build          builds dist/velodrome.html
    npm test               unit tests and 40 simulated races
    npm run races 100      race statistics (node tests/race-stats.mjs 100 scratch|points|madison standard|gent|hernehill)
    npm run test:browser   browser checks, needs Chrome (set CHROME_PATH) or npx playwright install chromium

Code: `src/game/` is the race game. `track.ts`, `roster.ts` and `race.ts` are the engine, with no graphics. `scene.ts`, `venue.ts`, `outdoors.ts`, `infield.ts`, `riderModel.ts` and `textures.ts` are the 3D view, built with Three.js. `main.ts` holds the HUD and controls. The milestone 1 pairing code is in `src/core.ts`, `src/devices.ts` and `src/app.ts`.

The text font is a subset of Roboto, under the SIL Open Font License (`src/OFL.txt`). Three.js is MIT licensed. The natural announcer, downloaded at run time and not part of this download, is Piper (MIT) on ONNX Runtime Web (MIT), with voices from rhasspy/piper-voices on Hugging Face (each voice's licence is on its model card); the classic voice is eSpeak via meSpeak (GPL-3.0). All brands and teams are invented. Rider names come from published British Cycling results; their abilities in the game are made up.
