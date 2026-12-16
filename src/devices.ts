// Trainer and heart rate connections: real Bluetooth devices and simulated stand-ins.

// The parts of Web Bluetooth used here (TypeScript's DOM types don't include them).
interface BtCharacteristic extends EventTarget {
  value?: DataView;
  uuid?: string;
  startNotifications(): Promise<unknown>;
  readValue(): Promise<DataView>;
  writeValueWithResponse(data: Uint8Array<ArrayBuffer>): Promise<void>;
}
type BtUuid = number | string;
interface BtService { uuid?: string; getCharacteristic(uuid: BtUuid): Promise<BtCharacteristic> }
interface BtServer { connected: boolean; connect(): Promise<BtServer>; disconnect(): void; getPrimaryService(uuid: BtUuid): Promise<BtService>; getPrimaryServices?(): Promise<BtService[]> }
interface BtDevice extends EventTarget { id: string; name?: string; gatt?: BtServer }
interface Bt { requestDevice(options: object): Promise<BtDevice>; getAvailability?(): Promise<boolean> }

const UUID = {
  ftms: 0x1826, ftmsFeature: 0x2acc, bikeData: 0x2ad2, levelRange: 0x2ad6, powerRange: 0x2ad8, controlPoint: 0x2ad9,
  cyclingPower: 0x1818, powerMeasurement: 0x2a63,
  heartRate: 0x180d, heartRateMeasurement: 0x2a37,
  csc: 0x1816, cscMeasurement: 0x2a5b,
};

type LinkState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
interface CommandOutcome { ok: boolean; message: string }

const STALE_MS = 5000;
const SETUP_TIMEOUT_MS = 12000;
const REPLY_TIMEOUT_MS = 3000;
const RETRY_DELAYS_MS = [500, 1000, 2000, 4000, 8000];

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
    promise.then(
      v => { clearTimeout(timer); resolve(v); },
      e => { clearTimeout(timer); reject(e); });
  });
}

const errorText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

abstract class Device {
  state: LinkState = 'disconnected';
  name = '';
  reading: Reading = {};
  lastDataAt = 0;
  connectedAt = 0;
  readonly simulated: boolean = false;
  /** First few raw packets, kept for the test report. */
  rawSamples: string[] = [];
  onChange: () => void = () => {};
  onLog: (message: string) => void = () => {};

  constructor(readonly kind: DeviceKind) {}

  /** Connected and sending usable data. */
  live(now: number): boolean { return this.state === 'connected' && now - this.lastDataAt < STALE_MS; }

  protected setState(state: LinkState): void {
    if (state === this.state) return;
    this.state = state;
    if (state === 'connected') this.connectedAt = Date.now();
    else this.reading = {};
    this.onLog(`${this.name || this.kind}: ${state}`);
    this.onChange();
  }

  protected receive(reading: Reading): void {
    Object.assign(this.reading, reading);
    this.lastDataAt = Date.now();
    this.onChange();
  }

  protected keepRaw(source: string, view: DataView): void {
    if (this.rawSamples.filter(s => s.startsWith(source)).length < 8) this.rawSamples.push(`${source} ${hex(view)}`);
  }

  abstract disconnect(): void;
}

abstract class Trainer extends Device {
  features: { level: boolean; power: boolean; grade: boolean } | null = null;
  levelRange: Span = { min: 0, max: 10, step: 0.1 };
  powerRange: Span | null = null;
  constructor() { super('trainer'); }
  abstract send(command: TrainerCommand): Promise<CommandOutcome>;
}

/** Shared Bluetooth connection handling, including automatic reconnection. */
/**
 * Connects, giving up after `ms`. A connection that is given up on (timed out, failed during setup,
 * or replaced by a new attempt) is always hung up, even if it only completes later: a device left
 * connected stops advertising, and then Chrome's list shows nothing the next time you look.
 */
async function connectSafely(gatt: BtServer, ms: number, what: string, abandoned: () => boolean = () => false): Promise<BtServer> {
  const pending = gatt.connect();
  try {
    const server = await withTimeout(pending, ms, what);
    if (abandoned()) throw new Error('Cancelled');
    return server;
  } catch (e) {
    try { gatt.disconnect(); } catch { /* already gone */ }
    pending.then(() => { try { gatt.disconnect(); } catch { /* gone */ } }).catch(() => {});
    throw e;
  }
}

