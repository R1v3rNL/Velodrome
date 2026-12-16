// The rider's body as one smooth surface, built from anatomy.
//
// Each bone carries a few shapes: a core (the limb or trunk) and the muscles that sit on it
// (deltoids, pecs, trapezius, lats, erector spinae, glutes, quads with the teardrop above the
// knee, hamstrings, adductors, calves, tibialis, biceps, triceps, forearm muscles), plus skull
// and jaw. Together they define a signed distance field; neighbouring shapes are blended with a
// smooth minimum, so a shoulder flows into the chest and back instead of meeting it at a crease.
//
// The field is turned into a mesh once (surface nets on a sparse grid), in the bind pose, and the
// mesh is skinned to the bones. Every vertex also gets:
// - smooth normals from the field's gradient;
// - ambient occlusion from the field (the darkening in the creases between muscles and joints),
//   stored as a vertex colour so the depth shows even in flat light;
// - kit coordinates (which part of the body, how far along it, and the direction around it),
//   so the race kit can be painted onto it without seams (see riderKit.ts).

import * as THREE from 'three';
import { Joints, BONES } from './riderBody';

/** Bone index for the head: after the body bones. Placed from the head group, not from two joints. */
export const HEAD_BONE = BONES.length;
export const ALL_BONES = [...BONES, 'head'] as const;
const B = (n: typeof ALL_BONES[number]) => ALL_BONES.indexOf(n);

/** Body regions, for the kit. */
export const REGION = { torso: 0, skin: 1, thigh: 2, shin: 3, upperArm: 4, upperArmL: 5, thighL: 6 } as const;

interface Frame { o: THREE.Vector3; x: THREE.Vector3; y: THREE.Vector3; z: THREE.Vector3; len: number }

type Prim = {
  bone: number;
  /** Blend radius with the rest of the body: bigger is softer. */
  k: number;
  // Bounding sphere, for skipping far shapes quickly.
  c: THREE.Vector3; R: number;
  // In bone-local coordinates.
  kind: 'ellipsoid' | 'capsule';
  p: THREE.Vector3;       // ellipsoid centre, or capsule start
  q: THREE.Vector3;       // capsule end
  r: THREE.Vector3;       // ellipsoid radii (x, y, z); capsule: r.x start radius, r.y end radius
  s: [number, number];    // capsule cross-section scale (x, z)
  f: Frame;
};

const SIDE = new THREE.Vector3(0, 0, 1);
function frameFor(a: THREE.Vector3, b: THREE.Vector3): Frame {
  const y = b.clone().sub(a);
  const len = y.length();
  y.normalize();
  const x = new THREE.Vector3().crossVectors(y, SIDE).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  return { o: a.clone(), x, y, z, len };
}

const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/**
 * The anatomy, in each bone's own frame. For a bone running from joint a to joint b:
 * y runs along the bone (as a fraction t of its length), x is "front/back" (see below) and z is the
 * rider's right. For the trunk and neck, +x is the front (belly, throat). For the legs, +x is the
 * back of the leg, so the quads sit at -x. For the arms, which reach forward and down, -x is the top
 * of the arm (triceps) and +x the underside (biceps). For limbs, z is mirrored on the left side, so
 * "+z" always means the outside of the limb.
 */
