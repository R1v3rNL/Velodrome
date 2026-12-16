// A derny: a small, upright motorbike with a pacing roller at the back, ridden by a big pilot sitting up
// in a black jacket. Same axes as a rider: x forward (from the derny's reference point), y up, z to the
// right. The roller is at x = -1.05, just in front of the paced rider's front wheel.

import * as THREE from 'three';

const v = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);

function tube(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material, seg = 8): THREE.Mesh {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  const m = new THREE.Mesh(g, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  m.castShadow = true;
  return m;
}

function limb(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material): THREE.Mesh {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.01, len), 4, 10), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  m.castShadow = true;
  return m;
}

export interface DernyModel { root: THREE.Group; wheels: THREE.Object3D[] }

/** A derny, in the paced rider's team colour (on the number board and the pilot's armband). */
export function buildDerny(teamColor: string, number: number): DernyModel {
  const root = new THREE.Group();
  const black = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.45, metalness: 0.2 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xc9ced4, roughness: 0.22, metalness: 0.9 });
  const frame = new THREE.MeshStandardMaterial({ color: 0xb01e23, roughness: 0.35, metalness: 0.35 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.8 });
  const leather = new THREE.MeshStandardMaterial({ color: 0x101114, roughness: 0.55, metalness: 0.05 });
  const trousers = new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.8 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xd9a688, roughness: 0.7 });
  const team = new THREE.MeshStandardMaterial({ color: new THREE.Color(teamColor), roughness: 0.5 });
  const engine = new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.4, metalness: 0.6 });

  // Wheels: small and solid-looking, as on a derny.
  const wheels: THREE.Object3D[] = [];
  for (const x of [-0.55, 0.62]) {
    const w = new THREE.Group();
    const t = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.035, 10, 32), tyre);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.03, 24), chrome);
    disc.rotation.x = Math.PI / 2;
    t.castShadow = true;
    w.add(t, disc);
    // A bar across the disc so the turning shows.
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.03, 0.04), black);
    w.add(spoke);
    w.position.set(x, 0.345, 0);
    root.add(w);
    wheels.push(w);
  }
  // Frame: down tube, top tube, forks, seat stays.
  root.add(
    tube(v(0.5, 0.95), v(-0.05, 0.42), 0.028, frame),
    tube(v(0.5, 0.95), v(-0.2, 0.86), 0.025, frame),
    tube(v(-0.2, 0.86), v(-0.55, 0.345, 0.06), 0.018, frame),
    tube(v(-0.2, 0.86), v(-0.55, 0.345, -0.06), 0.018, frame),
    tube(v(-0.05, 0.42), v(-0.55, 0.345, 0.06), 0.02, frame),
    tube(v(-0.05, 0.42), v(-0.55, 0.345, -0.06), 0.02, frame),
    tube(v(0.5, 0.95, 0.04), v(0.62, 0.345, 0.05), 0.018, chrome),
    tube(v(0.5, 0.95, -0.04), v(0.62, 0.345, -0.05), 0.018, chrome),
  );
  // Engine and tank.
  const motor = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.2), engine);
  motor.position.set(0.0, 0.48, 0); motor.castShadow = true;
  const tank = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.3, 4, 10), frame);
  tank.rotation.z = Math.PI / 2 + 0.15; tank.position.set(0.22, 0.95, 0); tank.castShadow = true;
  const exhaust = tube(v(-0.05, 0.4, 0.13), v(-0.6, 0.48, 0.14), 0.03, chrome);
  root.add(motor, tank, exhaust);
  // Saddle, and the high, wide bars.
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.07, 0.24), black);
  saddle.position.set(-0.22, 0.9, 0);
  root.add(saddle,
    tube(v(0.5, 0.95), v(0.52, 1.12), 0.02, chrome),
    tube(v(0.5, 1.12, -0.34), v(0.5, 1.12, 0.34), 0.016, chrome));
  // The roller at the back, on two struts: what the rider's front wheel sits behind.
  root.add(
    tube(v(-1.05, 0.33, -0.2), v(-1.05, 0.33, 0.2), 0.04, chrome, 14),
    tube(v(-0.55, 0.36, 0.1), v(-1.05, 0.33, 0.17), 0.016, chrome),
    tube(v(-0.55, 0.36, -0.1), v(-1.05, 0.33, -0.17), 0.016, chrome));
  // Number board in the team's colour, over the back wheel.
  const board = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.22, 0.3), team);
  board.position.set(-0.72, 0.66, 0);
  const c = document.createElement('canvas'); c.width = 128; c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 96);
  g.fillStyle = '#111'; g.font = 'bold 72px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(number), 64, 52);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  for (const side of [1, -1]) {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.15), new THREE.MeshBasicMaterial({ map: tex }));
    plate.position.set(-0.72, 0.66, 0.152 * side);
    if (side < 0) plate.rotation.y = Math.PI;
    root.add(plate);
  }
  root.add(board);

  // The pilot: big, sitting up straight (a broad back for the slipstream), feet on the pegs.
  const hip = v(-0.2, 1.0), neck = v(-0.16, 1.6);
  root.add(limb(hip, neck, 0.23, leather));                     // torso
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), skin);
  head.position.set(-0.13, 1.8, 0); head.castShadow = true;
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), black);
  helmet.position.set(-0.14, 1.82, 0); helmet.castShadow = true;
  root.add(head, helmet);
  for (const s of [1, -1]) {
    const sh = v(-0.14, 1.52, 0.24 * s), el = v(0.15, 1.28, 0.3 * s), hand = v(0.5, 1.13, 0.3 * s);
    root.add(limb(sh, el, 0.065, leather), limb(el, hand, 0.055, leather));
    const knee = v(0.2, 0.98, 0.17 * s), foot = v(0.12, 0.55, 0.19 * s);
    root.add(limb(v(-0.15, 0.98, 0.12 * s), knee, 0.09, trousers), limb(knee, foot, 0.065, trousers));
    // Team armband.
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.07, 12), team);
    band.position.copy(sh).lerp(el, 0.45);
    band.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), el.clone().sub(sh).normalize());
    root.add(band);
  }
  root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.receiveShadow = true; });
  return { root, wheels };
}