class BleLink {
  device: BtDevice | null = null;
  /** Bumped whenever the user connects or disconnects, which cancels older attempts. */
  private generation = 0;
  private reconnecting = false;
  private opening = false;

  constructor(
    private readonly setState: (s: LinkState) => void,
    private readonly log: (m: string) => void,
    private readonly setup: (server: BtServer) => Promise<void>,
  ) {}

  private readonly onDisconnected = () => {
    // Ignore drops that are already being handled, and late events from an earlier attempt.
    if (!this.device || this.opening || this.reconnecting || this.device.gatt?.connected) return;
    this.log('Signal lost, reconnecting');
    void this.reconnect(this.generation);
  };

  async open(device: BtDevice): Promise<void> {
    this.close();
    const generation = this.generation;
    this.device = device;
    device.addEventListener('gattserverdisconnected', this.onDisconnected);
    this.opening = true;
    this.setState('connecting');
    try {
      await this.attempt(generation);
    } catch (e) {
      if (generation === this.generation) this.close();
      throw e;
    } finally {
      if (generation === this.generation) this.opening = false;
    }
  }

  private async attempt(generation: number): Promise<void> {
    const gatt = this.device?.gatt;
    if (!gatt) throw new Error('This device has no Bluetooth data connection');
    try {
      const t0 = Date.now();
      const server = await connectSafely(gatt, SETUP_TIMEOUT_MS, 'Connecting', () => generation !== this.generation);
      await withTimeout(this.setup(server), Math.max(3000, SETUP_TIMEOUT_MS - (Date.now() - t0)), 'Setting up');
      if (generation !== this.generation) throw new Error('Cancelled');
      if (!gatt.connected) throw new Error('Connection dropped during setup');
    } catch (e) {
      // Hang up whatever happened: a half-open connection hides the device from the next search.
      try { gatt.disconnect(); } catch { /* already gone */ }
      throw e;
    }
    this.setState('connected');
  }

  private async reconnect(generation: number): Promise<void> {
    this.reconnecting = true;
    this.setState('reconnecting');
    for (let i = 0; generation === this.generation; i++) {
      await sleep(RETRY_DELAYS_MS[Math.min(i, RETRY_DELAYS_MS.length - 1)]);
      if (generation !== this.generation) break;
      try {
        await this.attempt(generation);
        // A drop between setup finishing and this line is caught here and retried.
        if (this.device?.gatt?.connected) { this.log(`Reconnected on attempt ${i + 1}`); break; }
        this.setState('reconnecting');
      } catch (e) {
        this.log(`Reconnect attempt ${i + 1} failed. ${errorText(e)}`);
      }
    }
    if (generation === this.generation) this.reconnecting = false;
  }

  /** Drop the connection and open it again, for a link that is up but silent. */
  restart(): void {
    if (this.device?.gatt?.connected && !this.reconnecting) this.device.gatt.disconnect();
  }

  close(): void {
    this.generation++;
    this.reconnecting = false;
    this.opening = false;
    const device = this.device;
    this.device = null;
    if (device) {
      device.removeEventListener('gattserverdisconnected', this.onDisconnected);
      if (device.gatt?.connected) device.gatt.disconnect();
    }
    this.setState('disconnected');
  }
}

/** Running as the shared web version, inside another page's frame (Claude's page viewer): no
 *  Bluetooth there, and no downloads. Opened as a file in Chrome, everything works. */
function webVersion(): boolean {
  try { return window.self !== window.top; } catch { return true; }
}

/** Bluetooth, if this page may use it (a frame without permission for it has none). */
function bluetooth(): Bt | null {
  const bt = (navigator as unknown as { bluetooth?: Bt }).bluetooth ?? null;
  if (!bt) return null;
  if (!webVersion()) return bt;   // a page of its own: Chrome asks when a device is chosen
  try {
    const d = document as unknown as { permissionsPolicy?: { allowsFeature(f: string): boolean }; featurePolicy?: { allowsFeature(f: string): boolean } };
    const policy = d.permissionsPolicy ?? d.featurePolicy;
    if (policy && !policy.allowsFeature('bluetooth')) return null;
  } catch { /* can't tell: assume allowed */ }
  return bt;
}

class BleTrainer extends Trainer {
  private readonly link = new BleLink(s => this.setState(s), m => this.onLog(`Trainer: ${m}`), s => this.setup(s));
  private control: BtCharacteristic | null = null;
  private waiting: { opcode: number; resolve: (result: number) => void } | null = null;
  private queued: { command: TrainerCommand; resolvers: ((o: CommandOutcome) => void)[] } | null = null;
  private sending = false;
  private ready = false;
  private readonly crank = new CrankCadence();
  private ftmsCadenceAt = 0;

