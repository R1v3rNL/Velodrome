// Riders: your own numbers, and an AI field built around them.

export type RiderType = 'sprinter' | 'engine' | 'attacker' | 'allrounder' | 'madison';

export interface Ratings {
  strength: number;    // 0-100, places FTP inside the field range
  endurance: number;   // how little power fades late in long races
  explosive: number;   // peak 1-5 s power and how fast a jump arrives
  sprint: number;      // power held for 10-30 s and reserve size
  recovery: number;    // how fast the reserve refills
  aggression: number;  // how often the rider attacks
  craft: number;       // positioning and timing
}

/** design: a hand-made kit design instead of the generated panels (the player's TAAP Megamo skinsuit). */
export interface Kit { primary: string; secondary: string; helmet: string; team: string; design?: 'taap' }

export interface RiderSpec {
  id: number;
  name: string;
  short: string;
  kit: Kit;
  type: RiderType;
  ratings: Ratings;
  ftp: number;        // W
  weight: number;     // kg
  height: number;     // cm
  peak: number;       // best 5 s power, W
  wPrime: number;     // anaerobic reserve, J
  cda: number;        // m^2
  ring: number;       // chainring teeth
  sprocket: number;   // sprocket teeth
  isPlayer: boolean;
}

export interface PlayerNumbers {
  ftp: number; weight: number; height: number | null;
  p5s: number | null; p30s: number | null; p5m: number | null;
}

export interface FieldSettings {
  size: number;        // riders including you
  rangeLo: number;     // fraction of your FTP, e.g. 0.92
  rangeHi: number;     // e.g. 1.06
  spread: number;      // 0-1, how much ratings vary
  aggression: number;  // 0-1
  seed: number;
  /** Madison: riders come in pairs sharing a kit, and the first AI rider is your partner. */
  pairs?: boolean;
  /** Which venue's riders turn up (names): see FIELDS. Herne Hill if not given. */
  venue?: 'standard' | 'gent' | 'hernehill' | 'redhook';
}

export const WHEEL_CIRCUMFERENCE = 2.096;

export function development(ring: number, sprocket: number): number {
  return ring / sprocket * WHEEL_CIRCUMFERENCE;
}

/** Small seeded random generator, so a field can be rebuilt exactly. */
export function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Invented teams with distinct kit colours.
export const TEAMS: Kit[] = [
  { team: 'Rotterdam Velo', primary: '#e8452c', secondary: '#1b1f2a', helmet: '#f5f5f5' },
  { team: 'Nordlicht', primary: '#2a6fdb', secondary: '#f2c230', helmet: '#2a6fdb' },
  { team: 'Kestrel Track', primary: '#1f9e6e', secondary: '#f4f4f4', helmet: '#1b1f2a' },
  { team: 'Atelier Rouge', primary: '#b3123e', secondary: '#f6d7de', helmet: '#b3123e' },
  { team: 'Polar Six', primary: '#f4f4f4', secondary: '#2a6fdb', helmet: '#f4f4f4' },
  { team: 'Sol de Gand', primary: '#f2a81d', secondary: '#1b1f2a', helmet: '#1b1f2a' },
  { team: 'Violet Fixed', primary: '#6b3fc4', secondary: '#c7f03a', helmet: '#6b3fc4' },
  { team: 'Harbour Wheelers', primary: '#0f3b5f', secondary: '#41c6e6', helmet: '#41c6e6' },
  { team: 'Granite', primary: '#3b3f46', secondary: '#ff6a2b', helmet: '#ff6a2b' },
  { team: 'Lime & Steel', primary: '#9bd13b', secondary: '#24282e', helmet: '#f4f4f4' },
  { team: 'Coral Bay', primary: '#ff7b6b', secondary: '#13427a', helmet: '#13427a' },
  { team: 'Tundra', primary: '#7fb6c9', secondary: '#f4f4f4', helmet: '#24282e' },
];

/**
 * The riders: names from British Cycling track league results (scratch, elimination and points races).
 * Each race draws its field from this list. [full name, short name for the standings]
 */
/**
 * Gent: the twelve pairs of the 2026 Zesdaagse Vlaanderen-Gent (17-22 November 2026), as Sporza
 * listed them. In a madison they ride as these pairs.
 */
