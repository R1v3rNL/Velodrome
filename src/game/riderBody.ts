// The rider's body as one continuous skinned mesh: torso, neck, arms and legs share a surface,
// so there are no seams where one part meets another. A small skeleton bends it at the hips,
// lower back, knees, shoulders, elbows and neck; the pose code in riderModel.ts moves the bones.
//
// The torso is swept along a smooth curve through the spine joints. Arms and legs are built straight,
// as two straight segments meeting at the knee or elbow, and bend only at that joint: vertices within
// a couple of centimetres of it are shared between the bones either side, so a knee or elbow makes a
// proper angle (with a crease behind it) rather than a rubbery curve. Cross-sections change along each
// piece: glutes, a waist, a broad upper back; quads, the kneecap, a calf behind the shin; a deltoid,
// biceps, the point of the elbow and a forearm tapering to the wrist.

import * as THREE from 'three';

/** Joint positions in the rider's frame (x forward, y up, z right), for one pose. */
export interface Joints {
  hip: THREE.Vector3;        // centre of the hips, on the saddle
  mid: THREE.Vector3;        // middle of the back
  shoulder: THREE.Vector3;   // centre of the shoulder line
  neckTop: THREE.Vector3;    // base of the skull
  hips: [THREE.Vector3, THREE.Vector3];
  knees: [THREE.Vector3, THREE.Vector3];
  ankles: [THREE.Vector3, THREE.Vector3];
  shoulders: [THREE.Vector3, THREE.Vector3];
  elbows: [THREE.Vector3, THREE.Vector3];
  hands: [THREE.Vector3, THREE.Vector3];
}

export const newJoints = (): Joints => {
  const V = () => new THREE.Vector3();
  return { hip: V(), mid: V(), shoulder: V(), neckTop: V(), hips: [V(), V()], knees: [V(), V()], ankles: [V(), V()], shoulders: [V(), V()], elbows: [V(), V()], hands: [V(), V()] };
};

/** Bones, in skeleton order. Each runs from one joint to the next. */
export const BONES = ['spineLow', 'spineUp', 'neck', 'thighR', 'shinR', 'thighL', 'shinL', 'upperR', 'foreR', 'upperL', 'foreL'] as const;
type BoneName = typeof BONES[number];
const B = (n: BoneName) => BONES.indexOf(n);

/** The segment each bone spans, from the joints. */
export function boneEnds(j: Joints, i: number): [THREE.Vector3, THREE.Vector3] {
  switch (BONES[i]) {
    case 'spineLow': return [j.hip, j.mid];
    case 'spineUp': return [j.mid, j.shoulder];
    case 'neck': return [j.shoulder, j.neckTop];
    case 'thighR': return [j.hips[0], j.knees[0]];
    case 'shinR': return [j.knees[0], j.ankles[0]];
    case 'thighL': return [j.hips[1], j.knees[1]];
    case 'shinL': return [j.knees[1], j.ankles[1]];
    case 'upperR': return [j.shoulders[0], j.elbows[0]];
    case 'foreR': return [j.elbows[0], j.hands[0]];
    case 'upperL': return [j.shoulders[1], j.elbows[1]];
    default: return [j.elbows[1], j.hands[1]];
  }
}

const SIDE = new THREE.Vector3(0, 0, 1);
const tY = new THREE.Vector3(), tX = new THREE.Vector3(), tZ = new THREE.Vector3(), tM = new THREE.Matrix4();
/** Places a bone at a with its +Y towards b and its +Z as near the rider's right as it can be. */
export function placeBone(o: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3): void {
  tY.copy(b).sub(a).normalize();
  tX.crossVectors(tY, SIDE).normalize();
  tZ.crossVectors(tX, tY);
  tM.makeBasis(tX, tY, tZ);
  o.position.copy(a);
  o.quaternion.setFromRotationMatrix(tM);
}

// ---------------------------------------------------------------- shapes

