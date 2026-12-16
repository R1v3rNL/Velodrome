// A rider on a track bike, posed every frame from the crank angle.
// Local axes: x forward, y up, z to the rider's right. The wheels touch y = 0.
//
// The body is one skinned mesh (riderBody.ts): torso, neck, arms and legs share a single surface
// and bend at the joints. Head, helmet, gloves and shoes are separate rigid parts. Skinsuits,
// shorts, sleeves and socks are painted on small canvas textures per rider, so each kit has
// panels and a number on the back.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Kit, rng } from './roster';
import { Joints, newJoints, boneEnds, placeBone } from './riderBody';
import { buildBodyShape, ALL_BONES, HEAD_BONE } from './riderSdf';
import { kitAtlas, kitMaterial } from './riderKit';

/**
 * Body shapes take a moment to build, so they are built once per build (girth, in 4% steps) at the
 * standard height of 1.80 m, and shared. Each rider's bones are scaled to their own height.
 */
const bodyCache = new Map<string, THREE.BufferGeometry>();
import { helmetGeometry, helmetTexture, strapGeometry, glassesGeometry, shoeGeometry, ANKLE_IN_SHOE } from './riderGear';

const WHEEL_R = 0.335;
const BB = new THREE.Vector3(0, 0.275, 0);
const CRANK = 0.165;
const Z = new THREE.Vector3(0, 0, 1);
const Y = new THREE.Vector3(0, 1, 0);
const v = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------- geometry helpers

/** Orients an object so its +Y runs from a to b and its +Z stays as close to the rider's side as possible. */
const tmpY = new THREE.Vector3(), tmpX = new THREE.Vector3(), tmpZ = new THREE.Vector3(), basis = new THREE.Matrix4();
function orient(o: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, side = Z): void {
  tmpY.copy(b).sub(a).normalize();
  tmpX.crossVectors(tmpY, side).normalize();
  tmpZ.crossVectors(tmpX, tmpY);
  basis.makeBasis(tmpX, tmpY, tmpZ);
  o.position.copy(a);
  o.quaternion.setFromRotationMatrix(basis);
}

/** A static tube from a to b with an elliptical section: deep in the frame's plane, narrow sideways. */
function aeroTube(a: THREE.Vector3, b: THREE.Vector3, depth: number, width: number, seg = 12, side = Z): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(1, 1, len, seg, 1);
  g.translate(0, len / 2, 0);
  g.scale(depth, 1, width);
  const o = new THREE.Object3D();
  orient(o, a, b, side);
  o.updateMatrix();
  g.applyMatrix4(o.matrix);
  return g;
}

function curveTube(points: THREE.Vector3[], r: number): THREE.BufferGeometry {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 24, r, 8, false);
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}
function texture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

// ---------------------------------------------------------------- shared parts

const SKIN = ['#f1c6a7', '#e3b08e', '#c68863', '#8d5a3b', '#f5d2b8'];
type Shared = ReturnType<typeof buildShared>;
let shared: Shared | null = null;