function anatomy(bind: Joints, head: { o: THREE.Vector3; q: THREE.Quaternion }, k: number, b: number): Prim[] {
  const prims: Prim[] = [];
  const frames: Frame[] = [];
  const ends: [THREE.Vector3, THREE.Vector3][] = [
    [bind.hip, bind.mid], [bind.mid, bind.shoulder], [bind.shoulder, bind.neckTop],
    [bind.hips[0], bind.knees[0]], [bind.knees[0], bind.ankles[0]], [bind.hips[1], bind.knees[1]], [bind.knees[1], bind.ankles[1]],
    [bind.shoulders[0], bind.elbows[0]], [bind.elbows[0], bind.hands[0]], [bind.shoulders[1], bind.elbows[1]], [bind.elbows[1], bind.hands[1]],
  ];
  for (const [a, c] of ends) frames.push(frameFor(a, c));
  // The head: its own axes (x forward, y up, z right), at the head's centre.
  const hx = new THREE.Vector3(1, 0, 0).applyQuaternion(head.q), hy = new THREE.Vector3(0, 1, 0).applyQuaternion(head.q), hz = new THREE.Vector3(0, 0, 1).applyQuaternion(head.q);
  frames.push({ o: head.o.clone(), x: hx, y: hy, z: hz, len: 1 });

  const g = b;                 // girth
  const toWorld = (f: Frame, v: THREE.Vector3) => f.o.clone().addScaledVector(f.x, v.x).addScaledVector(f.y, v.y).addScaledVector(f.z, v.z);
  /** Ellipsoid at fraction t along the bone, offset x (front/back) and z (side), with radii along x, the bone, and z. */
  const E = (bone: number, t: number, x: number, z: number, rx: number, ry: number, rz: number, blend: number, side = 1) => {
    const f = frames[bone];
    const p = new THREE.Vector3(x * k * g, t * f.len, z * k * side * g);
    const r = new THREE.Vector3(rx * k * g, ry * k, rz * k * g);
    prims.push({ bone, k: blend * k, kind: 'ellipsoid', p, q: p, r, s: [1, 1], f, c: toWorld(f, p), R: Math.max(r.x, r.y, r.z) });
  };
  /** Tapered capsule along the bone from fraction t0 to t1, radii r0 to r1, with its section stretched by sx (front/back) and sz (side). */
  const C = (bone: number, t0: number, t1: number, r0: number, r1: number, sx: number, sz: number, blend: number, x = 0) => {
    const f = frames[bone];
    const p = new THREE.Vector3(x * k * g, t0 * f.len, 0), q = new THREE.Vector3(x * k * g, t1 * f.len, 0);
    const r = new THREE.Vector3(r0 * k * g, r1 * k * g, 0);
    const mid = p.clone().add(q).multiplyScalar(0.5);
    prims.push({ bone, k: blend * k, kind: 'capsule', p, q, r, s: [sx, sz], f, c: toWorld(f, mid), R: p.distanceTo(q) / 2 + Math.max(r.x, r.y) * Math.max(sx, sz) });
  };
  /** Head shapes, in the head's own axes (x forward, y up, z right). */
  const H = (x: number, y: number, z: number, rx: number, ry: number, rz: number, blend: number) => {
    const f = frames[HEAD_BONE];
    const p = new THREE.Vector3(x * k, y * k, z * k), r = new THREE.Vector3(rx * k, ry * k, rz * k);
    prims.push({ bone: HEAD_BONE, k: blend * k, kind: 'ellipsoid', p, q: p, r, s: [1, 1], f, c: toWorld(f, p), R: Math.max(r.x, r.y, r.z) });
  };

  const LOW = B('spineLow'), UP = B('spineUp'), NECK = B('neck');
  // ---------------- trunk (hip to mid-back: about 28 cm; mid-back to shoulders: about 30 cm)
  E(LOW, 0.1, 0.0, 0, 0.1, 0.12, 0.15, 0.05);                 // pelvis, across the saddle
  for (const s of [1, -1]) E(LOW, 0.02, -0.04, 0.072, 0.082, 0.095, 0.08, 0.04, s);    // glutes
  C(LOW, 0.3, 1.05, 0.1, 0.104, 0.94, 1.32, 0.06);            // waist and abdomen
  for (const s of [1, -1]) E(LOW, 0.6, -0.082, 0.032, 0.028, 0.15, 0.03, 0.03, s);     // erector spinae, either side of the spine
  for (const s of [1, -1]) E(LOW, 0.25, 0.0, 0.11, 0.06, 0.08, 0.05, 0.04, s);         // obliques over the hips
  E(UP, 0.32, 0.012, 0, 0.112, 0.19, 0.158, 0.06);            // ribcage
  for (const s of [1, -1]) E(UP, 0.42, -0.03, 0.105, 0.068, 0.16, 0.08, 0.04, s);      // lats
  E(UP, 0.86, -0.005, 0, 0.088, 0.11, 0.19, 0.05);            // shoulder girdle
  for (const s of [1, -1]) E(UP, 0.94, -0.04, 0.06, 0.03, 0.09, 0.07, 0.04, s);        // trapezius, low and flat
  for (const s of [1, -1]) E(UP, 0.78, 0.058, 0.068, 0.038, 0.085, 0.078, 0.035, s);   // pecs
  for (const s of [1, -1]) E(UP, 0.68, -0.07, 0.06, 0.035, 0.09, 0.05, 0.035, s);      // shoulder blades
  // ---------------- neck and head
  C(NECK, -0.05, 0.75, 0.062, 0.052, 0.98, 1.06, 0.05);
  for (const s of [1, -1]) E(NECK, 0.45, 0.025, 0.03, 0.018, 0.09, 0.02, 0.02, s);     // sternocleidomastoid
  // Head: a smooth skull and face under the helmet and glasses. Kept simple on purpose: small,
  // sharp features (a nose, a brow) come out as spikes at this mesh's resolution.
  H(0.004, -0.005, 0, 0.098, 0.104, 0.078, 0.03);             // skull
  H(0.03, -0.05, 0, 0.06, 0.045, 0.054, 0.03);                // jaw and lower face, narrower than the skull
  H(0.06, -0.083, 0, 0.022, 0.02, 0.026, 0.025);              // chin
  H(0.085, -0.04, 0, 0.018, 0.022, 0.03, 0.03);               // upper lip and mouth, forward of the jaw
  for (const z of [0.079, -0.079]) H(-0.008, -0.025, z, 0.02, 0.028, 0.012, 0.025); // ears
  // ---------------- legs (hip to knee 44 cm, knee to ankle 44 cm)
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? 1 : -1;
    const TH = B(i === 0 ? 'thighR' : 'thighL'), SH = B(i === 0 ? 'shinR' : 'shinL');
    C(TH, 0.0, 1.0, 0.083, 0.05, 1.04, 1.0, 0.03);            // thigh
    E(TH, 0.45, -0.036, 0.0, 0.04, 0.2, 0.044, 0.025, side);  // rectus femoris, down the front
    E(TH, 0.5, -0.01, 0.036, 0.048, 0.21, 0.04, 0.025, side); // vastus lateralis, the outer quad
    E(TH, 0.8, -0.022, -0.03, 0.034, 0.075, 0.034, 0.02, side); // vastus medialis: the teardrop above the knee
    E(TH, 0.5, 0.03, 0.0, 0.045, 0.21, 0.05, 0.025, side);    // hamstrings
    E(TH, 0.18, 0.0, -0.04, 0.045, 0.12, 0.04, 0.03, side);   // adductors, inner thigh
    E(TH, 0.995, -0.04, 0.0, 0.018, 0.024, 0.022, 0.012, side); // kneecap
    C(SH, 0.0, 1.06, 0.045, 0.029, 1.0, 0.95, 0.015);         // shin
    E(SH, 0.27, 0.034, -0.014, 0.038, 0.11, 0.034, 0.02, side); // calf, inner head (bigger, lower)
    E(SH, 0.24, 0.03, 0.018, 0.031, 0.09, 0.029, 0.02, side);   // calf, outer head
    E(SH, 0.35, -0.022, 0.012, 0.019, 0.14, 0.019, 0.015, side); // tibialis, beside the shin bone
    for (const zz of [0.03, -0.028]) E(SH, 0.97, 0.004, zz, 0.014, 0.016, 0.012, 0.01, side); // ankle bones
  }
  // ---------------- arms (shoulder to elbow 32 cm, elbow to grip 28 cm)
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? 1 : -1;
    const UA = B(i === 0 ? 'upperR' : 'upperL'), FA = B(i === 0 ? 'foreR' : 'foreL');
    C(UA, 0.04, 1.0, 0.044, 0.033, 1.05, 1.0, 0.02);          // upper arm
    E(UA, 0.08, -0.004, 0.012, 0.052, 0.085, 0.054, 0.04, side); // deltoid, capping the shoulder
    E(UA, 0.52, 0.018, 0.0, 0.028, 0.1, 0.03, 0.02, side);    // biceps
    E(UA, 0.42, -0.02, 0.006, 0.031, 0.12, 0.033, 0.02, side); // triceps
    C(FA, 0.0, 0.84, 0.035, 0.023, 0.9, 1.15, 0.015);         // forearm
    E(FA, 0.2, -0.008, 0.013, 0.029, 0.085, 0.029, 0.02, side); // forearm muscles below the elbow
  }
  return prims;
}