  /** Opens the browser's device picker. Must be called from a click. */
  async choose(): Promise<void> {
    const bt = bluetooth();
    if (!bt) throw new Error('Bluetooth is not available in this browser');
    const device = await bt.requestDevice({
      // Some trainers (Wahoo among them) only advertise their power service until connected.
      filters: [{ services: [UUID.ftms] }, { services: [UUID.cyclingPower] }, { namePrefix: 'KICKR' }, { namePrefix: 'Wahoo' }],
      optionalServices: [UUID.ftms, UUID.cyclingPower],
    });
    this.name = device.name || 'Trainer';
    this.rawSamples = [];
    await this.link.open(device);
  }

  private readonly onBikeData = (event: Event) => {
    const view = (event.target as BtCharacteristic).value;
    if (!view) return;
    this.keepRaw('bike', view);
    const reading = parseIndoorBikeData(view);
    delete reading.heartRate;  // the strap is the heart rate source
    if (reading.cadence !== undefined) this.ftmsCadenceAt = Date.now();
    this.receive(reading);
  };

  private readonly onPowerData = (event: Event) => {
    const view = (event.target as BtCharacteristic).value;
    if (!view) return;
    this.keepRaw('power', view);
    const data = parseCyclingPower(view);
    const now = Date.now();
    if (data.crankRevs === undefined || data.crankTime === undefined) return;
    this.crank.update(data.crankRevs, data.crankTime, now);
    const rpm = this.crank.value(now);
    if (rpm !== null && now - this.ftmsCadenceAt > 3000) { this.reading.cadence = Math.round(rpm); this.onChange(); }
  };

  private readonly onControlReply = (event: Event) => {
    const view = (event.target as BtCharacteristic).value;
    if (!view) return;
    this.keepRaw('reply', view);
    const reply = parseControlResponse(view);
    if (reply && this.waiting?.opcode === reply.opcode) this.waiting.resolve(reply.result);
  };

  private async setup(server: BtServer): Promise<void> {
    this.ready = false;
    this.control = null;
    this.crank.reset();
    const ftms = await server.getPrimaryService(UUID.ftms);

    const data = await ftms.getCharacteristic(UUID.bikeData);
    data.addEventListener('characteristicvaluechanged', this.onBikeData);
    await data.startNotifications();

    const control = await ftms.getCharacteristic(UUID.controlPoint);
    control.addEventListener('characteristicvaluechanged', this.onControlReply);
    await control.startNotifications();
    this.control = control;

    // The rest is useful but optional.
    const optional = async (what: string, run: () => Promise<void>) => {
      try { await run(); } catch (e) { this.onLog(`Trainer: ${what} not available. ${errorText(e)}`); }
    };
    await optional('feature list', async () => {
      this.features = parseTargetFeatures(await (await ftms.getCharacteristic(UUID.ftmsFeature)).readValue());
      if (this.features) this.onLog(`Trainer accepts: gradient ${this.features.grade}, level ${this.features.level}, power ${this.features.power}`);
    });
    await optional('resistance range', async () => {
      const range = parseRange(await (await ftms.getCharacteristic(UUID.levelRange)).readValue(), 0.1);
      if (range) this.levelRange = range;
    });
    await optional('power range', async () => {
      this.powerRange = parseRange(await (await ftms.getCharacteristic(UUID.powerRange)).readValue(), 1);
    });
    await optional('cycling power data', async () => {
      const service = await server.getPrimaryService(UUID.cyclingPower);
      const c = await service.getCharacteristic(UUID.powerMeasurement);
      c.addEventListener('characteristicvaluechanged', this.onPowerData);
      await c.startNotifications();
    });

    await this.takeControl();
    const light = await this.exchange(encodeCommand(LIGHT));
    this.onLog(`Trainer: set to light resistance, ${resultText(light)}`);
    this.ready = true;
  }

  private async takeControl(): Promise<void> {
    const result = await this.exchange(new Uint8Array([CONTROL.requestControl]));
    if (result !== 1) throw new Error(`The trainer refused control (${resultText(result)}). Another app may be using it`);
    // Some trainers reject Start when already started, so its result is only logged.
    const started = await this.exchange(new Uint8Array([CONTROL.start]));
    if (started !== 1) this.onLog(`Trainer: start command ${resultText(started)}`);
  }