function buildShared() {
  const carbon = new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.3, metalness: 0.3 });
  const alloy = new THREE.MeshStandardMaterial({ color: 0xc8cdd3, roughness: 0.22, metalness: 0.95 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.55 });
  const saddleMat = new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.6 });

  // Frame: aero tubes, deep in the plane of the frame.
  const seat = v(-0.15, 0.80), headTop = v(0.49, 0.83), headBot = v(0.535, 0.65), rearAxle = v(-0.40, WHEEL_R), frontAxle = v(0.58, WHEEL_R);
  const saddle = v(-0.215, 1.045);
  const frame = mergeGeometries([
    aeroTube(BB, seat, 0.032, 0.018), aeroTube(seat, headTop, 0.026, 0.016), aeroTube(BB, headBot, 0.04, 0.02),
    aeroTube(headBot, headTop, 0.03, 0.022),
    aeroTube(BB.clone().setZ(0.05), rearAxle.clone().setZ(0.06), 0.018, 0.01), aeroTube(BB.clone().setZ(-0.05), rearAxle.clone().setZ(-0.06), 0.018, 0.01),
    aeroTube(v(-0.12, 0.70, 0.03), rearAxle.clone().setZ(0.06), 0.014, 0.008), aeroTube(v(-0.12, 0.70, -0.03), rearAxle.clone().setZ(-0.06), 0.014, 0.008),
    aeroTube(headBot.clone().setZ(0.045), frontAxle.clone().setZ(0.05), 0.03, 0.01), aeroTube(headBot.clone().setZ(-0.045), frontAxle.clone().setZ(-0.05), 0.03, 0.01),
    aeroTube(seat, saddle, 0.024, 0.014),
    // Aero track bars, like a Velobike Skat or Auriga: a long, flat, wide stem; the tops a broad, thin
    // wing swept a little forward; short horns rising forward at the corners; and the drops sweeping
    // forward and down from under the wing, then back to the ends where the hands sit.
    aeroTube(headTop, v(0.645, 0.812), 0.016, 0.034),
    ...[1, -1].map(s => aeroTube(v(0.636, 0.814, 0), v(0.656, 0.814, 0.19 * s), 0.036, 0.0105, 16, Y)),
    ...[1, -1].map(s => aeroTube(v(0.652, 0.816, 0.183 * s), v(0.705, 0.86, 0.19 * s), 0.013, 0.024, 10)),
    ...[1, -1].map(s => curveTube([v(0.656, 0.81, 0.19 * s), v(0.69, 0.79, 0.198 * s), v(0.725, 0.75, 0.205 * s), v(0.72, 0.71, 0.205 * s), v(0.69, 0.693, 0.2 * s), v(0.62, 0.69, 0.198 * s)], 0.0125)),
  ])!;
  // Saddle: long and narrow with a tapered nose.
  const saddleGeo = new THREE.CapsuleGeometry(0.035, 0.2, 4, 10);
  saddleGeo.rotateZ(Math.PI / 2);
  saddleGeo.scale(1, 0.45, 1);
  saddleGeo.translate(saddle.x + 0.01, saddle.y + 0.015, 0);

  const ring = new THREE.CylinderGeometry(0.115, 0.115, 0.005, 40).rotateX(Math.PI / 2).translate(BB.x, BB.y, 0.055);
  const cog = new THREE.CylinderGeometry(0.034, 0.034, 0.005, 16).rotateX(Math.PI / 2).translate(rearAxle.x, rearAxle.y, 0.055);
  const chain = mergeGeometries([
    aeroTube(v(0, BB.y + 0.115, 0.055), v(rearAxle.x, rearAxle.y + 0.034, 0.055), 0.004, 0.004, 4),
    aeroTube(v(0, BB.y - 0.115, 0.055), v(rearAxle.x, rearAxle.y - 0.034, 0.055), 0.004, 0.004, 4),
  ])!;
  const drive = mergeGeometries([ring, cog, chain])!;

  // Wheels. Rear: disc. Front: five-spoke, three-spoke or deep rim with spokes.
  const disc = new THREE.CylinderGeometry(WHEEL_R - 0.012, WHEEL_R - 0.012, 0.03, 56).rotateX(Math.PI / 2);
  const tyreGeo = new THREE.TorusGeometry(WHEEL_R - 0.012, 0.012, 8, 56);
  const blades = (n: number) => {
    const parts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.035, 0.035, 0.07, 16).rotateX(Math.PI / 2)];
    for (let i = 0; i < n; i++) {
      const g = new THREE.BoxGeometry(0.05, 0.27, 0.018);
      g.translate(0, 0.145, 0);
      g.rotateZ(i / n * Math.PI * 2);
      parts.push(g);
    }
    parts.push(new THREE.TorusGeometry(0.3, 0.03, 8, 48).scale(1, 1, 0.45));
    return mergeGeometries(parts)!;
  };
  const spoked = (() => {
    const parts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.02, 0.02, 0.07, 12).rotateX(Math.PI / 2)];
    for (let i = 0; i < 20; i++) {
      const a = i / 20 * Math.PI * 2;
      parts.push(aeroTube(v(0, 0, i % 2 ? 0.025 : -0.025), v(Math.cos(a) * 0.255, Math.sin(a) * 0.255, 0), 0.0018, 0.0018, 3));
    }
    parts.push(new THREE.TorusGeometry(0.285, 0.042, 8, 48).scale(1, 1, 0.33));
    return mergeGeometries(parts)!;
  })();

  // Crank arm (the pedal goes with the shoe, so it tilts with the foot).
  const crank = new THREE.BoxGeometry(0.024, CRANK + 0.025, 0.014).translate(0, CRANK / 2, 0);
  const shoe = shoeGeometry();

  // The body itself is built per rider in riderBody.ts; these are the rigid parts.
  const hand = new THREE.CapsuleGeometry(0.033, 0.05, 4, 8).rotateZ(Math.PI / 2).scale(1, 0.75, 1.1);
  // Road helmet with straps, and wraparound glasses (riderGear.ts).
  const helmet = helmetGeometry();
  const straps = strapGeometry();
  const glasses = glassesGeometry();
  // Head: longer front to back than it is wide, and taller still with the jaw, which sits forward and down.
  const head = new THREE.SphereGeometry(0.095, 20, 14).scale(1.06, 1.12, 0.84).translate(0.004, -0.01, 0);
  const jaw = new THREE.SphereGeometry(0.05, 14, 10).scale(1.05, 0.85, 1.15).translate(0.03, -0.058, 0);
  const headGeo = mergeGeometries([head, jaw])!;

  const discTextures = ['#d6a72c', '#f4f4f4', '#d0262d', '#41c6e6'].map(c => {
    const [cv, g] = canvas(256, 256);
    g.fillStyle = '#16181c'; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = c; g.lineWidth = 7;
    g.beginPath(); g.arc(128, 128, 104, 0.2, 1.9); g.stroke();
    g.beginPath(); g.arc(128, 128, 104, 3.35, 5.05); g.stroke();
    g.fillStyle = c; g.font = '800 26px Velo, Helvetica, Arial, sans-serif'; g.textAlign = 'center';
    g.save(); g.translate(128, 128); g.rotate(-0.4); g.fillText('VELOX', 0, -78); g.restore();
    g.fillStyle = '#9aa0a6'; g.beginPath(); g.arc(128, 128, 14, 0, Math.PI * 2); g.fill();
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.28, metalness: 0.3 });
  });

  return {
    carbon, alloy, tyre, saddleMat, frame, saddleGeo, drive, disc, tyreGeo, blade5: blades(5), blade3: blades(3), spoked, crank, shoe,
    hand, helmet, straps, glasses, head: headGeo, discTextures,
    black: new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.6 }),
    liner: new THREE.MeshStandardMaterial({ color: 0x1d1f24, roughness: 0.85, side: THREE.DoubleSide }),
    // Lens tints: dark, orange mirror, blue mirror, smoke.
    lenses: [0x111318, 0xd9572b, 0x2f6fd6, 0x3a3d42].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.08, metalness: 0.85, side: THREE.DoubleSide })),
    dialMat: new THREE.MeshStandardMaterial({ color: 0x8c9197, roughness: 0.4, metalness: 0.5 }),
    skin: SKIN.map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 })),
    shins: SKIN.map(c => {
      const [cv, g] = canvas(16, 64);
      g.fillStyle = c; g.fillRect(0, 0, 16, 64);
      g.fillStyle = '#f7f7f7'; g.fillRect(0, 34, 16, 30);        // tall white socks
      g.fillStyle = '#d8d8d8'; g.fillRect(0, 34, 16, 2);
      const t = texture(cv); t.flipY = false;   // v runs knee (0) to ankle (1)
      return new THREE.MeshStandardMaterial({ map: t, roughness: 0.65 });
    }),
    shoeMats: [0xf2f2f2, 0x16181c, 0xf2f2f2].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.35 })),
    soleMat: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.5 }),
  };
}