// ---------------------------------------------------------------- the field

const tmp = new THREE.Vector3();
function primDist(pr: Prim, w: THREE.Vector3): number {
  const f = pr.f;
  tmp.copy(w).sub(f.o);
  const lx = tmp.dot(f.x), ly = tmp.dot(f.y), lz = tmp.dot(f.z);
  if (pr.kind === 'ellipsoid') {
    const px = (lx - pr.p.x) / pr.r.x, py = (ly - pr.p.y) / pr.r.y, pz = (lz - pr.p.z) / pr.r.z;
    const k0 = Math.sqrt(px * px + py * py + pz * pz);
    const qx = px / pr.r.x, qy = py / pr.r.y, qz = pz / pr.r.z;
    const k1 = Math.sqrt(qx * qx + qy * qy + qz * qz);
    return k1 === 0 ? -Math.min(pr.r.x, pr.r.y, pr.r.z) : k0 * (k0 - 1) / k1;
  }
  const y0 = pr.p.y, y1 = pr.q.y;
  const t = Math.max(0, Math.min(1, (ly - y0) / (y1 - y0)));
  const rad = pr.r.x + (pr.r.y - pr.r.x) * t;
  const dy = ly - (y0 + (y1 - y0) * t);
  const px = (lx - pr.p.x) / pr.s[0], pz = lz / pr.s[1];
  return (Math.sqrt(px * px + pz * pz + dy * dy) - rad) * Math.min(pr.s[0], pr.s[1]);
}

