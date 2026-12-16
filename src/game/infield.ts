// The infield: team pens along both straights, riders warming up on rollers or resting in their pen,
// team staff, the commissaires' table by the finish line, and people walking about.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Track, BAND_WIDTH } from './track';
import { Kit, TEAMS, rng } from './roster';
import { RiderModel } from './riderModel';

const SKIN = [0xf1c6a7, 0xe3b08e, 0xc68863, 0x8d5a3b, 0xf5d2b8];
const HAIR = [0x2b1d14, 0x4a3324, 0x8a6a45, 0x111111, 0xc9a66b];

/** Paints a geometry one colour, so many parts can share a single vertex-coloured mesh. */
function paint(geo: THREE.BufferGeometry, hex: number | string): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(hex);
  const n = g.getAttribute('position').count;
  const cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  return g;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const capsule = (r: number, len: number, x: number, y: number, z: number, rx = 0, rz = 0) =>
  new THREE.CapsuleGeometry(r, len, 3, 8).rotateX(rx).rotateZ(rz).translate(x, y, z);
const ball = (r: number, x: number, y: number, z: number) => new THREE.SphereGeometry(r, 10, 8).translate(x, y, z);

interface Clothes { top: number | string; legs: number | string; skin: number; hair: number; socks?: number | string; shoes?: number; shins?: number | string }

/** A standing person facing +x, feet at y = 0. */
function standing(c: Clothes): THREE.BufferGeometry[] {
  return [
    paint(capsule(0.065, 0.62, 0, 0.45, 0.1), c.legs), paint(capsule(0.065, 0.62, 0, 0.45, -0.1), c.legs),
    paint(box(0.24, 0.07, 0.11, 0.05, 0.035, 0.1), c.shoes ?? 0x1b1b1b), paint(box(0.24, 0.07, 0.11, 0.05, 0.035, -0.1), c.shoes ?? 0x1b1b1b),
    paint(capsule(0.16, 0.38, 0, 1.17, 0).scale(0.75, 1, 1.15), c.top),
    paint(capsule(0.05, 0.5, 0.0, 1.12, 0.24), c.top), paint(capsule(0.05, 0.5, 0.0, 1.12, -0.24), c.top),
    paint(ball(0.04, 0.02, 0.83, 0.25), c.skin), paint(ball(0.04, 0.02, 0.83, -0.25), c.skin),
    paint(capsule(0.05, 0.06, 0, 1.53, 0), c.skin),
    paint(ball(0.105, 0.01, 1.68, 0), c.skin), paint(ball(0.108, -0.015, 1.71, 0).scale(1, 0.85, 1), c.hair),
  ];
}

/** A rider sitting on a chair facing +x, in their skinsuit with the helmet off. Chair seat at 0.45 m. */
function seated(c: Clothes): THREE.BufferGeometry[] {
  return [
    paint(capsule(0.075, 0.36, 0.22, 0.5, 0.1, 0, Math.PI / 2), c.legs), paint(capsule(0.075, 0.36, 0.22, 0.5, -0.1, 0, Math.PI / 2), c.legs),
    paint(capsule(0.055, 0.3, 0.44, 0.27, 0.11), c.shins ?? c.skin), paint(capsule(0.055, 0.3, 0.44, 0.27, -0.11), c.shins ?? c.skin),
    paint(capsule(0.056, 0.14, 0.44, 0.12, 0.11), c.socks ?? 0xf6f6f6), paint(capsule(0.056, 0.14, 0.44, 0.12, -0.11), c.socks ?? 0xf6f6f6),
    paint(box(0.24, 0.07, 0.1, 0.5, 0.035, 0.11), c.shoes ?? 0xf2f2f2), paint(box(0.24, 0.07, 0.1, 0.5, 0.035, -0.11), c.shoes ?? 0xf2f2f2),
    // Leaning forward, forearms on the thighs.
    paint(capsule(0.15, 0.34, 0.06, 0.82, 0, 0, -0.35).scale(0.75, 1, 1.15), c.top),
    paint(capsule(0.045, 0.26, 0.16, 0.86, 0.22, 0, -0.6), c.top), paint(capsule(0.045, 0.26, 0.16, 0.86, -0.22, 0, -0.6), c.top),
    paint(capsule(0.04, 0.24, 0.3, 0.62, 0.16, 0, Math.PI / 2), c.skin), paint(capsule(0.04, 0.24, 0.3, 0.62, -0.16, 0, Math.PI / 2), c.skin),
    paint(ball(0.105, 0.2, 1.2, 0), c.skin), paint(ball(0.108, 0.18, 1.23, 0).scale(1, 0.85, 1), c.hair),
  ];
}

