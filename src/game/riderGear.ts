// Helmet, glasses, straps and shoes, built to fit the head and foot of a 1.80 m rider.
//
// Helmet: a road helmet shell fitted over the head, about 2.5 cm thick, low at the back and
// sitting just above the brow at the front, with real recessed vents (the same vent map paints
// them dark), a visible rim, and straps around the ears to a buckle under the chin.
// Shoes: a low, pointed road shoe with a heel cup, a stiff sole, a cleat under the ball of the
// foot and a closure dial. The shoe's origin is the pedal spindle, under the ball of the foot.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** The head's shape (see riderModel.ts): an ellipsoid with these half-sizes, centred here. */
export const HEAD = { x: 0.1007, y: 0.1064, z: 0.0798, c: new THREE.Vector3(0.004, -0.01, 0) };

// ---------------------------------------------------------------- helmet

/** Polar angle (from the crown) of the helmet's lower edge, by azimuth a (0 = front, ±π = back). */
// Just above the brow at the front, just above the ears at the sides, and down over the back of the skull.
const rimAngle = (a: number) => 1.72 - 0.42 * Math.cos(a);

/** Vents in (azimuth, fraction from crown to rim): front intakes, channels over the top, side and rear vents. */
const VENTS: [a: number, f: number, da: number, df: number][] = [
  [-0.36, 0.74, 0.12, 0.1], [-0.12, 0.76, 0.1, 0.09], [0.12, 0.76, 0.1, 0.09], [0.36, 0.74, 0.12, 0.1],   // front intakes
  [-0.3, 0.5, 0.11, 0.16], [0.3, 0.5, 0.11, 0.16],                                                        // over the top
  [-1.15, 0.6, 0.16, 0.12], [1.15, 0.6, 0.16, 0.12],                                                      // side vents
  [Math.PI - 0.32, 0.66, 0.14, 0.12], [-(Math.PI - 0.32), 0.66, 0.14, 0.12], [Math.PI, 0.7, 0.12, 0.1],  // rear exhausts
];
/** 1 inside a vent, 0 outside, soft at the edge. */
function ventAt(a: number, f: number): number {
  let m = 0;
  for (const [va, vf, da, df] of VENTS) {
    let d = a - va;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const e = (d / da) ** 2 + ((f - vf) / df) ** 2;
    m = Math.max(m, 1 - THREE.MathUtils.smoothstep(e, 0.6, 1));
  }
  return m;
}