  /** Writes one control point command and waits for the trainer's reply. */
  private async exchange(bytes: Uint8Array<ArrayBuffer>): Promise<number> {
    const control = this.control;
    if (!control) throw new Error('Trainer is not connected');
    let timer = 0;
    let mine: BleTrainer['waiting'] = null;
    const reply = new Promise<number>((resolve, reject) => {
      mine = this.waiting = { opcode: bytes[0], resolve };
      timer = window.setTimeout(() => reject(new Error('No reply from the trainer')), REPLY_TIMEOUT_MS);
    });
    reply.catch(() => {});  // handled below, even if the write fails first
    try {
      await withTimeout(control.writeValueWithResponse(bytes), REPLY_TIMEOUT_MS, 'Writing to the trainer');
      return await reply;
    } finally {
      clearTimeout(timer);
      if (this.waiting === mine) this.waiting = null;
    }
  }

  /** Sends a target. While a command is in flight, only the newest waiting target is kept. */
  send(command: TrainerCommand): Promise<CommandOutcome> {
    if (!this.ready || this.state !== 'connected') return Promise.resolve({ ok: false, message: 'Trainer is not connected' });
    return new Promise(resolve => {
      if (this.queued) { this.queued.command = command; this.queued.resolvers.push(resolve); }
      else this.queued = { command, resolvers: [resolve] };
      void this.drain();
    });
  }

  private async drain(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    while (this.queued) {
      const { command, resolvers } = this.queued;
      this.queued = null;
      let outcome: CommandOutcome;
      try {
        if (!this.ready) throw new Error('Trainer is not connected');
        let result = await this.exchange(encodeCommand(command));
        if (result === 5) {
          await this.takeControl();
          result = await this.exchange(encodeCommand(command));
        }
        outcome = { ok: result === 1, message: resultText(result) };
      } catch (e) {
        outcome = { ok: false, message: errorText(e) };
      }
      resolvers.forEach(r => r(outcome));
    }
    this.sending = false;
  }

  restart(): void { this.link.restart(); }

  disconnect(): void {
    const finish = () => { this.ready = false; this.control = null; this.link.close(); };
    // Leave the trainer light before letting go of it.
    if (this.ready && this.state === 'connected') void withTimeout(this.send(LIGHT), 2000, 'Release').catch(() => {}).then(finish);
    else finish();
  }

  protected override setState(state: LinkState): void {
    if (state !== 'connected') {
      this.ready = false;
      if (state !== this.state) this.waiting?.resolve(4);  // don't wait on a link that has gone
    }
    super.setState(state);
  }
}

class BleHeartRate extends Device {
  private readonly link = new BleLink(s => this.setState(s), m => this.onLog(`Heart rate: ${m}`), s => this.setup(s));
  contact: boolean | null = null;

  constructor() { super('hr'); }

  async choose(): Promise<void> {
    const bt = bluetooth();
    if (!bt) throw new Error('Bluetooth is not available in this browser');
    // Some straps (Garmin's among them) don't put the heart rate service in their first advert,
    // so they are matched by name too.
    const names = ['HRM', 'Garmin', 'Polar', 'TICKR', 'Wahoo HR', 'COROS', 'Suunto', 'Decathlon', 'Kalenji', 'H10', 'H9', 'Forerunner', 'fenix', 'Edge'];
    const device = await bt.requestDevice({
      filters: [{ services: [UUID.heartRate] }, ...names.map(namePrefix => ({ namePrefix }))],
      optionalServices: [UUID.heartRate, 0x180f],
    });
    this.name = device.name || 'Heart rate strap';
    this.rawSamples = [];
    await this.link.open(device);
  }

  private readonly onData = (event: Event) => {
    const view = (event.target as BtCharacteristic).value;
    if (!view) return;
    this.keepRaw('hr', view);
    const { bpm, contact } = parseHeartRate(view);
    this.contact = contact;
    if (bpm !== null) this.receive({ heartRate: bpm });
    else this.onChange();
  };

  private async setup(server: BtServer): Promise<void> {
    const service = await server.getPrimaryService(UUID.heartRate);
    const c = await service.getCharacteristic(UUID.heartRateMeasurement);
    c.addEventListener('characteristicvaluechanged', this.onData);
    await c.startNotifications();
  }