// ---------------------------------------------------------------- kit textures





// ---------------------------------------------------------------- the rider

/** Two-bone reach in the x-y plane: where the middle joint goes. */
function knee(hip: THREE.Vector3, foot: THREE.Vector3, l1: number, l2: number, out: THREE.Vector3, bendSign = 1): THREE.Vector3 {
  const dx = foot.x - hip.x, dy = foot.y - hip.y;
  let d = Math.hypot(dx, dy);
  d = Math.min(d, l1 + l2 - 0.001);
  const a = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
  const base = Math.atan2(dy, dx) + a * bendSign;
  out.set(hip.x + Math.cos(base) * l1, hip.y + Math.sin(base) * l1, (hip.z + foot.z) / 2);
  return out;
}

/** Two-bone reach in 3D: the middle joint bends towards `bend`. */
const rDir = new THREE.Vector3(), rBend = new THREE.Vector3();
function reach(a: THREE.Vector3, b: THREE.Vector3, l1: number, l2: number, bend: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  rDir.copy(b).sub(a);
  const d = Math.min(rDir.length(), l1 + l2 - 0.001);
  rDir.normalize();
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  rBend.copy(bend).addScaledVector(rDir, -bend.dot(rDir)).normalize();
  return out.copy(a).addScaledVector(rDir, along).addScaledVector(rBend, h);
}

