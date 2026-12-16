// A street circuit at night, modelled on the Red Hook Crit course at the Brooklyn Cruise Terminal:
// floodlit tarmac between crowd barriers wrapped in sponsor banners, spectators along the barriers
// (packed by the festival areas), food trucks and tents, the cruise terminal shed on its pier, the
// water, and the lit towers of the skyline across it. Places come from the course map (pixels),
// put into the world with the track's own map transform.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Track, Frame } from './track';
import { TextBoard } from './textures';
import { surfaceStrip, Venue } from './venue';
import { rng } from './roster';

const UP = new THREE.Vector3(0, 1, 0);

/** Map regions (course-map pixels) where the crowd is packed: the festival area by the finish
 *  straight, the infield festival, and the Pier 11 festival. */
const FESTIVAL: [number, number][] = [[10, 140], [175, 160], [245, 200], [300, 300], [285, 330], [275, 400], [140, 400], [130, 335], [10, 335]];
const INFIELD: [number, number][] = [[338, 300], [392, 212], [440, 232], [388, 312]];
const PIER11: [number, number][] = [[455, 575], [560, 575], [560, 650], [455, 650]];
const TERMINAL: [number, number, number, number] = [505, -60, 640, 215];   // x0, y0, x1, y1
/** Land, in map pixels: everything else is water. */
const LAND: [number, number][] = [[-1500, -1200], [500, -1200], [500, -80], [660, -80], [660, 220], [495, 232], [492, 560], [575, 590], [575, 830], [-1500, 2000]];

/** Invented sponsors for the barrier wraps. */
const WRAPS = [
  { bg: '#d6202c', fg: '#ffffff', text: 'PIER 12' },
  { bg: '#101418', fg: '#ffd23a', text: 'BROOKLYN FIXED' },
  { bg: '#f3f3f1', fg: '#101418', text: 'night crit' },
  { bg: '#1e5fbf', fg: '#ffffff', text: 'HARBOR' },
  { bg: '#101418', fg: '#ff4d6d', text: 'NO BRAKES' },
  { bg: '#ffd23a', fg: '#101418', text: 'WATERFRONT' },
];