  restart(): void { this.link.restart(); }
  disconnect(): void { this.link.close(); }
}

/**
 * A speed and/or cadence sensor (Garmin Speed Sensor 2 and Cadence Sensor 2, Wahoo, Magene and the
 * like), over the standard Cycling Speed and Cadence service. A speed sensor gives the wheel speed,
 * a cadence sensor the crank's; a combined one both.
 */
class BleSpeedCadence extends Device {
  private readonly link = new BleLink(s => this.setState(s), m => this.onLog(`Sensor: ${m}`), s => this.setup(s));
  readonly calc: CscCalculator;
  /** What it has sent: wheel data (a speed sensor), crank data (a cadence sensor), or both. */
  sends = { speed: false, cadence: false };

  constructor(circumference: number) { super('sensor'); this.calc = new CscCalculator(circumference); }

  async choose(): Promise<void> {
    const bt = bluetooth();
    if (!bt) throw new Error('Bluetooth is not available in this browser');
    // Most sensors advertise the speed and cadence service; some only show their name.
    const names = ['SPD', 'CAD', 'Speed', 'Cadence', 'Garmin', 'Wahoo SPEED', 'Wahoo CADENCE', 'RPM', 'Magene', 'S3', 'Moofit', 'XOSS', 'iGPSPORT', 'Coospo', 'BK'];
    const device = await bt.requestDevice({
      filters: [{ services: [UUID.csc] }, ...names.map(namePrefix => ({ namePrefix }))],
      optionalServices: [UUID.csc, 0x180f],
    });
    this.name = device.name || 'Speed / cadence sensor';
    this.rawSamples = [];
    await this.link.open(device);
  }

  private readonly onData = (event: Event) => {
    const view = (event.target as BtCharacteristic).value;
    if (!view) return;
    this.keepRaw('csc', view);
    const m = parseCsc(view);
    if (m.wheelRevs !== undefined) this.sends.speed = true;
    if (m.crankRevs !== undefined) this.sends.cadence = true;
    this.calc.add(m, Date.now());
    const reading: Reading = {};
    if (this.sends.speed && this.calc.speed !== null) reading.speed = this.calc.speed;
    if (this.sends.cadence && this.calc.cadence !== null) reading.cadence = this.calc.cadence;
    this.receive(reading);
  };

  private async setup(server: BtServer): Promise<void> {
    const service = await server.getPrimaryService(UUID.csc);
    const c = await service.getCharacteristic(UUID.cscMeasurement);
    c.addEventListener('characteristicvaluechanged', this.onData);
    await c.startNotifications();
  }

  restart(): void { this.link.restart(); }
  disconnect(): void { this.link.close(); }
}

// ---------------------------------------------------------------- simulated rider

/** Stands in for a rider on a trainer so everything can be tried without hardware. */
class SimulatedTrainer extends Trainer {
  override readonly simulated = true;
  cadence = 90;
  private command: TrainerCommand = LIGHT;
  private power = 0;
  private timer = 0;
  private downUntil = 0;

  constructor(private readonly massKg: () => number) {
    super();
    this.name = 'Simulated trainer';
    this.features = { level: true, power: true, grade: true };
    this.powerRange = { min: 0, max: 1800, step: 1 };
    this.levelRange = { min: 0, max: 10, step: 0.1 };
  }

  connect(): void {
    this.setState('connected');
    this.step();
    this.timer = window.setInterval(() => this.step(), 500);
  }

  private step(): void {
    if (Date.now() < this.downUntil) return;
    if (this.state === 'reconnecting') this.setState('connected');
    // A 48 x 15 gear on a 2.096 m wheel.
    const speed = (this.cadence / 60) * (48 / 15) * 2.096;
    const { mode, value } = this.command;
    let target: number;
    if (this.cadence === 0) target = 0;
    else if (mode === 'power') target = value;
    else if (mode === 'level') target = speed * (12 + value * 6);
    else {
      const { cw = 0.18, crr = 0.004 } = this.command;
      target = speed * ((this.massKg() + 8) * 9.81 * (crr + value / 100) + cw * speed * speed) / 0.97;
    }
    target = Math.max(0, target);
    this.power += (target - this.power) * 0.35;
    const noisy = this.cadence === 0 ? 0 : this.power * (1 + (Math.random() - 0.5) * 0.04);
    this.receive({
      power: Math.round(noisy),
      cadence: this.cadence === 0 ? 0 : Math.round(this.cadence + (Math.random() - 0.5) * 2),
      speed: Math.round(speed * 36) / 10,
    });
  }