/** A folding chair facing +x. */
function chair(): THREE.BufferGeometry[] {
  return [
    paint(box(0.42, 0.04, 0.42, 0, 0.45, 0), 0x2b2f35),
    paint(box(0.04, 0.42, 0.42, -0.2, 0.68, 0), 0x2b2f35),
    ...[[-0.18, -0.18], [-0.18, 0.18], [0.18, -0.18], [0.18, 0.18]].map(([x, z]) => paint(box(0.03, 0.45, 0.03, x, 0.225, z), 0x9aa0a6)),
  ];
}

function bannerTexture(kit: Kit): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = kit.primary; g.fillRect(0, 0, 512, 96);
  g.fillStyle = kit.secondary; g.fillRect(0, 70, 512, 26);
  g.fillStyle = kit.primary.toLowerCase() === '#f4f4f4' ? '#1b1f2a' : '#ffffff';
  g.font = '800 46px Velo, Helvetica, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(kit.team.toUpperCase(), 256, 38, 480);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Placement helper: geometry built facing +x at the origin, turned by `yaw` and moved to (x, y, z). */
function place(geos: THREE.BufferGeometry[], x: number, y: number, z: number, yaw: number): THREE.BufferGeometry[] {
  const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
  return geos.map(g => g.applyMatrix4(m));
}

interface Walker { group: THREE.Group; legs: THREE.Object3D[]; arms: THREE.Object3D[]; path: THREE.Vector3[]; leg: number; at: number; speed: number; phase: number }
interface Warmer { model: RiderModel; crank: number; cadence: number }

export interface Infield { group: THREE.Group; update(dt: number, camera: THREE.Vector3): void }