function inside(poly: [number, number][], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function paint(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(hex);
  const n = g.getAttribute('position').count;
  const cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  if (g.getAttribute('normal') === undefined) g.computeVertexNormals();
  return g;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}

/** The barrier wraps: six panels side by side, repeating along the barriers. */
function wrapTexture(aniso: number): THREE.Texture {
  const per = 512, h = 192;
  const [c, g] = canvas(per * WRAPS.length, h);
  WRAPS.forEach((w, i) => {
    g.fillStyle = w.bg; g.fillRect(i * per, 0, per, h);
    g.fillStyle = w.fg;
    g.font = `900 ${h * 0.42}px Velo, Helvetica, Arial, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(w.text, i * per + per / 2, h * 0.52, per * 0.86);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(i * per + per - 3, 0, 3, h);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = aniso;
  return t;
}

/** Street asphalt: dark grey, speckled with aggregate, a few patches and a sealed crack or two. */
function asphaltTexture(aniso: number): THREE.Texture {
  const S = 1024;
  const [c, g] = canvas(S, S);
  const rand = rng(5);
  g.fillStyle = '#2b2c2f'; g.fillRect(0, 0, S, S);
  for (let k = 0; k < 40; k++) {
    const x = rand() * S, y = rand() * S, r = 60 + rand() * 220;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, rand() < 0.5 ? 'rgba(18,18,20,0.35)' : 'rgba(80,82,86,0.18)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let k = 0; k < 90000; k++) {
    const v = rand() < 0.65 ? 20 + rand() * 22 : 75 + rand() * 60;
    g.fillStyle = `rgba(${v},${v},${v + 3},${0.3 + rand() * 0.4})`;
    g.fillRect(rand() * S, rand() * S, 1.6, 1.6);
  }
  g.strokeStyle = 'rgba(12,12,14,0.7)'; g.lineWidth = 2.5;
  for (let k = 0; k < 3; k++) {
    g.beginPath(); let x = rand() * S, y = rand() * S; g.moveTo(x, y);
    for (let j = 0; j < 12; j++) { x += (rand() - 0.5) * 80; y += 20 + rand() * 30; g.lineTo(x, y); }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
  return t;
}

/** Lit office and apartment windows for the towers across the water. */
function windowsTexture(lit = 0.3): THREE.Texture {
  const [c, g] = canvas(256, 512);
  const rand = rng(31);
  g.fillStyle = '#05070b'; g.fillRect(0, 0, 256, 512);
  for (let y = 4; y < 512; y += 8) for (let x = 3; x < 256; x += 7) {
    const r = rand();
    if (r > lit) continue;
    const warm = rand() < 0.7;
    g.fillStyle = warm ? `rgba(255,${200 + rand() * 40},${120 + rand() * 60},${0.5 + rand() * 0.5})` : `rgba(${170 + rand() * 60},${210 + rand() * 30},255,${0.4 + rand() * 0.5})`;
    g.fillRect(x, y, 4, 5);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** The night sky: deep blue overhead, a city glow at the horizon. */
function nightSky(): THREE.Texture {
  const [c, g] = canvas(16, 256);
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#04060d'); grad.addColorStop(0.55, '#0b1324'); grad.addColorStop(0.8, '#1d2438'); grad.addColorStop(1, '#3a3442');
  g.fillStyle = grad; g.fillRect(0, 0, 16, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** How packed the crowd is along the lap (one value every 5 m of u, 0 to 1), for the sound. */
export function streetCrowd(track: Track): { density: Float32Array; musicU: number } {
  const L = track.length, W = track.width, n = Math.ceil(L / 5);
  const density = new Float32Array(n);
  const f: Frame = {} as Frame;
  let best = Infinity, musicU = 0;
  const [fx, fz] = track.mapToWorld(150, 280);     // the middle of the festival area
  for (let i = 0; i < n; i++) {
    let packed = 0;
    for (const lat of [-3, W + 3]) {
      track.frame(i * 5, lat, f);
      const [px, py] = track.worldToMap(f.x, f.z);
      if (inside(FESTIVAL, px, py) || inside(INFIELD, px, py) || inside(PIER11, px, py)) packed = 1;
      const d = Math.hypot(f.x - fx, f.z - fz);
      if (d < best) { best = d; musicU = i * 5; }
    }
    density[i] = 0.15 + 0.85 * packed;
  }
  return { density, musicU };
}

export function buildStreetVenue(track: Track, renderer: THREE.WebGLRenderer): Venue {
  const group = new THREE.Group();
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const L = track.length, W = track.width;
  const f: Frame = {} as Frame;
  const rand = rng(77);
  const toWorld = (px: number, py: number) => track.mapToWorld(px, py);
  const vc = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });

  // ---------------------------------------------------------------- the road
  // Street asphalt, repeating every 8 m along and across.
  const asphalt = asphaltTexture(aniso);
  const roadGeo = surfaceStrip(track, 0, L, -0.9, W + 0.9, 0.005, Math.round(L * 1.5), 12, (u, lat) => [u / 8, lat / 8]);
  const road = new THREE.Mesh(roadGeo, new THREE.MeshPhysicalMaterial({ map: asphalt, roughness: 0.88, envMapIntensity: 0.6 }));
  road.receiveShadow = true;
  group.add(road);
  // White edge lines, and the chequered finish line.
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e2, roughness: 0.7 });
  for (const lat of [0.12, W - 0.22]) group.add(new THREE.Mesh(surfaceStrip(track, 0, L, lat, lat + 0.1, 0.012, Math.round(L), 1, () => [0, 0]), lineMat));
  {
    const [c, g] = canvas(256, 64);
    for (let i = 0; i < 32; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#f4f4f4'; g.fillRect(i * 8, j * 16, 8, 16); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const fin = new THREE.Mesh(surfaceStrip(track, -0.6, 0, 0, W, 0.015, 2, 8, (u, lat) => [lat / W, (u + 0.6) / 0.6]), new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 }));
    group.add(fin);
  }

  // ---------------------------------------------------------------- the ground and the water
  const shape = new THREE.Shape(LAND.map(([x, y]) => { const [wx, wz] = toWorld(x, y); return new THREE.Vector2(wx, -wz); }));
  const landGeo = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
  const land = new THREE.Mesh(landGeo, new THREE.MeshStandardMaterial({ color: 0x2c2d30, roughness: 0.95 }));
  land.position.y = -0.03; land.receiveShadow = true;
  group.add(land);
  // The quay edge: a concrete face down to the water.
  const quay: THREE.BufferGeometry[] = [];
  for (let i = 0; i < LAND.length; i++) {
    const [ax, az] = toWorld(...LAND[i]), [bx, bz] = toWorld(...LAND[(i + 1) % LAND.length]);
    const len = Math.hypot(bx - ax, bz - az);
    if (len > 1500) continue;
    const g = new THREE.BoxGeometry(len, 2.2, 0.6);
    g.rotateY(-Math.atan2(bz - az, bx - ax)); g.translate((ax + bx) / 2, -1.1, (az + bz) / 2);
    quay.push(paint(g, 0x5d5f62));
  }
  group.add(new THREE.Mesh(mergeGeometries(quay)!, vc));
  const water = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2),
    new THREE.MeshPhysicalMaterial({ color: 0x08121c, roughness: 0.18, metalness: 0.1, clearcoat: 0.6, envMapIntensity: 1.2 }));
  water.position.y = -1.6;
  group.add(water);

  // ---------------------------------------------------------------- crowd barriers along both edges
  const wrap = wrapTexture(aniso);
  const panel = 2.4, H = 1.1;
  const pos: number[] = [], uvs: number[] = [], idx: number[] = [];
  const rails: THREE.BufferGeometry[] = [];
  for (const lat of [-0.45, W + 0.45]) {
    const n = Math.round(L / 1.2);
    const base = pos.length / 3;
    for (let i = 0; i <= n; i++) {
      const u = i / n * L;
      track.frame(u, lat, f);
      pos.push(f.x, 0.08, f.z, f.x, H, f.z);
      // Read from the road on both sides: the right-hand barrier runs the texture the other way.
      const s = (lat < 0 ? u : -u) / (panel * WRAPS.length);
      uvs.push(s, 0, s, 1);
      // The printed side faces the road: wound one way on the left barrier, the other way on the right.
      if (i < n) { const a = base + i * 2; if (lat < 0) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      // Feet and uprights every panel.
      if (i % 2 === 0) {
        const foot = new THREE.BoxGeometry(0.7, 0.04, 0.06);
        foot.rotateY(Math.atan2(f.ix, f.iz)); foot.translate(f.x, 0.03, f.z);
        rails.push(paint(foot, 0x8b9096));
      }
    }
    // Top rail.
    for (let i = 0; i < n; i++) {
      const a = track.frame(i / n * L, lat, {} as Frame), b = track.frame((i + 1) / n * L, lat, {} as Frame);
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const g = new THREE.CylinderGeometry(0.025, 0.025, len, 5).rotateZ(Math.PI / 2);
      g.rotateY(-Math.atan2(b.z - a.z, b.x - a.x)); g.translate((a.x + b.x) / 2, H + 0.02, (a.z + b.z) / 2);
      rails.push(paint(g, 0xb8bcc2));
    }
  }
  const barrierGeo = new THREE.BufferGeometry();
  barrierGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  barrierGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  barrierGeo.setIndex(idx); barrierGeo.computeVertexNormals();
  const barriers = new THREE.Mesh(barrierGeo, new THREE.MeshStandardMaterial({ map: wrap, roughness: 0.7, side: THREE.FrontSide }));
  // The back of the wraps: plain.
  const backs = new THREE.Mesh(barrierGeo, new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.9, side: THREE.BackSide }));
  barriers.castShadow = true; barriers.receiveShadow = true;
  group.add(barriers, backs, new THREE.Mesh(mergeGeometries(rails)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.7 })));

  // Distance from a world point to the road's centre line (to keep things off the road).
  const centre: [number, number][] = [];
  for (let u = 0; u < L; u += 3) { track.frame(u, W / 2, f); centre.push([f.x, f.z]); }
  const roadDist = (x: number, z: number) => { let d = Infinity; for (const [cx, cz] of centre) d = Math.min(d, (cx - x) ** 2 + (cz - z) ** 2); return Math.sqrt(d); };
  const onLand = (x: number, z: number) => { const [px, py] = track.worldToMap(x, z); return inside(LAND, px, py) && !(px > TERMINAL[0] && px < TERMINAL[2] && py > TERMINAL[1] && py < TERMINAL[3]); };

  // ---------------------------------------------------------------- spectators behind the barriers
  const bodyGeo = new THREE.CapsuleGeometry(0.2, 0.55, 3, 6).translate(0, 0.98, 0);
  const headGeo = new THREE.SphereGeometry(0.11, 8, 6).translate(0, 1.6, 0);
  const spots: { x: number; z: number; yaw: number }[] = [];
  for (const side of [-1, 1]) {
    for (let u = 0; u < L; u += 0.6) {
      for (let row = 0; row < 4; row++) {
        const lat = side < 0 ? -0.95 - row * 0.6 - rand() * 0.2 : W + 0.95 + row * 0.6 + rand() * 0.2;
        track.frame(u + rand() * 0.4, lat, f);
        const [px, py] = track.worldToMap(f.x, f.z);
        const packed = inside(FESTIVAL, px, py) || inside(INFIELD, px, py) || inside(PIER11, px, py);
        // Packed (four deep) by the festival areas; elsewhere a few people along the barriers.
        const want = packed ? [0.85, 0.7, 0.45, 0.25][row] : [0.18, 0.05, 0, 0][row];
        if (rand() > want) continue;
        // Never on another stretch of the road, or in the water.
        if (roadDist(f.x, f.z) < W / 2 + 0.9 || !onLand(f.x, f.z)) continue;
        spots.push({ x: f.x, z: f.z, yaw: Math.atan2(f.ix * -side, f.iz * -side) + (rand() - 0.5) * 0.6 });
      }
    }
  }
  const bodies = new THREE.InstancedMesh(bodyGeo, new THREE.MeshStandardMaterial({ roughness: 0.85 }), spots.length);
  const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ roughness: 0.7 }), spots.length);
  const shirts = [0x1b1f2a, 0x2a2f3a, 0xe8452c, 0x2a6fdb, 0xf2c230, 0x1f9e6e, 0x9aa0a6, 0xffffff, 0x6b3fc4, 0x3d2b1f];
  const skins = [0xf1c6a7, 0xe0ac8a, 0xc68863, 0x8d5a3b, 0x5c3a24];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), col = new THREE.Color(), p3 = new THREE.Vector3();
  spots.forEach((sp, i) => {
    q.setFromAxisAngle(UP, sp.yaw);
    m4.compose(p3.set(sp.x, 0, sp.z), q, one);
    bodies.setMatrixAt(i, m4); heads.setMatrixAt(i, m4);
    bodies.setColorAt(i, col.setHex(shirts[Math.floor(rand() * shirts.length)]));
    heads.setColorAt(i, col.setHex(skins[Math.floor(rand() * skins.length)]));
  });
  group.add(bodies, heads);

  // ---------------------------------------------------------------- festival tents and food trucks
  const stuff: THREE.BufferGeometry[] = [];
  const place = (poly: [number, number][], count: number, make: (x: number, z: number, yaw: number) => void) => {
    let tries = 0, made = 0;
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
    while (made < count && tries++ < count * 40) {
      const px = Math.min(...xs) + rand() * (Math.max(...xs) - Math.min(...xs)), py = Math.min(...ys) + rand() * (Math.max(...ys) - Math.min(...ys));
      if (!inside(poly, px, py)) continue;
      const [x, z] = toWorld(px, py);
      if (roadDist(x, z) < W / 2 + 7) continue;
      make(x, z, rand() * Math.PI); made++;
    }
  };
  const tent = (x: number, z: number, yaw: number) => {
    const s = 3 + rand() * 1.5;
    const roof = new THREE.ConeGeometry(s * 0.72, 1.6, 4, 1, true).rotateY(Math.PI / 4 + yaw).translate(x, 3.0, z);
    stuff.push(paint(roof, rand() < 0.7 ? 0xf2f2ee : 0xd6202c));
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) stuff.push(paint(new THREE.CylinderGeometry(0.04, 0.04, 2.2).translate(x + dx * s / 2, 1.1, z + dz * s / 2), 0xcccccc));
  };
  const truck = (x: number, z: number, yaw: number) => {
    const body = new THREE.BoxGeometry(6.5, 2.8, 2.4).rotateY(yaw).translate(x, 1.7, z);
    stuff.push(paint(body, [0xf2c230, 0xe8452c, 0x2a6fdb, 0xf3f3f1, 0x1f9e6e][Math.floor(rand() * 5)]));
    stuff.push(paint(new THREE.BoxGeometry(6.6, 0.3, 2.5).rotateY(yaw).translate(x, 0.35, z), 0x222222));
  };
  place(FESTIVAL, 16, tent); place(FESTIVAL, 7, truck);
  place(INFIELD, 4, tent); place(PIER11, 5, tent); place(PIER11, 3, truck);
  if (stuff.length) { const m = new THREE.Mesh(mergeGeometries(stuff)!, vc); m.castShadow = true; group.add(m); }
  // String lights over the festival area: warm bulbs that glow.
  const bulbs: THREE.Vector3[] = [];
  for (let k = 0; k < 220; k++) {
    const px = 30 + rand() * 250, py = 160 + rand() * 220;
    if (!inside(FESTIVAL, px, py)) continue;
    const [x, z] = toWorld(px, py);
    if (roadDist(x, z) < W / 2 + 3) continue;
    bulbs.push(new THREE.Vector3(x, 4.2 + rand() * 0.6, z));
  }
  const bulbMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 6, 4), new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffc070, emissiveIntensity: 5 }), bulbs.length);
  bulbs.forEach((b, i) => { m4.makeTranslation(b.x, b.y, b.z); bulbMesh.setMatrixAt(i, m4); });
  group.add(bulbMesh);

  // ---------------------------------------------------------------- floodlights along the course
  const poleGeos: THREE.BufferGeometry[] = [];
  const lamps: THREE.Vector3[] = [];
  for (let u = 10; u < L; u += 55) {
    const lat = W + 2.4;
    track.frame(u, lat, f);
    if (roadDist(f.x, f.z) < W / 2 + 1.5 || !onLand(f.x, f.z)) continue;
    poleGeos.push(paint(new THREE.CylinderGeometry(0.12, 0.16, 11, 6).translate(f.x, 5.5, f.z), 0x6f747a));
    // Lamp head leaning out over the road.
    const hx = f.x + f.ix * 1.6, hz = f.z + f.iz * 1.6;
    poleGeos.push(paint(new THREE.BoxGeometry(1.4, 0.35, 0.9).translate(hx, 11, hz), 0x303438));
    lamps.push(new THREE.Vector3(hx, 10.75, hz));
  }
  group.add(new THREE.Mesh(mergeGeometries(poleGeos)!, vc));
  const lampMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.2, 0.08, 0.7), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2dc, emissiveIntensity: 9 }), lamps.length);
  lamps.forEach((l, i) => { m4.makeTranslation(l.x, l.y, l.z); lampMesh.setMatrixAt(i, m4); });
  group.add(lampMesh);

  // ---------------------------------------------------------------- Red Hook: warehouses round the site
  {
    const sheds: THREE.BufferGeometry[] = [];
    const lit: THREE.BufferGeometry[] = [];
    let made = 0, tries = 0;
    while (made < 34 && tries++ < 2000) {
      const px = -500 + rand() * 1000, py = -500 + rand() * 1500;
      const [x, z] = toWorld(px, py);
      if (!onLand(x, z) || roadDist(x, z) < 45) continue;
      const [fx, fy] = [px, py];
      if (inside(FESTIVAL, fx, fy) || inside(PIER11, fx, fy)) continue;
      const w = 20 + rand() * 50, d = 15 + rand() * 35, h = 7 + rand() * 16, yaw = (rand() < 0.5 ? 0 : Math.PI / 2) + 0.35;
      sheds.push(paint(new THREE.BoxGeometry(w, h, d).rotateY(yaw).translate(x, h / 2, z), [0x5a3a2e, 0x6b4636, 0x4a4d52, 0x705a48][Math.floor(rand() * 4)]));
      // A row of lit windows on some.
      if (rand() < 0.6) lit.push(new THREE.BoxGeometry(w * 0.8, 1.2, d + 0.2).rotateY(yaw).translate(x, h * 0.6, z));
      made++;
    }
    group.add(new THREE.Mesh(mergeGeometries(sheds)!, vc));
    if (lit.length) group.add(new THREE.Mesh(mergeGeometries(lit)!, new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffc98a, emissiveIntensity: 0.8, emissiveMap: windowsTexture(0.35) })));
  }

  // ---------------------------------------------------------------- the cruise terminal on its pier
  {
    const [x0, z0] = toWorld(TERMINAL[0] + 10, TERMINAL[1]), [x1, z1] = toWorld(TERMINAL[2], TERMINAL[3] - 15);
    const w = Math.abs(x1 - x0), d = Math.abs(z1 - z0), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const shed = new THREE.Mesh(new THREE.BoxGeometry(w, 16, d), new THREE.MeshStandardMaterial({ color: 0x9aa3ab, roughness: 0.7, metalness: 0.3 }));
    shed.position.set(cx, 8, cz);
    const bandTex = (() => {
      const [c, g] = canvas(1024, 64);
      g.fillStyle = '#c41e28'; g.fillRect(0, 0, 1024, 64);
      g.fillStyle = '#ffffff'; g.font = '800 40px Velo, Helvetica, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('BROOKLYN CRUISE TERMINAL', 512, 34);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
    })();
    const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 2.2, d + 0.2), new THREE.MeshStandardMaterial({ map: bandTex, emissive: 0x330608 }));
    band.position.set(cx, 12.5, cz);
    shed.castShadow = true; shed.receiveShadow = true;
    group.add(shed, band);
  }

  // ---------------------------------------------------------------- the skyline across the water
  {
    const winTex = windowsTexture(0.22);
    const towers: THREE.BufferGeometry[] = [];
    // Across the water from the terminal: off the right and top of the map.
    const [ox, oz] = toWorld(1500, -1400);
    const dir = new THREE.Vector2(ox, oz).normalize();
    const perp = new THREE.Vector2(-dir.y, dir.x);
    for (let i = 0; i < 90; i++) {
      const along = (rand() - 0.5) * 2600, dist = 1700 + rand() * 900;
      const x = dir.x * dist + perp.x * along, z = dir.y * dist + perp.y * along;
      const h = 40 + Math.pow(rand(), 2.2) * (Math.abs(along) < 500 ? 420 : 220);
      const w = 20 + rand() * 45;
      const g = new THREE.BoxGeometry(w, h, w * (0.6 + rand() * 0.8)).translate(x, h / 2 - 2, z);
      // Windows: repeat by size so they stay the same scale on every tower.
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * w / 18 + rand() * 0.01, uv.getY(k) * h / 36);
      towers.push(g);
    }
    const sky = new THREE.Mesh(mergeGeometries(towers)!, new THREE.MeshStandardMaterial({ color: 0x06080d, emissive: 0xffffff, emissiveMap: winTex, emissiveIntensity: 0.7, roughness: 0.9, fog: false }));
    group.add(sky);
  }
  // A dome of night sky.
  const dome = new THREE.Mesh(new THREE.SphereGeometry(4000, 24, 12), new THREE.MeshBasicMaterial({ map: nightSky(), side: THREE.BackSide, fog: false, depthWrite: false }));
  dome.renderOrder = -1;
  group.add(dome);

  // ---------------------------------------------------------------- finish arch and lap board
  const lapBoard = new TextBoard();
  {
    const steel = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.5, metalness: 0.5 });
    const fl = track.frame(0.2, -1.2, {} as Frame), fr = track.frame(0.2, W + 1.2, {} as Frame);
    for (const p of [fl, fr]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.7, 6, 0.7), steel); post.position.set(p.x, 3, p.z); group.add(post); }
    const span = Math.hypot(fr.x - fl.x, fr.z - fl.z);
    const [c, g] = canvas(1024, 128);
    g.fillStyle = '#c41e28'; g.fillRect(0, 0, 1024, 128);
    g.fillStyle = '#fff'; g.font = '900 84px Velo, Helvetica, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('FINISH', 512, 68);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 0.7, 1.3, 0.5), [steel, steel, steel, steel, new THREE.MeshStandardMaterial({ map: t, emissive: 0x220000 }), new THREE.MeshStandardMaterial({ map: t, emissive: 0x220000 })]);
    beam.position.set((fl.x + fr.x) / 2, 6.3, (fl.z + fr.z) / 2);
    beam.rotation.y = -Math.atan2(fr.z - fl.z, fr.x - fl.x);
    group.add(beam);
    // Lap board on the left post, facing the riders coming to the line.
    const board = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.05), new THREE.MeshBasicMaterial({ map: lapBoard.texture }));
    const fb = track.frame(-3, -1.6, {} as Frame);
    board.position.set(fb.x, 2.6, fb.z);
    board.lookAt(fb.x - fb.tx * 10, 2.6, fb.z - fb.tz * 10);
    group.add(board);
  }

  return { group, lapBoard, dynamic: [], outdoor: true, night: true };
}
