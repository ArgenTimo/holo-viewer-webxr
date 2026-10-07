// 3D-просмотр модели вне AR: three.js, тот же движок эффектов, что и в AR.
//
//   const pv = new Preview(canvas);
//   await pv.load({ buffer, playlist, defaultIndex, holo });
//   pv.setPresets(list); pv.setActive(['fx_burn']); pv.play(index);
//
// Вращение — перетаскиванием (мышь, палец), масштаб — колесом или щипком.
// Пока не трогали — модель медленно поворачивается сама.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { FxEngine } from './fx/engine.js';

const FADE_S = 0.3;

// Окружение для PBR-материалов: мягкий «студийный» свод без внешних файлов.
function studioEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(10, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec3 vP; void main() { float h = normalize(vP).y; gl_FragColor = vec4(mix(vec3(0.08, 0.09, 0.11), vec3(0.9, 0.93, 1.0), smoothstep(-0.3, 0.9, h)), 1.0); }',
    })
  );
  scene.add(sky);
  const panel = (x, y, z, w, h, k) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(k, k, k), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  panel(4, 5, 3, 4, 3, 3);
  panel(-5, 3, -2, 3, 4, 1.2);
  const env = pmrem.fromScene(scene, 0.04).texture;
  pmrem.dispose();
  return env;
}

