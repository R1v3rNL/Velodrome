// The velodrome: track surface, markings, painted ads, fence, stands, crowd and the hall.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Track, BAND_WIDTH, TRACK_WIDTH, Frame } from './track';
import { surfaceTextures, SURFACE_REPEAT, SURFACE_ACROSS, ADS, ADS_GENT, adTexture, bannerTexture, fenceTexture, grassTexture, roofTexture, floorTexture, wallTexture, TextBoard } from './textures';
import { buildOutdoors } from './outdoors';
import { rng } from './roster';

const UP = new THREE.Vector3(0, 1, 0);

export interface Venue {
  group: THREE.Group;
  lapBoard: TextBoard;
  /** Things that should not be in the reflection capture (none yet). */
  dynamic: THREE.Object3D[];
  /** An open-air track: sky and sun instead of a roof and LED panels. */
  outdoor: boolean;
  /** Raced at night under floodlights (the street circuit). */
  night?: boolean;
}

/** A strip of the track surface between two lats and two u values, lifted a little to sit on top. */
export function surfaceStrip(track: Track, u0: number, u1: number, lat0: number, lat1: number, lift: number, segU: number, segL: number,
  uv: (u: number, lat: number) => [number, number]): THREE.BufferGeometry {
  const pos: number[] = [], uvs: number[] = [], idx: number[] = [];
  const f: Frame = {} as Frame;
  for (let i = 0; i <= segU; i++) {
    const u = u0 + (u1 - u0) * i / segU;
    for (let j = 0; j <= segL; j++) {
      const lat = lat0 + (lat1 - lat0) * j / segL;
      track.frame(u, lat, f);
      // Lift along the surface normal.
      const nx = f.ix * Math.sin(f.bank), ny = Math.cos(f.bank), nz = f.iz * Math.sin(f.bank);
      pos.push(f.x + nx * lift, f.y + ny * lift, f.z + nz * lift);
      uvs.push(...uv(u, lat));
    }
  }
  const row = segL + 1;
  for (let i = 0; i < segU; i++) for (let j = 0; j < segL; j++) {
    const a = i * row + j, b = a + row;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export function buildVenue(track: Track, renderer: THREE.WebGLRenderer): Venue {
  const group = new THREE.Group();
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const L = track.length;
  const style = track.spec.venue;
  const outdoor = style === 'outdoor';

  // ---------------------------------------------------------------- track surface
  const tex = surfaceTextures(aniso, track.spec.surface === 'street' ? 'tarmac' : track.spec.surface);
  // The texture repeats every 8 m; stretch it slightly so the lap is a whole number of repeats.
  const repeats = Math.round(L / SURFACE_REPEAT);
  const surfaceGeo = surfaceStrip(track, 0, L, -BAND_WIDTH, TRACK_WIDTH + 0.1, 0, Math.round(L * 2), 36,
    (u, lat) => [u / L * repeats, 1 - (lat + BAND_WIDTH) / SURFACE_ACROSS]);
  for (const t of [tex.map, tex.rough, tex.bump]) t.flipY = true;
  const surfaceMat = track.spec.surface === 'tarmac'
    // Outdoor tarmac: matte, no varnish.
    ? new THREE.MeshPhysicalMaterial({ map: tex.map, roughnessMap: tex.rough, roughness: 0.95, metalness: 0, bumpMap: tex.bump, bumpScale: 0.8, envMapIntensity: 0.5 })
    : new THREE.MeshPhysicalMaterial({
      map: tex.map, roughnessMap: tex.rough, roughness: 0.55, metalness: 0,
      bumpMap: tex.bump, bumpScale: 0.6,
      clearcoat: track.spec.surface === 'oldwood' ? 0.4 : 0.55, clearcoatRoughness: track.spec.surface === 'oldwood' ? 0.26 : 0.18, envMapIntensity: 1.0,
    });
  const surface = new THREE.Mesh(surfaceGeo, surfaceMat);
  surface.receiveShadow = true;
  group.add(surface);

  // Underside of the banking, so the track looks solid from the infield.
  const under: number[] = [], underIdx: number[] = [];
  const f: Frame = {} as Frame;
  const n = Math.round(L);
  for (let i = 0; i <= n; i++) {
    track.frame(i / n * L, TRACK_WIDTH + 0.1, f);
    under.push(f.x, f.y, f.z, f.x, track.infieldHeight - 0.5, f.z);
  }
  for (let i = 0; i < n; i++) { const a = i * 2; underIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  const underGeo = new THREE.BufferGeometry();
  underGeo.setAttribute('position', new THREE.Float32BufferAttribute(under, 3));
  underGeo.setIndex(underIdx);
  underGeo.computeVertexNormals();
  group.add(new THREE.Mesh(underGeo, new THREE.MeshStandardMaterial({ color: outdoor ? 0x6d7176 : 0x2b2f35, roughness: 0.9, side: THREE.DoubleSide })));

  // ---------------------------------------------------------------- cross-track lines
  const crossLine = (u: number, width: number, colour: number, lat0 = -BAND_WIDTH, lat1 = TRACK_WIDTH) => {
    const geo = surfaceStrip(track, u - width / 2, u + width / 2, lat0, lat1, 0.004, 1, 24, () => [0, 0]);
    const mat = new THREE.MeshPhysicalMaterial({ color: colour, roughness: 0.5, clearcoat: 0.6, clearcoatRoughness: 0.15, polygonOffset: true, polygonOffsetFactor: -2 });
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    group.add(m);
  };
  // Finish line: white band 72 cm wide with a 4 cm black line in the middle.
  crossLine(0, 0.72, 0xf4f4f2, 0, TRACK_WIDTH);
  crossLine(0, 0.04, 0x111111, 0, TRACK_WIDTH);
  if (track.spec.lap > 200) crossLine(L - 200 * L / track.spec.lap, 0.04, 0xf4f4f2, 0, TRACK_WIDTH);     // 200 m line
  for (const u of track.pursuitU) crossLine(u, 0.04, 0xc8202b, 0, TRACK_WIDTH);

  // ---------------------------------------------------------------- painted ads on the banking
  const adPlaces: [number, number, number, number][] = [];   // u0, u1, lat0, lat1
  if (style === 'hall') {
    for (const c of track.bendCentreU) {
      adPlaces.push([c - 34, c - 20, 3.0, 6.3], [c - 16, c - 2, 3.0, 6.3], [c + 2, c + 16, 3.0, 6.3], [c + 20, c + 34, 3.0, 6.3]);
    }
    for (const p of track.pursuitU) adPlaces.push([p - 13, p - 2, 2.9, 5.2], [p + 2, p + 13, 2.9, 5.2]);
  } else if (style === 'kuipke') {
    // Gent: big panels edge to edge all the way round the upper banking, leaving the finish line clear.
    const n = Math.floor((L - 8) / 11.5);
    const len = (L - 8) / n;
    for (let i = 0; i < n; i++) { const u0 = 4 + i * len; adPlaces.push([u0 + 0.25, u0 + len - 0.25, 2.8, 6.5]); }
  }
  const adList = style === 'kuipke' ? ADS_GENT : ADS;
  adPlaces.forEach(([u0, u1, lat0, lat1], i) => {
    const style = adList[i % adList.length];
    const geo = surfaceStrip(track, track.wrap(u0), track.wrap(u0) + (u1 - u0), lat0, lat1, 0.003, 24, 6,
      (u, lat) => [1 - (u - track.wrap(u0)) / (u1 - u0), (lat - lat0) / (lat1 - lat0)]);
    const mat = new THREE.MeshPhysicalMaterial({ map: adTexture(style, aniso), roughness: 0.5, clearcoat: 0.6, clearcoatRoughness: 0.15,
      polygonOffset: true, polygonOffsetFactor: -1 });
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    group.add(m);
  });

  // ---------------------------------------------------------------- fence with banner and glass
  const fencePts: THREE.Vector3[] = [];
  const outward: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    track.frame(i / n * L, TRACK_WIDTH + 0.1, f);
    fencePts.push(new THREE.Vector3(f.x, f.y, f.z));
    outward.push(new THREE.Vector3(-f.ix, 0, -f.iz));
  }
  const band = (h0: number, h1: number, mat: THREE.Material, uScale: number, out = 0) => {
    const p: number[] = [], uv: number[] = [], id: number[] = [];
    let dist = 0;
    for (let i = 0; i <= n; i++) {
      if (i) dist += fencePts[i].distanceTo(fencePts[i - 1]);
      const a = fencePts[i].clone().addScaledVector(outward[i], out);
      p.push(a.x, a.y + h0, a.z, a.x, a.y + h1, a.z);
      uv.push(-dist / uScale, 0, -dist / uScale, 1);
    }
    for (let i = 0; i < n; i++) { const a = i * 2; id.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(id);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    group.add(m);
    return m;
  };
  const galv = new THREE.MeshStandardMaterial({ color: 0xb8bec6, metalness: 0.8, roughness: 0.35 });
  if (style === 'hall') {
    band(0, 0.55, new THREE.MeshStandardMaterial({ map: bannerTexture(aniso), roughness: 0.6, side: THREE.DoubleSide }), 24);
    band(0.55, 1.25, new THREE.MeshPhysicalMaterial({ color: 0xcfe6f2, roughness: 0.05, transmission: 0, transparent: true, opacity: 0.18,
      side: THREE.DoubleSide, depthWrite: false }), 4);
    band(1.22, 1.28, new THREE.MeshStandardMaterial({ color: 0xb8bec6, metalness: 0.8, roughness: 0.3, side: THREE.DoubleSide }), 4);
  } else if (style === 'kuipke') {
    // Gent: a solid red barrier with logos, a short glass screen and a rail.
    band(0, 0.95, new THREE.MeshStandardMaterial({ map: fenceTexture('kuipke', aniso), roughness: 0.6, side: THREE.DoubleSide }), 48);
    band(0.95, 1.3, new THREE.MeshPhysicalMaterial({ color: 0xcfe6f2, roughness: 0.05, transparent: true, opacity: 0.15, side: THREE.DoubleSide, depthWrite: false }), 4);
    band(1.27, 1.33, new THREE.MeshStandardMaterial({ color: 0xb8bec6, metalness: 0.8, roughness: 0.3, side: THREE.DoubleSide }), 4);
  } else {
    // Herne Hill: sponsor boards tied to a galvanised tube rail.
    band(0.05, 0.85, new THREE.MeshStandardMaterial({ map: fenceTexture('outdoor', aniso), roughness: 0.7, side: THREE.DoubleSide }), 40, 0.08);
    for (const h of [0.95, 1.12]) {
      const pts = fencePts.filter((_, i) => i % 2 === 0).map((p, i) => p.clone().addScaledVector(outward[i * 2], 0.12).setY(p.y + h));
      const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), pts.length, 0.025, 6, true);
      group.add(new THREE.Mesh(tube, galv));
    }
  }
  // Posts every 3 m.
  const postGeo = new THREE.BoxGeometry(0.05, 1.28, 0.05);
  postGeo.translate(0, 0.64, 0);
  const posts = new THREE.InstancedMesh(postGeo, new THREE.MeshStandardMaterial({ color: 0x9aa2ab, metalness: 0.7, roughness: 0.35 }), Math.ceil(L / 3));
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < posts.count; i++) {
    const k = Math.floor(i * 3 / L * n);
    const p = fencePts[k];
    const off = outdoor ? 0.12 : 0;
    m4.makeTranslation(p.x + outward[k].x * off, p.y, p.z + outward[k].z * off);
    posts.setMatrixAt(i, m4);
  }
  group.add(posts);

  // ---------------------------------------------------------------- infield and safety zone
  const infieldY = track.infieldHeight;
  const floorMat = outdoor
    ? new THREE.MeshStandardMaterial({ map: grassTexture(), roughness: 0.95 })
    : new THREE.MeshStandardMaterial({ map: floorTexture(), color: style === 'kuipke' ? 0xc8402c : 0x6f7d88, roughness: 0.85 });
  const floorSize = outdoor ? 700 : 200;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(floorSize, outdoor ? 700 : 140), floorMat);
  floorMat.map!.repeat.set(outdoor ? 120 : 40, outdoor ? 120 : 28);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = infieldY;
  floor.receiveShadow = true;
  group.add(floor);
  // Apron inside the blue band: a light grey safety zone.
  const apron = surfaceStrip(track, 0, L, -BAND_WIDTH - 2.2, -BAND_WIDTH, 0, Math.round(L), 2, () => [0, 0]);
  {
    const p = apron.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, Math.max(infieldY + 0.01, Math.min(p.getY(i), infieldY + 0.01)));
    apron.computeVertexNormals();
  }
  const apronMesh = new THREE.Mesh(apron, new THREE.MeshStandardMaterial({ color: outdoor ? 0x55595e : style === 'kuipke' ? 0x2a3f7a : 0x5f7584, roughness: outdoor ? 0.95 : 0.75 }));
  apronMesh.receiveShadow = true;
  group.add(apronMesh);

  const rand = rng(11);

  // ---------------------------------------------------------------- stands and crowd
  // Gent's stands are steep and start right behind the barrier; the open-air track has none (see outdoors.ts).
  const kp = style === 'kuipke';
  if (!outdoor) {
  const seatColours = [0xff6b2b, 0x1e74c8, 0xd0262d, 0xf2c230, 0x8a939c, 0x2f9e6e, 0xffffff];
  const seatGeo = mergeGeometries([
    new THREE.BoxGeometry(0.46, 0.06, 0.42).translate(0, 0.42, 0),
    new THREE.BoxGeometry(0.46, 0.42, 0.06).translate(0, 0.66, 0.2),
  ])!;
  const seatPositions: { p: THREE.Vector3; facing: number; row: number }[] = [];
  const rows = kp ? 14 : 16;
  const off0 = kp ? 2.4 : 4.0, dOff = kp ? 0.78 : 0.85, y0 = kp ? 6.3 : 5.6, dY = kp ? 0.6 : 0.45;
  const base = new THREE.Vector3();
  for (let row = 0; row < rows; row++) {
    const off = off0 + row * dOff;
    const y = y0 + row * dY;
    let dist = 0;
    let prev: THREE.Vector3 | null = null;
    for (let i = 0; i <= n * 2; i++) {
      track.frame(i / (n * 2) * L, TRACK_WIDTH, f);
      base.set(f.x - f.ix * off, y, f.z - f.iz * off);
      if (prev) dist += base.distanceTo(prev);
      prev = base.clone();
      if (dist < 0.55) continue;
      dist = 0;
      // Aisles every 22 m or so.
      const along = i / (n * 2) * L;
      if (along % 22 < 1.4) continue;
      seatPositions.push({ p: base.clone(), facing: Math.atan2(f.ix, f.iz), row });
    }
  }
  const seats = new THREE.InstancedMesh(seatGeo, new THREE.MeshStandardMaterial({ roughness: 0.6 }), seatPositions.length);
  const q = new THREE.Quaternion(), s1 = new THREE.Vector3(1, 1, 1), col = new THREE.Color();
  seatPositions.forEach((sp, i) => {
    q.setFromAxisAngle(UP, sp.facing + Math.PI);
    m4.compose(sp.p, q, s1);
    seats.setMatrixAt(i, m4);
    // Mosaic of colours, in patches like real stadium seating.
    const patch = Math.floor((sp.p.x + 200) / 9) * 7 + Math.floor(sp.row / 4) * 3 + Math.floor((sp.p.z + 200) / 13);
    col.setHex(seatColours[Math.abs(patch) % seatColours.length]);
    seats.setColorAt(i, col);
  });
  group.add(seats);
  // Stepped concrete under the seats.
  for (let row = 0; row < rows; row++) {
    const off = off0 + row * dOff;
    const p: number[] = [], id: number[] = [];
    for (let i = 0; i <= n; i++) {
      track.frame(i / n * L, TRACK_WIDTH, f);
      const x0 = f.x - f.ix * (off - 0.45), z0 = f.z - f.iz * (off - 0.45);
      const x1 = f.x - f.ix * (off + 0.42), z1 = f.z - f.iz * (off + 0.42);
      const y = y0 + row * dY;
      p.push(x0, y - 0.45, z0, x0, y, z0, x1, y, z1);
    }
    for (let i = 0; i < n; i++) {
      const a = i * 3, b = a + 3;
      id.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.setIndex(id);
    geo.computeVertexNormals();
    group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x5d646c, roughness: 0.95, side: THREE.DoubleSide })));
  }
  // Walkway between the fence and the first row.
  band(-0.02, 0.0, new THREE.MeshStandardMaterial({ color: 0x4a5058 }), 4);
  {
    const p: number[] = [], id: number[] = [];
    for (let i = 0; i <= n; i++) {
      track.frame(i / n * L, TRACK_WIDTH + 0.1, f);
      p.push(f.x, f.y, f.z, f.x - f.ix * (off0 - 0.45), y0 - 0.45, f.z - f.iz * (off0 - 0.45));
    }
    for (let i = 0; i < n; i++) { const a = i * 2; id.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.setIndex(id);
    geo.computeVertexNormals();
    group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.9, side: THREE.DoubleSide })));
  }
  // Spectators: a simple body and head on about half the seats.
  // Gent is sold out every night.
  const people = seatPositions.filter(() => rand() < (kp ? 0.88 : 0.5));
  const bodyGeo = new THREE.CapsuleGeometry(0.2, 0.42, 3, 6).translate(0, 0.78, 0.05);
  const headGeo = new THREE.SphereGeometry(0.11, 8, 6).translate(0, 1.2, 0.02);
  const bodies = new THREE.InstancedMesh(bodyGeo, new THREE.MeshStandardMaterial({ roughness: 0.8 }), people.length);
  const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ roughness: 0.7 }), people.length);
  const shirts = [0xffffff, 0x1b1f2a, 0xe8452c, 0x2a6fdb, 0xf2c230, 0x1f9e6e, 0xff7a00, 0x9aa0a6, 0x6b3fc4];
  const skins = [0xf1c6a7, 0xe0ac8a, 0xc68863, 0x8d5a3b, 0x5c3a24];
  people.forEach((sp, i) => {
    q.setFromAxisAngle(UP, sp.facing + Math.PI + (rand() - 0.5) * 0.3);
    m4.compose(sp.p, q, s1);
    bodies.setMatrixAt(i, m4);
    heads.setMatrixAt(i, m4);
    bodies.setColorAt(i, col.setHex(shirts[Math.floor(rand() * shirts.length)]));
    heads.setColorAt(i, col.setHex(skins[Math.floor(rand() * skins.length)]));
  });
  group.add(bodies, heads);
  }

  const steel = new THREE.MeshStandardMaterial({ color: 0x2b3038, metalness: 0.6, roughness: 0.45 });
  // ---------------------------------------------------------------- the hall
  if (!outdoor) {
  // Gent's hall is small and low, fitted tight round the stands.
  const hallW = kp ? 112 : 150, hallD = kp ? 78 : 100, wallH = kp ? 17 : 22, roofY = kp ? 19 : 24;
  const wallMat = new THREE.MeshStandardMaterial({ map: wallTexture(), roughness: 0.85 });
  (wallMat.map as THREE.Texture).repeat.set(20, 3);
  const walls: [number, number, number, number][] = [[0, -hallD / 2, hallW, 0], [0, hallD / 2, hallW, Math.PI], [-hallW / 2, 0, hallD, Math.PI / 2], [hallW / 2, 0, hallD, -Math.PI / 2]];
  for (const [x, z, w, rot] of walls) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(w, wallH + 6), wallMat);
    wall.position.set(x, infieldY + (wallH + 6) / 2 - 3, z);
    wall.rotation.y = rot;
    group.add(wall);
    // Daylight panels high on the walls.
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.92, 3.2), new THREE.MeshBasicMaterial({ color: 0x7f97a8 }));
    glow.position.set(x, infieldY + wallH - 4, z);
    glow.rotation.y = rot;
    glow.translateZ(0.05);
    group.add(glow);
  }
  const roofTex = roofTexture();
  roofTex.repeat.set(30, 1);
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(hallW, hallD), new THREE.MeshStandardMaterial({ map: roofTex, roughness: 0.7, metalness: 0.3, side: THREE.DoubleSide }));
  roof.rotation.x = Math.PI / 2;
  roof.position.y = roofY;
  group.add(roof);

  // Trusses across the short span, every 9 m, with blue main girders along the hall.
  const blue = new THREE.MeshStandardMaterial({ color: 0x1f4f9a, metalness: 0.4, roughness: 0.5 });
  const chords: THREE.BufferGeometry[] = [];
  const diag: THREE.BufferGeometry[] = [];
  const member = (a: THREE.Vector3, b: THREE.Vector3, r: number, out: THREE.BufferGeometry[]) => {
    const len = a.distanceTo(b);
    const g = new THREE.BoxGeometry(r, len, r);
    const dir = b.clone().sub(a).normalize();
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    out.push(g);
  };
  for (let x = -hallW / 2 + 6; x < hallW / 2; x += 9) {
    const top = roofY - 0.3, bot = roofY - 2.6;
    member(new THREE.Vector3(x, top, -hallD / 2), new THREE.Vector3(x, top, hallD / 2), 0.25, chords);
    member(new THREE.Vector3(x, bot, -hallD / 2), new THREE.Vector3(x, bot, hallD / 2), 0.25, chords);
    for (let z = -hallD / 2, k = 0; z < hallD / 2 - 0.1; z += 3, k++) {
      member(new THREE.Vector3(x, k % 2 ? top : bot, z), new THREE.Vector3(x, k % 2 ? bot : top, z + 3), 0.09, diag);
    }
  }
  group.add(new THREE.Mesh(mergeGeometries(chords)!, steel), new THREE.Mesh(mergeGeometries(diag)!, steel));
  const girders: THREE.BufferGeometry[] = [];
  for (const z of [-0.3, -0.1, 0.1, 0.3].map(k => k * hallD)) member(new THREE.Vector3(-hallW / 2, roofY - 2.8, z), new THREE.Vector3(hallW / 2, roofY - 2.8, z), 0.6, girders);
  group.add(new THREE.Mesh(mergeGeometries(girders)!, blue));

  // LED panels hanging under the trusses: bright, so they glow and reflect in the boards.
  const panelGeo = new THREE.BoxGeometry(1.4, 0.12, 0.6);
  const panelCount: THREE.Vector3[] = [];
  for (let x = -hallW / 2 + 6; x < hallW / 2; x += 9) for (let z = -hallD / 2 + 8; z < hallD / 2 - 4; z += 7) panelCount.push(new THREE.Vector3(x, roofY - 3.1, z));
  const panels = new THREE.InstancedMesh(panelGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff6e8, emissiveIntensity: 6 }), panelCount.length);
  panelCount.forEach((p, i) => { m4.makeTranslation(p.x, p.y, p.z); panels.setMatrixAt(i, m4); });
  group.add(panels);
  } else {
    buildOutdoors(track, group, aniso);
  }

  // ---------------------------------------------------------------- lap board and bell near the finish line
  const lapBoard = new TextBoard();
  track.frame(-4, -BAND_WIDTH - 1.6, f);
  const stand = new THREE.Group();
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.2), steel);
  post.position.y = 1.1;
  const board = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.05), new THREE.MeshBasicMaterial({ map: lapBoard.texture }));
  board.position.y = 2.7;
  const back = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.15, 0.08), new THREE.MeshStandardMaterial({ color: 0x111111 }));
  back.position.set(0, 2.7, -0.05);
  const bell = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xc9a23a, metalness: 0.9, roughness: 0.25 }));
  bell.position.set(0.9, 2.2, 0);
  stand.add(post, back, board, bell);
  stand.position.set(f.x, infieldY, f.z);
  // Face the riders coming towards the line.
  stand.lookAt(f.x - f.tx * 10, infieldY, f.z - f.tz * 10);
  group.add(stand);

  return { group, lapBoard, dynamic: [], outdoor };
}
