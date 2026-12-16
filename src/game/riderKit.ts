// The race kit and skin, painted onto the smooth body (riderSdf.ts) without UV seams.
//
// Each vertex carries its body region, how far along that region it is, and the direction around
// it. The fragment shader turns those into a position on a per-rider atlas, working out the angle
// per pixel so there is no seam where it wraps round. The atlas holds:
//   - the skinsuit top: panels, seams, collar, aero ribbing on the shoulders, chest band with the
//     team name, invented sponsor marks, the race number on the lower back, shorts at the hips;
//   - the shorts legs: side stripe, a silicone leg gripper, skin below;
//   - sleeves: ribbed fabric, a contrast cuff and gripper, skin below;
//   - shins: skin, then socks with a cuff;
//   - skin, with a little tone variation.
// Fabric gets a fine knit texture and a soft sheen; occlusion from the body shape darkens the
// creases (vertex colours), so muscles and folds read even in flat light.

import * as THREE from 'three';
import { Kit, rng } from './roster';

const W = 1024, H = 1024;
// Atlas rectangles: [x, y, w, h] as fractions, y from the top (the texture is not flipped).
export const RECT = {
  torso: [0, 0, 1, 0.5],
  thigh: [0, 0.5, 0.2, 0.5],
  shin: [0.2, 0.5, 0.2, 0.5],
  upperArm: [0.4, 0.5, 0.2, 0.5],     // right sleeve
  upperArmL: [0.6, 0.5, 0.2, 0.5],    // left sleeve
  skin: [0.8, 0.5, 0.2, 0.5],
} as const;

const shortsColour = (kit: Kit) => (kit.secondary === '#f4f4f4' || kit.secondary === '#f6d7de' ? '#1b1f2a' : kit.secondary);

/** One fabric knit pattern, drawn once and laid over every kit. */
let knitTile: HTMLCanvasElement | null = null;
function knitPattern(): HTMLCanvasElement {
  if (knitTile) return knitTile;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const rand = rng(99);
  g.strokeStyle = 'rgba(0,0,0,1)'; g.lineWidth = 1;
  for (let i = -256; i < 256; i += 3) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 256, 256); g.stroke(); }
  for (let k = 0; k < 4000; k++) { g.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.8)' : 'rgba(0,0,0,1)'; g.fillRect(rand() * 256, rand() * 256, 1, 1); }
  return (knitTile = c);
}

function knit(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, _rand: () => number, strength = 0.05): void {
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.globalAlpha = strength;
  g.fillStyle = g.createPattern(knitPattern(), 'repeat')!;
  g.fillRect(x, y, w, h);
  g.restore();
}

function seam(g: CanvasRenderingContext2D, pts: [number, number][], alpha = 0.22): void {
  // A flatlock seam: a dark line with a light edge beside it.
  g.save();
  g.lineWidth = 2; g.strokeStyle = `rgba(0,0,0,${alpha})`;
  g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke();
  g.lineWidth = 1; g.strokeStyle = `rgba(255,255,255,${alpha * 0.25})`;
  g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x + 2, y) : g.moveTo(x + 2, y))); g.stroke();
  g.restore();
}

const SPONSORS = ['VELOX', 'Kestrel', 'NORDWIND', 'LUMEN', 'ORBIS', 'Halcyon'];

/** Brush strokes, like the painted texture on the TAAP kit. */
function brush(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, base: string, light: string, dark: string, rand: () => number): void {
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.fillStyle = base; g.fillRect(x, y, w, h);
  g.lineCap = 'round';
  for (let k = 0; k < w * h / 900; k++) {
    const cx = x + rand() * w, cy = y + rand() * h, len = 20 + rand() * 60, ang = rand() * Math.PI;
    g.strokeStyle = rand() < 0.5 ? light : dark;
    g.globalAlpha = 0.25 + rand() * 0.35;
    g.lineWidth = 3 + rand() * 7;
    g.beginPath();
    g.moveTo(cx, cy);
    g.quadraticCurveTo(cx + Math.cos(ang) * len * 0.5 + (rand() - 0.5) * 10, cy + Math.sin(ang) * len * 0.5 + (rand() - 0.5) * 10, cx + Math.cos(ang) * len, cy + Math.sin(ang) * len);
    g.stroke();
  }
  g.restore();
}