function makeField(all: Prim[]) {
  const kmax = Math.max(...all.map(p => p.k));
  const sdf = (w: THREE.Vector3, prims: Prim[] = all): number => {
    let d = 1e9;
    for (const pr of prims) {
      // Too far away to matter.
      const lb = w.distanceTo(pr.c) - pr.R * 1.05;
      if (lb > d + kmax) continue;
      const di = primDist(pr, w);
      d = d > 1e8 ? di : smin(d, di, pr.k);
    }
    return d;
  };
  /** The shapes that can matter anywhere within radius rad of point c (the rest are too far away). */
  const near = (c: THREE.Vector3, rad: number): Prim[] => {
    let best = 1e9;
    for (const pr of all) best = Math.min(best, c.distanceTo(pr.c) + pr.R * 1.05);
    return all.filter(pr => c.distanceTo(pr.c) - pr.R * 1.05 - rad < best + rad + kmax);
  };
  return { sdf, near };
}

// ---------------------------------------------------------------- meshing

export interface BodyShape {
  geometry: THREE.BufferGeometry;
  triangles: number;
  ms: number;
}

/**
 * Builds the body surface for one rider in the bind pose: positions, normals, occlusion, bone
 * weights and kit coordinates. h is the grid spacing (smaller is finer and slower).
 */
