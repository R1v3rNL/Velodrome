// The page: profile, pairing and test ride screens.

const APP_VERSION = '0.46.0';
const KEY = { profile: 'velodrome.profile', devices: 'velodrome.devices', passed: 'velodrome.passed' };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => $<HTMLButtonElement>(id);

function load<T>(key: string): T | null {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : null; } catch { return null; }
}
function store(key: string, value: unknown): boolean {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

function text(id: string, value: string): void {
  const el = $(id);
  if (el.textContent !== value) el.textContent = value;
}
function show(id: string, visible: boolean): void { $(id).hidden = !visible; }

// ---------------------------------------------------------------- state

let profile: Profile | null = load<Profile>(KEY.profile);
// Re-check what was stored, so a damaged or hand-edited value can't break the screens.
if (profile) {
  const asText = Object.fromEntries(Object.keys(PROFILE_FIELDS).map(k => [k, String(profile?.[k as ProfileKey] ?? '')]));
  profile = validateProfile(asText, String(profile.savedAt)).profile;
}
const profileReloaded = profile !== null;

let trainer: Trainer | null = null;
let heart: Device | null = null;
let controls: RideControls | null = null;
let controlsBusy = false;
let controlsError = '';
let lastButton = '';
/** Buttons pressed since the race last looked (it acts on presses, not on holding). */
let controlPresses: RideButton[] = [];
const PADDLE_KEY = 'velodrome.paddles';
let paddleSwap = load<{ swap: boolean }>(PADDLE_KEY)?.swap ?? false;
let btAvailable: boolean | null = null;
let checking = false;
let checkReport: CheckReport | null = null;
const busy: Record<DeviceKind, boolean> = { trainer: false, hr: false, sensor: false };
const errors: Record<DeviceKind, string> = { trainer: '', hr: '', sensor: '' };

const session = new RideSession();
const resistance = new ResistanceController();
let test: ResistanceTest | null = null;
let testResult: (TestResult & { simulated: boolean }) | null = null;
let testRestore: { mode: TargetMode; targets: Record<TargetMode, number> } | null = null;
let resistanceNote = '';
let trainerWasLive = false;
let lastSessionState: SessionState = 'idle';
let rideSimulated = false;
let hiddenCount = 0;
let unsavedRide = false;
let samples: { second: number; power: number | null; cadence: number | null; heartRate: number | null }[] = [];
const log: { time: string; message: string }[] = [];
const passed: { ride?: string; resistance?: string } = load(KEY.passed) ?? {};

function addLog(message: string): void {
  log.push({ time: new Date().toISOString(), message });
  if (log.length > 2000) log.shift();
}

// ---------------------------------------------------------------- tabs

type Tab = 'race' | 'rider' | 'devices' | 'ride';
function openTab(tab: Tab): void {
  for (const t of ['race', 'rider', 'devices', 'ride'] as Tab[]) {
    show(`screen-${t}`, t === tab);
    $(`tab-${t}`).setAttribute('aria-selected', String(t === tab));
  }
}

// ---------------------------------------------------------------- rider profile

const profileKeys = Object.keys(PROFILE_FIELDS) as ProfileKey[];

/** Your name, for the race announcer (kept apart from the numbers). */
const NAME_KEY = 'velodrome.name';
const DEFAULT_NAME = 'Ryan Visser';

function fillForm(): void {
  let name = DEFAULT_NAME;
  try { name = localStorage.getItem(NAME_KEY) ?? DEFAULT_NAME; } catch { /* storage blocked */ }
  $<HTMLInputElement>('in-name').value = name;
  if (!profile) return;
  for (const key of profileKeys) $<HTMLInputElement>(`in-${key}`).value = profile[key] === null ? '' : String(profile[key]);
}

function renderProfile(): void {
  show('summary-empty', !profile);
  show('summary', !!profile);
  if (!profile) return;
  text('wkg', (profile.ftp / profile.weight).toFixed(2));
  const rows: [string, string, boolean][] = [
    ['FTP', `${profile.ftp} W`, false],
    ['Body weight', `${profile.weight} kg`, false],
    ['Height', `${profile.height ?? DEFAULT_HEIGHT} cm`, profile.height === null],
    ...(['p5s', 'p30s', 'p5m'] as EffortKey[]).map((key): [string, string, boolean] => {
      const e = effort(profile as Profile, key);
      return [PROFILE_FIELDS[key].label, `${e.value} W`, e.estimated];
    }),
  ];
  $('summary-rows').replaceChildren(...rows.map(([label, value, estimated]) => {
    const tr = document.createElement('tr');
    const th = document.createElement('th'); th.textContent = label;
    const td = document.createElement('td'); td.textContent = value;
    const note = document.createElement('td'); note.textContent = estimated ? 'estimate' : ''; note.className = 'estimate';
    tr.append(th, td, note);
    return tr;
  }));
  $('warnings').replaceChildren(...profileWarnings(profile).map(w => {
    const p = document.createElement('p'); p.textContent = w; return p;
  }));
}

function saveProfile(event: Event): void {
  event.preventDefault();
  const input = Object.fromEntries(profileKeys.map(k => [k, $<HTMLInputElement>(`in-${k}`).value]));
  const result = validateProfile(input, new Date().toISOString());
  for (const key of profileKeys) {
    text(`err-${key}`, result.errors[key] ?? '');
    $(`in-${key}`).setAttribute('aria-invalid', String(!!result.errors[key]));
  }
  if (!result.profile) {
    text('save-status', 'Not saved. Fix the marked fields.');
    $(`in-${profileKeys.find(k => result.errors[k])}`).focus();
    return;
  }
  profile = result.profile;
  try { localStorage.setItem(NAME_KEY, $<HTMLInputElement>('in-name').value.trim() || DEFAULT_NAME); } catch { /* storage blocked */ }
  const kept = store(KEY.profile, profile);
  text('save-status', kept ? 'Profile saved.' : 'This browser blocked saving. The profile lasts until you close the page.');
  addLog('Profile saved');
  fillForm();
  renderProfile();
  render();
}

// ---------------------------------------------------------------- devices

function wire(device: Device): void {
  device.onLog = addLog;
  device.onChange = () => update();
}

function chooseErrorText(e: unknown): string {
  const err = e as Error;
  const message = err.message ?? String(e);
  if (/cancel/i.test(message) && err.name === 'NotFoundError') {
    return 'No device chosen. If it wasn\'t listed, wake it, close Zwift on every device, then try again. A device that is still connected (to this computer or another app) stops showing up: give it ten seconds, or switch it off and on.';
  }
  if (/adapter|not available|turned off|permission/i.test(message)) {
    return 'Chrome can\'t use Bluetooth. Turn Bluetooth on, then allow Chrome in System Settings, Privacy & Security, Bluetooth.';
  }
  return `Couldn't connect. Close other apps using this device, wake it and try again. (${message})`;
}

async function chooseDevice(kind: DeviceKind): Promise<void> {
  const device = kind === 'trainer' ? new BleTrainer() : new BleHeartRate();
  wire(device);
  busy[kind] = true;
  errors[kind] = '';
  if (device instanceof BleTrainer) trainer = device; else heart = device;
  render();
  try {
    await device.choose();
    store(KEY.devices, { ...load<Record<string, string>>(KEY.devices), [kind]: device.name });
  } catch (e) {
    addLog(`${kind}: ${errorText(e)}`);
    // Say nothing if you cancelled this attempt and have moved on.
    if ((kind === 'trainer' ? trainer : heart) === device) {
      errors[kind] = chooseErrorText(e);
      if (kind === 'trainer') trainer = null; else heart = null;
    }
  }
  busy[kind] = false;
  update();
}

function useSimulator(kind: DeviceKind): void {
  errors[kind] = '';
  if (kind === 'trainer') {
    const sim = new SimulatedTrainer(() => profile?.weight ?? 75);
    sim.cadence = Number($<HTMLInputElement>('sim-cadence').value);
    wire(sim); trainer = sim; sim.connect();
  } else {
    const sim = new SimulatedHeartRate(() => (trainer?.reading.power ?? 0) / (profile?.ftp ?? 220));
    wire(sim); heart = sim; sim.connect();
  }
  update();
}

function disconnectDevice(kind: DeviceKind): void {
  const device = kind === 'trainer' ? trainer : heart;
  if (kind === 'trainer') { abortTest('The trainer was disconnected.'); }
  device?.disconnect();
  // The old object stays until its release command finishes; the screen can move on now.
  if (device) device.onChange = () => {};
  if (kind === 'trainer') trainer = null; else heart = null;
  update();
}

// ---------------------------------------------------------------- speed and cadence sensors

/** Up to two sensors (a speed sensor and a cadence sensor, or one that does both). */
let sensors: BleSpeedCadence[] = [];
let sensorBusy = false;
let sensorError = '';
interface SensorSettings { wheel: number; scale: number }
const SENSOR_KEY = 'velodrome.sensors';
function sensorSettings(): SensorSettings {
  const s = load<Partial<SensorSettings>>(SENSOR_KEY) ?? {};
  const wheel = Number(s.wheel), scale = Number(s.scale);
  return { wheel: wheel >= 1000 && wheel <= 2400 ? wheel : 2105, scale: scale >= 30 && scale <= 200 ? scale : 100 };
}

async function chooseSensor(): Promise<void> {
  const s = new BleSpeedCadence(sensorSettings().wheel / 1000);
  s.onLog = addLog;
  s.onChange = () => update();
  sensorBusy = true;
  sensorError = '';
  render();
  try {
    await s.choose();
    // The same sensor chosen again replaces itself; a third one replaces the oldest.
    const same = sensors.find(x => x.name === s.name);
    if (same) { same.disconnect(); sensors = sensors.filter(x => x !== same); }
    sensors.push(s);
    if (sensors.length > 2) { sensors[0].disconnect(); sensors.shift(); }
    store(KEY.devices, { ...load<Record<string, string>>(KEY.devices), sensors: sensors.map(x => x.name).join(' + ') });
  } catch (e) {
    addLog(`Sensor: ${errorText(e)}`);
    sensorError = chooseErrorText(e);
  }
  sensorBusy = false;
  update();
}

function disconnectSensors(): void {
  for (const s of sensors) { s.onChange = () => {}; s.disconnect(); }
  sensors = [];
  update();
}

/** Live readings from the sensors: wheel speed (km/h), cadence (rpm), and the power that speed means on a basic trainer. */
function sensorReading(now: number): { live: boolean; speed: number | null; cadence: number | null; power: number | null } {
  let speed: number | null = null, cadence: number | null = null, live = false;
  for (const s of sensors) {
    if (!s.live(now)) continue;
    live = true;
    if (s.reading.speed !== undefined && speed === null) speed = s.reading.speed;
    if (s.reading.cadence !== undefined && cadence === null) cadence = s.reading.cadence;
  }
  return { live, speed, cadence, power: speed === null ? null : Math.round(estimatedPower(speed, sensorSettings().scale / 100)) };
}

function renderSensors(now: number): void {
  const on = sensors.filter(s => s.state !== 'disconnected');
  const r = sensorReading(now);
  const tone = !on.length ? 'off' : r.live ? 'ok' : 'wait';
  const textNow = sensorBusy && !on.length ? 'Choose it in the list Chrome shows'
    : !on.length ? 'Not connected'
    : on.some(s => s.state !== 'connected') ? STATE_TEXT[on.find(s => s.state !== 'connected')!.state]
    : r.live ? 'Connected' : 'Connected, turn the wheel or cranks';
  text('sensor-status', textNow);
  $('sensor-status').dataset.tone = tone;
  const last = load<Record<string, string>>(KEY.devices) ?? {};
  text('sensor-name', on.length ? on.map(s => `${s.name}${s.sends.speed && s.sends.cadence ? ' (speed + cadence)' : s.sends.speed ? ' (speed)' : s.sends.cadence ? ' (cadence)' : ''}`).join(' · ') : last.sensors ? `Last used: ${last.sensors}` : '');
  text('sensor-speed', r.speed !== null ? r.speed.toFixed(1) : '--');
  text('sensor-cadence', r.cadence !== null ? String(Math.round(r.cadence)) : '--');
  text('sensor-power', r.power !== null ? String(r.power) : '--');
  text('sensor-choose', on.length ? 'Add another sensor' : 'Choose sensor');
  show('sensor-connect', !sensorBusy && on.length < 2);
  show('sensor-disconnect', on.length > 0);
  button('sensor-choose').disabled = !bluetooth();
  text('sensor-error', sensorError);
  // With a smart trainer the trainer's power is used; the sensors then only fill in cadence.
  text('sensor-role', trainer && trainer.state !== 'disconnected'
    ? 'Your smart trainer gives the power; a cadence sensor fills in cadence if the trainer has none.'
    : 'No smart trainer: in a race your power is estimated from wheel speed (on a basic trainer or rollers).');
}

// ---------------------------------------------------------------- Zwift Ride controls

async function chooseControls(): Promise<void> {
  const c = new RideControls();
  c.onLog = addLog;
  c.onChange = () => update();
  let prev = new Set<RideButton>();
  c.onKeys = k => {
    const fresh = k.pressed.filter(b => !prev.has(b));
    if (fresh.length) addLog(`Controls: ${fresh.map(b => BUTTON_NAMES[b]).join(' + ')}`);
    for (const b of fresh) { controlPresses.push(b); lastButton = b; onControlPress(b); }
    prev = new Set(k.pressed);
    if (controlPresses.length > 40) controlPresses.splice(0, controlPresses.length - 40);
  };
  controls = c;
  controlsBusy = true;
  controlsError = '';
  render();
  try {
    await c.choose();
    store(KEY.devices, { ...load<Record<string, string>>(KEY.devices), controls: c.name });
  } catch (e) {
    addLog(`Controls: ${errorText(e)}`);
    if (controls === c) { controlsError = chooseErrorText(e); controls = null; }
  }
  controlsBusy = false;
  update();
}

function disconnectControls(): void {
  controls?.disconnect();
  if (controls) controls.onChange = () => {};
  controls = null;
  update();
}

const BUTTON_NAMES: Record<RideButton, string> = {
  left: '◀ Left', up: '▲ Up', right: '▶ Right', down: '▼ Down', a: 'A', b: 'B', y: 'Y', z: 'Z',
  shiftUpLeft: 'Left +', shiftDownLeft: 'Left −', dropLeft: 'LB', powerLeft: 'Left power',
  shiftUpRight: 'Right +', shiftDownRight: 'Right −', dropRight: 'RB', powerRight: 'Right power',
};

/** Outside a race, A on the Race tab starts one. */
function onControlPress(b: RideButton): void {
  const game = (window as unknown as { veloGame?: { running: boolean } }).veloGame;
  if (b === 'a' && !game?.running && !$('screen-race').hidden) {
    const start = button('race-start');
    if (!start.disabled) start.click();
  }
}

function renderControls(now: number): void {
  const c = controls;
  const live = !!c && c.state === 'connected';
  const tone = !c || c.state === 'disconnected' ? 'off' : live && c.handshake !== 'locked' ? 'ok' : 'wait';
  const textNow = controlsBusy && (!c || c.state === 'disconnected') ? 'Choose it in the list Chrome shows'
    : !c || c.state === 'disconnected' ? 'Not connected'
    : c.state !== 'connected' ? STATE_TEXT[c.state]
    : c.handshake === 'locked' ? 'Locked: open Zwift once' : c.handshake === 'ok' || now - c.lastDataAt < 60000 ? 'Connected' : 'Connected, press a button';
  text('controls-status', textNow);
  $('controls-status').dataset.tone = tone;
  $('chip-controls').hidden = !c || c.state === 'disconnected';
  $('chip-controls').dataset.tone = tone;
  text('chip-controls-text', textNow);
  const last = load<Record<string, string>>(KEY.devices) ?? {};
  text('controls-name', c && c.state !== 'disconnected' ? c.name : last.controls ? `Last used: ${last.controls}` : '');
  text('controls-battery', live && c.battery !== null ? `${c.battery}%` : '--');
  text('controls-last', live && lastButton ? BUTTON_NAMES[lastButton as RideButton] : '--');
  show('controls-connect', (!c || c.state === 'disconnected') && !controlsBusy);
  show('controls-disconnect', !!c && c.state !== 'disconnected');
  button('controls-choose').disabled = !bluetooth();
  text('controls-error', controlsError);
  // The controls test.
  const held = live ? c.pressed : new Set<RideButton>();
  document.querySelectorAll<HTMLElement>('#pad-card [data-btn]').forEach(el => el.classList.toggle('on', held.has(el.dataset.btn as RideButton)));
  for (const side of ['left', 'right'] as const) {
    const v = live ? c[side] : 0;
    const bar = $(`paddle-${side}`);
    bar.style.top = v >= 0 ? `${50 - v / 2}%` : '50%';
    bar.style.height = `${Math.abs(v) / 2}%`;
    text(`paddle-${side}-text`, String(Math.round(v)));
  }
  // Light up what the held buttons do.
  const dts = [...document.querySelectorAll<HTMLElement>('#pad-mapping dt')];
  const act = (i: number, on: boolean) => dts[i]?.classList.toggle('on', on);
  const has = (...b: RideButton[]) => b.some(x => held.has(x));
  act(0, live && (Math.abs(c.left) > 10 || Math.abs(c.right) > 10));
  act(1, has('left', 'right', 'up', 'down'));
  act(2, has('dropLeft', 'dropRight'));
  act(3, has('shiftUpRight', 'shiftDownRight'));
  act(4, has('shiftUpLeft')); act(5, has('shiftDownLeft'));
  act(6, has('a')); act(7, has('b')); act(8, has('y')); act(9, has('z'));
}

// ---------------------------------------------------------------- Bluetooth status and check

function watchBluetooth(): void {
  const bt = bluetooth() as (Bt & EventTarget) | null;
  if (!bt) { btAvailable = false; return; }
  const read = () => { void bt.getAvailability?.().then(v => { btAvailable = v; update(); }).catch(() => {}); };
  if (bt.getAvailability) { read(); bt.addEventListener?.('availabilitychanged', read); }
  else btAvailable = true;
}

function renderBluetooth(): void {
  const el = $('bt-state');
  const has = !!bluetooth();
  el.dataset.tone = !has || btAvailable === false ? 'off' : btAvailable ? 'ok' : 'wait';
  text('bt-state-text', !has ? (webVersion() ? 'No Bluetooth in the web version' : 'No Bluetooth in this browser') : btAvailable === false ? 'Bluetooth is off' : btAvailable ? 'Bluetooth on' : 'Checking Bluetooth');
}

async function runCheck(): Promise<void> {
  if (checking) return;
  checking = true;
  checkReport = null;
  addLog('Bluetooth check started');
  render();
  try {
    checkReport = await checkBluetooth(r => { checkReport = r; renderCheck(); });
    const failed = Object.entries(checkReport.steps).find(([, v]) => v.state === 'fail');
    addLog(failed ? `Bluetooth check stopped at "${failed[0]}": ${failed[1].note}` : `Bluetooth check passed with ${checkReport.device}`);
  } catch (e) { addLog(`Bluetooth check: ${errorText(e)}`); }
  checking = false;
  update();
}

function renderCheck(): void {
  const r = checkReport;
  document.querySelectorAll<HTMLElement>('#check-steps li').forEach(li => {
    const st = r?.steps[li.dataset.step as CheckStep];
    li.dataset.state = st?.state ?? 'waiting';
    li.querySelector('span')!.textContent = st?.note ?? '';
  });
  $('check-services').innerHTML = (r?.services ?? []).map(sv => `<span>${sv.replace(/[<&]/g, '')}</span>`).join('');
  const failed = r && Object.values(r.steps).some(v => v.state === 'fail');
  const done = r && !checking;
  const v = $('check-verdict');
  v.dataset.tone = failed ? 'fail' : done ? 'ok' : '';
  v.textContent = checking ? 'Checking…' : failed ? 'Something needs fixing: see the red step' : done ? 'Bluetooth works on this computer' : '';
  button('check-run').disabled = checking || !bluetooth();
  button('check-run').textContent = r && !checking ? 'Run it again' : 'Run Bluetooth check';
}

const STATE_TEXT: Record<LinkState, string> = {
  disconnected: 'Not connected', connecting: 'Connecting', connected: 'Connected', reconnecting: 'Reconnecting',
};

function statusOf(device: Device | null, now: number): { text: string; tone: 'off' | 'wait' | 'ok' } {
  if (!device || device.state === 'disconnected') return { text: 'Not connected', tone: 'off' };
  if (device.state !== 'connected') return { text: STATE_TEXT[device.state], tone: 'wait' };
  if (device.live(now)) return { text: 'Connected', tone: 'ok' };
  if (device instanceof BleHeartRate && device.contact === false) return { text: 'No skin contact', tone: 'wait' };
  return { text: 'Waiting for data', tone: 'wait' };
}

function renderDevices(now: number): void {
  const last = load<Record<string, string>>(KEY.devices) ?? {};
  for (const kind of ['trainer', 'hr'] as DeviceKind[]) {
    const device = kind === 'trainer' ? trainer : heart;
    const status = statusOf(device, now);
    const chosen = !!device && device.state !== 'disconnected';
    text(`${kind}-status`, busy[kind] && !chosen ? 'Choose it in the list Chrome shows' : status.text);
    $(`${kind}-status`).dataset.tone = status.tone;
    $(`chip-${kind}`).dataset.tone = status.tone;
    text(`chip-${kind}-text`, status.text);
    text(`${kind}-name`, chosen && device ? device.name : last[kind] ? `Last used: ${last[kind]}` : '');
    show(`${kind}-connect`, !chosen && !busy[kind]);
    show(`${kind}-disconnect`, chosen);
    button(`${kind}-choose`).disabled = !bluetooth();
    text(`${kind}-error`, errors[kind]);
  }
}

// ---------------------------------------------------------------- resistance

const MODE_LABEL: Record<TargetMode, { unit: string; step: number }> = {
  grade: { unit: '%', step: 0.5 }, level: { unit: '', step: 0.5 }, power: { unit: 'W', step: 10 },
};

function limits(mode: TargetMode): [number, number] {
  if (mode === 'grade') return [-2, 10];
  if (mode === 'level') {
    const r = trainer?.levelRange ?? { min: 0, max: 10, step: 0.1 };
    return [Math.max(0, r.min), Math.min(25.5, r.max)];
  }
  const max = Math.round((profile?.ftp ?? 200) * 1.2 / 10) * 10;
  return [50, Math.max(60, Math.min(max, trainer?.powerRange?.max ?? max))];
}

function adjust(direction: 1 | -1): void {
  if (test || !trainer) return;
  const mode = resistance.mode;
  const [min, max] = limits(mode);
  const step = mode === 'level' ? Math.max(0.5, (max - min) / 20) : MODE_LABEL[mode].step;
  resistance.targets[mode] = clamp(Math.round((resistance.targets[mode] + direction * step) * 10) / 10, min, max);
  resistanceNote = '';
  render();
}

function setMode(mode: TargetMode): void {
  if (test) return;
  const [min, max] = limits(mode);
  resistance.targets[mode] = clamp(resistance.targets[mode], min, max);
  resistance.rates.level = (max - min) / 10 || 1;
  resistance.setMode(mode);
  resistanceNote = '';
  update();
}

function release(): void {
  resistance.reset();
  if (trainer?.state === 'connected') {
    addLog('Resistance released to light');
    void trainer.send(LIGHT).then(o => { if (!o.ok) addLog(`Release failed: ${o.message}`); });
  }
}

function startTest(): void {
  if (!trainer?.live(Date.now()) || session.state === 'paused' || session.state === 'countdown') return;
  testRestore = { mode: resistance.mode, targets: { ...resistance.targets } };
  test = new ResistanceTest();
  testResult = null;
  resistanceNote = '';
  resistance.setMode('grade');
  resistance.targets.grade = test.grade;
  resistance.retry();
  addLog('Resistance test started');
  update();
}

function finishTest(result: TestResult | null, reason = ''): void {
  if (!test || !testRestore) return;
  const simulated = !!trainer?.simulated;
  test = null;
  resistance.setMode(testRestore.mode);
  resistance.targets = testRestore.targets;
  resistance.retry();
  if (result) {
    testResult = { ...result, simulated };
    addLog(`Resistance test ${result.outcome}: ${result.message}`);
    if (result.outcome === 'passed' && !simulated) { passed.resistance = new Date().toISOString(); store(KEY.passed, passed); }
  } else {
    resistanceNote = `Resistance test stopped. ${reason}`;
    addLog(resistanceNote);
  }
}

function abortTest(reason: string): void { finishTest(null, reason); }

function driveResistance(now: number): void {
  if (!trainer?.live(now) || raceHolds) return;   // the race sets the resistance while it runs
  if (session.state === 'paused' || session.state === 'countdown') return;
  const command = resistance.tick(now);
  if (!command) return;
  addLog(`Resistance ${command.mode} ${command.value}`);
  const running = test;
  void trainer.send(command).then(outcome => {
    running?.commandResult(outcome.ok, outcome.message);
    if (outcome.ok) return;
    addLog(`Resistance change failed: ${outcome.message}`);
    resistanceNote = `The trainer didn't take that change: ${outcome.message}.`;
    if (!/not supported|invalid/.test(outcome.message)) resistance.retry();
  });
}

// ---------------------------------------------------------------- race link

/** True while a race is setting the trainer's resistance. */
let raceHolds = false;

/** What the race needs from the paired devices: live readings, and the trainer's resistance. */
interface VeloDevices {
  trainer(): { name: string; simulated: boolean; live: boolean; power: number | null; cadence: number | null; speed: number | null } | null;
  heartRate(): { name: string; simulated: boolean; bpm: number | null } | null;
  /** Holds the trainer at this many watts (ERG), set by the race from your cadence and gear. */
  target(watts: number): void;
  /** Flat simulation with the given wind and rolling resistance, set by the race. */
  resist(cw: number, crr: number): void;
  /** Light resistance, and hand the trainer back to the Devices and Test ride tabs. */
  release(): void;
  controls(): { name: string; held: string[]; left: number; right: number; swap: boolean } | null;
  takePresses(): string[];
}

const veloDevices: VeloDevices = {
  controls() {
    if (!controls || controls.state !== 'connected') return null;
    return { name: controls.name, held: [...controls.pressed], left: controls.left, right: controls.right, swap: paddleSwap };
  },
  takePresses() { const p = controlPresses; controlPresses = []; return p; },
  trainer() {
    const now = Date.now();
    const sensor = sensors.length ? sensorReading(now) : null;
    if (!trainer || trainer.state === 'disconnected') {
      // No smart trainer, but a speed sensor: it stands in, with the power its wheel speed means.
      if (!sensor || !sensors.some(s => s.sends.speed && s.state !== 'disconnected')) return null;
      return { name: 'Speed sensor (estimated power)', simulated: false, live: sensor.live && sensor.speed !== null, power: sensor.power, cadence: sensor.cadence, speed: sensor.speed };
    }
    const r = trainer.reading;
    // A trainer without cadence gets it from a cadence sensor.
    return { name: trainer.name, simulated: trainer.simulated, live: trainer.live(now), power: r.power ?? null, cadence: r.cadence ?? sensor?.cadence ?? null, speed: r.speed ?? null };
  },
  heartRate() {
    if (!heart || heart.state === 'disconnected') return null;
    return { name: heart.name, simulated: heart.simulated, bpm: heart.live(Date.now()) ? heart.reading.heartRate ?? null : null };
  },
  resist(cw: number, crr: number) {
    if (!trainer || trainer.state !== 'connected' || session.active) return;
    if (!raceHolds) addLog(`Race took the trainer: simulation, wind ${cw.toFixed(2)} kg/m`);
    raceHolds = true;
    void trainer.send({ mode: 'grade', value: 0, cw, crr }).then(o => { if (!o.ok) addLog(`Race resistance failed: ${o.message}`); });
  },
  target(watts: number) {
    if (!trainer || trainer.state !== 'connected' || session.active) return;
    if (!raceHolds) addLog(`Race took the trainer: holding ${Math.round(watts)} W, following your cadence`);
    raceHolds = true;
    void trainer.send({ mode: 'power', value: watts }).then(o => { if (!o.ok) addLog(`Race resistance failed: ${o.message}`); });
  },
  release() {
    if (!raceHolds) return;
    raceHolds = false;
    addLog('Race released the trainer');
    release();
  },
};
(window as unknown as { veloDevices: VeloDevices }).veloDevices = veloDevices;

// ---------------------------------------------------------------- ride

let wakeLock: { release(): Promise<void> } | null = null;
async function keepAwake(on: boolean): Promise<void> {
  try {
    const api = (navigator as unknown as { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    await wakeLock?.release();
    wakeLock = on && api ? await api.request('screen') : null;
  } catch (e) {
    addLog(`Couldn't keep the screen awake. ${errorText(e)}`);
  }
}

function startRide(): void {
  if (!session.start(Date.now())) return;
  samples = [];
  hiddenCount = 0;
  rideSimulated = !!(trainer?.simulated || heart?.simulated);
  unsavedRide = true;
  addLog('Ride started');
  void keepAwake(true);
  update();
}

function togglePause(): void {
  if (session.state === 'running' || session.state === 'countdown') {
    session.pause(Date.now());
    addLog('Ride paused');
  } else if (session.resume()) {
    addLog('Ride resumed');
  }
  update();
}

function endRide(): void {
  if (!session.active) return;
  session.end(Date.now());
  abortTest('The ride ended.');
  resistance.setMode('grade');
  resistance.targets.grade = 0;
  addLog(`Ride ended after ${formatTime(session.elapsedMs)}`);
  void keepAwake(false);
  update();
}

function rideQualifies(): boolean { return session.elapsedMs >= RIDE_TARGET_MS && session.unrecovered === 0; }

const DEVICE_WORD: Record<DeviceKind, string> = { trainer: 'trainer', hr: 'heart rate', sensor: 'sensor' };

function rideHeadline(): string {
  const lost = session.lostDevices.map(d => DEVICE_WORD[d]).join(' and ');
  switch (session.state) {
    case 'running': return 'Riding';
    case 'countdown': return `Resuming in ${Math.max(1, Math.ceil(session.countdownMs / 1000))}`;
    case 'paused':
      if (lost) return `Paused: ${lost} signal lost`;
      return 'Paused';
    case 'finished': return 'Ride finished';
    default: return lost ? `Connect your ${lost} to start` : 'Ready to ride';
  }
}

function renderStrip(): void {
  const length = Math.max(RIDE_TARGET_MS, session.elapsedMs);
  const percent = (ms: number) => `${(ms / length) * 100}%`;
  $('strip-ahead').style.left = percent(session.elapsedMs);
  const marks = $('strip-marks');
  if (marks.childElementCount !== session.dropouts.length) {
    marks.replaceChildren(...session.dropouts.map(() => document.createElement('i')));
  }
  session.dropouts.forEach((d, i) => {
    const mark = marks.children[i] as HTMLElement;
    mark.style.left = percent(d.atRideMs);
    mark.title = `${DEVICE_WORD[d.device]} dropout at ${formatTime(d.atRideMs)}`;
  });
  text('strip-end', formatTime(length));
  const n = session.dropouts.length;
  text('dropout-summary', n === 0 ? (session.state === 'idle' ? '' : 'No dropouts')
    : `${n} ${n === 1 ? 'dropout' : 'dropouts'}, ${session.unrecovered === 0 ? 'all recovered' : `${session.unrecovered} not recovered`}`);
}

function setCheck(id: string, done: boolean, detail: string): void {
  $(id).dataset.done = String(done);
  text(`${id}-detail`, detail);
}

function renderChecks(): void {
  setCheck('check-profile', profileReloaded && !!profile,
    profileReloaded ? 'Your saved profile loaded when the page opened.'
      : profile ? 'Saved. Reload the page to confirm it comes back.' : 'Save your profile on the Rider tab.');

  const ride = passed.ride ? 'Passed with your own devices.'
    : rideQualifies() && rideSimulated ? 'Reached with the simulator, which doesn\'t count.'
    : session.state === 'idle' ? 'Ride for 20 minutes with your trainer and strap.'
    : `${formatTime(Math.min(session.elapsedMs, RIDE_TARGET_MS))} of 20:00${rideSimulated ? ', simulated' : ''}.`;
  setCheck('check-ride', !!passed.ride, ride);

  setCheck('check-resistance', !!passed.resistance,
    passed.resistance ? 'Passed with your trainer.'
      : testResult?.outcome === 'passed' ? 'Passed with the simulator, which doesn\'t count.'
      : 'Run the resistance test with your trainer.');
}

function renderRide(now: number): void {
  const reading = trainer?.reading ?? {};
  const fresh = !!trainer?.live(now);
  text('power', fresh && reading.power !== undefined ? String(reading.power) : '--');
  text('cadence', fresh && reading.cadence !== undefined ? String(Math.round(reading.cadence)) : '--');
  const bpm = heart?.live(now) ? heart.reading.heartRate : undefined;
  text('heart', bpm !== undefined ? String(bpm) : '--');
  text('trainer-power', fresh && reading.power !== undefined ? String(reading.power) : '--');
  text('trainer-cadence', fresh && reading.cadence !== undefined ? String(Math.round(reading.cadence)) : '--');
  text('trainer-speed', fresh && reading.speed !== undefined ? reading.speed.toFixed(1) : '--');
  text('hr-bpm', bpm !== undefined ? String(bpm) : '--');
  for (const kind of ['trainer', 'hr'] as DeviceKind[]) {
    text(`${kind}-live`, kind === 'trainer'
      ? (fresh ? `${reading.power ?? '--'} W, ${reading.cadence === undefined ? '--' : Math.round(reading.cadence)} rpm` : '')
      : (bpm !== undefined ? `${bpm} bpm` : ''));
  }
  text('time', formatTime(session.elapsedMs));
  text('headline', rideHeadline());
  $('headline').dataset.state = session.state;

  let help = '';
  if (session.state === 'paused' && session.pauseReason === 'signal') help = 'Reconnecting. The ride resumes by itself after a countdown.';
  else if (session.state === 'paused' && session.lostDevices.length) help = 'Resume is available once the signal is back.';
  else if (session.state === 'paused') help = 'Resistance is light while paused.';
  else if (session.active && session.elapsedMs >= RIDE_TARGET_MS) help = '20 minutes done. End the ride when you\'re ready.';
  text('headline-help', help);

  show('start', !session.active);
  button('start').disabled = session.lostDevices.length > 0 || !trainer || !heart;
  text('start', session.state === 'finished' ? 'Start new ride' : 'Start ride');
  show('pause', session.active);
  text('pause', session.state === 'paused' ? 'Resume' : 'Pause');
  button('pause').disabled = session.state === 'paused' && session.lostDevices.length > 0;
  show('end', session.active);

  const mode = resistance.mode;
  const [min, max] = limits(mode);
  const target = resistance.targets[mode];
  text('target', mode === 'power' ? String(target) : target.toFixed(1));
  text('target-unit', MODE_LABEL[mode].unit);
  button('less').disabled = !trainer || !!test || target <= min;
  button('more').disabled = !trainer || !!test || target >= max;
  for (const m of ['grade', 'level', 'power'] as TargetMode[]) {
    button(`mode-${m}`).setAttribute('aria-pressed', String(m === mode));
    button(`mode-${m}`).disabled = !!test || trainer?.features?.[m] === false;
  }

  const paused = session.state === 'paused' || session.state === 'countdown';
  show('test-start', !test);
  show('test-stop', !!test);
  button('test-start').disabled = !fresh || paused;
  show('test-progress', !!test);
  if (test) $<HTMLProgressElement>('test-progress').value = test.progress;
  text('test-text', test
    ? `Step ${test.step + 1} of 5, gradient ${test.grade}%. Pedal steadily at about 70 rpm and stay in one gear.`
    : testResult ? testResult.message
    : 'Takes under 2 minutes, from light to harder and back. Pedal at about 70 rpm in one gear.');
  $('test-text').dataset.outcome = !test && testResult ? testResult.outcome : '';
  text('resistance-note', resistanceNote);

  show('simulator', !!(trainer?.simulated || heart?.simulated));
  show('sim-trainer', !!trainer?.simulated);
  show('drop-trainer', !!trainer?.simulated);
  show('drop-hr', !!heart?.simulated);
  renderStrip();
  renderChecks();
}

let logShown = -1;
function renderLog(): void {
  if (logShown === log.length) return;
  logShown = log.length;
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const kind = (m: string) => /fail|error|lost|refused|can't|couldn|timed out|locked|stopped at/i.test(m) ? 'bad'
    : /reconnecting|connecting|started|cancel/i.test(m) ? 'warn' : /connected|passed|answered|reconnected|saved|opened/i.test(m) ? 'ok' : 'info';
  const items = log.filter(l => !l.message.startsWith('Resistance ')).slice(-80).reverse()
    .map(l => `<li data-kind="${kind(l.message)}"><time>${new Date(l.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time><i></i><span>${esc(l.message)}</span></li>`).join('');
  $('log').innerHTML = items || '<li class="empty">Nothing yet.</li>';
}

// ---------------------------------------------------------------- report

function buildReport(): object {
  const describe = (d: Device | null) => d && {
    kind: d.kind, name: d.name, simulated: d.simulated, state: d.state, lastReading: d.reading, rawSamples: d.rawSamples,
    ...(d instanceof Trainer ? { features: d.features, levelRange: d.levelRange, powerRange: d.powerRange } : {}),
  };
  return {
    app: 'Velodrome milestone 1', version: APP_VERSION, createdAt: new Date().toISOString(),
    browser: navigator.userAgent, bluetoothAvailable: !!bluetooth(),
    profile, profileReloaded, passed,
    devices: { trainer: describe(trainer), heartRate: describe(heart),
      controls: controls && { name: controls.name, state: controls.state, handshake: controls.handshake, battery: controls.battery, rawSamples: controls.rawSamples },
      sensors: sensors.map(s => ({ name: s.name, state: s.state, sends: s.sends, reading: s.reading, settings: sensorSettings(), rawSamples: s.rawSamples })) },
    bluetoothCheck: checkReport,
    ride: {
      state: session.state, elapsed: formatTime(session.elapsedMs), elapsedMs: Math.round(session.elapsedMs),
      usedSimulator: rideSimulated, timesPageHidden: hiddenCount, dropouts: session.dropouts,
    },
    resistanceTest: testResult,
    log, samples,
  };
}

function downloadReport(): void {
  if (webVersion()) { addLog('The web version can\'t save files: open the velodrome.html file in Chrome to save a report'); return; }
  const url = URL.createObjectURL(new Blob([JSON.stringify(buildReport(), null, 1)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `velodrome-report-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  if (!session.active) unsavedRide = false;
}

// ---------------------------------------------------------------- loop

let updating = false;
let lastUpdate = 0;

/** Runs on a timer and whenever a device reports, because timers slow down in hidden tabs. */
function update(): void {
  if (updating) return;
  updating = true;
  const now = Date.now();
  const dt = clamp(now - lastUpdate, 0, 5000);
  lastUpdate = now;

  session.signal('trainer', !!trainer?.live(now), now);
  session.signal('hr', !!heart?.live(now), now);
  session.tick(now);
  if (session.active && (trainer?.simulated || heart?.simulated)) rideSimulated = true;

  // A link that stays up but silent is dropped so that it reconnects.
  for (const d of [trainer, heart]) {
    if (!(d instanceof BleTrainer || (d instanceof BleHeartRate && d.contact !== false))) continue;
    if (d.state === 'connected' && now - Math.max(d.lastDataAt, d.connectedAt) > 15000) {
      addLog(`${d.name}: no data for 15 seconds, restarting the connection`);
      d.restart();
    }
  }

  const live = !!trainer?.live(now);
  if (live && !trainerWasLive) resistance.reset();
  trainerWasLive = live;

  if (session.state !== lastSessionState) {
    const was = lastSessionState;
    lastSessionState = session.state;
    addLog(`Ride state: ${was} to ${session.state}`);
    if (session.state === 'paused') { abortTest('The ride paused.'); release(); }
    if (session.state === 'finished') release();
  }

  if (test) {
    if (!live) abortTest('The trainer signal was lost.');
    else {
      test.tick(dt, trainer?.reading ?? {});
      if (test.done) finishTest(test.result());
      else resistance.targets.grade = test.grade;
    }
  }
  driveResistance(now);

  if (session.state === 'running') {
    const second = Math.floor(session.elapsedMs / 1000);
    if (second > (samples.at(-1)?.second ?? 0)) {
      samples.push({
        second, power: trainer?.reading.power ?? null, cadence: trainer?.reading.cadence ?? null,
        heartRate: heart?.reading.heartRate ?? null,
      });
    }
  }
  if (!passed.ride && session.active && rideQualifies() && !rideSimulated) {
    passed.ride = new Date().toISOString();
    store(KEY.passed, passed);
    addLog('20-minute ride passed');
  }
  render(now);
  updating = false;
}

function render(now = Date.now()): void {
  renderDevices(now);
  renderControls(now);
  renderSensors(now);
  renderBluetooth();
  renderCheck();
  renderRide(now);
  renderLog();
}

// ---------------------------------------------------------------- start-up

function init(): void {
  for (const t of ['race', 'rider', 'devices', 'ride'] as Tab[]) button(`tab-${t}`).onclick = () => openTab(t);
  $('profile-form').addEventListener('submit', saveProfile);
  for (const kind of ['trainer', 'hr'] as DeviceKind[]) {
    button(`${kind}-choose`).onclick = () => void chooseDevice(kind);
    button(`${kind}-simulate`).onclick = () => useSimulator(kind);
    button(`${kind}-disconnect`).onclick = () => disconnectDevice(kind);
  }
  for (const m of ['grade', 'level', 'power'] as TargetMode[]) button(`mode-${m}`).onclick = () => setMode(m);
  button('less').onclick = () => adjust(-1);
  button('more').onclick = () => adjust(1);
  button('start').onclick = startRide;
  button('pause').onclick = togglePause;
  button('end').onclick = endRide;
  button('test-start').onclick = startTest;
  button('test-stop').onclick = () => { abortTest('You stopped it.'); update(); };
  button('report').onclick = downloadReport;
  button('report-devices').onclick = downloadReport;
  button('controls-choose').onclick = () => void chooseControls();
  button('sensor-choose').onclick = () => void chooseSensor();
  button('sensor-disconnect').onclick = disconnectSensors;
  {
    const set = sensorSettings();
    const wheel = $<HTMLInputElement>('sensor-wheel'), scale = $<HTMLInputElement>('sensor-scale');
    wheel.value = String(set.wheel); scale.value = String(set.scale);
    const save = () => {
      const next = { wheel: Math.round(Number(wheel.value)), scale: Math.round(Number(scale.value)) };
      store(SENSOR_KEY, next);
      const s = sensorSettings();
      for (const x of sensors) x.calc.circumference = s.wheel / 1000;
      update();
    };
    wheel.onchange = save; scale.onchange = save;
  }
  button('controls-disconnect').onclick = disconnectControls;
  button('check-run').onclick = () => void runCheck();
  const swap = $<HTMLInputElement>('paddle-swap');
  swap.checked = paddleSwap;
  swap.onchange = () => { paddleSwap = swap.checked; store(PADDLE_KEY, { swap: paddleSwap }); };
  watchBluetooth();

  const slider = $<HTMLInputElement>('sim-cadence');
  slider.oninput = () => {
    text('sim-cadence-value', `${slider.value} rpm`);
    if (trainer instanceof SimulatedTrainer) trainer.cadence = Number(slider.value);
  };
  button('drop-trainer').onclick = () => { if (trainer instanceof SimulatedTrainer) trainer.dropSignal(); update(); };
  button('drop-hr').onclick = () => { if (heart instanceof SimulatedHeartRate) heart.dropSignal(); update(); };

  document.addEventListener('keydown', e => {
    if ($('screen-ride').hidden || e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'p' && session.active) togglePause();
    else if (e.key === 'ArrowUp') { e.preventDefault(); adjust(1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); adjust(-1); }
  });
  document.addEventListener('visibilitychange', () => {
    addLog(`Page ${document.visibilityState}`);
    if (document.visibilityState === 'hidden') { if (session.active) hiddenCount++; }
    else if (session.active) void keepAwake(true);
  });
  window.addEventListener('beforeunload', e => { if (session.active || unsavedRide) e.preventDefault(); });
  window.addEventListener('pagehide', () => { if (trainer?.state === 'connected') void trainer.send(LIGHT); });
  window.addEventListener('error', e => addLog(`Error: ${e.message}`));
  window.addEventListener('unhandledrejection', e => addLog(`Error: ${errorText(e.reason)}`));

  show('no-bluetooth', !bluetooth());
  if (!bluetooth() && webVersion()) text('no-bluetooth', 'This is the web version, which can\'t use Bluetooth: ride with the keyboard (or let the computer ride for you), or try the simulators here. To ride with a smart trainer, Zwift Ride or heart-rate strap, open the velodrome.html file itself in Google Chrome.');
  fillForm();
  renderProfile();
  openTab(profile ? 'race' : 'rider');
  addLog(`Velodrome ${APP_VERSION} opened`);
  setupOnline();
  lastUpdate = Date.now();
  setInterval(update, 250);
  update();
}

init();