/**
 * A cross-section profile along a piece: at fraction f, half-width w (across the body, z),
 * half-depth d (front to back), and how far the centre is pushed along the depth axis (o).
 * The depth axis is the curve tangent crossed with the rider's right: for a leg that is the back
 * of the leg, for the torso the belly, for an arm its underside.
 */
type Section = [f: number, w: number, d: number, o: number];

function sample(profile: Section[], f: number): [number, number, number] {
  if (f <= profile[0][0]) return [profile[0][1], profile[0][2], profile[0][3]];
  for (let i = 1; i < profile.length; i++) {
    const [f1, w1, d1, o1] = profile[i];
    if (f <= f1) {
      const [f0, w0, d0, o0] = profile[i - 1];
      // Smooth between stations, so the outline has no corners.
      let t = (f - f0) / (f1 - f0);
      t = t * t * (3 - 2 * t);
      return [w0 + (w1 - w0) * t, d0 + (d1 - d0) * t, o0 + (o1 - o0) * t];
    }
  }
  const l = profile[profile.length - 1];
  return [l[1], l[2], l[3]];
}

// Measurements for a 1.80 m, 75 kg track rider, in metres (half-widths and half-depths).
// Torso, from the bottom of the seat (f 0) to the tops of the shoulders (f 1).
const TORSO: Section[] = [
  [0, 0.1, 0.072, -0.01],
  [0.06, 0.142, 0.102, -0.018],    // seat and glutes, pushing out a little behind
  [0.16, 0.15, 0.104, -0.01],      // across the top of the hips
  [0.32, 0.13, 0.09, 0.004],       // waist
  [0.5, 0.142, 0.1, 0.01],
  [0.66, 0.168, 0.118, 0.016],     // ribcage, deeper on the chest side
  [0.8, 0.196, 0.114, 0.008],      // lats: the back broadens towards the shoulders
  [0.9, 0.206, 0.1, 0.0],          // across the shoulders
  [0.97, 0.17, 0.08, -0.006],
  [1, 0.11, 0.055, -0.01],
]
const NECK: Section[] = [[0, 0.07, 0.07, 0], [0.35, 0.058, 0.056, 0.004], [1, 0.052, 0.05, 0.006]];
// Leg from the hip joint (f 0) through the knee (0.5) to the ankle (1).
const LEG: Section[] = [
  [0, 0.09, 0.098, 0.0],
  [0.06, 0.088, 0.096, -0.004],
  [0.2, 0.08, 0.088, -0.01],       // quads, bulging on the front (negative is the front of the leg)
  [0.33, 0.07, 0.076, -0.012],
  [0.42, 0.057, 0.058, -0.008],    // vastus medialis just above the knee
  [0.465, 0.05, 0.049, -0.004],
  [0.5, 0.049, 0.05, -0.006],      // kneecap: a slight, flat bump on the front
  [0.53, 0.046, 0.047, -0.002],
  [0.56, 0.044, 0.046, 0.002],     // below the knee, before the calf
  [0.66, 0.049, 0.058, 0.016],     // calf, behind the shin
  [0.77, 0.041, 0.048, 0.012],
  [0.88, 0.03, 0.033, 0.004],
  [0.95, 0.032, 0.038, 0.006],     // ankle: the bones either side, and the Achilles behind
  [1, 0.034, 0.044, 0.01],
]
// Arm from the shoulder joint (f 0) through the elbow (0.5) to the grip (1).
const ARM: Section[] = [
  [0, 0.04, 0.042, -0.004],
  [0.08, 0.052, 0.055, -0.004],    // deltoid
  [0.2, 0.046, 0.049, 0.0],
  [0.33, 0.042, 0.045, 0.0],       // biceps and triceps
  [0.45, 0.034, 0.035, 0.002],
  [0.5, 0.032, 0.034, 0.005],      // point of the elbow, on the outside of the bend
  [0.54, 0.035, 0.035, 0.002],
  [0.62, 0.037, 0.035, -0.002],    // forearm muscle just below the elbow
  [0.8, 0.029, 0.026, 0.0],
  [0.92, 0.025, 0.019, 0.0],       // wrist
  [1, 0.026, 0.02, 0.0],
]