function part(geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, shadow = true): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = shadow;
  parent.add(m);
  return m;
}

export interface RiderLook { kit: Kit; heightCm: number; weightKg: number; seed: number; number: number }

export class RiderModel {
  readonly root = new THREE.Group();
  /** First person: your own head and helmet hidden, so the camera at your eyes sees past them. */
  setFirstPerson(on: boolean): void {
    if (on === this.firstPerson) return;
    this.firstPerson = on;
    this.head.visible = !on;
    // The head is part of the body's skin: shrink it away on its bone.
    this.bones[HEAD_BONE].scale.setScalar(on ? 0.001 : this.k);
  }
  private firstPerson = false;
  /** Where the eyes are, in the world (just in front of the head's centre). */
  eyes(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    return this.head.localToWorld(out.set(0.075, 0.02, 0));
  }
  private readonly body = new THREE.Group();     // rocks in a sprint
  private readonly rearWheel: THREE.Mesh;
  private readonly frontWheel: THREE.Mesh;
  private readonly cranks: THREE.Mesh[] = [];
  private readonly mid = new THREE.Vector3();
  private readonly head = new THREE.Group();
  private readonly hands: THREE.Mesh[] = [];
  private readonly feet: THREE.Group[] = [];
  /** Joint positions for the current pose, and the bones of the skinned body that follow them. */
  private readonly j: Joints = newJoints();
  private readonly bones: THREE.Bone[];
  /** Hand-sling grips: where each hand reaches to instead of the bars (rider's own frame), and how far into the reach it is. */
  private readonly grip: (THREE.Vector3 | null)[] = [null, null];
  private readonly gripW = [0, 0];
  private readonly k: number;          // length scale from height
  private readonly bulk: number;       // girth scale from build
  private wheelAngle = 0;
  private stand = 0;                   // 0 seated .. 1 out of the saddle
  private standing = false;
  private belowFor = 0;                // how long the power has been back under the standing threshold
  private sprint = 0;                  // seated sprint effort
  private aero = 0;                    // tuck when in the wind
  private relax = 0;                   // sitting up, hands on the tops (resting in a madison)
  private readonly lens: { thigh: number; shin: number; torso: number; upper: number; fore: number };