export const GENT_PAIRS: [[string, string], [string, string]][] = [
  [['Fabio Van den Bossche', 'VAN DEN BOSSCHE'], ['Lindsay De Vylder', 'DE VYLDER']],
  [['Thibaut Bernard', 'BERNARD'], ['Tuur Dens', 'DENS']],
  [['Benjamin Thomas', 'THOMAS'], ['Bryan Coquard', 'COQUARD']],
  [['Roger Kluge', 'KLUGE'], ['Moritz Augenstein', 'AUGENSTEIN']],
  [['Robbe Ghys', 'GHYS'], ['Yoeri Havik', 'HAVIK']],
  [['Jules Hesters', 'HESTERS'], ['Jasper De Buyst', 'DE BUYST']],
  [['Noah Vandenbranden', 'VANDENBRANDEN'], ['Gianluca Pollefliet', 'POLLEFLIET']],
  [['Mark Stewart', 'STEWART'], ['Tim Torn Teutenberg', 'TEUTENBERG']],
  [['Milan Van den Haute', 'VAN DEN HAUTE'], ['Yanne Dorenbos', 'DORENBOS']],
  [['Michele Scartezzini', 'SCARTEZZINI'], ['Witse Bertels', 'BERTELS']],
  [['Nolan Huysmans', 'HUYSMANS'], ['Matijs Van Strijthem', 'VAN STRIJTHEM']],
  [['Vincent Hoppezak', 'HOPPEZAK'], ['Philip Heijnen', 'HEIJNEN']],
];

/** The 250 m velodrome: an invented international field. */
const INTERNATIONAL: [string, string][] = [
  ['Matteo Ferrandi', 'FERRANDI'], ['Lukas Brenner', 'BRENNER'], ['Hugo Marchetti', 'MARCHETTI'], ['Tomás Vidal', 'VIDAL'],
  ['Sander Kooistra', 'KOOISTRA'], ['Jonas Lindqvist', 'LINDQVIST'], ['Kenji Nakamura', 'NAKAMURA'], ['Liam Gallagher-Reid', 'GALLAGHER'],
  ['Pierre Duvernay', 'DUVERNAY'], ['Mikkel Østergaard', 'ØSTERGAARD'], ['Felix Hartmann', 'HARTMANN'], ['Oscar Mendez', 'MENDEZ'],
  ['Arno Vercauteren', 'VERCAUTEREN'], ['Daniel Kowalczyk', 'KOWALCZYK'], ['Callum Fraser', 'FRASER'], ['Ruben Esteve', 'ESTEVE'],
  ['Niels Haarsma', 'HAARSMA'], ['Jakub Novák', 'NOVÁK'], ['Leo Santangelo', 'SANTANGELO'], ['Ethan Brooks', 'BROOKS'],
  ['Marius Lefèvre', 'LEFÈVRE'], ['Andrea Colombo', 'COLOMBO'], ['Sebastian Krüger', 'KRÜGER'], ['Joaquín Arrieta', 'ARRIETA'],
  ['Tobias Wendt', 'WENDT'], ['Rasmus Holm', 'HOLM'],
];

/** Red Hook: an invented field of fixed-gear crit riders. */
const CRIT: [string, string][] = [
  ['Danny Okafor', 'OKAFOR'], ['Marco Bellini', 'BELLINI'], ['Jesse Navarro', 'NAVARRO'], ['Theo Brandt', 'BRANDT'],
  ['Kai Morrison', 'MORRISON'], ['Luca Ferraro', 'FERRARO'], ['Ari Feldman', 'FELDMAN'], ['Sam Whitaker', 'WHITAKER'],
  ['Diego Paredes', 'PAREDES'], ['Nico Albrecht', 'ALBRECHT'], ['Owen Callahan', 'CALLAHAN'], ['Rafael Duarte', 'DUARTE'],
  ['Julian Mercer', 'MERCER'], ['Ezra Klein-Novak', 'KLEIN-NOVAK'], ['Malik Johnson', 'JOHNSON'], ['Pablo Sanz', 'SANZ'],
  ['Henrik Dahl', 'DAHL'], ['Tyler Brooks', 'T BROOKS'], ['Gabe Silva', 'SILVA'], ['Victor Lemaire', 'LEMAIRE'],
  ['Ronan Keane', 'KEANE'], ['Isaac Mendel', 'MENDEL'], ['Mateo Rossi', 'ROSSI'], ['Cole Hendricks', 'HENDRICKS'],
  ['Felipe Araya', 'ARAYA'], ['Jonah Weiss', 'WEISS'],
];