interface Piece {
  points: THREE.Vector3[];         // joints the curve passes through, in the bind pose
  profile: Section[];
  rings: number; segs: number;
  /** How round the section is: 2 an ellipse, higher is squarer. */
  square: number;
  /** Bone weights at fraction f along the piece. */
  weights: (f: number) => [number, number][];
  /** Material group and texture v for fraction f; a group change makes a seam at that ring. */
  group: (f: number) => [group: number, v: number];
  capStart: boolean; capEnd: boolean;
  scale: { w: number; d: number };
  /** Spread rings by length along the curve, rather than by joint (where the joints sit at fixed fractions). */
  byLength?: boolean;
  /** Straight segments between the points (a limb), instead of a smooth curve. The middle point is at f = 0.5. */
  straight?: boolean;
}

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const blend = (a: number, b: number, t: number): [number, number][] => t <= 0 ? [[a, 1]] : t >= 1 ? [[b, 1]] : [[a, 1 - t], [b, t]];

/** Material groups. */
export const GROUP = { suit: 0, skin: 1, shorts: 2, shin: 3, sleeve: 4 } as const;

interface Out { pos: number[]; nrm: number[]; uv: number[]; idx: number[][]; skinIndex: number[]; skinWeight: number[] }

function sweep(p: Piece, out: Out): void {
  const curve = new THREE.CatmullRomCurve3(p.points, false, 'centripetal');
  const seg = (f: number, c: THREE.Vector3, t: THREE.Vector3) => {
    // Two straight segments; the tangent turns only within a centimetre or so of the joint.
    const [a, j, e] = p.points;
    if (f <= 0.5) c.lerpVectors(a, j, f / 0.5); else c.lerpVectors(j, e, (f - 0.5) / 0.5);
    const t1 = j.clone().sub(a).normalize(), t2 = e.clone().sub(j).normalize();
    t.copy(t1).lerp(t2, smooth(0.49, 0.51, f)).normalize();
  };
  const n = p.rings, m = p.segs;
  // Positions on a continuous grid first, so normals can be taken from neighbours without seams.
  const grid: THREE.Vector3[][] = [];
  const centres: THREE.Vector3[] = [], tangents: THREE.Vector3[] = [];
  const X = new THREE.Vector3(), Zs = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const c = new THREE.Vector3(), t = new THREE.Vector3();
    if (p.straight) seg(f, c, t);
    else { c.copy(p.byLength ? curve.getPointAt(f) : curve.getPoint(f)); t.copy(p.byLength ? curve.getTangentAt(f) : curve.getTangent(f)).normalize(); }
    X.crossVectors(t, SIDE).normalize();
    Zs.crossVectors(X, t);
    const [w0, d0, o0] = sample(p.profile, f);
    const w = w0 * p.scale.w, d = d0 * p.scale.d, o = o0 * p.scale.d;
    const ring: THREE.Vector3[] = [];
    for (let j = 0; j <= m; j++) {
      const phi = j / m * Math.PI * 2;
      const s = Math.sin(phi), co = Math.cos(phi);
      // Superellipse: flatter sides than an ellipse, like a body rather than a tube.
      const e = 2 / p.square;
      const sx = Math.sign(s) * Math.pow(Math.abs(s), e), cz = Math.sign(co) * Math.pow(Math.abs(co), e);
      ring.push(c.clone().addScaledVector(X, sx * d + o).addScaledVector(Zs, cz * w));
    }
    grid.push(ring); centres.push(c); tangents.push(t);
  }
  const normalAt = (i: number, j: number) => {
    const a = grid[Math.min(n, i + 1)][j], b = grid[Math.max(0, i - 1)][j];
    const jn = (j + 1) % m, jp = (j - 1 + m) % m;
    const c = grid[i][jn], d = grid[i][jp];
    const along = a.clone().sub(b), around = c.clone().sub(d);
    return around.cross(along).normalize();
  };
  // Rings, split into material groups where the group changes (the seam ring is duplicated).
  let prevGroup = -1, prevBase = -1;
  const emitRing = (i: number, group: number, v: number) => {
    const f = i / n;
    const base = out.pos.length / 3;
    const ws = p.weights(f);
    for (let j = 0; j <= m; j++) {
      const q = grid[i][j];
      out.pos.push(q.x, q.y, q.z);
      const nm = normalAt(i, j % m);
      out.nrm.push(nm.x, nm.y, nm.z);
      out.uv.push(j / m, v);
      out.skinIndex.push(ws[0][0], ws[1]?.[0] ?? 0, 0, 0);
      out.skinWeight.push(ws[0][1], ws[1]?.[1] ?? 0, 0, 0);
    }
    return base;
  };
  for (let i = 0; i <= n; i++) {
    const [g, v] = p.group(i / n);
    if (prevGroup !== -1 && g !== prevGroup) {
      // Close the previous group with a copy of this ring in its material, then start the new one here.
      const seam = emitRing(i, prevGroup, 1);
      quads(out.idx[prevGroup], prevBase, seam, m);
      prevBase = emitRing(i, g, 0);
    } else {
      const base = emitRing(i, g, v);
      if (prevBase >= 0) quads(out.idx[g], prevBase, base, m);
      prevBase = base;
    }
    prevGroup = g;
    if (i === 0 && p.capStart) cap(out, centres[0], tangents[0].clone().negate(), prevBase, m, g, v, p.weights(0), true);
  }
  if (p.capEnd) cap(out, centres[n], tangents[n], prevBase, m, prevGroup, 1, p.weights(1), false);
}