  constructor(look: RiderLook) {
    const s = shared ?? (shared = buildShared());
    const rand = rng(look.seed * 7919 + 17);
    const k = this.k = look.heightCm / 180;
    // Heavier for their height means a bigger build: thicker limbs, broader back.
    const bmi = look.weightKg / Math.pow(look.heightCm / 100, 2);
    // Three builds: lean, average and solid. Each is built once and shared.
    const raw = Math.max(0.88, Math.min(1.15, bmi / 23));
    this.bulk = raw < 0.96 ? 0.92 : raw < 1.04 ? 1.0 : 1.08;
    const b = this.bulk;
    // Body segments for a 1.80 m rider: hip to knee, knee to ankle, shoulder to elbow, elbow to the middle of the grip.
    this.lens = { thigh: 0.44 * k, shin: 0.44 * k, torso: 0.6 * k, upper: 0.322 * k, fore: 0.278 * k };
    this.root.add(this.body);

    // Bike.
    part(s.frame, s.carbon, this.body);
    part(s.saddleGeo, s.saddleMat, this.body, false);
    part(s.drive, s.alloy, this.body, false);
    this.rearWheel = part(s.disc, s.discTextures[Math.floor(rand() * s.discTextures.length)], this.body);
    this.rearWheel.position.set(-0.40, WHEEL_R, 0);
    this.rearWheel.add(new THREE.Mesh(s.tyreGeo, s.tyre));
    const front = rand();
    this.frontWheel = part(front < 0.45 ? s.blade5 : front < 0.75 ? s.blade3 : s.spoked, s.carbon, this.body);
    this.frontWheel.position.set(0.58, WHEEL_R, 0);
    this.frontWheel.add(new THREE.Mesh(s.tyreGeo, s.tyre));
    for (const side of [1, -1]) {
      const c = part(s.crank, s.carbon, this.body, false);
      c.position.set(BB.x, BB.y, side * 0.075);
      if (side < 0) c.scale.z = -1;
      this.cranks.push(c);
    }

    // Kit materials.
    const skinIndex = Math.floor(rand() * SKIN.length);
    const skin = SKIN[skinIndex];
    const glove = new THREE.MeshStandardMaterial({ color: rand() < 0.5 ? 0x15171b : look.kit.primary, roughness: 0.6 });
    const accent = look.kit.helmet.toLowerCase() === look.kit.primary.toLowerCase() ? look.kit.secondary : look.kit.primary;
    const helmetMat = new THREE.MeshStandardMaterial({ map: helmetTexture(look.kit.helmet, accent), roughness: 0.3, metalness: 0.05 });

    // Helmet (shell and rim), straps and glasses are all built to fit the head, so they scale with it.
    const helmet = part(s.helmet, [helmetMat, s.liner] as unknown as THREE.Material, this.head);
    helmet.scale.setScalar(k);
    part(s.straps, s.black, this.head, false).scale.setScalar(k);
    part(s.glasses.lens, s.lenses[Math.floor(rand() * s.lenses.length)], this.head, false).scale.setScalar(k);
    part(s.glasses.arms, s.black, this.head, false).scale.setScalar(k);
    this.body.add(this.head);
    const shoeMat = s.shoeMats[Math.floor(rand() * s.shoeMats.length)];
    const sockRoll = rand();
    const sock = sockRoll < 0.6 ? '#f6f6f6' : sockRoll < 0.85 ? '#17191d' : look.kit.primary;
    for (let i = 0; i < 2; i++) {
      const h = part(s.hand, glove, this.body); h.scale.setScalar(k); this.hands.push(h);
      const foot = new THREE.Group();
      part(s.shoe.upper, shoeMat, foot);
      part(s.shoe.sole, s.soleMat, foot, false);
      part(s.shoe.dial, s.dialMat, foot, false);
      // The left shoe is the mirror image, so its dial is on the outside too.
      foot.scale.set(k, k, i === 0 ? k : -k);
      this.body.add(foot);
      this.feet.push(foot);
    }

    // The body: one skinned mesh, bound in an ordinary seated position with the cranks level.
    // Arms and legs are bound straight (pointing from the shoulder to the grip, and the hip to the
    // ankle), so the knee and elbow are clean hinges whatever angle they bend to. The bind pose is
    // worked out at the standard height (scale 1); the bones carry each rider's own scale.
    const self = this as unknown as { k: number; lens: RiderModel['lens'] };
    const realLens = this.lens;
    self.k = 1;
    self.lens = { thigh: realLens.thigh / k, shin: realLens.shin / k, torso: realLens.torso / k, upper: realLens.upper / k, fore: realLens.fore / k };
    this.solve(Math.PI / 2, 0, 0, 0, 0);
    for (let i = 0; i < 2; i++) {
      const j = this.j;
      const legDir = j.ankles[i].clone().sub(j.hips[i]).normalize();
      j.knees[i].copy(j.hips[i]).addScaledVector(legDir, this.lens.thigh);
      j.ankles[i].copy(j.knees[i]).addScaledVector(legDir, this.lens.shin);
      const armDir = j.hands[i].clone().sub(j.shoulders[i]).normalize();
      j.elbows[i].copy(j.shoulders[i]).addScaledVector(armDir, this.lens.upper);
      j.hands[i].copy(j.elbows[i]).addScaledVector(armDir, this.lens.fore);
    }
    // The body: one smooth skinned surface (riderSdf.ts) wearing the kit (riderKit.ts).
    const key = b.toFixed(2);
    let geo = bodyCache.get(key);
    if (!geo) {
      geo = buildBodyShape(this.j, { o: this.head.position.clone(), q: this.head.quaternion.clone() }, 1, b).geometry;
      bodyCache.set(key, geo);
    }
    const mesh = new THREE.SkinnedMesh(geo, kitMaterial(kitAtlas(look.kit, look.number, skin, sock, look.seed)));
    this.bones = ALL_BONES.map(name => { const bone = new THREE.Bone(); bone.name = name; mesh.add(bone); return bone; });
    this.placeBones();
    mesh.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(this.bones));
    // Culling bounds: the bind pose's (padded for the limbs), so they don't depend on whatever pose the
    // rider is in the first time three.js needs them; otherwise parts of a rider could vanish.
    mesh.boundingSphere = geo.boundingSphere!.clone();
    mesh.boundingSphere.radius *= 1.15;
    // Back to this rider's own size, and an ordinary first pose.
    self.k = k;
    self.lens = realLens;
    for (const bone of this.bones) bone.scale.setScalar(k);
    this.solve(Math.PI / 2, 0, 0, 0, 0);
    this.placeBones();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.body.add(mesh);
  }

  private readonly hip = new THREE.Vector3(); private readonly shoulder = new THREE.Vector3();
  private readonly a = new THREE.Vector3(); private readonly b2 = new THREE.Vector3(); private readonly c = new THREE.Vector3();
  private readonly kn = new THREE.Vector3(); private readonly t1 = new THREE.Vector3();

  /**
   * Poses the rider from the crank angle and how they are riding.
   * Three positions blend smoothly: out of the saddle (jumping from a low cadence), a seated sprint
   * (head down, elbows out, shoulders working), and an aero tuck when riding in the wind.
   */
  /** Reach hand i (0 right, 1 left) to a point in the rider's own frame, or back to the bars with null. */
  setGrip(i: number, target: THREE.Vector3 | null): void {
    // The hand follows the meeting point smoothly, so the two riders' small movements don't shake it.
    if (target) {
      const g = this.grip[i];
      if (g && this.gripW[i] > 0) g.lerp(target, 0.3); else (this.grip[i] = new THREE.Vector3()).copy(target);
    }
    else if (this.gripW[i] <= 0) this.grip[i] = null;
    this.gripTarget[i] = target ? 1 : 0;
  }
  private readonly gripTarget = [0, 0];

  pose(crank: number, moved: number, sprinting: boolean, cadence: number, draft: number, speed: number, dt: number, near: boolean, power = 0, ftp = 300, resting = false): void {
    // Hands move to the grip quickly (about a quarter of a second) and back to the bars a little slower.
    for (let i = 0; i < 2; i++) {
      const t = this.gripTarget[i], w = this.gripW[i];
      this.gripW[i] = t > w ? Math.min(1, w + dt / 0.25) : Math.max(0, w - dt / 0.35);
      if (this.gripW[i] <= 0 && !t) this.grip[i] = null;
    }
    this.wheelAngle -= moved / WHEEL_R;
    this.rearWheel.rotation.z = this.wheelAngle;
    this.frontWheel.rotation.z = this.wheelAngle;
    this.cranks[0].rotation.z = -crank;
    this.cranks[1].rotation.z = -crank - Math.PI;
    // Track sprints are mostly ridden seated. Out of the saddle only for the biggest efforts: above
    // 900 W for a club rider (FTP up to 300 W), rising to 1000 W for an elite one (FTP 400 W and up).
    // Back down once the power has been 100 W under that for a moment, so it doesn't flicker.
    const standAt = 900 + 100 * Math.max(0, Math.min(1, (ftp - 300) / 100));
    if (power > standAt) { this.standing = true; this.belowFor = 0; }
    else if (this.standing) {
      this.belowFor = power < standAt - 100 ? this.belowFor + dt : 0;
      if (this.belowFor > 0.3) this.standing = false;
    }
    const ease = (val: number, target: number, rate: number) => val + (target - val) * Math.min(1, dt * rate);
    this.stand = ease(this.stand, this.standing ? 1 : 0, 5);
    this.sprint = ease(this.sprint, sprinting ? 1 : 0, 5);
    this.aero = ease(this.aero, !sprinting && !resting && draft < 0.1 && speed > 8 ? 1 : 0, 2);
    this.relax = ease(this.relax, resting && !sprinting ? 1 : 0, 2.5);
    // Out of the saddle the bike rocks from side to side under the rider, in time with the pedals.
    // The rider's body is shifted back the other way so it stays over the wheels while the bike swings.
    // A big rock at low cadence, less as the legs spin faster, so a high-cadence sprint doesn't shake.
    const rock = this.stand * 0.2 * Math.max(0.35, Math.min(1, (130 - cadence) / 45)) * Math.sin(crank);
    this.body.rotation.x = rock;
    if (!near) return;   // far away: skip the limb work

    const st = this.stand, ae = this.aero * (1 - this.sprint), sp = this.sprint * (1 - st);
    this.solve(crank, st, ae, sp, rock, this.relax * (1 - this.sprint));
    this.placeBones();
  }

  /** Puts the body's bones on the joints, and the head bone where the head is. */
  private placeBones(): void {
    for (let i = 0; i < HEAD_BONE; i++) { const [a, c] = boneEnds(this.j, i); placeBone(this.bones[i], a, c); }
    this.bones[HEAD_BONE].position.copy(this.head.position);
    this.bones[HEAD_BONE].quaternion.copy(this.head.quaternion);
  }

  /**
   * Works out where every joint goes for a crank angle and a blend of positions (standing, aero tuck,
   * seated sprint), and places the head, hands and feet. The body's bones are placed from the joints.
   */
  private solve(crank: number, st: number, ae: number, sp: number, rock: number, re = 0): void {
    const k = this.k, j = this.j;
    // Counter the rock: the bike swings under the rider. The pelvis is shifted back over the wheels, and
    // the whole upper body (spine, both shoulders, head) leans back against the rock as one rigid piece,
    // pivoting at the pelvis, so nothing stretches. It leans back by most of the rock, not all of it:
    // the shoulders still roll a little with the bike, as a real rider's do.
    const pz = -Math.tan(rock) * 0.98 * k * 0.85;
    const th = -rock * 0.8, ct = Math.cos(th), stt = Math.sin(th);
    const lean = (v: THREE.Vector3) => {
      const dy = v.y - this.hip.y, dz = v.z;
      v.y = this.hip.y + dy * ct - dz * stt;
      v.z = pz + dy * stt + dz * ct;
      return v;
    };
    // Sit bones on the saddle. Standing, the hips come forward over the cranks and only a little higher,
    // so the rider drives down on the pedals with the body low over the front of the bike.
    // Saddle height gives about 145° at the knee at the bottom of the stroke and about 70° at the top.
    this.hip.set(-0.19 * k + st * 0.21 + ae * 0.02, 1.045 * k + st * 0.05, 0);
    // Radians above horizontal: a flat back on the drops, flatter still in the wind, raised when standing.
    // A rounded back: the hips roll forward so the lower back rises steeply, then the upper back runs
    // nearly flat to the shoulders. Flatter in the tuck, more upright when standing.
    // Standing, the back stays low and nearly flat, head down over the stem, as in a road sprint.
    // Resting: sat up, back raised, hands on the tops.
    const lowAngle = 0.62 - 0.1 * ae - 0.04 * sp - 0.3 * st + 0.12 * re;
    const upAngle = 0.02 - 0.06 * ae - 0.03 * sp - 0.17 * st + 0.16 * re;
    const sway = sp * 0.035 * Math.sin(crank);
    this.mid.set(this.hip.x + Math.cos(lowAngle) * 0.28 * k, this.hip.y + Math.sin(lowAngle) * 0.28 * k, sway * 0.4);
    this.shoulder.set(this.mid.x + Math.cos(upAngle) * 0.3 * k, this.mid.y + Math.sin(upAngle) * 0.3 * k, sway);
    // The shoulder line before the lean, for the arms.
    const shY = this.shoulder.y, shZ = this.shoulder.z;
    // Head: up and looking forward normally; tucked low in the wind; dropped, eyes down, in a sprint.
    // Sprinting out of the saddle the head drops forward: the neck about 20° above level, not 40°.
    const headUp = 0.085 - 0.04 * ae - 0.06 * sp - 0.005 * st + 0.02 * re;
    this.head.position.set(this.shoulder.x + (0.16 + 0.02 * ae + 0.04 * sp - 0.04 * st) * k, this.shoulder.y + headUp * k, this.shoulder.z * 0.8);
    lean(this.head.position);
    this.head.rotation.set(sp * 0.08 * Math.sin(crank) + th, 0, 0.05 + 0.06 * ae - 0.45 * sp - 0.4 * st);
    lean(this.mid); lean(this.shoulder);
    this.hip.z = pz;
    j.hip.copy(this.hip); j.mid.copy(this.mid); j.shoulder.copy(this.shoulder);
    j.neckTop.copy(this.head.position);

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      // Arms to the drops: narrow in the tuck, elbows out when sprinting.
      const sh = lean(this.a.set(this.shoulder.x - 0.04, shY - 0.02, shZ + side * (0.178 - 0.03 * ae) * k * this.bulk));
      // Hands on the drops, a little behind the hooks, so the arms keep a slight bend.
      const hand = this.b2.set(0.648 - 0.08 * re, 0.712 + 0.07 * re, side * (0.2 - 0.02 * ae - 0.01 * re));
      // Elbows bend outwards and slightly back: wider in a sprint, tucked in the wind.
      // The elbow sits a little below and behind the line from shoulder to hand, and slightly out.
      // Even seated the elbows sit a little outside the line from shoulder to hand.
      const out = 0.66 - 0.45 * ae + 0.1 * sp + 0.02 * st;
      // Hand sling: reach to the partner's hand, never further than the arm goes.
      const gw = this.gripW[i], g = this.grip[i];
      if (g && gw > 0) {
        const want = this.c.copy(g).sub(sh);
        // Up to an almost straight arm (about 168° at the elbow), never past it.
        const max = (this.lens.upper + this.lens.fore) * 0.995;
        if (want.length() > max) want.setLength(max);
        want.add(sh);
        const e = gw * gw * (3 - 2 * gw);
        hand.lerp(want, e);
      }
      // Which way the elbow bends. On the bars: down, back and out. Reaching back for a sling: the point
      // of the elbow out to the side. Reaching forward: down and out. The elbow only ever bends one way
      // and opens to about 168° at most, so it can't bend backwards (hyperextend).
      const bend = this.t1.set(-0.7, -0.55, side * out);
      if (g && gw > 0) {
        // Blend smoothly between the forward and backward bends as the hand passes the shoulder,
        // so the elbow never flips from one to the other.
        const b0 = Math.max(0, Math.min(1, (sh.x + 0.1 - hand.x) / 0.3));
        const behind = b0 * b0 * (3 - 2 * b0);
        const e = gw * gw * (3 - 2 * gw);
        this.kn.set(0.1 - 0.2 * behind, -0.5 + 0.65 * behind, side * (0.85 + 0.15 * behind));
        bend.lerp(this.kn, e);
      }
      const elbow = reach(sh, hand, this.lens.upper, this.lens.fore, bend, this.c);
      j.shoulders[i].copy(sh); j.elbows[i].copy(elbow); j.hands[i].copy(hand);
      this.hands[i].position.copy(hand);

      // Legs to the pedals.
      const angle = crank + (i === 0 ? 0 : Math.PI);
      const pedal = this.b2.set(BB.x + Math.sin(angle) * CRANK, BB.y + Math.cos(angle) * CRANK, side * 0.105);
      // Ankling: the heel drops a little over the top and front of the stroke and lifts through the bottom
      // and back, so the foot is near level at 3 o'clock and toe-down by about 30° at 9 o'clock.
      const pitch = (17.5 - 11 * Math.sin(angle) - 2.5 * Math.cos(angle)) * Math.PI / 180;
      const cp = Math.cos(-pitch), sn = Math.sin(-pitch);
      const ax = ANKLE_IN_SHOE.x * k, ay = ANKLE_IN_SHOE.y * k;
      const ankle = this.c.set(pedal.x + ax * cp - ay * sn, pedal.y + ax * sn + ay * cp, pedal.z);
      const hip = this.a.set(this.hip.x, this.hip.y, pz + side * 0.095 * k);
      knee(hip, ankle, this.lens.thigh, this.lens.shin, this.kn, 1);
      this.kn.z = pz * 0.6 + side * 0.115 * k;
      j.hips[i].copy(hip); j.knees[i].copy(this.kn); j.ankles[i].copy(ankle);
      this.feet[i].position.set(pedal.x, pedal.y, pedal.z);
      this.feet[i].rotation.z = -pitch;
    }
  }
}