  send(command: TrainerCommand): Promise<CommandOutcome> {
    if (this.state !== 'connected') return Promise.resolve({ ok: false, message: 'Trainer is not connected' });
    this.command = command;
    return Promise.resolve({ ok: true, message: 'accepted' });
  }

  dropSignal(ms = 8000): void {
    if (this.state !== 'connected') return;
    this.downUntil = Date.now() + ms;
    this.command = LIGHT;
    this.setState('reconnecting');
  }

  disconnect(): void { clearInterval(this.timer); this.setState('disconnected'); }
}

class SimulatedHeartRate extends Device {
  override readonly simulated = true;
  private bpm = 95;
  private timer = 0;
  private downUntil = 0;

  constructor(private readonly effortFraction: () => number) { super('hr'); this.name = 'Simulated heart rate'; }

  connect(): void {
    this.setState('connected');
    this.step();
    this.timer = window.setInterval(() => this.step(), 1000);
  }

  private step(): void {
    if (Date.now() < this.downUntil) return;
    if (this.state === 'reconnecting') this.setState('connected');
    const target = 90 + clamp(this.effortFraction(), 0, 1.3) * 75;
    this.bpm += (target - this.bpm) * 0.04;
    this.receive({ heartRate: Math.round(this.bpm) });
  }

  dropSignal(ms = 8000): void {
    if (this.state !== 'connected') return;
    this.downUntil = Date.now() + ms;
    this.setState('reconnecting');
  }

  disconnect(): void { clearInterval(this.timer); this.setState('disconnected'); }
}

// ---------------------------------------------------------------- Zwift Ride controls

const ZWIFT = {
  service: 0xfc82,
  serviceOld: '00000001-19ca-4651-86e5-fa29dcdd09d1',
  async: '00000002-19ca-4651-86e5-fa29dcdd09d1',     // key pad messages (notify)
  control: '00000003-19ca-4651-86e5-fa29dcdd09d1',   // commands, "RideOn" (write)
  response: '00000004-19ca-4651-86e5-fa29dcdd09d1',  // replies (indicate)
  company: 0x094a,
};
const RIDE_ON = Uint8Array.from([0x52, 0x69, 0x64, 0x65, 0x4f, 0x6e]);   // "RideOn"

/**
 * The Zwift Ride handlebar controls (also a Zwift Click v2). Only the left half needs connecting:
 * it passes on the right half's buttons. After writing "RideOn" it sends a key pad message whenever
 * a button or paddle moves. No pairing in the computer's own settings, and no encryption.
 */
class RideControls {
  state: LinkState = 'disconnected';
  name = '';
  pressed = new Set<RideButton>();
  left = 0;
  right = 0;
  battery: number | null = null;
  handshake: 'none' | 'sent' | 'ok' | 'locked' = 'none';
  lastDataAt = 0;
  rawSamples: string[] = [];
  onChange: () => void = () => {};
  onLog: (message: string) => void = () => {};
  /** Every key pad message, for the game (edges are worked out there). */
  onKeys: (k: RideKeypad) => void = () => {};
  private control: BtCharacteristic | null = null;
  private keepAlive: number | undefined;
  private readonly link = new BleLink(s => this.setLink(s), m => this.onLog(`Controls: ${m}`), s => this.setup(s));

  private setLink(s: LinkState): void {
    if (s === this.state) return;
    this.state = s;
    if (s !== 'connected') { this.pressed.clear(); this.left = this.right = 0; }
    this.onLog(`Controls${this.name ? ` (${this.name})` : ''}: ${s}`);
    this.onChange();
  }

  /** Opens the browser's device picker. Must be called from a click. */
  async choose(): Promise<void> {
    const bt = bluetooth();
    if (!bt) throw new Error('Bluetooth is not available in this browser');
    const device = await bt.requestDevice({
      filters: [{ namePrefix: 'Zwift' }, { manufacturerData: [{ companyIdentifier: ZWIFT.company }] }, { services: [ZWIFT.service] }],
      optionalServices: [ZWIFT.service, ZWIFT.serviceOld, 0x180f, 0x180a],
    });
    this.name = device.name || 'Zwift Ride';
    this.rawSamples = [];
    this.handshake = 'none';
    await this.link.open(device);
  }

