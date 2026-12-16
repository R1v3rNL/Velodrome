// An open-air track: sky, trees, a grass bank and walkway outside the rail, the pavilion,
// floodlight masts, people leaning on the rail and gazebos in the infield. Modelled on Herne Hill.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Track, TRACK_WIDTH, BAND_WIDTH, Frame } from './track';
import { grassTexture } from './textures';
import { rng } from './roster';

const UP = new THREE.Vector3(0, 1, 0);

/** Paints a geometry one colour, so many parts can share a single vertex-coloured mesh. */
function paint(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(hex);
  const n = g.getAttribute('position').count;
  const cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  return g;
}

/** A summer sky: blue overhead, pale at the horizon, with soft clouds. */
function skyTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 1024;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 1024);
  grad.addColorStop(0, '#2462b8');
  grad.addColorStop(0.3, '#4f8fdc');
  grad.addColorStop(0.44, '#86b6e8');
  grad.addColorStop(0.5, '#cfe1ef');
  grad.addColorStop(0.52, '#dbe7ee');
  grad.addColorStop(1, '#6b7a5a');
  g.fillStyle = grad; g.fillRect(0, 0, 2048, 1024);
  const rand = rng(77);
  // Fair-weather cumulus near the horizon, wispier higher up.
  for (let k = 0; k < 26; k++) {
    const y = 250 + rand() * 210, x = 120 + rand() * 1800;
    const w = 50 + rand() * 140 * (y / 460), h = w * (0.25 + rand() * 0.2);
    for (let j = 0; j < 8; j++) {
      const cx = x + (rand() - 0.5) * w, cy = y + (rand() - 0.6) * h;
      const r = h * (0.5 + rand() * 0.7);
      const rg = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(0, 'rgba(255,255,255,0.7)');
      rg.addColorStop(0.6, 'rgba(250,252,255,0.28)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg; g.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildOutdoors(track: Track, group: THREE.Group, aniso: number): void {
  const L = track.length;
  const rand = rng(31);
  const f: Frame = {} as Frame;
  const infieldY = track.infieldHeight;

  // ---------------------------------------------------------------- sky
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -10;
  group.add(sky);

  // ---------------------------------------------------------------- walkway and grass bank outside the rail
  // A paved walkway at the top of the banking, then grass falling away to park level.
  const n = Math.round(L);
  const walk: number[] = [], bank: number[] = [], bankUv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    track.frame(i / n * L, TRACK_WIDTH + 0.1, f);
    const ox = -f.ix, oz = -f.iz;
    walk.push(f.x, f.y - 0.02, f.z, f.x + ox * 4.5, f.y - 0.02, f.z + oz * 4.5);
    bank.push(f.x + ox * 4.5, f.y - 0.02, f.z + oz * 4.5, f.x + ox * 22, infieldY - 0.3, f.z + oz * 22);
    bankUv.push(i / n * L / 6, 0, i / n * L / 6, 3);
  }
  for (let i = 0; i < n; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  const strip = (pos: number[], uv?: number[]) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if (uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };
  const walkMesh = new THREE.Mesh(strip(walk), new THREE.MeshStandardMaterial({ color: 0x8b8f93, roughness: 0.95, side: THREE.DoubleSide }));
  walkMesh.receiveShadow = true;
  const grass = grassTexture();
  const bankMesh = new THREE.Mesh(strip(bank, bankUv), new THREE.MeshStandardMaterial({ map: grass, roughness: 0.95, side: THREE.DoubleSide }));
  bankMesh.receiveShadow = true;
  group.add(walkMesh, bankMesh);

  // ---------------------------------------------------------------- trees all round: big London planes and oaks
  const foliage: THREE.BufferGeometry[] = [];
  const trunks: THREE.BufferGeometry[] = [];
  const greens = [0x2f5a24, 0x3b6b2a, 0x46782f, 0x2a4f22, 0x55843a];
  const leaf = new THREE.IcosahedronGeometry(1, 1);
  for (let u = 0; u < L; u += 7 + rand() * 5) {
    track.frame(u, TRACK_WIDTH, f);
    const rows = 1 + Math.floor(rand() * 2);
    for (let r = 0; r < rows; r++) {
      const d = 26 + r * 14 + rand() * 12;
      const x = f.x - f.ix * d + (rand() - 0.5) * 6, z = f.z - f.iz * d + (rand() - 0.5) * 6;
      const h = 9 + rand() * 9, spread = 4 + rand() * 4;
      trunks.push(paint(new THREE.CylinderGeometry(0.25, 0.45, h * 0.55, 6).translate(x, infieldY + h * 0.27, z), 0x4b3b2c));
      const colour = greens[Math.floor(rand() * greens.length)];
      for (let k = 0; k < 4; k++) {
        const s = spread * (0.6 + rand() * 0.5);
        const g = leaf.clone().scale(s, s * (0.75 + rand() * 0.3), s)
          .translate(x + (rand() - 0.5) * spread, infieldY + h * (0.65 + rand() * 0.35), z + (rand() - 0.5) * spread);
        foliage.push(paint(g, colour));
      }
    }
  }
  const leaves = new THREE.Mesh(mergeGeometries(foliage)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }));
  leaves.castShadow = false;
  group.add(leaves, new THREE.Mesh(mergeGeometries(trunks)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })));

  // ---------------------------------------------------------------- the pavilion, by the finish straight
  // Brick ground floor, timber-clad upper floor with a veranda, and a wavy roof.
  const pav = new THREE.Group();
  const brick = new THREE.MeshStandardMaterial({ color: 0x9a4a32, roughness: 0.9 });
  const timber = new THREE.MeshStandardMaterial({ color: 0xb87443, roughness: 0.75 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x24384a, roughness: 0.15, metalness: 0.4 });
  const white = new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.6 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(18, 3.2, 8), brick); base.position.set(0, 1.6, -1); pav.add(base);
  const upper = new THREE.Mesh(new THREE.BoxGeometry(12, 3.6, 6.5), timber); upper.position.set(-3, 5, -1.8); pav.add(upper);
  const win = new THREE.Mesh(new THREE.PlaneGeometry(8, 2.4), glass); win.position.set(-4, 5, 1.46); pav.add(win);
  // Wavy roof sheet: rises over the veranda at one end, sweeps down over the clad block.
  const roofGeo = new THREE.PlaneGeometry(20, 10, 40, 1);
  const rp = roofGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < rp.count; i++) { const x = rp.getX(i); rp.setZ(i, 0.9 * Math.sin((x + 10) / 20 * Math.PI * 1.3)); }
  roofGeo.computeVertexNormals();
  const roof = new THREE.Mesh(roofGeo, new THREE.MeshStandardMaterial({ color: 0x3b4046, roughness: 0.6, side: THREE.DoubleSide }));
  roof.rotation.x = -Math.PI / 2; roof.position.set(0, 7.4, 0); pav.add(roof);
  const fascia = new THREE.Mesh(new THREE.BoxGeometry(20, 0.35, 0.12), white); fascia.position.set(0, 7.3, 5); pav.add(fascia);
  for (let k = 0; k < 6; k++) { const col = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 4.2), white); col.position.set(3 + k * 1.2, 5.3, 4.6); pav.add(col); }
  const deck = new THREE.Mesh(new THREE.BoxGeometry(8, 0.2, 4), timber); deck.position.set(6, 3.25, 3); pav.add(deck);
  // Stepped seating down the front of the veranda.
  for (let k = 0; k < 5; k++) { const st = new THREE.Mesh(new THREE.BoxGeometry(7, 0.5, 0.6), new THREE.MeshStandardMaterial({ color: 0x8a8f94 })); st.position.set(6, 0.25 + k * 0.6, 7.2 - k * 0.6); pav.add(st); }
  // The name board.
  const nc = document.createElement('canvas'); nc.width = 1024; nc.height = 128;
  const ng = nc.getContext('2d')!;
  ng.fillStyle = '#b87443'; ng.fillRect(0, 0, 1024, 128);
  ng.fillStyle = '#ffffff'; ng.font = '800 64px Velo, Helvetica, Arial, sans-serif'; ng.textBaseline = 'middle';
  ng.fillText('Herne Hill Velodrome', 40, 62);
  ['#d0262d', '#ffffff', '#1d2f6f'].forEach((c, i) => { ng.fillStyle = c; ng.fillRect(40, 100 + i * 7, 940, 5); });
  const nt = new THREE.CanvasTexture(nc); nt.colorSpace = THREE.SRGBColorSpace; nt.anisotropy = aniso;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.12), new THREE.MeshStandardMaterial({ map: nt, roughness: 0.6 }));
  sign.position.set(-3.5, 4.6, 1.47); pav.add(sign);
  pav.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  // Behind the rail on the finish straight, facing the track.
  track.frame(-40, TRACK_WIDTH, f);
  const pavD = 9.5;
  pav.position.set(f.x - f.ix * pavD, f.y - 0.05, f.z - f.iz * pavD);
  pav.lookAt(f.x + f.ix * 10, f.y - 0.05, f.z + f.iz * 10);
  group.add(pav);

  // ---------------------------------------------------------------- floodlight masts round the outside
  const masts: THREE.BufferGeometry[] = [];
  const lamps: THREE.BufferGeometry[] = [];
  const nMasts = Math.round(L / 34);
  for (let i = 0; i < nMasts; i++) {
    track.frame(i / nMasts * L + 6, TRACK_WIDTH, f);
    const x = f.x - f.ix * 5.2, z = f.z - f.iz * 5.2, y0 = f.y;
    const h = 12;
    masts.push(paint(new THREE.CylinderGeometry(0.09, 0.14, h, 8).translate(x, y0 + h / 2, z), 0xa7adb3));
    // An arm reaching out over the track, with a flat lamp head on its end.
    const arm = new THREE.BoxGeometry(3.6, 0.12, 0.12);
    const yaw = Math.atan2(f.iz, f.ix);
    arm.rotateY(-yaw).translate(x + f.ix * 1.8, y0 + h, z + f.iz * 1.8);
    masts.push(paint(arm, 0xa7adb3));
    const head = new THREE.BoxGeometry(0.9, 0.16, 0.45).rotateY(-yaw).translate(x + f.ix * 3.6, y0 + h - 0.12, z + f.iz * 3.6);
    lamps.push(paint(head, 0x2b2f35));
  }
  group.add(new THREE.Mesh(mergeGeometries(masts)!, new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.6, roughness: 0.4 })));
  group.add(new THREE.Mesh(mergeGeometries(lamps)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 })));

  // ---------------------------------------------------------------- spectators on the walkway, leaning on the rail
  const bodyGeo = new THREE.CapsuleGeometry(0.2, 0.55, 3, 6).translate(0, 0.98, 0);
  const headGeo = new THREE.SphereGeometry(0.11, 8, 6).translate(0, 1.6, 0);
  const spots: { p: THREE.Vector3; yaw: number }[] = [];
  // The crowd is in a grandstand about 30 m wide in front of the pavilion; a few people stand at the
  // rail along the rest of the finish straight, and fewer still elsewhere.
  const STAND_U = -40, STAND_HALF = 15, ROWS = 5, ROW_D = 0.9, ROW_H = 0.42, STAND_D0 = 1.3;
  const standMat = new THREE.MeshStandardMaterial({ color: 0x8c949b, roughness: 0.85 });
  const benchMat = new THREE.MeshStandardMaterial({ color: 0x2f5d8a, roughness: 0.7 });
  track.frame(track.wrap(STAND_U), TRACK_WIDTH, f);
  const yaw0 = Math.atan2(f.ix, f.iz);
  for (let row = 0; row < ROWS; row++) {
    const d = STAND_D0 + (row + 0.5) * ROW_D, h = 0.25 + (row + 1) * ROW_H;
    const step = new THREE.Mesh(new THREE.BoxGeometry(STAND_HALF * 2, h, ROW_D), standMat);
    step.position.set(f.x - f.ix * d, f.y - 0.1 + h / 2, f.z - f.iz * d);
    step.rotation.y = yaw0;
    const bench = new THREE.Mesh(new THREE.BoxGeometry(STAND_HALF * 2 - 0.4, 0.06, 0.32), benchMat);
    bench.position.set(f.x - f.ix * (d + 0.15), f.y - 0.1 + h + 0.42, f.z - f.iz * (d + 0.15));
    bench.rotation.y = yaw0;
    step.castShadow = step.receiveShadow = bench.receiveShadow = true;
    group.add(step, bench);
    // Seated spectators along the row.
    for (let x = -STAND_HALF + 0.5; x < STAND_HALF - 0.4; x += 0.62) {
      if (rand() < 0.22) continue;
      const along = x + (rand() - 0.5) * 0.12;
      spots.push({
        p: new THREE.Vector3(f.x - f.ix * (d + 0.1) + f.tx * along, f.y - 0.1 + h - 0.06, f.z - f.iz * (d + 0.1) + f.tz * along),
        yaw: yaw0 + (rand() - 0.5) * 0.4,
      });
    }
  }
  for (let u = -110; u < 30; u += 0.7) {
    if (Math.abs(u - STAND_U) < STAND_HALF + 1 || rand() < 0.85) continue;
    track.frame(track.wrap(u), TRACK_WIDTH, f);
    const d = 0.55 + rand() * (rand() < 0.7 ? 0.5 : 3);
    spots.push({ p: new THREE.Vector3(f.x - f.ix * d, f.y, f.z - f.iz * d), yaw: Math.atan2(f.ix, f.iz) + (rand() - 0.5) * 0.6 });
  }
  for (let u = 40; u < L - 120; u += 4 + rand() * 10) {
    track.frame(u, TRACK_WIDTH, f);
    const d = 0.6 + rand() * 0.6;
    spots.push({ p: new THREE.Vector3(f.x - f.ix * d, f.y, f.z - f.iz * d), yaw: Math.atan2(f.ix, f.iz) + (rand() - 0.5) * 0.6 });
  }
  const bodies = new THREE.InstancedMesh(bodyGeo, new THREE.MeshStandardMaterial({ roughness: 0.8 }), spots.length);
  const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ roughness: 0.7 }), spots.length);
  const shirts = [0xffffff, 0x1b1f2a, 0xe8452c, 0x2a6fdb, 0xf2c230, 0x1f9e6e, 0x9aa0a6, 0x6b3fc4, 0x87a9d6, 0xd8c7a3];
  const skins = [0xf1c6a7, 0xe0ac8a, 0xc68863, 0x8d5a3b, 0x5c3a24];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), col = new THREE.Color();
  spots.forEach((sp, i) => {
    q.setFromAxisAngle(UP, sp.yaw);
    m4.compose(sp.p, q, one);
    bodies.setMatrixAt(i, m4); heads.setMatrixAt(i, m4);
    bodies.setColorAt(i, col.setHex(shirts[Math.floor(rand() * shirts.length)]));
    heads.setColorAt(i, col.setHex(skins[Math.floor(rand() * skins.length)]));
  });
  bodies.castShadow = true;
  group.add(bodies, heads);

  // ---------------------------------------------------------------- gazebos and picnic tables in the infield
  const tents: THREE.BufferGeometry[] = [];
  const zEdge = track.radius - BAND_WIDTH - 2.2;
  const xs = [-track.straight * 0.35, -track.straight * 0.35 + 7.5, track.straight * 0.05];
  xs.forEach((x, i) => {
    // Well into the infield, so they stay below the TV camera's view of the back straight.
    const z = -(zEdge - 13);
    const s = 5 + (i % 2);
    // A white pagoda tent: square canopy rising to a point, on four legs.
    tents.push(paint(new THREE.ConeGeometry(s * 0.72, 2.2, 4, 1, true).rotateY(Math.PI / 4).translate(x, infieldY + 3.3, z), 0xf6f6f4));
    tents.push(paint(new THREE.ConeGeometry(0.12, 1.2, 6).translate(x, infieldY + 4.9, z), 0xf6f6f4));
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) tents.push(paint(new THREE.CylinderGeometry(0.04, 0.04, 2.2).translate(x + dx * s / 2, infieldY + 1.1, z + dz * s / 2), 0xdddddd));
  });
  for (let k = 0; k < 6; k++) {
    const x = track.straight * 0.15 + k * 3.2, z = -(zEdge - 10);
    tents.push(paint(new THREE.BoxGeometry(1.8, 0.06, 0.7).translate(x, infieldY + 0.75, z), 0x8a6a45));
    for (const dz of [-0.6, 0.6]) tents.push(paint(new THREE.BoxGeometry(1.8, 0.05, 0.25).translate(x, infieldY + 0.45, z + dz), 0x8a6a45));
  }
  const tentMesh = new THREE.Mesh(mergeGeometries(tents)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }));
  tentMesh.castShadow = true;
  group.add(tentMesh);
}