/** The outer shell and, as a second group, the rim and liner. In head coordinates (x forward, y up, z right). */
export function helmetGeometry(): THREE.BufferGeometry {
  const A = 96, T = 30;
  const pos: number[] = [], uv: number[] = [], idx0: number[] = [], idx1: number[] = [];
  const point = (a: number, t: number, inset: number) => {
    // Shell radii: head plus padding, a little longer at the back for the tail.
    const back = Math.max(0, -Math.cos(a)) ** 2;
    const rx = HEAD.x + 0.026 + 0.012 * back - inset, ry = HEAD.y + 0.022 - inset, rz = HEAD.z + 0.026 - inset;
    return new THREE.Vector3(rx * Math.sin(t) * Math.cos(a), ry * Math.cos(t), rz * Math.sin(t) * Math.sin(a)).add(HEAD.c);
  };
  // Outer shell, with the vents pressed in.
  for (let j = 0; j <= T; j++) {
    for (let i = 0; i <= A; i++) {
      const a = -Math.PI + i / A * Math.PI * 2;
      const f = j / T;
      const t = f * rimAngle(a);
      const p = point(a, t, 0.005 * ventAt(a, f));
      pos.push(p.x, p.y, p.z);
      uv.push(i / A, 1 - f);
    }
  }
  const row = A + 1;
  for (let j = 0; j < T; j++) for (let i = 0; i < A; i++) {
    const a = j * row + i, b = a + row;
    idx0.push(a, a + 1, b, a + 1, b + 1, b);
  }
  // Rim: from the shell's edge in to the liner, then the liner up inside.
  const base = pos.length / 3;
  for (const [inset, lift] of [[0, 0], [0.02, 0], [0.02, 0.15]] as const) {
    for (let i = 0; i <= A; i++) {
      const a = -Math.PI + i / A * Math.PI * 2;
      const p = point(a, rimAngle(a) * (1 - lift), inset);
      pos.push(p.x, p.y, p.z);
      uv.push(i / A, 0);
    }
  }
  for (let r = 0; r < 2; r++) for (let i = 0; i < A; i++) {
    const a = base + r * row + i, b = a + row;
    idx1.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex([...idx0, ...idx1]);
  g.addGroup(0, idx0.length, 0);
  g.addGroup(idx0.length, idx1.length, 1);
  g.computeVertexNormals();
  return g;
}

let ventMask: Float32Array | null = null;

/** Helmet paint: team colour with an accent sweep on each side, and dark vents where the shell is pressed in. */
export function helmetTexture(base: string, accent: string): THREE.CanvasTexture {
  const W = 512, H = 128;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = base; g.fillRect(0, 0, W, H);
  // u runs round from the back (0) through the left side, the front (0.5) and the right side; v from the rim (0) to the crown (1).
  // Accent sweep along each side, rising towards the back.
  g.fillStyle = accent;
  for (const side of [-1, 1]) {
    g.beginPath();
    const u = (a: number) => (a + Math.PI) / (Math.PI * 2) * W, y = (f: number) => H * f;
    const a0 = side * 0.55, a1 = side * 2.5;
    g.moveTo(u(a0), y(0.78)); g.lineTo(u(a1), y(0.6)); g.lineTo(u(a1), y(0.68)); g.lineTo(u(a0), y(0.84));
    g.closePath(); g.fill();
  }
  // Vents, from the same map that shapes the shell (worked out once, shared by every helmet).
  if (!ventMask) {
    ventMask = new Float32Array(W * H);
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) ventMask[py * W + px] = ventAt(-Math.PI + px / W * Math.PI * 2, py / H);
  }
  const img = g.getImageData(0, 0, W, H);
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const m = ventMask[py * W + px];
    if (m > 0.02) {
      const k = (py * W + px) * 4;
      for (let ch = 0; ch < 3; ch++) img.data[k + ch] = img.data[k + ch] * (1 - m * 0.88) + 14 * m * 0.88;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

/** Straps: in front of and behind each ear, meeting below it, and on under the chin to the buckle. */
export function strapGeometry(): THREE.BufferGeometry {
  const rimPoint = (a: number) => {
    const t = rimAngle(a) * 0.97;
    return new THREE.Vector3((HEAD.x + 0.012) * Math.sin(t) * Math.cos(a), (HEAD.y + 0.01) * Math.cos(t), (HEAD.z + 0.01) * Math.sin(t) * Math.sin(a)).add(HEAD.c);
  };
  const parts: THREE.BufferGeometry[] = [];
  const tube = (pts: THREE.Vector3[]) => parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.0035, 5, false));
  for (const s of [-1, 1]) {
    const join = new THREE.Vector3(-0.002, -0.078, s * (HEAD.z + 0.004)).add(HEAD.c);
    tube([rimPoint(s * 1.3), new THREE.Vector3(0.03, -0.035, s * (HEAD.z + 0.006)).add(HEAD.c), join]);
    tube([rimPoint(s * 2.0), new THREE.Vector3(-0.035, -0.04, s * (HEAD.z + 0.004)).add(HEAD.c), join]);
    tube([join, new THREE.Vector3(0.025, -0.112, s * 0.045).add(HEAD.c), new THREE.Vector3(0.04, -0.118, 0).add(HEAD.c)]);
  }
  return mergeGeometries(parts)!;
}

/** Wraparound sports glasses: a curved lens across the eyes and thin arms back to the ears. */
export function glassesGeometry(): { lens: THREE.BufferGeometry; arms: THREE.BufferGeometry } {
  const A = 28, Y = 4;
  const pos: number[] = [], idx: number[] = [];
  const y0 = -0.022, y1 = 0.026;     // relative to the head's centre: eyes are a little below it
  for (let j = 0; j <= Y; j++) {
    const y = y0 + (y1 - y0) * j / Y;
    // Lens slightly fuller in the middle, tapering at the sides.
    for (let i = 0; i <= A; i++) {
      const a = -1.25 + 2.5 * i / A;
      const shrink = Math.sqrt(Math.max(0, 1 - (y / HEAD.y) ** 2));
      const taper = 1 - 0.3 * Math.abs(a / 1.25) ** 3 * (j === 0 || j === Y ? 1 : 0);
      const yy = y * (Math.abs(a) > 0.9 ? taper : 1);
      pos.push((HEAD.x + 0.014) * shrink * Math.cos(a), yy, (HEAD.z + 0.012) * shrink * Math.sin(a));
    }
  }
  for (let j = 0; j < Y; j++) for (let i = 0; i < A; i++) {
    const a = j * (A + 1) + i, b = a + A + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const lens = new THREE.BufferGeometry();
  lens.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  lens.setIndex(idx);
  lens.translate(HEAD.c.x, HEAD.c.y, HEAD.c.z);
  lens.computeVertexNormals();
  const arms = mergeGeometries([-1, 1].map(s => {
    const p = (a: number) => new THREE.Vector3((HEAD.x + 0.01) * Math.cos(a), 0.016, (HEAD.z + 0.008) * Math.sin(a)).add(HEAD.c);
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3([p(s * 1.2), p(s * 1.5), p(s * 1.8)]), 6, 0.003, 4, false);
  }))!;
  return { lens, arms };
}