export class Preview {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.scene.environment = studioEnvironment(this.renderer);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.02, 100);

    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x222630, 0.9));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(1.6, 3.2, 2.2);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -1.5, right: 1.5, top: 2.5, bottom: -0.5, near: 0.1, far: 10 });
    key.shadow.radius = 4;
    this.scene.add(key);
    this.key = key;
    const rim = new THREE.DirectionalLight(0xc4a8ff, 1.2);
    rim.position.set(-2, 2.5, -2.5);
    this.scene.add(rim);

    const ground = new THREE.Mesh(new THREE.CircleGeometry(2.2, 48).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.35 }));
    ground.receiveShadow = true;
    this.scene.add(ground);
    this.ground = ground;

    this.holder = new THREE.Group();
    this.scene.add(this.holder);

    this.orbit = { yaw: 0.5, pitch: 0.12, dist: 4, target: new THREE.Vector3(0, 0.9, 0), auto: opts.autoRotate !== false };
    this.presets = [];
    this.activeIds = [];
    this.timer = new THREE.Timer();
    this.size = new THREE.Vector2();
    this.bindInput();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
    this.running = true;
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  resize() {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.modelHeight) this.frameModel();
  }

  bindInput() {
    const c = this.canvas;
    const pointers = new Map();
    let pinch = 0;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      c.setPointerCapture(e.pointerId);
      this.orbit.auto = false;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
    });
    c.addEventListener('pointermove', (e) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        this.orbit.yaw -= dx * 0.008;
        this.orbit.pitch = THREE.MathUtils.clamp(this.orbit.pitch + dy * 0.006, -0.2, 1.2);
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0) this.zoom(pinch / d);
        pinch = d;
      }
    });
    const up = (e) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinch = 0; };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.orbit.auto = false; this.zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false });
  }

  zoom(k) {
    const base = this.baseDist || 4;
    this.orbit.dist = THREE.MathUtils.clamp(this.orbit.dist * k, base * 0.35, base * 2.2);
  }

  // --- Модель ---------------------------------------------------------------------

  async load(m) {
    this.unload();
    const gltf = await new Promise((resolve, reject) => new GLTFLoader().parse(m.buffer, '', resolve, reject));
    const root = gltf.scene;
    root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    this.holder.add(root);
    this.root = root;
    this.clips = gltf.animations;
    this.playlist = (m.playlist || []).filter((p) => this.clips[p.index]);
    this.mixer = this.playlist.length ? new THREE.AnimationMixer(root) : null;
    this.current = null;
    this.currentIndex = -1;
    this.holoModel = m.holo?.model || null;
    this.engine = new FxEngine(root, { scene: this.scene, holo: m.holo || null, contactAvailable: false });
    this.engine.onAutoOff = () => { this.activeIds = this.engine.activeIds(); this.onActiveChange && this.onActiveChange(this.activeIds); };
    this.engine.setPresets(this.presets);
    this.engine.setActive(this.activeIds, this.timer.getElapsed());
    this.engine.onPlace(this.timer.getElapsed());
    this.modelHeight = this.engine.restHeight;
    this.frameModel();
    return this.engine;
  }

  frameModel() {
    const h = this.modelHeight || 1.7;
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const fit = Math.max(h / (2 * Math.tan(fov / 2)), (h * 0.7) / (2 * Math.tan(fov / 2) * this.camera.aspect));
    this.baseDist = fit * 1.35 + 0.3;
    this.orbit.dist = this.baseDist;
    this.orbit.target.set(0, h * 0.5, 0);
    this.key.shadow.camera.top = h * 1.3;
    this.key.shadow.camera.updateProjectionMatrix();
  }

  play(index) {
    if (!this.mixer) return;
    const next = index >= 0 ? this.mixer.clipAction(this.clips[index]) : null;
    if (this.current && this.current !== next) this.current.fadeOut(FADE_S);
    if (next) {
      next.reset().setLoop(THREE.LoopRepeat, Infinity).setEffectiveWeight(1);
      if (this.current && this.current !== next) next.fadeIn(FADE_S);
      next.play();
    }
    this.current = next;
    this.currentIndex = index;
    if (this.engine) {
      this.engine.setTrack(null);
      const entry = this.playlist.find((p) => p.index === index);
      if (entry && entry.animation_id && this.holoModel?.glitchSettings) {
        this.holoModel.trackFor(entry.animation_id, entry.clip).then((track) => {
          if (this.currentIndex === index && this.engine) this.engine.setTrack(track);
        });
      }
    }
  }

  setPresets(list) {
    this.presets = list || [];
    if (this.engine) this.engine.setPresets(this.presets);
  }

  setActive(ids) {
    this.activeIds = [...ids];
    if (this.engine) this.engine.setActive(this.activeIds, this.timer.getElapsed());
  }

  isAvailable(preset) { return this.engine ? this.engine.isAvailable(preset) : true; }

  // Пауза (например, на время AR — GPU нужен там).
  pause() { this.running = false; this.renderer.setAnimationLoop(null); }
  resume() { if (this.running) return; this.running = true; this.renderer.setAnimationLoop((t) => this.frame(t)); }

  frame(t) {
    this.timer.update(t);
    const dt = this.timer.getDelta();
    const o = this.orbit;
    if (o.auto) o.yaw += dt * 0.25;
    this.camera.position.set(
      o.target.x + o.dist * Math.cos(o.pitch) * Math.sin(o.yaw),
      o.target.y + o.dist * Math.sin(o.pitch),
      o.target.z + o.dist * Math.cos(o.pitch) * Math.cos(o.yaw)
    );
    this.camera.lookAt(o.target);
    if (this.mixer) this.mixer.update(dt);
    if (this.engine) {
      this.root.updateMatrixWorld(true);
      this.renderer.getDrawingBufferSize(this.size);
      this.engine.update({ elapsed: this.timer.getElapsed(), dt, clipTime: this.current ? this.current.time : 0, loop: true, pxScale: this.size.y / 2 });
    }
    this.renderer.render(this.scene, this.camera);
  }

  unload() {
    if (this.engine) this.engine.dispose();
    this.engine = null;
    if (this.root) {
      this.holder.remove(this.root);
      this.root.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) [].concat(o.material).forEach((mm) => mm.dispose());
      });
    }
    this.root = null;
    this.mixer = null;
  }

  dispose() {
    this.pause();
    this.unload();
    this.resizeObserver.disconnect();
    this.renderer.dispose();
  }
}