  private readonly onKeyData = (event: Event) => {
    const view = (event.target as BtCharacteristic).value;
    if (!view) return;
    this.lastDataAt = Date.now();
    if (this.rawSamples.length < 12) this.rawSamples.push(`keys ${hex(view)}`);
    const k = parseRideKeypad(view);
    if (!k) return;
    this.pressed = new Set(k.pressed);
    this.left = k.left; this.right = k.right;
    this.onKeys(k);
    this.onChange();
  };

  private readonly onResponse = (event: Event) => {
    const view = (event.target as BtCharacteristic).value;
    if (!view) return;
    this.lastDataAt = Date.now();
    if (this.rawSamples.length < 12) this.rawSamples.push(`reply ${hex(view)}`);
    const b = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    if (b.length >= 6 && String.fromCharCode(...b.slice(0, 6)) === 'RideOn') {
      if (this.handshake !== 'ok') this.onLog('Controls: handshake answered, buttons on');
      this.handshake = 'ok';
    } else if (b[0] === 0xff && this.handshake === 'sent') {
      this.handshake = 'locked';
      this.onLog('Controls: the controller refused the handshake. Open Zwift once with it, then try again.');
    }
    this.onChange();
  };

  private async setup(server: BtServer): Promise<void> {
    let service: BtService;
    try { service = await server.getPrimaryService(ZWIFT.service); }
    catch { service = await server.getPrimaryService(ZWIFT.serviceOld); }
    const keys = await service.getCharacteristic(ZWIFT.async);
    keys.addEventListener('characteristicvaluechanged', this.onKeyData);
    await keys.startNotifications();
    try {
      const reply = await service.getCharacteristic(ZWIFT.response);
      reply.addEventListener('characteristicvaluechanged', this.onResponse);
      await reply.startNotifications();
    } catch (e) { this.onLog(`Controls: no reply channel (${errorText(e)})`); }
    this.control = await service.getCharacteristic(ZWIFT.control);
    await this.control.writeValueWithResponse(RIDE_ON);
    this.handshake = 'sent';
    // The battery, if it says.
    try {
      const bat = await (await server.getPrimaryService(0x180f)).getCharacteristic(0x2a19);
      this.battery = (await bat.readValue()).getUint8(0);
    } catch { this.battery = null; }
    // Some controllers doze off after a minute without traffic: a quiet "RideOn" keeps them awake.
    clearInterval(this.keepAlive);
    this.keepAlive = window.setInterval(() => {
      if (this.state === 'connected' && this.control && Date.now() - this.lastDataAt > 5000) {
        this.control.writeValueWithResponse(RIDE_ON).catch(() => {});
      }
    }, 5000);
  }

  disconnect(): void { clearInterval(this.keepAlive); this.control = null; this.link.close(); }
}

// ---------------------------------------------------------------- Bluetooth check

/** What the Bluetooth check knows how to name. */
const KNOWN_SERVICES: { uuid: BtUuid; full: string; label: string }[] = [
  { uuid: 0x1826, full: '00001826', label: 'Smart trainer control (FTMS)' },
  { uuid: 0x1818, full: '00001818', label: 'Cycling power' },
  { uuid: 0x1816, full: '00001816', label: 'Speed and cadence' },
  { uuid: 0x180d, full: '0000180d', label: 'Heart rate' },
  { uuid: 0x180f, full: '0000180f', label: 'Battery' },
  { uuid: 0x180a, full: '0000180a', label: 'Device information' },
  { uuid: 0xfc82, full: '0000fc82', label: 'Zwift controls' },
  { uuid: '00000001-19ca-4651-86e5-fa29dcdd09d1', full: '00000001-19ca', label: 'Zwift controls (older firmware)' },
];

type CheckStep = 'browser' | 'adapter' | 'pick' | 'connect' | 'services' | 'details';
interface CheckReport {
  steps: Record<CheckStep, { state: 'waiting' | 'running' | 'ok' | 'fail' | 'skip'; note: string }>;
  device: string; services: string[]; battery: number | null; maker: string; model: string; ms: number;
}

/**
 * Checks Bluetooth end to end with any device in range (a heart rate strap, headphones, a phone
 * that is advertising, the Zwift Ride, the trainer): Chrome can use Bluetooth, the adapter is on,
 * a device can be picked and connected, and its services and details can be read. Then it lets go.
 * Must be started from a click. Reports each step as it goes.
 */