/** Text that may be rotated, in white unless told otherwise. */
function label(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, font = '800', maxW = 400, rot = 0, colour = '#ffffff'): void {
  g.save();
  g.translate(x, y); g.rotate(rot);
  g.fillStyle = colour;
  g.font = `${font} ${size}px Velo, Helvetica, Arial, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 0, 0, maxW);
  g.restore();
}

/**
 * The player's TAAP Megamo skinsuit, from the team's design: teal with a painted brush texture, a red
 * left sleeve, white piping, black from the hips down, TAAP and megamo across the chest and back, the
 * team's sponsors as lettering, and TAAP down the outside of each leg.
 */
function paintTaap(g: CanvasRenderingContext2D, rand: () => number, skin: string, sock: string, number: number): void {
  const TEAL = '#1f4c4e', TEAL_L = '#2f6a6b', TEAL_D = '#163a3c', RED = '#c41e28', RED_L = '#e0343a', RED_D = '#8f1219', BLACK = '#0e1012';
  const TW = W, TH = H * 0.5;
  const yOf = (along: number) => (1 - along) * TH;
  // Top: teal brushwork; black from the hips down, the line dipping to a point at the front and with a
  // shallow curve at the back.
  brush(g, 0, 0, TW, TH, TEAL, TEAL_L, TEAL_D, rand);
  g.fillStyle = BLACK;
  g.beginPath();
  g.moveTo(0, yOf(0.3));
  for (let x = 0; x <= TW; x += 8) {
    const u = x / TW;
    const front = Math.exp(-(((u - 0.25) / 0.09) ** 2)), back = Math.exp(-(((u - 0.75) / 0.2) ** 2));
    g.lineTo(x, yOf(0.3 - 0.12 * front + 0.04 * back));
  }
  g.lineTo(TW, TH); g.lineTo(0, TH); g.closePath(); g.fill();
  // White piping: down each side from the armpit, curving in to the waist, and round the shoulders.
  g.strokeStyle = 'rgba(235,240,240,0.85)'; g.lineWidth = 3;
  for (const c of [0, 512, 1024]) for (const d of [-1, 1]) {
    g.beginPath();
    g.moveTo(c + d * 40, yOf(0.9));
    g.bezierCurveTo(c + d * 70, yOf(0.7), c + d * 30, yOf(0.5), c + d * 55, yOf(0.3));
    g.stroke();
  }
  g.beginPath(); g.moveTo(0, yOf(0.93)); g.lineTo(TW, yOf(0.93)); g.stroke();
  // Zip down the front.
  g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(256, 0); g.lineTo(256, TH); g.stroke();
  // Collar.
  g.fillStyle = TEAL_D; g.fillRect(0, 0, TW, 12);
  // Chest: TAAP, megamo and a chequered band; sponsors on the shoulders, chest and sides.
  label(g, 'TAAP', 256, yOf(0.7), 64, 'italic 900', 220);
  label(g, 'megamo', 256, yOf(0.61), 26, 'italic 800', 150);
  for (let r = 0; r < 2; r++) for (let i = 0; i < 12; i++) if ((i + r) % 2 === 0) { g.fillStyle = '#ffffff'; g.fillRect(196 + i * 10, yOf(0.56) + r * 10, 10, 10); }
  label(g, 'wattbike', 200, yOf(0.95), 15, '800', 80, -0.15);
  label(g, 'wattbike', 312, yOf(0.95), 15, '800', 80, 0.15);
  label(g, 'PROTON LAB', 320, yOf(0.8), 12, '700', 90);
  label(g, '◆', 196, yOf(0.8), 22, '700');
  label(g, 'Beet It', 150, yOf(0.5), 22, 'italic 700', 90, -1.2);
  label(g, 'RUDY PROJECT', 380, yOf(0.52), 16, '800', 160, 1.45);
  // Back: Rudy Project, TAAP megamo, Cycling Coach Henry, and the smaller sponsors.
  label(g, 'RUDY PROJECT', 768, yOf(0.88), 22, '800', 170);
  label(g, 'TAAP', 768, yOf(0.77), 62, 'italic 900', 220);
  label(g, 'megamo', 768, yOf(0.69), 26, 'italic 800', 150);
  label(g, 'CYCLING COACH HENRY', 768, yOf(0.6), 17, '700', 210);
  label(g, 'THE BIKE LAB', 700, yOf(0.5), 11, '700', 70);
  label(g, 'onyerbike', 836, yOf(0.5), 15, 'italic 800', 80);
  // Race number on the lower back, as in a race.
  g.fillStyle = '#f4f4f2'; g.fillRect(768 - 34, yOf(0.42), 68, 46);
  g.fillStyle = '#111'; g.font = '800 34px Velo, Helvetica, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(number), 768, yOf(0.42) + 24);
  // On the black seat: wattbike and Proton Lab.
  label(g, 'wattbike', 768, yOf(0.16), 22, '800', 120);
  label(g, 'PROTON LAB', 768, yOf(0.09), 13, '700', 110);
  knit(g, 0, 0, TW, TH, rand, 0.035);

  const R = (r: readonly number[]) => [r[0] * W, r[1] * H, r[2] * W, r[3] * H];
  // Shorts legs: black, TAAP down the outside (u = 0 and 1 are the outside), megamo below it.
  {
    const [x, y, w, h] = R(RECT.thigh);
    g.fillStyle = BLACK; g.fillRect(x, y, w, h * 0.68);
    for (const cx of [x + 8, x + w - 8]) {
      g.save(); g.beginPath(); g.rect(x, y, w, h * 0.66); g.clip();
      label(g, 'TAAP', cx, y + h * 0.3, 52, 'italic 900', 220, Math.PI / 2);
      g.restore();
    }
    label(g, 'megamo', x + w * 0.5, y + h * 0.56, 18, 'italic 800', 90, 0, '#ffffff');
    g.strokeStyle = 'rgba(235,240,240,0.5)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x + w * 0.5, y); g.lineTo(x + w * 0.5, y + h * 0.44); g.stroke();
    knit(g, x, y, w, h * 0.68, rand, 0.04);
    g.fillStyle = skin; g.fillRect(x, y + h * 0.68, w, h * 0.32);
  }
  // Sleeves: teal on the right arm, red on the left, both with the greyhound sponsor; a raw-cut hem.
  for (const [rect, base, light, dark] of [[RECT.upperArm, TEAL, TEAL_L, TEAL_D], [RECT.upperArmL, RED, RED_L, RED_D]] as const) {
    const [x, y, w, h] = R(rect);
    brush(g, x, y, w, h * 0.58, base, light, dark, rand);
    g.strokeStyle = 'rgba(235,240,240,0.85)'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(x, y + h * 0.06); g.lineTo(x + w, y + h * 0.06); g.stroke();
    label(g, 'RACCOON', x + 46, y + h * 0.3, 15, '800', 80);
    label(g, 'MEDIA GROUP', x + 46, y + h * 0.36, 11, '700', 80);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x, y + h * 0.56, w, 3);
    knit(g, x, y, w, h * 0.58, rand, 0.035);
    g.fillStyle = skin; g.fillRect(x, y + h * 0.58, w, h * 0.42);
  }
  // Socks: white with a teal and red band.
  {
    const [x, y, w, h] = R(RECT.shin);
    g.fillStyle = skin; g.fillRect(x, y, w, h * 0.56);
    g.fillStyle = sock === '#17191d' ? '#f4f4f4' : sock; g.fillRect(x, y + h * 0.56, w, h * 0.44);
    g.fillStyle = TEAL; g.fillRect(x, y + h * 0.62, w, 10);
    g.fillStyle = RED; g.fillRect(x, y + h * 0.62 + 12, w, 6);
  }
}

/** Paints one rider's kit atlas. */
export function kitAtlas(kit: Kit, number: number, skin: string, sock: string, seed: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const rand = rng(seed * 31 + 7);
  const shorts = shortsColour(kit);
  const sponsor = SPONSORS[seed % SPONSORS.length];
  const onPrimary = kit.primary === '#f4f4f4' ? '#1b1f2a' : '#ffffff';

  // ---------------------------------------------------------------- skinsuit top (torso rect: 1024 x 512)
  // x: around the body. 0 right side, 256 front, 512 left side, 768 back, 1024 right side again.
  // y: 0 at the shoulders down to 512 at the bottom of the seat.
  const TW = W, TH = H * 0.5;
  const yOf = (along: number) => (1 - along) * TH;      // along 0 = hips, 1 = shoulders
  g.fillStyle = kit.primary; g.fillRect(0, 0, TW, TH);
  // Side panels in the second colour, widening from the armpit to the hip.
  g.fillStyle = kit.secondary;
  for (const cxp of [0, 512, 1024]) {
    g.beginPath();
    g.moveTo(cxp - 22, yOf(0.86)); g.lineTo(cxp + 22, yOf(0.86));
    g.lineTo(cxp + 70, yOf(0.12)); g.lineTo(cxp - 70, yOf(0.12));
    g.closePath(); g.fill();
  }
  // Shoulder yoke across the top of the back and chest, a shade darker.
  g.fillStyle = 'rgba(0,0,0,0.16)';
  g.fillRect(0, 0, TW, yOf(0.9));
  // Chest and back band with the team name across the chest.
  g.fillStyle = kit.secondary;
  g.fillRect(0, yOf(0.74), TW, 34);
  g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(0, yOf(0.74) + 34, TW, 4);
  g.fillStyle = kit.secondary === '#f4f4f4' ? '#1b1f2a' : '#ffffff';
  g.font = '800 26px Velo, Helvetica, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(kit.team.toUpperCase(), 256, yOf(0.74) + 17, 220);
  // Sponsor on the chest below the band, and across the shoulders at the back.
  g.fillStyle = onPrimary;
  g.font = 'italic 800 24px Velo, Helvetica, Arial, sans-serif';
  g.fillText(sponsor, 256, yOf(0.6), 160);
  g.font = '800 20px Velo, Helvetica, Arial, sans-serif';
  g.fillText(sponsor.toUpperCase(), 768, yOf(0.92), 150);
  // Race number on the lower back, on a white bib, slightly off the spine.
  g.fillStyle = '#f4f4f2'; g.fillRect(768 - 50, yOf(0.5), 100, 74);
  g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 2; g.strokeRect(768 - 50, yOf(0.5), 100, 74);
  g.fillStyle = '#111';
  g.font = '800 52px Velo, Helvetica, Arial, sans-serif';
  g.fillText(String(number), 768, yOf(0.5) + 39);
  // Collar trim.
  g.fillStyle = kit.secondary; g.fillRect(0, 0, TW, 10);
  // The bottom of the suit is the shorts, with a waist seam.
  g.fillStyle = shorts; g.fillRect(0, yOf(0.17), TW, TH - yOf(0.17));
  g.fillStyle = kit.primary;
  for (const cxp of [0, 512, 1024]) g.fillRect(cxp - 10, yOf(0.17), 20, TH - yOf(0.17));
  // Aero ribbing over the shoulders: fine horizontal ribs.
  g.fillStyle = 'rgba(0,0,0,0.07)';
  for (let y = 12; y < yOf(0.86); y += 4) g.fillRect(0, y, TW, 1);
  // Seams: along the panels, the yoke, the waist and the spine.
  for (const cxp of [0, 512, 1024]) {
    seam(g, [[cxp - 22, yOf(0.86)], [cxp - 70, yOf(0.12)]]);
    seam(g, [[cxp + 22, yOf(0.86)], [cxp + 70, yOf(0.12)]]);
  }
  seam(g, [[0, yOf(0.9)], [TW, yOf(0.9)]], 0.25);
  seam(g, [[0, yOf(0.17)], [TW, yOf(0.17)]], 0.4);
  seam(g, [[768, yOf(1)], [768, yOf(0.52)]], 0.2);
  knit(g, 0, 0, TW, TH, rand, 0.045);

  // ---------------------------------------------------------------- shorts legs (thigh rect: 256 x 512)
  // x: around the leg, 0 and 256 on the outside, 128 on the inside. y: 0 at the hip to 512 at the knee.
  const R = (r: readonly number[]) => [r[0] * W, r[1] * H, r[2] * W, r[3] * H];
  {
    const [x, y, w, h] = R(RECT.thigh);
    g.fillStyle = shorts; g.fillRect(x, y, w, h);
    // Side stripe down the outside, in the main colour.
    g.fillStyle = kit.primary; g.fillRect(x, y, 20, h * 0.66); g.fillRect(x + w - 20, y, 20, h * 0.66);
    seam(g, [[x + 20, y], [x + 20, y + h * 0.66]]); seam(g, [[x + w - 20, y], [x + w - 20, y + h * 0.66]]);
    // Leg gripper: a band of silicone dots at the hem, two-thirds of the way to the knee.
    g.fillStyle = '#121418'; g.fillRect(x, y + h * 0.62, w, h * 0.05);
    g.fillStyle = 'rgba(255,255,255,0.18)';
    for (let i = 0; i < w; i += 6) for (let j = 0; j < h * 0.05; j += 6) g.fillRect(x + i, y + h * 0.62 + j, 2, 2);
    knit(g, x, y, w, h * 0.67, rand, 0.05);
    g.fillStyle = skin; g.fillRect(x, y + h * 0.67, w, h * 0.33);
  }
  // ---------------------------------------------------------------- shins (skin, then socks)
  {
    const [x, y, w, h] = R(RECT.shin);
    g.fillStyle = skin; g.fillRect(x, y, w, h);
    g.fillStyle = sock; g.fillRect(x, y + h * 0.56, w, h * 0.44);
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x, y + h * 0.56, w, 4);
    // Ribbed cuff and a stripe in the team colour.
    g.fillStyle = 'rgba(0,0,0,0.06)'; for (let i = 0; i < w; i += 4) g.fillRect(x + i, y + h * 0.56, 1, h * 0.08);
    g.fillStyle = kit.primary; g.fillRect(x, y + h * 0.65, w, 8);
    knit(g, x, y + h * 0.56, w, h * 0.44, rand, 0.04);
  }
  // ---------------------------------------------------------------- sleeves (right, then left)
  for (const rect of [RECT.upperArm, RECT.upperArmL]) {
    const [x, y, w, h] = R(rect);
    g.fillStyle = kit.primary; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(x, y, w, h * 0.2);          // yoke continues over the shoulder
    g.fillStyle = 'rgba(0,0,0,0.07)'; for (let j = 0; j < h * 0.55; j += 4) g.fillRect(x, y + j, w, 1);   // ribbing
    g.fillStyle = kit.secondary; g.fillRect(x, y + h * 0.5, w, h * 0.05);    // contrast cuff
    g.fillStyle = '#121418'; g.fillRect(x, y + h * 0.55, w, h * 0.03);       // gripper
    g.fillStyle = onPrimary; g.font = '800 18px Velo, Helvetica, Arial, sans-serif'; g.textAlign = 'center';
    g.fillText(sponsor.toUpperCase(), x + 40, y + h * 0.34, 70);  // on the outside of the arm
    knit(g, x, y, w, h * 0.58, rand, 0.045);
    g.fillStyle = skin; g.fillRect(x, y + h * 0.58, w, h * 0.42);
  }
  if (kit.design === 'taap') paintTaap(g, rand, skin, sock, number);
  // ---------------------------------------------------------------- skin
  {
    const [x, y, w, h] = R(RECT.skin);
    g.fillStyle = skin; g.fillRect(x, y, w, h);
    for (let k = 0; k < 900; k++) {
      g.fillStyle = rand() < 0.5 ? 'rgba(120,60,40,0.04)' : 'rgba(255,230,210,0.04)';
      const r = 2 + rand() * 6; g.beginPath(); g.arc(x + rand() * w, y + rand() * h, r, 0, Math.PI * 2); g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  return t;
}

/**
 * A physical material for the body that reads the kit atlas from the per-vertex kit coordinates.
 * Fabric gets a soft sheen and slightly rougher finish than skin.
 */
export function kitMaterial(atlas: THREE.Texture): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({
    roughness: 0.6, metalness: 0, vertexColors: true,
    sheen: 0.6, sheenRoughness: 0.55, sheenColor: new THREE.Color(0.35, 0.35, 0.35),
  });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.kitMap = { value: atlas };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 kit;\nflat varying float vRegion;\nvarying vec3 vKit;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRegion = kit.x; vKit = kit.yzw;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D kitMap;
flat varying float vRegion;
varying vec3 vKit;
// Each region's rectangle on the atlas, kept a few texels inside its edges so neighbours don't bleed in.
vec2 inRect(vec4 r, float u, float v) {
  vec2 m = vec2(8.0 / 1024.0);
  return r.xy + m + vec2(u, v) * (r.zw - 2.0 * m);
}
vec4 kitRect() {
  int r = int(vRegion + 0.5);
  if (r == 0) return vec4(0.0, 0.0, 1.0, 0.5);       // skinsuit top
  if (r == 2 || r == 6) return vec4(0.0, 0.5, 0.2, 0.5);  // shorts leg
  if (r == 3) return vec4(0.2, 0.5, 0.2, 0.5);       // shin and sock
  if (r == 4) return vec4(0.4, 0.5, 0.2, 0.5);       // right sleeve
  if (r == 5) return vec4(0.6, 0.5, 0.2, 0.5);       // left sleeve
  return vec4(0.8, 0.5, 0.2, 0.5);                   // skin
}
vec4 kitSample() {
  float along = clamp(vKit.x, 0.0, 1.0);
  float v = int(vRegion + 0.5) == 0 ? 1.0 - along : along;
  // Direction around the body, per pixel, so it never wraps across the texture. Texture filtering
  // takes its footprint from a second angle that wraps on the opposite side, so the seam stays sharp.
  float a = atan(vKit.z, vKit.y) / 6.2831853;
  int rg = int(vRegion + 0.5);
  if (rg == 2 || rg == 4) a = -a;
  float u = fract(a + 1.0);
  float u2 = fract(a + 1.5) - 0.5;
  vec4 r = kitRect();
  vec2 uv = inRect(r, u, v);
  // Of the two angles, take whichever changes less across the pixel: that one hasn't wrapped here.
  float dxu = dFdx(u), dxu2 = dFdx(u2), dyu = dFdy(u), dyu2 = dFdy(u2);
  float dx = abs(dxu) < abs(dxu2) ? dxu : dxu2, dy = abs(dyu) < abs(dyu2) ? dyu : dyu2;
  vec2 scale = r.zw - vec2(16.0 / 1024.0);
  vec2 gx = vec2(dx, dFdx(v)) * scale, gy = vec2(dy, dFdy(v)) * scale;
  // Keep the filter footprint inside the margin round each region, so neighbours never bleed in.
  float lim = 5.0 / 1024.0;
  gx *= min(1.0, lim / max(length(gx), 1e-6));
  gy *= min(1.0, lim / max(length(gy), 1e-6));
  return textureGrad(kitMap, uv, gx, gy);
}`)
      .replace('#include <map_fragment>', `
vec4 kitColor = kitSample();
diffuseColor.rgb *= kitColor.rgb;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
// Skin is a little smoother than the fabric.
if (int(vRegion + 0.5) == 1) roughnessFactor = 0.5;`);
  };
  // Shares one compiled program across riders.
  m.customProgramCacheKey = () => 'rider-kit';
  return m;
}
