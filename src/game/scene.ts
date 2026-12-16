// Renderer, lights, cameras and the per-frame placement of riders on the track.

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Track, Frame } from './track';
import { Race, Rider, ChangeGuide } from './race';
import { buildVenue, Venue } from './venue';
import { buildStreetVenue } from './street';
import { RiderModel } from './riderModel';
import { buildDerny, DernyModel } from './dernyModel';
import { buildInfield, Infield } from './infield';

/** First-person camera: how far back and up from the eyes, the downward tilt (degrees) and the lens. */
/**
 * First person. The world is seen through an ordinary lens (fov, degrees up and down) looking up the
 * track, tilted down by pitch; your own arms and bars, which are almost straight below your eyes, are
 * drawn over it by a second camera tilted a further `cockpit` degrees down (more in a sprint), as
 * first-person games draw your hands. roll: how much of the bike's lean the head takes.
 */
/** A rider the leaders overlay points out. */
export interface LeaderMark { rider: number; text: string; color: string }

const FP = { back: 0.08, up: -0.02, pitch: 13, fov: 78, cockpit: 33, sprintPitch: 6, ahead: 10, roll: 0.9 };
/**
 * How a bike leans on the boards: square to the banking, plus part of the difference from the lean
 * that balances the bend (a little more when fast and diving, a little less when slow or climbing).
 * Riders on a banked track look square to the surface, never upright or leaning out.
 */
const LEAN_FREE = 0.3;
const boardLean = (balance: number, bank: number) => bank + LEAN_FREE * (balance - bank);
(globalThis as unknown as { veloFP: typeof FP }).veloFP = FP;

export type CameraMode = 'chase' | 'tv' | 'head' | 'first' | 'orbit';
const CAMERA_MODES: CameraMode[] = ['chase', 'tv', 'head', 'first'];
const G = 9.81;
const FOOT_SEGS = 10;

export interface Quality { pixelRatio: number; bloom: boolean; shadows: boolean }