async function checkBluetooth(update: (r: CheckReport) => void): Promise<CheckReport> {
  const t0 = performance.now();
  const steps = Object.fromEntries((['browser', 'adapter', 'pick', 'connect', 'services', 'details'] as CheckStep[])
    .map(k => [k, { state: 'waiting', note: '' }])) as CheckReport['steps'];
  const r: CheckReport = { steps, device: '', services: [], battery: null, maker: '', model: '', ms: 0 };
  const set = (k: CheckStep, state: CheckReport['steps'][CheckStep]['state'], note = '') => { steps[k] = { state, note }; r.ms = performance.now() - t0; update(r); };
  const failRest = (from: CheckStep) => {
    const order: CheckStep[] = ['browser', 'adapter', 'pick', 'connect', 'services', 'details'];
    for (const k of order.slice(order.indexOf(from) + 1)) if (steps[k].state === 'waiting') steps[k] = { state: 'skip', note: '' };
    update(r);
  };

  set('browser', 'running');
  const bt = bluetooth();
  if (!bt) { set('browser', 'fail', 'This browser has no Web Bluetooth. Open the game in Google Chrome or Microsoft Edge.'); failRest('browser'); return r; }
  set('browser', 'ok');

  set('adapter', 'running');
  if (bt.getAvailability) {
    const on = await bt.getAvailability().catch(() => true);
    if (!on) { set('adapter', 'fail', 'Bluetooth looks switched off, or Chrome is not allowed to use it (Mac: System Settings, Privacy & Security, Bluetooth).'); failRest('adapter'); return r; }
    set('adapter', 'ok');
  } else set('adapter', 'skip', 'This browser cannot say; carrying on');

  set('pick', 'running', 'Pick any device in the list Chrome shows');
  let device: BtDevice;
  try {
    device = await bt.requestDevice({ acceptAllDevices: true, optionalServices: KNOWN_SERVICES.map(k => k.uuid) });
  } catch (e) {
    const cancelled = e instanceof Error && e.name === 'NotFoundError';
    set('pick', 'fail', cancelled ? 'No device picked. If the list was empty, nothing nearby is advertising: wake a device (wear the strap, press a button on the controls, pedal the trainer). A device still connected elsewhere doesn\'t show: give it ten seconds, or switch it off and on.' : errorText(e));
    failRest('pick'); return r;
  }
  r.device = device.name || 'Unnamed device';
  set('pick', 'ok', r.device);

  set('connect', 'running');
  const gatt = device.gatt;
  let server: BtServer;
  try {
    if (!gatt) throw new Error('This device has no data connection');
    server = await connectSafely(gatt, 10000, 'Connecting');
  } catch (e) {
    set('connect', 'fail', `${errorText(e)}. It may be connected to another app (Zwift, a phone, a bike computer) or asleep.`);
    failRest('connect'); gatt?.disconnect(); return r;
  }
  set('connect', 'ok', `Connected in ${(r.ms / 1000).toFixed(1)} s`);

  set('services', 'running');
  try {
    const list = server.getPrimaryServices ? await server.getPrimaryServices() : [];
    r.services = list.map(sv => {
      const id = (sv.uuid ?? '').toLowerCase();
      return KNOWN_SERVICES.find(k => id.startsWith(k.full))?.label ?? id;
    });
    set('services', 'ok', r.services.length ? `${r.services.length} found` : 'None that the game uses (that is fine for this test)');
  } catch (e) {
    set('services', r.services.length ? 'ok' : 'skip', `None that the game uses (${errorText(e)})`);
  }

  set('details', 'running');
  const text = (v: DataView) => new TextDecoder().decode(v).replace(/\0+$/, '');
  try { r.battery = (await (await server.getPrimaryService(0x180f)).getCharacteristic(0x2a19).then(c => c.readValue())).getUint8(0); } catch { /* none */ }
  try { const dis = await server.getPrimaryService(0x180a); r.maker = text(await (await dis.getCharacteristic(0x2a29)).readValue()); } catch { /* none */ }
  try { const dis = await server.getPrimaryService(0x180a); r.model = text(await (await dis.getCharacteristic(0x2a24)).readValue()); } catch { /* none */ }
  const bits = [r.maker, r.model, r.battery !== null ? `battery ${r.battery}%` : ''].filter(Boolean);
  set('details', 'ok', bits.length ? bits.join(', ') : 'It shares no details (that is fine)');
  try { gatt?.disconnect(); } catch { /* gone */ }
  r.ms = performance.now() - t0;
  update(r);
  return r;
}
