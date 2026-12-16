// Rider viewer, for checking the rider model's shape and proportions: one rider, several poses,
// each from several angles, on a neutral grey background. Built by tools/viewer.mjs into build/viewer.html.
import * as THREE from 'three';
import { RiderModel } from '../src/game/riderModel';
import { TEAMS, PLAYER_KIT } from '../src/game/roster';

const params = new URLSearchParams(location.search);
const W = 1600, H = 1000;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W, H);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
document.body.style.margin = '0';
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8d959e);
scene.add(new THREE.HemisphereLight(0xffffff, 0x555555, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 1.8);
key.position.set(2, 4, 3);
scene.add(key);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshStandardMaterial({ color: 0xb9a27a, roughness: 0.6 }));
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

const kit = params.get('team') === 'player' ? PLAYER_KIT : TEAMS[Number(params.get('team') ?? 0)];
const tb = performance.now();
const rider = new RiderModel({ kit, heightCm: Number(params.get('h') ?? 180), weightKg: Number(params.get('w') ?? 75), seed: Number(params.get('seed') ?? 3), number: 12 });
scene.add(rider.root);
const buildMs = performance.now() - tb;
let tris = 0; rider.root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && m.geometry.index) tris += m.geometry.index.count / 3; });

// Poses: [label, crank, sprinting, cadence, draft, speed]
const poses: [string, number, boolean, number, number, number, number?][] = [
  ['seated, sheltered', Number(params.get('crank') ?? 1.2), false, 110, 0.4, 13],
  ['aero tuck, in the wind', 2.6, false, 110, 0, 13],
  ['standing sprint', Number(params.get('scrank') ?? 0.4), true, 70, 0.3, 10, 1400],
  ['resting (madison)', 1.2, false, 75, 0.2, 7, 60],
  ['seated sprint', Number(params.get('scrank') ?? 0.4), true, 125, 0.3, 16],
];
// Views: camera position relative to the rider (x forward, z right), looking at the rider's middle.
const views: [string, THREE.Vector3][] = [
  ['side', new THREE.Vector3(0.2, 0.75, 2.6)],
  ['front quarter', new THREE.Vector3(2.0, 1.1, 1.5)],
  ['back quarter', new THREE.Vector3(-1.9, 1.3, 1.6)],
  ['top', new THREE.Vector3(0.15, 2.9, 0.4)],
  ['front', new THREE.Vector3(3.2, 1.05, 0.0)],
  ['left', new THREE.Vector3(0.2, 0.75, -2.6)],
  ['face', new THREE.Vector3(3.0, 1.1, 0.9)],
];
const only = params.get('pose');
const list = only ? [poses[Number(only)]] : poses;
// ?views=0,1 picks views; ?dist=0.6 brings the camera closer.
const pick = params.get('views');
const shown = pick ? pick.split(',').map(Number).map(i => views[i]) : views;
views.splice(0, views.length, ...shown);
const dist = Number(params.get('dist') ?? 1);
const lookY = Number(params.get('look') ?? 0.8);
const lookX = Number(params.get('lookx') ?? 0.12);
for (const [, p] of views) p.sub(new THREE.Vector3(0.12, 0.8, 0)).multiplyScalar(dist).add(new THREE.Vector3(lookX, lookY, 0));
const cols = views.length, rows = list.length;
const cw = W / cols, ch = H / rows;
const cam = new THREE.PerspectiveCamera(30, cw / ch, 0.05, 50);
renderer.setScissorTest(true);
renderer.autoClear = false;
renderer.clear();
// Joint angles, for comparing with photos: the included angle at the knee and elbow (180 = straight).
const angle = (a: THREE.Vector3, j: THREE.Vector3, c: THREE.Vector3) => a.clone().sub(j).angleTo(c.clone().sub(j)) * 180 / Math.PI;
const report: Record<string, unknown> = { buildMs: Math.round(buildMs), tris };
list.forEach(([label, crank, sprinting, cadence, draft, speed, power = 0], r) => {
  // Let the pose blends settle.
  for (let i = 0; i < 200; i++) rider.pose(crank, 0, sprinting, cadence, draft, speed, 1 / 30, true, power, 300, label.startsWith('resting'));
  const j = (rider as unknown as { j: import('../src/game/riderBody').Joints }).j;
  const knees: number[] = [];
  for (let c = 0; c < 24; c++) { rider.pose(c / 24 * Math.PI * 2, 0, sprinting, cadence, draft, speed, 1 / 30, true, power, 300, label.startsWith('resting')); knees.push(angle(j.hips[0], j.knees[0], j.ankles[0])); }
  for (let i = 0; i < 60; i++) rider.pose(crank, 0, sprinting, cadence, draft, speed, 1 / 30, true, power, 300, label.startsWith('resting'));
  report[label] = {
    kneeMin: Math.min(...knees).toFixed(0), kneeMax: Math.max(...knees).toFixed(0),
    elbow: angle(j.shoulders[0], j.elbows[0], j.hands[0]).toFixed(0),
    elbowOut: (j.elbows[0].z - j.shoulders[0].z).toFixed(3),
    shoulderToHand: j.shoulders[0].distanceTo(j.hands[0]).toFixed(3),
    back: (Math.atan2(j.shoulder.y - j.hip.y, j.shoulder.x - j.hip.x) * 180 / Math.PI).toFixed(0),
    // Head pitch above level (degrees, + is looking up) and neck angle above horizontal (shoulder to head).
    headPitch: ((rider as unknown as { head: THREE.Object3D }).head.rotation.z * 180 / Math.PI).toFixed(0),
    neck: (Math.atan2(j.neckTop.y - j.shoulder.y, j.neckTop.x - j.shoulder.x) * 180 / Math.PI).toFixed(0),
  };
  views.forEach(([, pos], c) => {
    cam.position.copy(pos);
    cam.lookAt(Number(params.get('lookx') ?? 0.12), Number(params.get('look') ?? 0.8), 0);
    const x = c * cw, y = H - (r + 1) * ch;
    renderer.setViewport(x, y, cw, ch);
    renderer.setScissor(x, y, cw, ch);
    renderer.clear();
    renderer.render(scene, cam);
  });
});
(window as unknown as { done: boolean; report: unknown }).report = report;
(window as unknown as { done: boolean }).done = true;