function quads(idx: number[], a: number, b: number, m: number): void {
  // Wound so the faces point outwards.
  for (let j = 0; j < m; j++) idx.push(a + j, a + j + 1, b + j, a + j + 1, b + j + 1, b + j);
}

/** Closes the end of a piece with a rounded dome over the last ring. */
function cap(out: Out, centre: THREE.Vector3, dir: THREE.Vector3, ring: number, m: number, g: number, v: number, ws: [number, number][], start: boolean): void {
  // The dome reaches out about half the ring's radius beyond the end.
  const r = Math.hypot(out.pos[ring * 3] - centre.x, out.pos[ring * 3 + 1] - centre.y, out.pos[ring * 3 + 2] - centre.z);
  const tip = centre.clone().addScaledVector(dir, r * 0.55);
  const t = out.pos.length / 3;
  out.pos.push(tip.x, tip.y, tip.z);
  out.nrm.push(dir.x, dir.y, dir.z);
  out.uv.push(0.5, v);
  out.skinIndex.push(ws[0][0], ws[1]?.[0] ?? 0, 0, 0);
  out.skinWeight.push(ws[0][1], ws[1]?.[1] ?? 0, 0, 0);
  for (let j = 0; j < m; j++) {
    if (start) out.idx[g].push(t, ring + j + 1, ring + j);
    else out.idx[g].push(t, ring + j, ring + j + 1);
  }
}

/**
 * Builds the body for a rider of length scale k (height / 1.80 m) and build b (girth), skinned to
 * bones placed at the given bind-pose joints. Returns the mesh and its bones, in BONES order.
 */