// ---------------------------------------------------------------- shoes

// Along the shoe from heel to toe: [x, half-width, sole height, top of the upper]. Origin: pedal spindle under the ball of the foot.
const SHOE: [number, number, number, number][] = [
  [-0.18, 0.024, 0.018, 0.07],
  [-0.174, 0.031, 0.014, 0.088],  // heel cup, up round the back of the heel
  [-0.158, 0.036, 0.012, 0.096],
  [-0.125, 0.039, 0.012, 0.098],  // ankle collar
  [-0.085, 0.041, 0.012, 0.092],
  [-0.045, 0.045, 0.012, 0.08],   // instep, under the dial
  [-0.005, 0.048, 0.012, 0.066],
  [0.025, 0.049, 0.012, 0.057],   // ball of the foot, over the cleat
  [0.055, 0.046, 0.013, 0.047],
  [0.08, 0.038, 0.015, 0.038],
  [0.098, 0.026, 0.018, 0.031],
  [0.108, 0.012, 0.021, 0.026],   // pointed toe
]

/** The upper, and the sole (with the cleat and pedal), as separate geometries. */
export function shoeGeometry(): { upper: THREE.BufferGeometry; sole: THREE.BufferGeometry; dial: THREE.BufferGeometry } {
  const segs = 20;
  const pos: number[] = [], idx: number[] = [];
  const n = SHOE.length;
  for (let r = 0; r < n; r++) {
    const [x, w, lo, hi] = SHOE[r];
    for (let j = 0; j <= segs; j++) {
      const phi = j / segs * Math.PI * 2;
      const s = Math.sin(phi), c = Math.cos(phi);
      // A rounded-box section: flat underneath, domed on top.
      const sy = s >= 0 ? Math.pow(s, 0.8) : -Math.pow(-s, 3);
      const cz = Math.sign(c) * Math.pow(Math.abs(c), 0.7);
      const y = lo + (hi - lo) * (0.5 + 0.5 * sy);
      pos.push(x, y, cz * w * (s < 0 ? 0.92 : 1));
    }
  }
  for (let r = 0; r < n - 1; r++) for (let j = 0; j < segs; j++) {
    const a = r * (segs + 1) + j, b = a + segs + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  // Close heel and toe.
  for (const [r, flip] of [[0, true], [n - 1, false]] as const) {
    const [x, , lo, hi] = SHOE[r];
    const centre = pos.length / 3;
    pos.push(x + (flip ? -0.004 : 0.004), (lo + hi) / 2, 0);
    for (let j = 0; j < segs; j++) {
      const a = r * (segs + 1) + j;
      if (flip) idx.push(centre, a, a + 1); else idx.push(centre, a + 1, a);
    }
  }
  const upper = new THREE.BufferGeometry();
  upper.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  upper.setIndex(idx);
  upper.computeVertexNormals();

  // Stiff sole following the outline, a cleat under the ball of the foot, and the pedal body under that.
  const outline = new THREE.Shape();
  outline.moveTo(SHOE[0][0], 0);
  for (const [x, w] of SHOE) outline.lineTo(x, w * 0.96);
  for (let r = n - 1; r >= 0; r--) outline.lineTo(SHOE[r][0], -SHOE[r][1] * 0.96);
  const soleGeo = new THREE.ExtrudeGeometry(outline, { depth: 0.009, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, 0.014, 0);
  const cleat = new THREE.BoxGeometry(0.06, 0.008, 0.055).translate(0.018, 0.004, 0);
  const pedal = new THREE.BoxGeometry(0.085, 0.012, 0.07).translate(0.0, -0.006, 0);
  const sole = mergeGeometries([soleGeo.toNonIndexed(), cleat.toNonIndexed(), pedal.toNonIndexed()])!;
  // A closure dial on the outside of the instep.
  const dial = new THREE.CylinderGeometry(0.014, 0.014, 0.01, 14).rotateX(Math.PI / 2).translate(-0.05, 0.075, 0.038);
  return { upper, sole, dial };
}

/** Where the ankle joint sits inside the shoe, in the shoe's frame: above the back of the foot. */
export const ANKLE_IN_SHOE = new THREE.Vector2(-0.105, 0.078);