export function buildBodyShape(bind: Joints, head: { o: THREE.Vector3; q: THREE.Quaternion }, k: number, b: number, h = 0.0095): BodyShape {
  const t0 = performance.now();
  const prims = anatomy(bind, head, k, b);
  const { sdf, near: nearPrims } = makeField(prims);
  // Bounds of all the shapes.
  const lo = new THREE.Vector3(1e9, 1e9, 1e9), hi = new THREE.Vector3(-1e9, -1e9, -1e9);
  for (const p of prims) { lo.min(tmp.copy(p.c).subScalar(p.R + 0.03)); hi.max(tmp.copy(p.c).addScalar(p.R + 0.03)); }
  const C = 4;                                   // coarse cell = C fine cells
  const nx = Math.ceil((hi.x - lo.x) / h / C) * C + 1, ny = Math.ceil((hi.y - lo.y) / h / C) * C + 1, nz = Math.ceil((hi.z - lo.z) / h / C) * C + 1;
  const field = new Float32Array(nx * ny * nz);
  const at = (i: number, j: number, l: number) => i + nx * (j + ny * l);
  const P = new THREE.Vector3();
  // Coarse pass: the sign everywhere, and which coarse cells are near the surface.
  const cx = (nx - 1) / C + 1, cy = (ny - 1) / C + 1, cz = (nz - 1) / C + 1;
  const coarse = new Float32Array(cx * cy * cz);
  for (let l = 0; l < cz; l++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    P.set(lo.x + i * C * h, lo.y + j * C * h, lo.z + l * C * h);
    coarse[i + cx * (j + cy * l)] = sdf(P);
  }
  const near = 1.6 * C * h;                      // beyond this from every corner, a coarse cell can't hold the surface
  const cellLists = new Map<number, Prim[]>();
  for (let l = 0; l < cz - 1; l++) for (let j = 0; j < cy - 1; j++) for (let i = 0; i < cx - 1; i++) {
    let mn = 1e9, any = 0;
    for (let c = 0; c < 8; c++) { const v = coarse[(i + (c & 1)) + cx * ((j + ((c >> 1) & 1)) + cy * (l + (c >> 2)))]; mn = Math.min(mn, Math.abs(v)); any += v; }
    const fine = mn < near;
    const sign = any < 0 ? -1 : 1;
    // Only the shapes near this cell need checking.
    const list = fine ? nearPrims(P.set(lo.x + (i + 0.5) * C * h, lo.y + (j + 0.5) * C * h, lo.z + (l + 0.5) * C * h), C * h * 0.9) : prims;
    for (let dl = 0; dl <= C; dl++) for (let dj = 0; dj <= C; dj++) for (let di = 0; di <= C; di++) {
      const I = i * C + di, J = j * C + dj, L = l * C + dl;
      const idx = at(I, J, L);
      if (fine) { P.set(lo.x + I * h, lo.y + J * h, lo.z + L * h); field[idx] = sdf(P, list); }
      else if (field[idx] === 0) field[idx] = sign * near;
    }
    if (fine) cellLists.set(i + cx * (j + cy * l), list);
  }

  // Surface nets: a vertex in each cell the surface passes through, a quad across each edge it crosses.
  const cellVert = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cellAt = (i: number, j: number, l: number) => i + (nx - 1) * (j + (ny - 1) * l);
  const pos: number[] = [];
  const corner = new Float32Array(8);
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let l = 0; l < nz - 1; l++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) { corner[c] = field[at(i + (c & 1), j + ((c >> 1) & 1), l + (c >> 2))]; if (corner[c] < 0) mask |= 1 << c; }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, c] of EDGES) {
      const va = corner[a], vc = corner[c];
      if ((va < 0) === (vc < 0)) continue;
      const t = va / (va - vc);
      const ax = a & 1, ay = (a >> 1) & 1, az = a >> 2, bx = c & 1, by = (c >> 1) & 1, bz = c >> 2;
      sx += ax + (bx - ax) * t; sy += ay + (by - ay) * t; sz += az + (bz - az) * t; n++;
    }
    cellVert[cellAt(i, j, l)] = pos.length / 3;
    pos.push(lo.x + (i + sx / n) * h, lo.y + (j + sy / n) * h, lo.z + (l + sz / n) * h);
  }
  const idx: number[] = [];
  // For edges along x, y and z from a grid point: the four cells around that edge.
  const AROUND = [
    [[0, 0, 0], [0, -1, 0], [0, -1, -1], [0, 0, -1]],
    [[0, 0, 0], [0, 0, -1], [-1, 0, -1], [-1, 0, 0]],
    [[0, 0, 0], [-1, 0, 0], [-1, -1, 0], [0, -1, 0]],
  ].map(cells => cells.map(([a, c, e]) => a + (nx - 1) * (c + (ny - 1) * e)));
  const STEP = [1, nx, nx * ny];
  const q = [0, 0, 0, 0];
  for (let l = 1; l < nz - 1; l++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const g0 = at(i, j, l);
    const inside0 = field[g0] < 0;
    const c0 = cellAt(i, j, l);
    for (let d = 0; d < 3; d++) {
      if ((field[g0 + STEP[d]] < 0) === inside0) continue;
      const around = AROUND[d];
      let ok = true;
      for (let m = 0; m < 4; m++) { q[m] = cellVert[c0 + around[m]]; if (q[m] < 0) ok = false; }
      if (!ok) continue;
      if (inside0) idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
      else idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
    }
  }
  // Per vertex: normal (field gradient), occlusion, bone weights and kit coordinates.
  const nv = pos.length / 3;
  const nrm = new Float32Array(nv * 3), col = new Float32Array(nv * 3), kit = new Float32Array(nv * 4);
  const skinIndex = new Uint16Array(nv * 4), skinWeight = new Float32Array(nv * 4);
  const e = h * 0.5;
  const Q = new THREE.Vector3(), N = new THREE.Vector3();
  const nb = ALL_BONES.length;
  const boneW = new Float64Array(nb);
  // Trunk axis for kit coordinates: hips to mid-back to shoulders.
  const trunkA = bind.hip, trunkB = bind.mid, trunkC = bind.shoulder;
  const lenA = trunkA.distanceTo(trunkB), lenB = trunkB.distanceTo(trunkC);
  const mainBone = new Int32Array(nv);
  const kitTmp = new Float32Array(4);
  /** Kit coordinates for point w as part of a bone: region, distance along, and direction around. */
  const kitFor = (w: THREE.Vector3, main: number, out: Float32Array) => {
    const name = ALL_BONES[main];
    let region: number = REGION.skin, along = 0, around: THREE.Vector3 | null = null;
    const R = new THREE.Vector3();
    const radial = (f: Frame) => { R.copy(w).sub(f.o); return new THREE.Vector3(R.dot(f.z), R.dot(f.x), 0); };
    if (name === 'spineLow' || name === 'spineUp') {
      region = REGION.torso;
      const f = prims.find(p => p.bone === main)!.f;
      R.copy(w).sub(f.o);
      const t = R.dot(f.y);
      along = name === 'spineLow' ? t / (lenA + lenB) : (lenA + t) / (lenA + lenB);
      around = radial(f);
      along = Math.max(-0.1, Math.min(1.1, along));
    } else if (name.startsWith('thigh') || name.startsWith('shin') || name.startsWith('upper')) {
      const f = prims.find(p => p.bone === main)!.f;
      R.copy(w).sub(f.o);
      along = R.dot(f.y) / f.len;
      region = name.startsWith('thigh') ? REGION.thigh : name.startsWith('shin') ? REGION.shin : name === 'upperL' ? REGION.upperArmL : REGION.upperArm;
      around = radial(f);
      if (name.endsWith('L')) around.x = -around.x;
    }
    // Bare skin past the hems counts as skin, so the knee and elbow meet skin to skin.
    if ((region === REGION.thigh && along > 0.74) || (region === REGION.shin && along < 0.5) ||
        ((region === REGION.upperArm || region === REGION.upperArmL) && along > 0.64)) region = REGION.skin;
    // The left thigh reads the atlas the other way round, so lettering reads correctly on both legs.
    if (region === REGION.thigh && name === 'thighL') region = REGION.thighL;
    const ang = around ? Math.atan2(around.y, around.x) : 0;
    out[0] = region; out[1] = along; out[2] = Math.cos(ang); out[3] = Math.sin(ang);
  };
  for (let v = 0; v < nv; v++) {
    P.set(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
    const ci = Math.min(cx - 2, Math.floor((P.x - lo.x) / (C * h))), cj = Math.min(cy - 2, Math.floor((P.y - lo.y) / (C * h))), cl = Math.min(cz - 2, Math.floor((P.z - lo.z) / (C * h)));
    const list = cellLists.get(ci + cx * (cj + cy * cl)) ?? prims;
    const f0 = sdf(P, list);
    N.set(
      sdf(Q.copy(P).setX(P.x + e), list) - f0,
      sdf(Q.copy(P).setY(P.y + e), list) - f0,
      sdf(Q.copy(P).setZ(P.z + e), list) - f0,
    ).normalize();
    nrm[v * 3] = N.x; nrm[v * 3 + 1] = N.y; nrm[v * 3 + 2] = N.z;
    // Occlusion: how much of the body is close by, looking out along the normal.
    let occ = 0;
    for (let s = 1; s <= 3; s++) {
      const dist = s * 0.016 * k;
      occ += (dist - sdf(Q.copy(P).addScaledVector(N, dist))) / dist * Math.pow(0.55, s);
    }
    const ao = Math.max(0.35, Math.min(1, 1 - 0.9 * occ));
    col[v * 3] = col[v * 3 + 1] = col[v * 3 + 2] = ao;
    // Bone weights: shapes at about the same distance share the vertex; the nearest dominates.
    boneW.fill(0);
    let dmin = 1e9;
    const ds = list.map(pr => { const d = primDist(pr, P); dmin = Math.min(dmin, d); return d; });
    list.forEach((pr, i) => { boneW[pr.bone] += Math.exp(-(ds[i] - dmin) / (0.007 * k)); });
    const order = Array.from(boneW.keys()).sort((a, c) => boneW[c] - boneW[a]).slice(0, 4);
    let tot = 0;
    for (const o of order) tot += boneW[o];
    order.forEach((o, s) => { skinIndex[v * 4 + s] = o; skinWeight[v * 4 + s] = boneW[o] / tot; });
    mainBone[v] = order[0];
    kitFor(P, order[0], kitTmp);
    kit.set(kitTmp, v * 4);
  }
  // A triangle whose corners belong to different kit regions would mix coordinates from different
  // parts of the body. Give each such triangle its own copies of its corners, all worked out for
  // the first corner's bone, so every triangle reads the kit from one place.
  const extra: { from: number; kit: Float32Array }[] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    if (kit[a * 4] === kit[b * 4] && kit[a * 4] === kit[c * 4] && mainBone[a] === mainBone[b] && mainBone[a] === mainBone[c]) continue;
    const bone = mainBone[a];
    // Decide the region (and whether past the hem) from the first corner, then use it for all three.
    for (let m = 0; m < 3; m++) {
      const v = idx[t + m];
      const kv = new Float32Array(4);
      kitFor(P.set(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]), bone, kv);
      kv[0] = kit[a * 4];
      idx[t + m] = nv + extra.length;
      extra.push({ from: v, kit: kv });
    }
  }

  const total = nv + extra.length;
  const grow = <A extends Float32Array | Uint16Array>(src: A, n: number, make: (len: number) => A): A => {
    const out = make(total * n);
    out.set(src.subarray(0, nv * n));
    extra.forEach((e, i) => { for (let c = 0; c < n; c++) out[(nv + i) * n + c] = src[e.from * n + c]; });
    return out;
  };
  const P2 = grow(new Float32Array(pos), 3, l => new Float32Array(l));
  const N2 = grow(nrm, 3, l => new Float32Array(l)), C2 = grow(col, 3, l => new Float32Array(l));
  const K2 = grow(kit, 4, l => new Float32Array(l));
  extra.forEach((e, i) => K2.set(e.kit, (nv + i) * 4));
  const SI2 = grow(skinIndex, 4, l => new Uint16Array(l)), SW2 = grow(skinWeight, 4, l => new Float32Array(l));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P2, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(N2, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(C2, 3));
  geo.setAttribute('kit', new THREE.BufferAttribute(K2, 4));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(SI2, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(SW2, 4));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  geo.boundingSphere!.radius += 0.4;
  return { geometry: geo, triangles: idx.length / 3, ms: performance.now() - t0 };
}