export const ROSTER: [string, string][] = [
  ['James Ambrose-Parish', 'AMBROSE'], ['Alec Briggs', 'BRIGGS'], ['Ryan Visser', 'VISSER'], ['Jonathan Harris', 'HARRIS'],
  ['Charles Kimble', 'KIMBLE'], ['Thomas Griffiths', 'GRIFFITHS'], ['Elliot Phillips', 'E PHILLIPS'], ['Noah Phillips', 'N PHILLIPS'],
  ['Dimitri Demishev', 'DEMISHEV'], ['Greg Moss', 'MOSS'], ['James Gray', 'GRAY'], ['Santiago Isaac CaDavid Rivera', 'CADAVID'],
  ['Philip Glowinski', 'GLOWINSKI'], ['George Gori', 'GORI'], ['Lewis Atkins', 'ATKINS'], ['Benjamin Atkinson', 'ATKINSON'],
  ['David Kettle', 'KETTLE'], ['Kieran Blay', 'BLAY'], ['Lewis Martin', 'MARTIN'], ['Harvey McNaughton', 'MCNAUGHTON'],
  ['Iain Cook', 'COOK'], ['William Raymond', 'RAYMOND'], ['Jonathan Gales', 'GALES'], ['Viktor Kazinec', 'KAZINEC'],
  ['Leo Hayter', 'HAYTER'], ['Michael Mottram', 'MOTTRAM'], ['Innes Harvey', 'HARVEY'], ['Frank Longstaff', 'LONGSTAFF'],
  ['Rory Mackay', 'MACKAY'], ['Vojtech Blazejovsky', 'BLAZEJOVSKY'], ['Len Delicaet', 'DELICAET'],
];

const TYPE_SHAPE: Record<RiderType, Omit<Ratings, 'strength' | 'aggression' | 'craft'> & { aggression: number; craft: number }> = {
  sprinter:   { endurance: 35, explosive: 85, sprint: 80, recovery: 50, aggression: 30, craft: 70 },
  engine:     { endurance: 85, explosive: 40, sprint: 45, recovery: 60, aggression: 55, craft: 50 },
  attacker:   { endurance: 65, explosive: 55, sprint: 45, recovery: 75, aggression: 85, craft: 55 },
  allrounder: { endurance: 60, explosive: 60, sprint: 60, recovery: 60, aggression: 50, craft: 60 },
  madison:    { endurance: 60, explosive: 55, sprint: 55, recovery: 80, aggression: 60, craft: 75 },
};
const TYPES: RiderType[] = ['sprinter', 'engine', 'attacker', 'allrounder', 'madison'];

/** Physical numbers that follow from a set of ratings and an FTP. */
function physical(ftp: number, weight: number, height: number, r: Ratings, peakRatio: number, wPrimeBase: number) {
  const peak = Math.round(ftp * peakRatio * (1 + 0.25 * (r.explosive - 50) / 50));
  const wPrime = Math.round(wPrimeBase * (1 + 0.15 * (r.sprint - 50) / 50));
  // Frontal area grows with size; track position on a track bike.
  const cda = 0.205 * Math.pow(weight / 75, 2 / 3) * Math.sqrt(height / 178);
  return { peak, wPrime, cda };
}

/** Your reserve and peak power from your profile, with the same estimates as the Rider screen. */
export function playerPhysiology(p: PlayerNumbers): { peakRatio: number; wPrime: number } {
  const p5s = p.p5s ?? p.ftp * 3.5;
  const p5m = p.p5m ?? p.ftp * 1.18;
  const p30s = p.p30s ?? p.ftp * 2.0;
  // Critical power sits close to FTP. The reserve is what is left over in 5 minutes and 30 seconds.
  const from5m = (p5m - p.ftp) * 300;
  const from30 = (p30s - p.ftp) * 30;
  const wPrime = Math.round(Math.min(32000, Math.max(9000, 0.6 * from5m + 0.4 * from30)));
  return { peakRatio: p5s / p.ftp, wPrime };
}

export function buildPlayer(p: PlayerNumbers, ring: number, sprocket: number, kit?: Kit): RiderSpec {
  const height = p.height ?? 175;
  const { peakRatio, wPrime } = playerPhysiology(p);
  const ratings: Ratings = { strength: 50, endurance: 50, explosive: 50, sprint: 50, recovery: 50, aggression: 50, craft: 50 };
  const phys = physical(p.ftp, p.weight, height, ratings, peakRatio, wPrime);
  return {
    id: 0, name: 'You', short: 'YOU', type: 'allrounder', ratings,
    kit: kit ?? PLAYER_KIT,
    ftp: p.ftp, weight: p.weight, height, ...phys, peak: Math.round(p.p5s ?? phys.peak), wPrime, ring, sprocket, isPlayer: true,
  };
}

export const PLAYER_KIT: Kit = { team: 'TAAP Megamo', primary: '#1f4c4e', secondary: '#c41e28', helmet: '#15191d', design: 'taap' };

const clampRating = (v: number) => Math.max(1, Math.min(99, Math.round(v)));

