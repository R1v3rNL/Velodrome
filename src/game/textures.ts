// Textures drawn on canvases at start-up, so the game ships as one file with no image assets.

import * as THREE from 'three';
import { BAND_WIDTH, MEASURE_LAT, SPRINTER_LAT, STAYER_LAT, TRACK_WIDTH } from './track';
import { rng } from './roster';

/** Metres of track covered by one repeat of the surface texture, along and across. */
export const SURFACE_REPEAT = 8;
export const SURFACE_ACROSS = TRACK_WIDTH + BAND_WIDTH + 0.1;   // lat -0.9 .. 7.1

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}

/** Colour and roughness for the boards, blue band and lines. x runs along the track, y across it. */
export function surfaceTextures(maxAniso: number, kind: 'wood' | 'oldwood' | 'tarmac' = 'wood'): { map: THREE.Texture; rough: THREE.Texture; bump: THREE.Texture } {
  const W = 2048, H = 2048;
  const pxPerM = H / SURFACE_ACROSS;
  const [c, g] = canvas(W, H);
  const [rc, rg] = canvas(W, H);
  const [bc, bg] = canvas(W, H);
  const rand = rng(42);
  const yOf = (lat: number) => (lat + BAND_WIDTH) * pxPerM;

  rg.fillStyle = '#5a5a5a'; rg.fillRect(0, 0, W, H);
  bg.fillStyle = '#808080'; bg.fillRect(0, 0, W, H);
  if (kind === 'tarmac') {
    // Outdoor tarmac: very dark grey, almost black, speckled with lighter aggregate, with patched and weathered areas.
    g.fillStyle = '#1f2123'; g.fillRect(0, yOf(0), W, H - yOf(0));
    rg.fillStyle = '#d8d8d8'; rg.fillRect(0, yOf(0), W, H - yOf(0));
    for (let k = 0; k < 90; k++) {
      const x = rand() * W, y = yOf(0) + rand() * (H - yOf(0)), r = 40 + rand() * 260;
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      const dark = rand() < 0.5;
      grad.addColorStop(0, dark ? 'rgba(15,16,18,0.25)' : 'rgba(90,92,96,0.14)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let k = 0; k < 160000; k++) {
      const v = rand() < 0.6 ? 18 + rand() * 20 : 70 + rand() * 50;
      g.fillStyle = `rgba(${v},${v},${v + 4},${0.25 + rand() * 0.35})`;
      const x = rand() * W, y = yOf(0) + rand() * (H - yOf(0));
      g.fillRect(x, y, 1.5, 1.5);
      if (k % 4 === 0) { bg.fillStyle = rand() < 0.5 ? '#6e6e6e' : '#939393'; bg.fillRect(x, y, 2, 2); }
    }
    // Hairline cracks and an expansion joint every repeat.
    g.strokeStyle = 'rgba(30,32,35,0.35)'; g.lineWidth = 1;
    for (let k = 0; k < 14; k++) {
      let x = rand() * W, y = yOf(0) + rand() * (H - yOf(0));
      g.beginPath(); g.moveTo(x, y);
      for (let j = 0; j < 8; j++) { x += (rand() - 0.3) * 40; y += (rand() - 0.5) * 40; g.lineTo(x, y); }
      g.stroke();
    }
    g.fillStyle = 'rgba(25,27,30,0.5)'; g.fillRect(W - 3, yOf(0), 3, H - yOf(0));
    // Tyre-polished racing line.
    const pol = g.createLinearGradient(0, yOf(0), 0, yOf(1.4));
    pol.addColorStop(0, 'rgba(12,13,15,0.3)'); pol.addColorStop(1, 'rgba(12,13,15,0)');
    g.fillStyle = pol; g.fillRect(0, yOf(0), W, yOf(1.4) - yOf(0));
  }
  // Boards: about 4.4 cm wide, running along the track with staggered butt joints.
  const board = 0.044 * pxPerM;
  for (let y = yOf(0), i = 0; kind !== 'tarmac' && y < H; y += board, i++) {
    // Warm, light timber like Siberian pine, each board a little different. Older tracks have darker, more varied boards.
    const tone = rand();
    const old = kind === 'oldwood';
    const r = old ? 176 + tone * 40 : 196 + tone * 34, gg = old ? 122 + tone * 34 : 150 + tone * 30, b = old ? 72 + tone * 30 : 100 + tone * 24;
    let x = -rand() * W;
    while (x < W) {
      const len = (2.5 + rand() * 4) * pxPerM;
      const shade = 0.93 + rand() * 0.12;
      g.fillStyle = `rgb(${r * shade | 0},${gg * shade | 0},${b * shade | 0})`;
      g.fillRect(x, y, len, board + 0.5);
      // Grain: long thin streaks.
      for (let k = 0; k < 5; k++) {
        const gy = y + rand() * board;
        g.fillStyle = `rgba(${rand() < 0.5 ? '120,80,45' : '255,235,200'},${0.06 + rand() * 0.10})`;
        g.fillRect(x + rand() * len * 0.3, gy, len * (0.4 + rand() * 0.6), 0.6 + rand());
      }
      // Gloss varies slightly per board.
      const rough = 70 + rand() * 30;
      rg.fillStyle = `rgb(${rough},${rough},${rough})`;
      rg.fillRect(x, y, len, board);
      // Joint at the end of the board.
      g.fillStyle = 'rgba(70,45,25,0.55)';
      g.fillRect(x + len - 1, y, 1.5, board);
      bg.fillStyle = '#5a5a5a';
      bg.fillRect(x + len - 1, y, 1.5, board);
      x += len;
    }
    // Seam between boards.
    g.fillStyle = 'rgba(90,60,35,0.35)';
    g.fillRect(0, y, W, 0.8);
    bg.fillStyle = '#6a6a6a';
    bg.fillRect(0, y, W, 0.9);
  }
  // Wear along the racing line: darker and glossier.
  if (kind !== 'tarmac') {
  const wear = g.createLinearGradient(0, yOf(0), 0, yOf(1.6));
  wear.addColorStop(0, 'rgba(60,40,25,0.20)');
  wear.addColorStop(0.5, 'rgba(60,40,25,0.12)');
  wear.addColorStop(1, 'rgba(60,40,25,0)');
  g.fillStyle = wear; g.fillRect(0, yOf(0), W, yOf(1.6) - yOf(0));
  const wearR = rg.createLinearGradient(0, yOf(0), 0, yOf(1.6));
  wearR.addColorStop(0, 'rgba(0,0,0,0.35)');
  wearR.addColorStop(1, 'rgba(0,0,0,0)');
  rg.fillStyle = wearR; rg.fillRect(0, yOf(0), W, yOf(1.6) - yOf(0));
  }

  // Blue band (the Côte d'Azur): painted, so smoother and more matte.
  g.fillStyle = kind === 'tarmac' ? '#62b4e2' : '#3f9fd8'; g.fillRect(0, 0, W, yOf(0));
  for (let k = 0; k < 4000; k++) {
    g.fillStyle = `rgba(255,255,255,${rand() * 0.05})`;
    g.fillRect(rand() * W, rand() * yOf(0), 2 + rand() * 30, 1);
  }
  rg.fillStyle = '#9a9a9a'; rg.fillRect(0, 0, W, yOf(0));
  bg.fillStyle = '#808080'; bg.fillRect(0, 0, W, yOf(0));

  // Lines, 5 cm wide, measured from their inner edge.
  const line = (lat: number, colour: string) => {
    g.fillStyle = colour;
    g.fillRect(0, yOf(lat), W, 0.05 * pxPerM);
    rg.fillStyle = '#8a8a8a';
    rg.fillRect(0, yOf(lat), W, 0.05 * pxPerM);
  };
  line(MEASURE_LAT - 0.05, '#15171a');
  line(SPRINTER_LAT - 0.05, '#c8202b');
  line(STAYER_LAT - 0.05, '#1f4aa8');

  const tex = (cv: HTMLCanvasElement, colour: boolean) => {
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.anisotropy = maxAniso;
    t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  };
  return { map: tex(c, true), rough: tex(rc, false), bump: tex(bc, false) };
}

// ---------------------------------------------------------------- painted advertising (invented brands)

export interface AdStyle { bg: string; fg: string; accent?: string; text: string; font: string; mark?: 'swoosh' | 'dot' | 'bars' | 'none' }

export const ADS: AdStyle[] = [
  { bg: '#f3f3f1', fg: '#d0262d', text: 'velox', font: 'italic 900', mark: 'swoosh' },
  { bg: '#1e74c8', fg: '#ffffff', text: 'NORDWIND', font: '800', mark: 'bars' },
  { bg: '#e8452c', fg: '#ffffff', text: 'Kestrel', font: '800', mark: 'dot' },
  { bg: '#f3f3f1', fg: '#16324f', accent: '#f2a81d', text: 'LUMEN', font: '900', mark: 'dot' },
  { bg: '#121820', fg: '#c7f03a', text: 'ORBIS', font: 'italic 800', mark: 'swoosh' },
  { bg: '#ff7a00', fg: '#ffffff', text: 'Halcyon', font: 'italic 800', mark: 'none' },
];

/** Gent: big painted panels all the way round the banking (invented brands). */
export const ADS_GENT: AdStyle[] = [
  { bg: '#d81e1e', fg: '#ffffff', text: 'Brasserie Kuip', font: 'italic 900', mark: 'swoosh' },
  { bg: '#1d3f9a', fg: '#ffffff', text: 'SCHELDE', font: '900', mark: 'bars' },
  { bg: '#f2c230', fg: '#1b1f2a', accent: '#d81e1e', text: 'CITADEL', font: '900', mark: 'dot' },
  { bg: '#1f9e6e', fg: '#ffffff', text: 'Leie Pils', font: 'italic 800', mark: 'none' },
  { bg: '#f3f3f1', fg: '#1d3f9a', accent: '#d81e1e', text: 'GANDAVUM', font: '900', mark: 'bars' },
  { bg: '#e8452c', fg: '#ffffff', text: 'Frituur 66', font: '800', mark: 'dot' },
  { bg: '#2a6fdb', fg: '#ffffff', text: 'ZESDAAGSE', font: 'italic 900', mark: 'swoosh' },
  { bg: '#f3f3f1', fg: '#d81e1e', text: 'Speculoos', font: 'italic 800', mark: 'none' },
];

/** Herne Hill: sponsor boards fixed to the outside rail (invented brands). */
const BOARDS: AdStyle[] = [
  { bg: '#ffffff', fg: '#1d2f6f', accent: '#d0262d', text: 'BURBAGE', font: '900', mark: 'bars' },
  { bg: '#1d2f6f', fg: '#ffffff', text: 'Dulwich Wheels', font: 'italic 800', mark: 'swoosh' },
  { bg: '#d0262d', fg: '#ffffff', text: 'FIXED', font: '900', mark: 'none' },
  { bg: '#121820', fg: '#f2c230', text: 'Southside', font: 'italic 900', mark: 'dot' },
  { bg: '#1f9e6e', fg: '#ffffff', text: 'Half Moon', font: '800', mark: 'none' },
  { bg: '#ffffff', fg: '#121820', text: 'SPOKE & CO', font: '900', mark: 'bars' },
  { bg: '#2a6fdb', fg: '#ffffff', text: 'Hillside Tyres', font: 'italic 800', mark: 'dot' },
  { bg: '#f2c230', fg: '#121820', text: 'TRACK LEAGUE', font: '900', mark: 'none' },
];

/** The fence strip: Gent's red barrier with white logos, or Herne Hill's row of sponsor boards. */
export function fenceTexture(kind: 'kuipke' | 'outdoor', maxAniso: number): THREE.Texture {
  const w = 4096, h = 160;
  const [c, g] = canvas(w, h);
  const list = kind === 'kuipke' ? ADS_GENT : BOARDS;
  const n = 8, per = w / n;
  for (let i = 0; i < n; i++) {
    const s = list[i % list.length];
    if (kind === 'kuipke') {
      g.fillStyle = '#c7221f'; g.fillRect(i * per, 0, per, h);
      g.fillStyle = '#ffffff';
    } else {
      g.fillStyle = s.bg; g.fillRect(i * per + 4, 6, per - 8, h - 12);
      g.fillStyle = s.fg;
    }
    g.font = `${s.font} ${h * 0.5}px Velo, Helvetica, Arial, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(s.text, i * per + per / 2, h * 0.54, per * 0.82);
  }
  if (kind === 'outdoor') { g.fillStyle = 'rgba(0,0,0,0.35)'; for (let i = 0; i <= n; i++) g.fillRect(i * per - 4, 0, 8, h); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  return t;
}

/** Mown grass with light and dark stripes. */
export function grassTexture(): THREE.Texture {
  const [c, g] = canvas(512, 512);
  g.fillStyle = '#4f7a34'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,220,0.05)' : 'rgba(0,30,0,0.06)'; g.fillRect(0, i * 64, 512, 64); }
  const rand = rng(5);
  for (let k = 0; k < 30000; k++) {
    const v = rand();
    g.fillStyle = v < 0.5 ? `rgba(30,60,20,${0.3 * rand()})` : `rgba(150,180,90,${0.25 * rand()})`;
    g.fillRect(rand() * 512, rand() * 512, 1, 2 + rand() * 3);
  }
  for (let k = 0; k < 40; k++) {
    // Worn and dry patches.
    const x = rand() * 512, y = rand() * 512, r = 10 + rand() * 40;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(150,140,80,0.18)'); grad.addColorStop(1, 'rgba(150,140,80,0)');
    g.fillStyle = grad; g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function adTexture(style: AdStyle, maxAniso: number, w = 1024, h = 256): THREE.Texture {
  const [c, g] = canvas(w, h);
  g.fillStyle = style.bg; g.fillRect(0, 0, w, h);
  g.fillStyle = style.fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${style.font} ${Math.round(h * 0.62)}px Velo, Helvetica, Arial, sans-serif`;
  const tx = style.mark === 'none' ? w / 2 : w / 2 + h * 0.18;
  g.fillText(style.text, tx, h * 0.54, w * 0.82);
  const measure = Math.min(g.measureText(style.text).width, w * 0.82);
  const left = tx - measure / 2 - h * 0.35;
  g.fillStyle = style.accent ?? style.fg;
  if (style.mark === 'swoosh') {
    g.beginPath(); g.moveTo(left - h * 0.15, h * 0.72); g.quadraticCurveTo(left + h * 0.1, h * 0.2, left + h * 0.3, h * 0.25);
    g.quadraticCurveTo(left + h * 0.05, h * 0.38, left - h * 0.15, h * 0.72); g.fill();
  } else if (style.mark === 'dot') {
    g.beginPath(); g.arc(left + h * 0.08, h * 0.5, h * 0.17, 0, Math.PI * 2); g.fill();
  } else if (style.mark === 'bars') {
    for (let i = 0; i < 3; i++) g.fillRect(left - h * 0.12 + i * h * 0.12, h * (0.62 - i * 0.12), h * 0.08, h * (0.14 + i * 0.12));
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  return t;
}

/** Banner strip along the fence: a dark band with repeated logos. */
export function bannerTexture(maxAniso: number): THREE.Texture {
  const w = 2048, h = 128;
  const [c, g] = canvas(w, h);
  g.fillStyle = '#10161f'; g.fillRect(0, 0, w, h);
  const per = w / 4;
  for (let i = 0; i < 4; i++) {
    const s = ADS[(i * 2 + 1) % ADS.length];
    g.fillStyle = i % 2 ? '#10161f' : '#162233';
    g.fillRect(i * per, 0, per, h);
    g.fillStyle = s.bg === '#121820' || s.bg === '#f3f3f1' ? '#ffffff' : s.bg;
    g.font = `${s.font} ${h * 0.55}px Velo, Helvetica, Arial, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(s.text, i * per + per / 2, h * 0.55, per * 0.85);
  }
  // Rainbow stripe at the top, as on championship barriers.
  const colours = ['#3a7bd5', '#d0262d', '#1b1b1b', '#f2c230', '#1f9e6e'];
  colours.forEach((col, i) => { g.fillStyle = col; g.fillRect(0, i * 3, w, 3); });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  return t;
}

/** Corrugated roof sheeting, seen from below. */
export function roofTexture(): THREE.Texture {
  const [c, g] = canvas(256, 256);
  for (let x = 0; x < 256; x++) {
    const v = 70 + 30 * Math.sin(x / 256 * Math.PI * 16);
    g.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
    g.fillRect(x, 0, 1, 256);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Infield floor: painted concrete with a few markings. */
export function floorTexture(): THREE.Texture {
  const [c, g] = canvas(512, 512);
  g.fillStyle = '#9aa4ab'; g.fillRect(0, 0, 512, 512);
  const rand = rng(7);
  for (let i = 0; i < 3000; i++) {
    const v = 120 + rand() * 40;
    g.fillStyle = `rgba(${v},${v + 4},${v + 8},0.25)`;
    g.fillRect(rand() * 512, rand() * 512, 2 + rand() * 6, 2 + rand() * 6);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Wall cladding with a band of translucent panels near the top. */
export function wallTexture(): THREE.Texture {
  const [c, g] = canvas(512, 512);
  g.fillStyle = '#3a4048'; g.fillRect(0, 0, 512, 512);
  for (let x = 0; x < 512; x += 16) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x, 0, 2, 512); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A number board, redrawn when the laps to go change. */
export class TextBoard {
  readonly canvas: HTMLCanvasElement;
  readonly texture: THREE.CanvasTexture;
  private g: CanvasRenderingContext2D;
  private last = '';
  constructor(w = 256, h = 192) {
    [this.canvas, this.g] = canvas(w, h);
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
  }
  draw(text: string, sub = ''): void {
    const key = text + '|' + sub;
    if (key === this.last) return;
    this.last = key;
    const { width: w, height: h } = this.canvas;
    const g = this.g;
    g.fillStyle = '#0b0d10'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffd23a';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `800 ${h * 0.6}px Velo, Helvetica, Arial, sans-serif`;
    g.fillText(text, w / 2, h * (sub ? 0.42 : 0.52));
    if (sub) { g.font = `600 ${h * 0.16}px Velo, Helvetica, Arial, sans-serif`; g.fillStyle = '#e6e6e6'; g.fillText(sub, w / 2, h * 0.84); }
    this.texture.needsUpdate = true;
  }
}
