// The paired smart trainer and heart rate strap, as the race sees them.
//
// Your power on the trainer drives your rider. The trainer runs in flat simulation mode, and its
// wind resistance is set so that pedalling feels like your fixed gear in the race. A trainer in
// simulation mode charges about cw x v^3 for its own wheel speed v. The game charges
// 0.5 x air density x CdA x (1 - draft) x V^3 for the speed V your gear gives at the same cadence.
// So with the trainer's own gearing measured from the speed and cadence it reports,
//   cw = 0.5 x rho x CdA x (1 - draft) x (game development / trainer development)^3
// makes each cadence cost the same watts on the trainer as in the race, and the draft takes
// weight off your legs just as it takes it off your rider.

/** What the Devices tab offers the race (set up in app.ts). */
export interface VeloDevices {
  trainer(): { name: string; simulated: boolean; live: boolean; power: number | null; cadence: number | null; speed: number | null } | null;
  heartRate(): { name: string; simulated: boolean; bpm: number | null } | null;
  resist(cw: number, crr: number): void;
  /** Holds the trainer at this many watts (ERG). Undefined on older builds. */
  target?(watts: number): void;
  release(): void;
  /** The Zwift Ride controls, if paired: buttons held, and the two paddles (-100..100). */
  controls?(): { name: string; held: string[]; left: number; right: number; swap: boolean } | null;
  /** Buttons pressed since last asked. */
  takePresses?(): string[];
}

export const devices = (): VeloDevices | null => (globalThis as unknown as { veloDevices?: VeloDevices }).veloDevices ?? null;

const RHO = 1.18;
const CRR = 0.0022;
/** Until the trainer's own gearing is measured: roughly a Zwift Cog or a 50 x 14 on a trainer. */
const DEFAULT_TRAINER_DEV = 5.2;
const CW_MAX = 2.55;      // the most an FTMS simulation command can carry

/**
 * The trainer's wind and rolling resistance for a fixed gear.
 * gameDev and trainerDev are metres per crank turn.
 */
export function gearResistance(cda: number, draft: number, gameDev: number, trainerDev: number): { cw: number; crr: number } {
  const ratio = gameDev / trainerDev;
  const cw = Math.min(CW_MAX, Math.max(0.01, 0.5 * RHO * cda * (1 - draft) * ratio ** 3));
  // Rolling resistance scales with the speed ratio only (force x speed at the same cadence).
  const crr = Math.min(0.0255, Math.max(0.0005, CRR * ratio));
  return { cw: Math.round(cw * 100) / 100, crr: Math.round(crr * 10000) / 10000 };
}

/** Works out the trainer's development (metres per crank turn) from its reported speed and cadence. */
export class TrainerGearing {
  dev = DEFAULT_TRAINER_DEV;
  samples = 0;
  /** speed in km/h, cadence in rpm */
  /** Once frozen, readings are ignored (see Game.trainerPower: frozen when the race starts). */
  frozen = false;
  add(speed: number | null, cadence: number | null): void {
    // Measured only before the race, at light resistance. A trainer in simulation mode may report a
    // speed worked out from your power and the resistance it was sent, not from its flywheel: then
    // less resistance reads as a bigger gear, which asks for less resistance again, down to nothing.
    if (this.frozen) return;
    if (speed === null || cadence === null || cadence < 50 || speed < 10) return;
    const d = speed / 3.6 / (cadence / 60);
    if (d < 2.5 || d > 11) return;      // a dropout or a coasting moment, not the gearing
    this.samples++;
    this.dev += (d - this.dev) * (this.samples < 10 ? 0.3 : 0.05);
    // Within what a trainer's real gearing can be (a Zwift Cog is about 5.1 m a pedal turn).
    this.dev = Math.max(4.0, Math.min(7.5, this.dev));
    if (this.samples >= 15) this.frozen = true;
  }
}

/** Sends the resistance no more than twice a second, and only when it has changed. */
export class ResistanceSender {
  private sentAt = -1e9;
  private last: { cw: number; crr: number } | null = null;
  update(now: number, want: { cw: number; crr: number }, send: (cw: number, crr: number) => void): boolean {
    if (now - this.sentAt < 500) return false;
    const same = this.last && Math.abs(want.cw - this.last.cw) < Math.max(0.01, this.last.cw * 0.03) && want.crr === this.last.crr;
    // Re-send now and then anyway, in case a command was lost.
    if (same && now - this.sentAt < 5000) return false;
    this.sentAt = now; this.last = want;
    send(want.cw, want.crr);
    return true;
  }
  reset(): void { this.sentAt = -1e9; this.last = null; }
}

/**
 * A fixed gear's brake, from your cadence on the trainer: pedal slower than the gear is turning at your
 * speed and you are resisting the pedals. Within 20 rpm of the gear is just pedalling; 100 rpm down to
 * 40 is 50%; stopped is 100%. Returns 0 to 1.
 */
export function cadenceBrake(gearRpm: number, yourRpm: number): number {
  if (gearRpm <= 25) return 0;
  return Math.max(0, Math.min(1, (gearRpm - yourRpm - 20) / (gearRpm - 20)));
}

/**
 * The watts your fixed gear costs at this cadence: the speed the gear gives (development x cadence)
 * against the air (less the draft) and the rolling resistance. The race holds the trainer at this
 * power (ERG), updated as your cadence changes, so the resistance follows your speed like real air
 * whatever the trainer does with its own speed and gearing.
 */
export function gearPower(cda: number, draft: number, dev: number, rpm: number, massKg: number): number {
  const v = dev * Math.max(0, rpm) / 60;
  return (0.5 * RHO * cda * (1 - draft) * v * v * v + CRR * massKg * 9.81 * v) / 0.977;
}

/** Sends an ERG target about once a second, sooner when it changes a lot. */
export class TargetSender {
  private sentAt = -1e9;
  private last = -1;
  update(now: number, watts: number, send: (w: number) => void): boolean {
    const w = Math.round(watts);
    const big = Math.abs(w - this.last) > Math.max(8, this.last * 0.08);
    if (now - this.sentAt < (big ? 300 : 1000)) return false;
    if (!big && now - this.sentAt < 4000 && Math.abs(w - this.last) < 3) return false;
    this.sentAt = now; this.last = w;
    send(w);
    return true;
  }
  reset(): void { this.sentAt = -1e9; this.last = -1; }
}