/** Builds the AI field. Every rider is made from your numbers, then made stronger or weaker in specific ways. */
export function buildField(player: PlayerNumbers, settings: FieldSettings): RiderSpec[] {
  const rand = rng(settings.seed);
  const { peakRatio, wPrime } = playerPhysiology(player);
  const out: RiderSpec[] = [];
  const usedNames = new Set<string>();
  const teams = [...TEAMS].sort(() => rand() - 0.5);
  const count = settings.size - 1;
  const venue = settings.venue ?? 'hernehill';
  const names = FIELDS[venue];
  const gentPairs = venue === 'gent' ? [...GENT_PAIRS].sort(() => rand() - 0.5) : null;
  for (let i = 0; i < count; i++) {
    const type = TYPES[Math.floor(rand() * TYPES.length)];
    const shape = TYPE_SHAPE[type];
    const jitter = (v: number) => v + (rand() - 0.5) * 50 * settings.spread;
    const r: Ratings = {
      // Spread strength evenly over the range so the field covers it.
      strength: clampRating(((i + rand()) / count) * 100),
      endurance: clampRating(jitter(shape.endurance)),
      explosive: clampRating(jitter(shape.explosive)),
      sprint: clampRating(jitter(shape.sprint)),
      recovery: clampRating(jitter(shape.recovery)),
      aggression: clampRating(jitter(shape.aggression) * (0.5 + settings.aggression)),
      craft: clampRating(jitter(shape.craft)),
    };
    // A fixed ratings budget, so nobody is best at everything.
    const keys = ['endurance', 'explosive', 'sprint', 'recovery'] as const;
    const sum = keys.reduce((a, k) => a + r[k], 0);
    for (const k of keys) r[k] = clampRating(r[k] * 230 / sum);

    const ftp = Math.round(player.ftp * (settings.rangeLo + (settings.rangeHi - settings.rangeLo) * r.strength / 100));
    const weight = Math.round((68 + rand() * 18) * 10) / 10;
    const height = Math.round(170 + rand() * 20);
    // Heavier riders carry a larger reserve; keep W' per kg near yours.
    const phys = physical(ftp, weight, height, r, peakRatio, wPrime * (ftp / player.ftp));
    // A different rider from the venue's field each time; the seed decides who turns up.
    // Gent's madison: the six-day pairs ride together (your partner is a rider from the last pair).
    let pick: [string, string];
    if (venue === 'gent' && settings.pairs && gentPairs) {
      const team = Math.floor((i + 1) / 2);
      const pair = gentPairs[(team === 0 ? gentPairs.length - 1 : team - 1) % gentPairs.length];
      pick = team === 0 ? pair[0] : pair[(i + 1) % 2];
      if (usedNames.has(pick[0])) do { pick = names[Math.floor(rand() * names.length)]; } while (usedNames.has(pick[0]));
    } else {
      do { pick = names[Math.floor(rand() * names.length)]; } while (usedNames.has(pick[0]));
    }
    // Your madison partner: Daan Verhoef, wherever you race.
    if (settings.pairs && i === 0) pick = PARTNER_NAME;
    usedNames.add(pick[0]);
    const [name, short] = pick;
    // Gear to suit the type: sprinters a little bigger, engines steady.
    const gears: [number, number][] = type === 'sprinter' ? [[52, 14], [55, 15], [52, 15]] : type === 'engine' ? [[52, 15], [53, 15], [54, 15]] : [[50, 15], [51, 15], [52, 15], [50, 14]];
    const [ring, sprocket] = gears[Math.floor(rand() * gears.length)];
    out.push({
      id: i + 1, name, short, kit: settings.pairs ? pairKit(i, teams) : teams[i % teams.length], type, ratings: r,
      ftp, weight, height, ...phys, ring, sprocket, isPlayer: false,
    });
  }
  return out;
}

/** Your madison partner. */
export const PARTNER_NAME: [string, string] = ['Daan Verhoef', 'VERHOEF'];

/** Who races where: your British Cycling names at Herne Hill, the Gent Six Days riders at Gent. */
export const FIELDS: Record<'standard' | 'gent' | 'hernehill' | 'redhook', [string, string][]> = {
  hernehill: ROSTER,
  gent: GENT_PAIRS.flat(),
  standard: INTERNATIONAL,
  redhook: CRIT,
};

/** Madison kits: you and the first AI rider are a pair, then every two riders share a team. */
function pairKit(i: number, teams: Kit[]): Kit {
  const team = Math.floor((i + 1) / 2);
  return team === 0 ? PLAYER_KIT : teams[(team - 1) % teams.length];
}