export function buildBody(k: number, b: number, bind: Joints, materials: THREE.Material[]): { mesh: THREE.SkinnedMesh; bones: THREE.Bone[] } {
  const out: Out = { pos: [], nrm: [], uv: [], idx: [[], [], [], [], []], skinIndex: [], skinWeight: [] };
  const scale = { w: k * b, d: k * b };
  const dirLow = bind.mid.clone().sub(bind.hip).normalize();
  const dirUp = bind.shoulder.clone().sub(bind.mid).normalize();

  // Torso: from just under the hips, through the middle of the back, to the tops of the shoulders.
  const seat = bind.hip.clone().addScaledVector(dirLow, -0.05 * k).add(new THREE.Vector3(0, -0.015 * k, 0));
  const top = bind.shoulder.clone().addScaledVector(dirUp, 0.05 * k).add(new THREE.Vector3(0, 0.01 * k, 0));
  // Fractions where the curve passes the hips, the middle of the back and the shoulders (equal spacing by point).
  sweep({
    points: [seat, bind.hip, bind.mid, bind.shoulder, top], profile: TORSO, rings: 40, segs: 28, square: 2.25,
    weights: f => blend(B('spineLow'), B('spineUp'), smooth(0.4, 0.62, f)),
    group: f => [GROUP.suit, f], capStart: true, capEnd: true, scale, byLength: true,
  }, out);
  // Neck: from inside the shoulders up into the skull.
  const neckStart = bind.shoulder.clone().addScaledVector(dirUp, -0.03 * k);
  sweep({
    points: [neckStart, bind.shoulder.clone().lerp(bind.neckTop, 0.5), bind.neckTop], profile: NECK, rings: 8, segs: 16, square: 2,
    weights: f => blend(B('spineUp'), B('neck'), smooth(0.15, 0.55, f)),
    group: () => [GROUP.skin, 0.5], capStart: false, capEnd: true, scale: { w: k * Math.sqrt(b), d: k * Math.sqrt(b) },
  }, out);
  for (let i = 0; i < 2; i++) {
    const thigh = B(i === 0 ? 'thighR' : 'thighL'), shin = B(i === 0 ? 'shinR' : 'shinL');
    sweep({
      points: [bind.hips[i], bind.knees[i], bind.ankles[i]], profile: LEG, rings: 56, segs: 20, square: 2.15, straight: true,
      // The top of the thigh stays with the hips, so it doesn't swing out of the seat as the leg moves.
      // The knee is a hinge: only the vertices right at it are shared between thigh and shin.
      weights: f => f < 0.2 ? blend(B('spineLow'), thigh, smooth(0.02, 0.16, f)) : blend(thigh, shin, smooth(0.486, 0.514, f)),
      group: f => (f < 0.5 ? [GROUP.shorts, f / 0.5] : [GROUP.shin, (f - 0.5) / 0.5]),
      capStart: true, capEnd: true, scale,
    }, out);
    const upper = B(i === 0 ? 'upperR' : 'upperL'), fore = B(i === 0 ? 'foreR' : 'foreL');
    sweep({
      points: [bind.shoulders[i], bind.elbows[i], bind.hands[i]], profile: ARM, rings: 44, segs: 16, square: 2.1, straight: true,
      weights: f => f < 0.2 ? blend(B('spineUp'), upper, smooth(0.0, 0.12, f)) : blend(upper, fore, smooth(0.478, 0.522, f)),
      group: f => (f < 0.5 ? [GROUP.sleeve, f / 0.5] : [GROUP.skin, 0.5]),
      // The top of the arm starts inside the shoulder, so it needs no cap of its own.
      capStart: false, capEnd: true, scale,
    }, out);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(out.nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(out.skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(out.skinWeight, 4));
  const all: number[] = [];
  out.idx.forEach((list, g) => { geo.addGroup(all.length, list.length, g); for (const x of list) all.push(x); });
  geo.setIndex(all);
  geo.computeBoundingSphere();
  // Room for the limbs to move away from the bind pose.
  geo.boundingSphere!.radius += 0.4;

  const bones = BONES.map(name => { const bone = new THREE.Bone(); bone.name = name; return bone; });
  const mesh = new THREE.SkinnedMesh(geo, materials);
  for (const bone of bones) mesh.add(bone);
  bones.forEach((bone, i) => { const [a, c] = boneEnds(bind, i); placeBone(bone, a, c); });
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  // Culling bounds: the bind pose's, padded for the limbs. three.js would otherwise work them out once
  // from whatever pose the rider happens to be in, and parts of a rider could vanish later.
  mesh.boundingSphere = geo.boundingSphere!.clone();
  mesh.castShadow = true;
  return { mesh, bones };
}