export class VeloScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly track: Track;
  readonly venue: Venue;
  readonly infield: Infield;
  cameraMode: CameraMode = 'chase';
  /** First person: the camera's downward tilt, eased as you sprint and sit up. */
  private fpCockpit = FP.cockpit;
  private fpPitch = FP.pitch;
  lookBack = false;
  /** Rider the camera follows. */
  focus: Rider | null = null;
  /** Madison change guidance (the outline where to ride for the sling): off when riding on a trainer. */
  guides = true;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private key: THREE.DirectionalLight;
  private models = new Map<number, RiderModel>();
  private shadows = new Map<number, THREE.Mesh>();
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camUp = new THREE.Vector3(0, 1, 0);
  private quality: Quality;
  private frame: Frame = {} as Frame;
  private frame2: Frame = {} as Frame;
  private lastS = new Map<number, number>();
  private leans = new Map<number, number>();
  private latVs = new Map<number, number>();
  orbitAngle = 0;
  /** Rear-view mirror across the top of the screen, in CSS pixels from the top left. Null hides it. */
  mirrorRect: { x: number; y: number; w: number; h: number } | null = null;
  private mirrorCam = new THREE.PerspectiveCamera(17, 4.2, 0.3, 300);
  /** First person: draws your own rider (arms, bars) over the view of the world. */
  private cockpitCam = new THREE.PerspectiveCamera(78, 1.6, 0.03, 10);
  private cockpitOf = -1;
  private mirrorTarget: THREE.WebGLRenderTarget;
  private mirrorScene = new THREE.Scene();
  private mirrorOrtho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  // Madison change guide: a ghost rider and a footprint on the boards where you should ride for the sling.
  private ghost: RiderModel | null = null;
  /** A red arrow over your madison partner's head, so you can always spot him (through the bunch too). */
  private mateMarker = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d')!;
    g.beginPath(); g.moveTo(14, 22); g.lineTo(114, 22); g.lineTo(64, 112); g.closePath();
    g.fillStyle = '#e3141f'; g.fill();
    g.lineWidth = 8; g.strokeStyle = '#ffffff'; g.stroke();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, depthWrite: false, transparent: true }));
    sp.scale.set(0.42, 0.42, 1);
    sp.renderOrder = 999;
    sp.visible = false;
    return sp;
  })();
  /** The leaders overlay (L): a labelled arrow over the front rider, the points leader, the most laps gained. */
  private leaderMarks: { rider: number; sprite: THREE.Sprite; key: string }[] = [];
  private leaderTex = new Map<string, { tex: THREE.CanvasTexture; aspect: number }>();
  private leaderWant: LeaderMark[] = [];
  private ghostMat = new THREE.MeshBasicMaterial({ color: 0xffc23a, transparent: true, opacity: 0.32, depthWrite: false });
  private footprint: THREE.Mesh;
  private footMat = new THREE.MeshBasicMaterial({ color: 0xffc23a, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6 });

  constructor(canvas: HTMLCanvasElement, track: Track, quality: Quality) {
    this.track = track;
    this.quality = quality;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(quality.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.venue = track.isStreet ? buildStreetVenue(track, this.renderer) : buildVenue(track, this.renderer);
    this.scene.add(this.venue.group);
    const outdoor = this.venue.outdoor, night = !!this.venue.night;
    if (night) this.renderer.toneMappingExposure = 1.35;
    this.scene.background = new THREE.Color(night ? 0x070b14 : outdoor ? 0xbcd3e6 : 0x1a1e24);
    this.scene.fog = night ? new THREE.Fog(0x0b1222, 160, 1400) : outdoor ? new THREE.Fog(0xc4d6e4, 220, 950) : new THREE.Fog(0x2a2f36, 90, 220);
    this.camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.05, night ? 6000 : outdoor ? 1200 : 400);
    this.mirrorCam.far = night ? 1500 : outdoor ? 1200 : 300;

    // Light: a bright, even hall light from above, with one key light for crisp rider shadows.
    // Outdoors: open sky and a summer sun. At night on the street: floodlights over the course, a dark
    // blue sky and the glow of the city.
    const hemi = night ? new THREE.HemisphereLight(0x8090b8, 0x1a1a1e, 0.9)
      : outdoor ? new THREE.HemisphereLight(0xd6e8ff, 0x4f6a3a, 1.5) : new THREE.HemisphereLight(0xdfe9f5, 0x6b4a2f, 1.7);
    this.scene.add(hemi);
    this.key = new THREE.DirectionalLight(night ? 0xffe9cc : outdoor ? 0xfff0dc : 0xfff4e6, night ? 2.2 : outdoor ? 2.6 : 1.5);
    this.key.position.set(8, 30, 6);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    const sc = this.key.shadow.camera;
    sc.left = -18; sc.right = 18; sc.top = 18; sc.bottom = -18; sc.near = 1; sc.far = 70;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.02;
    this.scene.add(this.key, this.key.target);
    const fill = new THREE.DirectionalLight(0xcfe0ff, night ? 0.35 : 0.6);
    fill.position.set(-20, 25, -15);
    this.scene.add(fill);

    // Reflections: capture the empty hall once, so the varnished boards mirror the lights and stands.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    // Capture the lights dimmer than they look, so their reflections stay crisp instead of washing out the boards.
    const glowing: THREE.MeshStandardMaterial[] = [];
    this.venue.group.traverse(o => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && 'emissiveIntensity' in m && m.emissiveIntensity > 1) glowing.push(m);
    });
    for (const m of glowing) m.emissiveIntensity /= 4;
    const envScene = this.scene.clone(false);
    envScene.add(this.venue.group.clone());
    envScene.add(night ? new THREE.HemisphereLight(0x8090b8, 0x1a1a1e, 0.8) : outdoor ? new THREE.HemisphereLight(0xd6e8ff, 0x4f6a3a, 1.3) : new THREE.HemisphereLight(0xdfe9f5, 0x6b4a2f, 1.4));
    const env = pmrem.fromScene(envScene as THREE.Scene, 0.02, 0.1, 200, { position: new THREE.Vector3(0, 6, 0) } as never);
    this.scene.environment = env.texture;
    this.scene.environmentIntensity = 0.9;
    pmrem.dispose();
    for (const m of glowing) m.emissiveIntensity *= 4;

    // Team pens, riders warming up, staff and commissaires (built after the reflection capture: they move).
    // (A street circuit has no velodrome infield: an empty stand-in.)
    this.infield = track.isStreet ? { group: new THREE.Group(), update: () => {} } as unknown as Infield : buildInfield(track);
    this.scene.add(this.infield.group);

    // A multisampled target, so the picture stays anti-aliased with the glow on (thin limbs and spokes
    // would otherwise shimmer and look see-through).
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.4, 0.97);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.bloom.enabled = quality.bloom;

    // The mirror draws into its own target, then onto a flipped quad, so it reads like a real mirror.
    this.mirrorTarget = new THREE.WebGLRenderTarget(512, 128, { type: THREE.HalfFloatType, samples: 4 });
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    const uv = quadGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
    this.mirrorScene.add(new THREE.Mesh(quadGeo, new THREE.MeshBasicMaterial({ map: this.mirrorTarget.texture, depthTest: false, depthWrite: false })));

    // Footprint: an outlined bike-length box on the boards, rebuilt each frame to follow the banking.
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(new Float32Array((FOOT_SEGS * 2 * 6 + 12 + 3) * 3), 3));
    this.footprint = new THREE.Mesh(fg, this.footMat);
    this.footprint.frustumCulled = false;
    this.footprint.visible = false;
    this.footprint.renderOrder = 5;
    this.scene.add(this.footprint);
  }

  /** Frees the GPU resources, before building a scene for another track. */
  dispose(): void {
    this.scene.traverse(o => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mats = (Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) as THREE.Material[];
      for (const mat of mats) {
        for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
        mat.dispose();
      }
    });
    this.scene.environment?.dispose();
    this.mirrorTarget.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.renderer.setPixelRatio(q.pixelRatio);
    this.composer.setPixelRatio(q.pixelRatio);
    this.bloom.enabled = q.bloom;
    this.renderer.shadowMap.enabled = q.shadows;
    this.scene.traverse(o => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) m.needsUpdate = true; });
  }

  resize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Sets where the mirror sits on screen (CSS pixels), or null to hide it. */
  setMirror(rect: { x: number; y: number; w: number; h: number } | null): void {
    this.mirrorRect = rect;
    if (!rect) return;
    const pr = this.renderer.getPixelRatio();
    this.mirrorTarget.setSize(Math.max(64, Math.round(rect.w * pr)), Math.max(16, Math.round(rect.h * pr)));
    this.mirrorCam.aspect = rect.w / rect.h;
    // About 60 degrees across, like a wide mirror on the bars.
    this.mirrorCam.fov = 2 * Math.atan(Math.tan(31 * Math.PI / 180) / this.mirrorCam.aspect) * 180 / Math.PI;
    this.mirrorCam.updateProjectionMatrix();
  }

  /** Builds rider models for a race, replacing any from the last one. */
  /** Derny race: the pacers. */
  private dernyModels: DernyModel[] = [];
  private dernyLeans: number[] = [];

  setRace(race: Race): void {
    for (const d of this.dernyModels) this.scene.remove(d.root);
    this.dernyModels = race.dernies.map((d, i) => {
      const m = buildDerny(d.rider.spec.kit.primary, i + 1);
      this.scene.add(m.root);
      return m;
    });
    this.dernyLeans = race.dernies.map(() => 0);
    for (const m of this.models.values()) this.scene.remove(m.root);
    for (const s of this.shadows.values()) this.scene.remove(s);
    this.models.clear(); this.shadows.clear(); this.lastS.clear(); this.leans.clear(); this.latVs.clear();
    const blob = new THREE.CircleGeometry(1, 20);
    blob.rotateX(-Math.PI / 2);
    const blobMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    race.riders.forEach((r, i) => {
      const m = new RiderModel({ kit: r.spec.kit, heightCm: r.spec.height, weightKg: r.spec.weight, seed: r.spec.id * 31 + i, number: r.spec.id + 1 });
      this.models.set(r.spec.id, m);
      this.scene.add(m.root);
      // Soft contact shadow under each bike, for riders outside the key light's shadow area.
      const s = new THREE.Mesh(blob, blobMat);
      s.scale.set(0.9, 1, 0.28);
      this.shadows.set(r.spec.id, s);
      this.scene.add(s);
    });
    this.focus = race.player ?? race.riders[0];
    // The ghost for the madison change: your own shape, see-through.
    if (this.ghost) { this.scene.remove(this.ghost.root); this.ghost = null; }
    const me = race.riders.find(r => r.spec.id === 0);
    if (race.madison && me) {
      this.ghost = new RiderModel({ kit: me.spec.kit, heightCm: me.spec.height, weightKg: me.spec.weight, seed: 7, number: 1 });
      this.ghost.root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = this.ghostMat; m.castShadow = false; m.receiveShadow = false; m.renderOrder = 6; } });
      this.ghost.root.visible = false;
      this.scene.add(this.ghost.root);
    }
    this.footprint.visible = false;
  }

  nextCamera(): void {
    this.cameraMode = CAMERA_MODES[(CAMERA_MODES.indexOf(this.cameraMode) + 1) % CAMERA_MODES.length];
  }

  private readonly basis = new THREE.Matrix4();
  private readonly fwd = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly side = new THREE.Vector3();

  /** Places every rider and the camera, then draws a frame. */
  render(race: Race, dt: number): void {
    const tr = this.track;
    const f = this.frame, f2 = this.frame2;
    const camPos = this.camera.position;
    // Riders are all placed first and posed after, so a madison pair can reach for each other's hands.
    const poses: (() => void)[] = [];
    for (const r of race.riders) {
      const m = this.models.get(r.spec.id)!;
      const sh = this.shadows.get(r.spec.id)!;
      m.root.visible = sh.visible = !r.out;
      if (r.out) continue;
      const u = tr.wrap(r.s);
      tr.frame(u, r.lat, f);
      // Heading follows a smoothed sideways speed, so the bike's direction never snaps.
      const lv0 = this.latVs.get(r.spec.id) ?? r.latV;
      const lv = dt > 0 ? lv0 + (r.latV - lv0) * Math.min(1, dt * 8) : lv0;
      this.latVs.set(r.spec.id, lv);
      tr.frame(u + 1.0, r.lat + lv * 1.0 / Math.max(3, r.v), f2);
      this.fwd.set(f2.x - f.x, f2.y - f.y, f2.z - f.z).normalize();
      // Lean into the bend: the angle that balances the sideways force, measured from vertical.
      // Faster through the bend means more lean; slow riders sit more upright. Moving up the track
      // (sideways acceleration outwards) takes a little lean off, diving down adds some.
      const kPath = f.k / tr.scale(u, r.lat);
      const target = boardLean(Math.atan2(r.v * r.v * kPath - r.latAcc, G), f.bank);
      const prev = this.leans.get(r.spec.id) ?? target;
      const lean = dt > 0 ? prev + (target - prev) * Math.min(1, dt * 5) : prev;
      this.leans.set(r.spec.id, lean);
      this.up.set(f.ix * Math.sin(lean), Math.cos(lean), f.iz * Math.sin(lean));
      this.side.crossVectors(this.fwd, this.up).normalize();
      this.up.crossVectors(this.side, this.fwd).normalize();
      this.basis.makeBasis(this.fwd, this.up, this.side);
      m.root.position.set(f.x, f.y, f.z);
      m.root.quaternion.setFromRotationMatrix(this.basis);
      const last = this.lastS.get(r.spec.id) ?? r.s;
      this.lastS.set(r.spec.id, r.s);
      const near = m.root.position.distanceToSquared(camPos) < 70 * 70;
      const moved = (r.s - last) * tr.scale(u, r.lat);
      poses.push(() => m.pose(r.crank, moved, r.sprinting, r.cadence, r.draft, r.v, dt, near, r.power, r.spec.ftp, r.role === 'resting' && r.restPhase !== 'drop' && r.handWith < 0));
      // Contact shadow lies on the surface.
      sh.position.set(f.x, f.y + 0.01, f.z);
      sh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(f.ix * Math.sin(f.bank), Math.cos(f.bank), f.iz * Math.sin(f.bank)));
      sh.rotateY(Math.atan2(-f.tz, f.tx));
    }
    this.placeDernies(race);
    this.handSling(race);
    // Your partner's marker, just above his helmet (after the poses, so it sits on his head).
    if (!this.mateMarker.parent) this.scene.add(this.mateMarker);
    const you = race.riders.find(x => x.spec.id === 0);   // you, or your rider when the computer rides it
    const mate = race.madison && you ? race.partner(you) : undefined;
    const mm = mate && !mate.out ? this.models.get(mate.spec.id) : undefined;
    this.mateMarker.visible = !!mm && mate !== this.focus;
    for (const p of poses) p();
    if (mm) mm.eyes(this.mateMarker.position).y += 0.55;
    this.placeLeaderMarks(mm && this.mateMarker.visible ? mate!.spec.id : -1);
    this.placeGuide(race, dt);
    // First person: hide your own head and helmet (the camera is at your eyes).
    for (const [id, m] of this.models) m.setFirstPerson(this.cameraMode === 'first' && this.focus?.spec.id === id);
    this.placeCamera(race, dt);
    // Readable from anywhere: never smaller than about 2.5 degrees across on screen.
    if (this.mateMarker.visible) this.mateMarker.scale.setScalar(Math.max(0.5, this.mateMarker.position.distanceTo(this.camera.position) * 0.045));
    for (const l of this.leaderMarks) {
      if (!l.sprite.visible) continue;
      const k = Math.max(0.5, l.sprite.position.distanceTo(this.camera.position) * 0.045);
      const a = this.leaderTex.get(l.key)!.aspect;
      l.sprite.scale.set(k * a, k, 1);
      l.sprite.center.set(0.5, 0);
    }
    this.infield.update(dt, this.camera.position);
    // Hide any rider the camera would sit inside (the one on your wheel, in the chase view).
    for (const r of race.riders) {
      const m = this.models.get(r.spec.id)!;
      // With a margin either way, so a rider right by the camera doesn't flick on and off.
      if (!r.out && r !== this.focus) {
        const d2 = m.root.position.distanceToSquared(this.camera.position);
        if (d2 < 1.5 * 1.5) m.root.visible = false;
        else if (d2 > 1.9 * 1.9) m.root.visible = true;
      }
    }
    // The shadow-casting light follows the camera's subject.
    const fr = this.focus;
    if (fr && !fr.out) {
      tr.frame(tr.wrap(fr.s), fr.lat, f);
      // From the infield side, so its glint on the varnish goes up into the stands, not into the cameras.
      if (this.venue.night) this.key.position.set(f.x + 6, f.y + 28, f.z + 4);   // floodlights: from high overhead
      else if (this.venue.outdoor) this.key.position.set(f.x + 18, f.y + 30, f.z + 10);
      else this.key.position.set(f.x + f.ix * 16, f.y + 30, f.z + f.iz * 16);
      this.key.target.position.set(f.x, f.y, f.z);
    }
    // First person: your own rider goes on a layer of its own, drawn after the world (below).
    const cockpit = this.cameraMode === 'first' && fr && !fr.out ? fr.spec.id : -1;
    if (cockpit !== this.cockpitOf) {
      const set = (id: number, layer: number) => this.models.get(id)?.root.traverse(o => o.layers.set(layer));
      if (this.cockpitOf >= 0) set(this.cockpitOf, 0);
      if (cockpit >= 0) { set(cockpit, 1); this.scene.traverse(o => { if ((o as THREE.Light).isLight) o.layers.enable(1); }); }
      this.cockpitOf = cockpit;
    }
    if (this.quality.bloom) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
    if (cockpit >= 0 && !this.lookBack) this.renderCockpit(this.models.get(cockpit)!);
    if (this.mirrorRect && this.cameraMode !== 'orbit' && fr && !fr.out) this.renderMirror(fr);
  }

  /** Dernies: placed and leaned like a bike, wheels turning. */
  private placeDernies(race: Race): void {
    const tr = this.track, f = this.frame, f2 = this.frame2;
    race.dernies.forEach((d, i) => {
      const m = this.dernyModels[i];
      if (!m) return;
      const u = tr.wrap(d.s);
      tr.frame(u, d.lat, f);
      tr.frame(u + 1.0, d.lat + d.latV / Math.max(3, d.v), f2);
      this.fwd.set(f2.x - f.x, f2.y - f.y, f2.z - f.z).normalize();
      const k = f.k / tr.scale(u, d.lat);
      const target = boardLean(Math.atan2(d.v * d.v * k, G), f.bank);
      const lean = this.dernyLeans[i] += (target - this.dernyLeans[i]) * 0.15;
      this.up.set(f.ix * Math.sin(lean), Math.cos(lean), f.iz * Math.sin(lean));
      this.side.crossVectors(this.fwd, this.up).normalize();
      this.up.crossVectors(this.side, this.fwd).normalize();
      this.basis.makeBasis(this.fwd, this.up, this.side);
      m.root.position.set(f.x, f.y, f.z);
      m.root.quaternion.setFromRotationMatrix(this.basis);
      for (const w of m.wheels) w.rotation.z = -d.s / 0.33;
    });
  }

  /** The leaders overlay: which riders to mark (empty to hide it). */
  setLeaders(marks: LeaderMark[]): void { this.leaderWant = marks; }

  private leaderTexture(text: string, color: string): { tex: THREE.CanvasTexture; aspect: number } {
    const key = text + color;
    let t = this.leaderTex.get(key);
    if (t) return t;
    const c = document.createElement('canvas');
    const g = c.getContext('2d')!;
    const font = '600 44px system-ui, -apple-system, "Segoe UI", sans-serif';
    g.font = font;
    const w = Math.ceil(g.measureText(text).width) + 48, h = 64, arrow = 46;
    c.width = Math.max(w, 120); c.height = h + arrow + 8;
    g.font = font;
    // Label box, then an arrow pointing down at the rider.
    g.fillStyle = 'rgba(10,16,22,0.82)';
    g.beginPath(); g.roundRect(4, 4, c.width - 8, h - 4, 14); g.fill();
    g.lineWidth = 5; g.strokeStyle = color; g.stroke();
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, c.width / 2, h / 2 + 2);
    const cx = c.width / 2;
    g.beginPath(); g.moveTo(cx - 30, h + 6); g.lineTo(cx + 30, h + 6); g.lineTo(cx, h + arrow); g.closePath();
    g.fillStyle = color; g.fill(); g.lineWidth = 4; g.strokeStyle = '#fff'; g.stroke();
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    t = { tex, aspect: c.width / c.height };
    this.leaderTex.set(key, t);
    return t;
  }

  private placeLeaderMarks(mateId: number): void {
    // One arrow per rider, its labels joined ("Front · +1 lap").
    const byRider = new Map<number, LeaderMark[]>();
    for (const m of this.leaderWant) byRider.set(m.rider, [...(byRider.get(m.rider) ?? []), m]);
    let i = 0;
    for (const [id, ms] of byRider) {
      const model = this.models.get(id);
      if (!model) continue;
      const text = ms.map(m => m.text).join(' · '), color = ms[0].color, key = text + color;
      let l = this.leaderMarks[i];
      if (!l) {
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, depthWrite: false, transparent: true }));
        sp.renderOrder = 998;
        this.scene.add(sp);
        l = { rider: -1, sprite: sp, key: '' };
        this.leaderMarks.push(l);
      }
      if (l.key !== key) { (l.sprite.material as THREE.SpriteMaterial).map = this.leaderTexture(text, color).tex; l.sprite.material.needsUpdate = true; l.key = key; }
      l.rider = id;
      // Not over your own head in first person; above the partner's red arrow if it's him.
      l.sprite.visible = !(this.cameraMode === 'first' && this.focus?.spec.id === id);
      model.eyes(l.sprite.position).y += id === mateId ? 0.95 : 0.5;
      i++;
    }
    for (; i < this.leaderMarks.length; i++) this.leaderMarks[i].sprite.visible = false;
  }

  /** First person: your arms and bars, over the world, from your eyes but looking further down. */
  private renderCockpit(m: RiderModel): void {
    const cam = this.cockpitCam, ren = this.renderer;
    cam.position.copy(this.camera.position);
    // The same view as the world camera (round the bend, turned with you), only tilted further down,
    // so the bike sits in the picture as it really is under you: its bars point where the bike is
    // going, round the bend and up or down the track, rather than always straight up the screen.
    void m;
    cam.quaternion.copy(this.camera.quaternion);
    cam.rotateX(-this.fpCockpit * Math.PI / 180);
    cam.fov = this.camera.fov; cam.aspect = this.camera.aspect; cam.updateProjectionMatrix();
    cam.layers.set(1);
    const bg = this.scene.background;
    this.scene.background = null;
    const autoShadow = ren.shadowMap.autoUpdate;
    ren.shadowMap.autoUpdate = false;
    ren.autoClear = false;
    ren.clearDepth();
    ren.render(this.scene, cam);
    ren.autoClear = true;
    ren.shadowMap.autoUpdate = autoShadow;
    this.scene.background = bg;
  }

  /** The rear view from just above your head, drawn into the strip across the top of the screen. */
  private renderMirror(r: Rider): void {
    const tr = this.track, f = this.frame;
    const u = tr.wrap(r.s);
    tr.frame(u, r.lat, f);
    const n = new THREE.Vector3(f.ix * Math.sin(f.bank), Math.cos(f.bank), f.iz * Math.sin(f.bank));
    // A little above head height, so the view clears the rider straight behind.
    const h = 1.6 * r.spec.height / 180;
    this.mirrorCam.position.set(f.x, f.y, f.z).addScaledVector(n, h);
    const fb = tr.frame(u - 28, r.lat, {} as Frame);
    const nb = new THREE.Vector3(fb.ix * Math.sin(fb.bank), Math.cos(fb.bank), fb.iz * Math.sin(fb.bank));
    this.mirrorCam.up.set(0, 1, 0).lerp(n, 0.4).normalize();
    this.mirrorCam.lookAt(new THREE.Vector3(fb.x, fb.y, fb.z).addScaledVector(nb, 0.6));
    const model = this.models.get(r.spec.id);
    const wasVisible = model?.root.visible ?? false;
    if (model) model.root.visible = false;
    // Riders hidden for being close to the main camera belong in the mirror.
    const hidden: THREE.Object3D[] = [];
    for (const [id, m] of this.models) if (id !== r.spec.id && !m.root.visible && m.root.parent && this.shadows.get(id)!.visible) { m.root.visible = true; hidden.push(m.root); }
    const ren = this.renderer;
    const autoShadow = ren.shadowMap.autoUpdate;
    ren.shadowMap.autoUpdate = false;
    ren.setRenderTarget(this.mirrorTarget);
    ren.render(this.scene, this.mirrorCam);
    ren.setRenderTarget(null);
    ren.shadowMap.autoUpdate = autoShadow;
    if (model) model.root.visible = wasVisible;
    for (const o of hidden) o.visible = false;
    const { x, y, w, h: hh } = this.mirrorRect!;
    const H = ren.domElement.clientHeight;
    ren.autoClear = false;
    ren.setScissorTest(true);
    ren.setScissor(x, H - y - hh, w, hh);
    ren.setViewport(x, H - y - hh, w, hh);
    ren.render(this.mirrorScene, this.mirrorOrtho);
    ren.setScissorTest(false);
    ren.setViewport(0, 0, ren.domElement.clientWidth, H);
    ren.autoClear = true;
  }

  /**
   * Madison hand sling: the rider lower on the track reaches forward with the right hand, the one
   * above and ahead reaches back with the left, and both hands go to a point between them at about
   * saddle height. After the throw the arms follow through as the riders part, then let go.
   */
  private handSling(race: Race): void {
    const A = new THREE.Vector3(), Bv = new THREE.Vector3();
    for (const r of race.riders) {
      const m = this.models.get(r.spec.id)!;
      // Just thrown your partner in: the right arm follows through, out in front and pointing on down
      // the track, for a moment before going back to the bars.
      const mate = race.madison && !r.out ? race.partner(r) : undefined;
      const since = mate ? race.t - mate.slungAt : Infinity;
      if (mate && r.role === 'resting' && since >= 0 && since < 1.1) {
        m.setGrip(0, A.set(1.0, 0.86, 0.03));
        m.setGrip(1, null);
        continue;
      }
      const o = r.handWith >= 0 ? race.byId(r.handWith) : undefined;
      if (!o || r.out || o.out) { m.setGrip(0, null); m.setGrip(1, null); continue; }
      const om = this.models.get(o.spec.id)!;
      // Which of the two is lower on the track (the thrower, right hand) and which higher (left hand).
      const lower = r.lat <= o.lat;
      const lowM = lower ? m : om, highM = lower ? om : m;
      lowM.root.updateMatrixWorld(); highM.root.updateMatrixWorld();
      // The hands meet halfway between the thrower's right shoulder and the incoming rider's left
      // shoulder, a little lower. As the thrower goes past, the arms straighten: the thrower's out
      // behind, the incoming rider's out in front.
      A.set(0.33, 1.2, 0.17); lowM.root.localToWorld(A);
      Bv.set(0.33, 1.2, -0.17); highM.root.localToWorld(Bv);
      A.lerp(Bv, 0.5);
      A.y -= 0.18;
      // Both arms reach for this point; if it is past the reach of either, they meet as near as they can.
      m.root.worldToLocal(A);
      m.setGrip(lower ? 0 : 1, A);
      m.setGrip(lower ? 1 : 0, null);
    }
  }

  /** Madison: when your partner drops in for a change, show where to ride for the sling. */
  private placeGuide(race: Race, dt: number): void {
    const me = race.riders.find(r => r.spec.id === 0);
    const g: ChangeGuide | null = me && race.player === me ? race.changeGuide(me) : null;
    const show = this.guides && !!g && g.distance < 70 && this.cameraMode !== 'orbit';
    this.footprint.visible = show;
    if (this.ghost) this.ghost.root.visible = show;
    if (!g || !show) return;
    const tr = this.track;
    const color = g.ready ? 0x3cf08a : 0xffc23a;
    this.footMat.color.setHex(color);
    this.ghostMat.color.setHex(color);
    // Fades in as you close on it, and pulses gently.
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 180);
    this.footMat.opacity = (g.ready ? 0.85 : 0.55 + 0.25 * pulse) * Math.min(1, (70 - g.distance) / 20);
    this.ghostMat.opacity = (g.ready ? 0.3 : 0.42) * Math.min(1, (70 - g.distance) / 20);
    this.buildFootprint(g.u, g.lat);
    if (this.ghost) {
      const m = this.ghost;
      const f = this.frame, f2 = this.frame2;
      tr.frame(g.u, g.lat, f);
      tr.frame(g.u + 1, g.lat, f2);
      this.fwd.set(f2.x - f.x, f2.y - f.y, f2.z - f.z).normalize();
      const v = g.partner.v;
      const lean = boardLean(Math.atan2(v * v * f.k / tr.scale(g.u, g.lat), G), f.bank);
      this.up.set(f.ix * Math.sin(lean), Math.cos(lean), f.iz * Math.sin(lean));
      this.side.crossVectors(this.fwd, this.up).normalize();
      this.up.crossVectors(this.side, this.fwd).normalize();
      this.basis.makeBasis(this.fwd, this.up, this.side);
      m.root.position.set(f.x, f.y, f.z);
      m.root.quaternion.setFromRotationMatrix(this.basis);
      const me2 = race.player!;
      m.pose(me2.crank, v * dt, false, me2.cadence, 0.3, v, dt, true);
    }
  }

  /** An outline the length of a bike, lying on the boards: two long rails and two short ends. */
  private buildFootprint(u: number, lat: number): void {
    const tr = this.track;
    const pos = (this.footprint.geometry.attributes.position as THREE.BufferAttribute);
    const arr = pos.array as Float32Array;
    const half = 1.0, wid = 0.34, line = 0.09;
    const f = {} as Frame;
    let k = 0;
    const put = (uu: number, ll: number) => {
      tr.frame(tr.wrap(uu), ll, f);
      const nx = f.ix * Math.sin(f.bank), ny = Math.cos(f.bank), nz = f.iz * Math.sin(f.bank);
      arr[k++] = f.x + nx * 0.015; arr[k++] = f.y + ny * 0.015; arr[k++] = f.z + nz * 0.015;
    };
    const quad = (u0: number, l0: number, u1: number, l1: number) => {
      // Two triangles spanning [u0,u1] x [l0,l1].
      put(u0, l0); put(u1, l0); put(u1, l1);
      put(u0, l0); put(u1, l1); put(u0, l1);
    };
    const sc = tr.scale(tr.wrap(u), lat);
    const du = half / sc;
    for (let i = 0; i < FOOT_SEGS; i++) {
      const a = u - du + (2 * du) * i / FOOT_SEGS, b = u - du + (2 * du) * (i + 1) / FOOT_SEGS;
      quad(a, lat - wid, b, lat - wid + line);
      quad(a, lat + wid - line, b, lat + wid);
    }
    const lu = line / sc;
    quad(u - du, lat - wid, u - du + lu, lat + wid);
    quad(u + du - lu, lat - wid, u + du, lat + wid);
    // An arrow tip ahead, pointing the way.
    const tip = 0.45 / sc;
    put(u + du + 0.12 / sc, lat - 0.2); put(u + du + 0.12 / sc + tip, lat); put(u + du + 0.12 / sc, lat + 0.2);
    while (k < arr.length) arr[k++] = 0;
    pos.needsUpdate = true;
  }

  private placeCamera(race: Race, dt: number): void {
    const tr = this.track;
    const r = this.focus && !this.focus.out ? this.focus : race.riders.find(x => !x.out)!;
    const f = this.frame;
    const u = tr.wrap(r.s);
    tr.frame(u, r.lat, f);
    const target = new THREE.Vector3(f.x, f.y, f.z);
    const nrm = new THREE.Vector3(f.ix * Math.sin(f.bank), Math.cos(f.bank), f.iz * Math.sin(f.bank));
    let pos: THREE.Vector3, look: THREE.Vector3, up: THREE.Vector3, fov: number;
    const back = this.lookBack ? -1 : 1;

    if (this.cameraMode === 'chase') {
      // Low and close behind the saddle, like a camera clamped to the seat post of the rider behind.
      const behind = this.lookBack ? 4.5 : 2.2;
      const fb = tr.frame(u - behind * back, r.lat + (this.lookBack ? 0 : 0.05), {} as Frame);
      const nb = new THREE.Vector3(fb.ix * Math.sin(fb.bank), Math.cos(fb.bank), fb.iz * Math.sin(fb.bank));
      pos = new THREE.Vector3(fb.x, fb.y, fb.z).addScaledVector(nb, 1.2);
      const fa = tr.frame(u + 7 * back, r.lat, {} as Frame);
      look = new THREE.Vector3(fa.x, fa.y, fa.z).addScaledVector(nrm, 0.75);
      // Tilt with the banking a little, as a camera fixed to a bike would.
      up = new THREE.Vector3(0, 1, 0).lerp(nrm, 0.55).normalize();
      fov = 74;
    } else if (this.cameraMode === 'first') {
      // First person: at your eyes, looking up the track and down past your arms to the bars, leaning
      // with the bike. Your own head and helmet are hidden (see render()).
      const m = this.models.get(r.spec.id)!;
      // Like a helmet camera: at your eyes, a wide lens tilted well down, so your forearms reach in from
      // the bottom corners to the bars, the stem and front wheel below, and the track ahead above;
      // leaning with the bike. Sprinting, your head drops and you look down more: more of your arms.
      this.fpPitch += ((FP.pitch + (r.sprinting ? FP.sprintPitch * 0.4 : 0)) - this.fpPitch) * Math.min(1, dt * 3);
      this.fpCockpit += ((FP.cockpit + (r.sprinting ? FP.sprintPitch : 0)) - this.fpCockpit) * Math.min(1, dt * 3);
      const rootUp = new THREE.Vector3(0, 1, 0).applyQuaternion(m.root.getWorldQuaternion(new THREE.Quaternion()));
      const fwd = new THREE.Vector3(f.tx, 0, f.tz).multiplyScalar(back);
      pos = m.eyes(new THREE.Vector3()).addScaledVector(fwd, -FP.back).addScaledVector(rootUp, FP.up);
      // Look along the track ahead (round the bend), at eye height, then tilt down.
      // ...where you are going: moving up or down the track turns your view with the bike, rather than
      // the bike crabbing across under a view that stays pointing along the track.
      const lv = this.latVs.get(r.spec.id) ?? r.latV;
      const aheadLat = r.lat + lv * FP.ahead / Math.max(3, r.v);
      const fa = tr.frame(u + FP.ahead * back, aheadLat, {} as Frame);
      const ahead = new THREE.Vector3(fa.x, fa.y, fa.z).addScaledVector(nrm, pos.y - f.y);
      const dist = ahead.distanceTo(pos);
      look = ahead.addScaledVector(rootUp, -dist * Math.tan(this.fpPitch * Math.PI / 180));
      // A rider's head stays nearer level than the bike: only part of the lean.
      up = new THREE.Vector3(0, 1, 0).lerp(rootUp, FP.roll).normalize();
      fov = FP.fov;
    } else if (this.cameraMode === 'head') {
      const fa = tr.frame(u + 0.35, r.lat, {} as Frame);
      pos = new THREE.Vector3(fa.x, fa.y, fa.z).addScaledVector(nrm, 1.35 * r.spec.height / 180);
      const fl = tr.frame(u + 14 * back, r.lat, {} as Frame);
      look = new THREE.Vector3(fl.x, fl.y, fl.z).addScaledVector(nrm, 0.6);
      up = new THREE.Vector3(0, 1, 0).lerp(nrm, 0.85).normalize();
      fov = 82;
    } else if (this.cameraMode === 'orbit') {
      this.orbitAngle += dt * 0.15;
      const span = this.track.length / 250;
      pos = new THREE.Vector3(Math.cos(this.orbitAngle) * 75 * span, 22 * Math.sqrt(span), Math.sin(this.orbitAngle) * 55 * span);
      look = new THREE.Vector3(0, 0, 0);
      up = new THREE.Vector3(0, 1, 0);
      fov = 50;
    } else {
      if (this.track.isStreet) {
        // A street circuit: a camera on a raised platform beside the road, behind the riders.
        const fb = tr.frame(u - 16, -6, {} as Frame);
        pos = new THREE.Vector3(fb.x, 7, fb.z);
        look = target.clone().addScaledVector(nrm, 0.8);
        up = new THREE.Vector3(0, 1, 0);
        fov = 42;
      } else {
      // Television: from a gantry in the infield, high and a little behind, long lens.
      const fb = tr.frame(u - 12, r.lat, {} as Frame);
      // A small track has a small infield: keep the gantry inside it.
      const reach = Math.min(26, this.track.radius * 0.85);
      pos = new THREE.Vector3(fb.x + fb.ix * reach, this.venue.outdoor ? 12 : 9, fb.z + fb.iz * reach);
      look = target.clone().addScaledVector(nrm, 0.8);
      up = new THREE.Vector3(0, 1, 0);
      // Closer in on a small track, so a wider lens.
      fov = Math.min(55, 34 * 26 / reach);
      }
    }
    // First person rides with your head: no smoothing, or your own arms would swim in the picture.
    const a = this.cameraMode === 'first' ? 1 : 1 - Math.exp(-dt * (this.cameraMode === 'tv' ? 4 : 14));
    if (this.camPos.lengthSq() === 0 || dt > 0.5) { this.camPos.copy(pos); this.camLook.copy(look); this.camUp.copy(up); }
    this.camPos.lerp(pos, a);
    this.camLook.lerp(look, a);
    this.camUp.lerp(up, a).normalize();
    this.camera.position.copy(this.camPos);
    this.camera.up.copy(this.camUp);
    this.camera.lookAt(this.camLook);
    if (Math.abs(this.camera.fov - fov) > 0.1) { this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 6); this.camera.updateProjectionMatrix(); }
  }
}