export function buildInfield(track: Track): Infield {
  const group = new THREE.Group();
  const floorY = track.infieldHeight + 0.005;
  const rand = rng(23);
  const statics: THREE.BufferGeometry[] = [];
  const warmers: Warmer[] = [];
  const walkers: Walker[] = [];
  const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
  const teams = TEAMS.slice(0, 11);

  // ---------------------------------------------------------------- team pens
  // Both straights: pens open towards the middle, backs to the track. The home straight (z > 0) leaves
  // room by the finish line for the commissaires.
  // Laid out from the track's own size: the infield edge across the straights and the length of the straights.
  const zEdge = track.radius - BAND_WIDTH - 2.2;
  const xHalf = track.straight / 2 + track.radius * 0.2;
  const fin = track.frame(0, 0);
  const pens: { x: number; z: number; side: number; kit: Kit }[] = [];
  const W = 6.4, D = 4.4;
  const zPen = zEdge - 5;
  const slots: number[] = [];
  for (let x = -xHalf + 2.5; x <= xHalf - 2.5 + 0.01; x += 7) slots.push(x);
  for (const x of slots) if (pens.length < 6) pens.push({ x, z: -zPen, side: -1, kit: teams[pens.length] });
  // The home straight leaves room by the finish line for the commissaires.
  for (const x of slots) if (pens.length < 11 && Math.abs(x - fin.x) > 5.5) pens.push({ x, z: zPen, side: 1, kit: teams[pens.length] });

  pens.forEach((pen, pi) => {
    const { x, z, side, kit } = pen;
    const back = z + side * D / 2;          // the side nearest the track
    const face = -side;                     // riders in the pen face the middle (−z on the home side)
    const yawFace = face > 0 ? -Math.PI / 2 : Math.PI / 2;   // turn +x to face ±z
    // Floor mat, low barriers on three sides, and a team banner along the back.
    statics.push(paint(box(W - 0.2, 0.02, D - 0.2, x, floorY + 0.01, z), 0x2a3139));
    statics.push(paint(box(W, 0.9, 0.05, x, floorY + 0.45, back), 0x30363d));
    for (const sx of [-1, 1]) statics.push(paint(box(0.05, 0.9, D, x + sx * W / 2, floorY + 0.45, z), kit.primary));
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.4, 0.75), new THREE.MeshStandardMaterial({ map: bannerTexture(kit), roughness: 0.7 }));
    banner.position.set(x, floorY + 0.5, back - side * 0.04);
    banner.rotation.y = side > 0 ? Math.PI : 0;
    group.add(banner);
    // Chairs along the back, a table with bottles, a toolbox.
    const nChairs = 3;
    for (let k = 0; k < nChairs; k++) {
      const cx = x - 1.8 + k * 0.7, cz = back - side * 0.7;
      statics.push(...place(chair(), cx, floorY, cz, yawFace));
      // Some chairs have a rider resting on them.
      if (rand() < 0.45) {
        statics.push(...place(seated({ top: kit.primary, legs: kit.secondary === '#f4f4f4' ? 0x1b1f2a : kit.secondary, skin: pick(SKIN), hair: pick(HAIR) }), cx, floorY, cz, yawFace));
      }
    }
    statics.push(paint(box(0.8, 0.04, 0.5, x + 1.9, floorY + 0.74, back - side * 0.6), 0xe9ecef));
    statics.push(...[[-0.35, -0.2], [0.35, -0.2], [-0.35, 0.2], [0.35, 0.2]].map(([dx, dz]) => paint(box(0.03, 0.74, 0.03, x + 1.9 + dx, floorY + 0.37, back - side * 0.6 + dz), 0x9aa0a6)));
    for (let b = 0; b < 5; b++) statics.push(paint(new THREE.CylinderGeometry(0.035, 0.035, 0.22, 8).translate(x + 1.65 + b * 0.12, floorY + 0.87, back - side * 0.6), b % 2 ? kit.primary : 0xf4f4f4));
    statics.push(paint(box(0.5, 0.3, 0.3, x + 2.6, floorY + 0.15, z), 0xc0392b));

    // A rider warming up on rollers in most pens, facing the middle of the infield.
    if (pi % 3 !== 2) {
      const model = new RiderModel({ kit, heightCm: 172 + rand() * 18, weightKg: 68 + rand() * 16, seed: 500 + pi, number: 30 + pi });
      const rx = x - 0.6 + rand() * 0.6, rz = z + face * 0.4;
      model.root.position.set(rx, floorY + 0.09, rz);
      model.root.rotation.y = yawFace;
      group.add(model.root);
      warmers.push({ model, crank: rand() * Math.PI * 2, cadence: 85 + rand() * 20 });
      // The rollers: a frame with three drums under the wheels.
      const rollers: THREE.BufferGeometry[] = [paint(box(1.45, 0.04, 0.5, 0.08, 0.02, 0), 0x22272e)];
      for (const dx of [-0.48, -0.32, 0.58]) rollers.push(paint(new THREE.CylinderGeometry(0.05, 0.05, 0.45, 12).rotateX(Math.PI / 2).translate(dx, 0.06, 0), 0x9aa0a6));
      statics.push(...place(rollers, rx, floorY, rz, yawFace));
    }
    // Team staff: a mechanic or soigneur in a team jacket.
    if (rand() < 0.8) {
      statics.push(...place(standing({ top: kit.primary, legs: 0x22262c, skin: pick(SKIN), hair: pick(HAIR) }), x + 1.2 + rand(), floorY, z + face * 0.9, yawFace + (rand() - 0.5) * 1.5));
    }
  });

  // ---------------------------------------------------------------- commissaires by the finish line
  const cx = fin.x, cz = zEdge - 4.8;
  statics.push(paint(box(4, 0.75, 0.9, cx, floorY + 0.375, cz), 0xf4f4f4));
  statics.push(paint(box(4.05, 0.08, 0.95, cx, floorY + 0.78, cz), 0x1f4aa8));
  for (let k = 0; k < 3; k++) {
    statics.push(...place(chair(), cx - 1.2 + k * 1.2, floorY, cz - 0.9, -Math.PI / 2));
    // Commissaires in navy blazers, seated facing the line.
    statics.push(...place(seated({ top: 0x1f2a44, legs: 0x1b1b1b, shins: 0x1b1b1b, socks: 0x1b1b1b, shoes: 0x111111, skin: pick(SKIN), hair: pick(HAIR) }), cx - 1.2 + k * 1.2, floorY, cz - 0.9, -Math.PI / 2));
  }
  // Photo-finish post on the line, on the infield edge.
  statics.push(paint(box(0.12, 2.2, 0.12, fin.x, floorY + 1.1, zEdge - 1.8), 0x1b1b1b));
  statics.push(paint(box(0.3, 0.25, 0.25, fin.x, floorY + 2.3, zEdge - 1.8), 0x1b1b1b));

  // A shared warm-up area in the middle: a rubber mat with riders from several teams on rollers.
  statics.push(paint(box(13, 0.02, 4.2, 4, floorY + 0.01, -1.5), 0x1d2228));
  for (let i = 0; i < 5; i++) {
    const kit = teams[(i * 3 + 1) % teams.length];
    const model = new RiderModel({ kit, heightCm: 172 + rand() * 18, weightKg: 66 + rand() * 18, seed: 700 + i, number: 60 + i });
    const rx = -1.2 + i * 2.6, rz = -1.5 + (i % 2 ? 0.6 : -0.6);
    const yaw = i % 2 ? Math.PI : 0;
    model.root.position.set(rx, floorY + 0.09, rz);
    model.root.rotation.y = yaw;
    group.add(model.root);
    warmers.push({ model, crank: rand() * Math.PI * 2, cadence: 80 + rand() * 30 });
    const rollers: THREE.BufferGeometry[] = [paint(box(1.45, 0.04, 0.5, 0.08, 0.02, 0), 0x22272e)];
    for (const dx of [-0.48, -0.32, 0.58]) rollers.push(paint(new THREE.CylinderGeometry(0.05, 0.05, 0.45, 12).rotateX(Math.PI / 2).translate(dx, 0.06, 0), 0x9aa0a6));
    statics.push(...place(rollers, rx, floorY, rz, yaw));
    // A coach or teammate standing alongside some of them.
    if (i % 2 === 0) statics.push(...place(standing({ top: kit.primary, legs: 0x22262c, skin: pick(SKIN), hair: pick(HAIR) }), rx + 0.3, floorY, rz + 1.0, -Math.PI / 2 + (rand() - 0.5)));
  }

  // A rack of spare wheels in the middle: discs and spoked wheels standing side by side.
  for (let i = 0; i < 8; i++) {
    const g = i % 2 ? new THREE.CylinderGeometry(0.33, 0.33, 0.025, 24).rotateX(Math.PI / 2) : new THREE.TorusGeometry(0.31, 0.04, 6, 24);
    statics.push(paint(g.translate(-6, floorY + 0.36, -0.9 + i * 0.25), 0x16181c));
  }
  statics.push(paint(box(0.08, 0.05, 2.2, -6, floorY + 0.06, 0), 0x9aa0a6));

  const people = new THREE.Mesh(mergeGeometries(statics)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }));
  people.castShadow = true;
  people.receiveShadow = true;
  group.add(people);

  // ---------------------------------------------------------------- people walking about
  // Routes drawn for the standard track, stretched to fit this infield.
  const sx = xHalf / 22, sz = zEdge / 19.4;
  const route = (pts: [number, number][]) => pts.map(([x, z]) => new THREE.Vector3(x * sx, floorY, z * sz));
  const routes = [
    route([[-22, -9], [22, -9], [22, 9], [-22, 9]]),
    route([[22, 9], [-22, 9], [-22, -9], [22, -9]]),
    route([[-15, -10], [-15, 10], [5, 10], [5, -10]]),
    route([[10, 10.5], [10, -10.5], [-10, -10.5], [-10, 10.5]]),
  ];
  const legGeo = new THREE.CapsuleGeometry(0.065, 0.62, 3, 8).translate(0, -0.37, 0);
  const armGeo = new THREE.CapsuleGeometry(0.05, 0.5, 3, 8).translate(0, -0.3, 0);
  for (let i = 0; i < 10; i++) {
    const rider = i % 3 === 0;
    const kit = pick(teams);
    const top = rider ? kit.primary : pick([0x1f2a44, 0x2b2f35, 0x8a939c, 0xffffff, kit.primary]);
    const legs = rider ? (kit.secondary === '#f4f4f4' ? 0x1b1f2a : kit.secondary) : pick([0x22262c, 0x3a4a63, 0x1b1b1b]);
    const g = new THREE.Group();
    const bodyGeo = mergeGeometries([
      paint(capsule(0.16, 0.38, 0, 1.17, 0).scale(0.75, 1, 1.15), top),
      paint(capsule(0.05, 0.06, 0, 1.53, 0), pick(SKIN)),
      paint(ball(0.105, 0.01, 1.68, 0), pick(SKIN)), paint(ball(0.108, -0.015, 1.71, 0).scale(1, 0.85, 1), pick(HAIR)),
    ])!;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
    const body = new THREE.Mesh(bodyGeo, mat);
    body.castShadow = true;
    g.add(body);
    const legMat = new THREE.MeshStandardMaterial({ color: legs, roughness: 0.7 });
    const armMat = new THREE.MeshStandardMaterial({ color: top, roughness: 0.7 });
    const legParts: THREE.Object3D[] = [], armParts: THREE.Object3D[] = [];
    for (const s of [1, -1]) {
      const leg = new THREE.Mesh(legGeo, legMat); leg.position.set(0, 0.8, s * 0.1); leg.castShadow = true;
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.07, 0.11), new THREE.MeshStandardMaterial({ color: rider ? 0xf2f2f2 : 0x1b1b1b }));
      shoe.position.set(0.05, -0.76, 0); leg.add(shoe);
      const arm = new THREE.Mesh(armGeo, armMat); arm.position.set(0, 1.36, s * 0.24); arm.castShadow = true;
      g.add(leg, arm);
      legParts.push(leg); armParts.push(arm);
    }
    const path = routes[i % routes.length];
    const leg = Math.floor(rand() * path.length);
    group.add(g);
    walkers.push({ group: g, legs: legParts, arms: armParts, path, leg, at: rand(), speed: 1.1 + rand() * 0.4, phase: rand() * 6 });
  }

  const tmp = new THREE.Vector3();
  return {
    group,
    update(dt: number, camera: THREE.Vector3): void {
      for (const w of warmers) {
        w.crank = (w.crank + w.cadence / 60 * Math.PI * 2 * dt) % (Math.PI * 2);
        const near = w.model.root.position.distanceToSquared(camera) < 60 * 60;
        // On rollers the bike stays put while the wheels spin: a 50x15 gear at this cadence.
        w.model.pose(w.crank, w.cadence / 60 * 6.99 * dt, false, w.cadence, 0.5, 8, dt, near);
      }
      for (const w of walkers) {
        const a = w.path[w.leg], b = w.path[(w.leg + 1) % w.path.length];
        const len = a.distanceTo(b);
        w.at += w.speed * dt / len;
        if (w.at >= 1) { w.at -= 1; w.leg = (w.leg + 1) % w.path.length; }
        const p = tmp.copy(a).lerp(b, Math.min(1, w.at));
        w.group.position.copy(p);
        w.group.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x);
        w.phase += w.speed * dt * 4.2;
        const swing = Math.sin(w.phase) * 0.45;
        w.legs[0].rotation.z = swing; w.legs[1].rotation.z = -swing;
        w.arms[0].rotation.z = -swing * 0.8; w.arms[1].rotation.z = swing * 0.8;
        w.group.position.y = p.y + Math.abs(Math.cos(w.phase)) * 0.03;
      }
    },
  };
}
