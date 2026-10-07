// Поддельная сессия immersive-ar для симулятора (js/dev/xr-sim.js).
//
// Вместо камеры — виртуальная комната: пол и несколько кубов, нарисованные
// отдельным canvas под canvas приложения, как видеопоток камеры под WebXR-слоем
// на телефоне. Реальные предметы в AR не перекрывают модель (нет depth), поэтому
// и здесь слой приложения всегда поверх комнаты.
//
// Реализовано ровно то, чем пользуются three.js и js/webxr-ar.js:
// requestReferenceSpace('local' | 'viewer'), requestHitTestSource,
// requestAnimationFrame, updateRenderState, end; XRFrame.getViewerPose и
// getHitTestResults; события select, selectend, end и beforexrselect на
// dom-overlay.
import * as THREE from 'three';

const EYE_HEIGHT = 1.45; // телефон в руке, м
const START = { x: 0, z: 2.4, yaw: 0, pitch: THREE.MathUtils.degToRad(-32) };
const WARMUP_MS = 1200; // ARCore находит пол не сразу — подсказка «ведите телефоном» тоже должна быть видна
const WALK_MPS = 1.2;
const LOOK_RAD_PER_PX = 0.0045;
const DRAG_PX = 6; // сдвиг больше — поворот, меньше — касание
const Z_WORLD = 2147483645; // под canvas приложения, под оверлеем
// На компьютере сессия идёт в рамке телефона: интерфейс AR верстается по
// ширине настоящего экрана, а не по окну браузера. Размер — Pixel 8.
const PHONE = { w: 412, h: 915 };

export function createSession(init, options) {
  return new SimSession(init, options || {});
}

// --- XRRigidTransform-подобное ------------------------------------------------
function rigid(matrix) {
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  matrix.decompose(p, q, s);
  const t = {
    matrix: new Float32Array(matrix.elements),
    position: { x: p.x, y: p.y, z: p.z, w: 1 },
    orientation: { x: q.x, y: q.y, z: q.z, w: q.w },
  };
  Object.defineProperty(t, 'inverse', { get: () => rigid(matrix.clone().invert()) });
  return t;
}

class SimSpace extends EventTarget {
  constructor(type) { super(); this.type = type; }
  getOffsetReferenceSpace() { return this; }
}

// --- Комната ------------------------------------------------------------------
function gridTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#b9b3a8';
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#aca69a';
  g.fillRect(0, 0, 128, 128);
  g.fillRect(128, 128, 128, 128);
  g.strokeStyle = 'rgba(60,55,50,0.35)';
  g.lineWidth = 2;
  g.strokeRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(20, 20); // клетка 0,5 м — видно масштаб
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function buildRoom() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xd9dee4);
  scene.fog = new THREE.Fog(0xd9dee4, 8, 22);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8478, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(3, 6, 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 0.5, far: 20 });
  scene.add(sun);

  const surfaces = []; // то, что находит hit-test

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: gridTexture(), roughness: 0.95 })
  );
  floor.receiveShadow = true;
  scene.add(floor);
  surfaces.push(floor);

  // Кубы: [x, z, ширина, высота, глубина, цвет]. Высоты — как у мебели,
  // чтобы было видно, что модель ставится и на пол, и на «стол».
  [
    [-1.3, -0.9, 1.0, 0.75, 0.6, 0xb07a4f],  // стол
    [1.4, -0.5, 0.5, 0.45, 0.5, 0x4f7cb0],   // табурет
    [0.3, -3.4, 0.6, 1.8, 0.6, 0x8d9199],    // шкаф
    [-3.2, -2.6, 0.4, 0.4, 0.4, 0x6fae6a],
    [0.9, 0.9, 0.25, 0.25, 0.25, 0xd9a441],  // кубик под ногами
    [2.8, -2.8, 1.6, 1.0, 0.4, 0xa05a6b],
  ].forEach(([x, z, w, h, d, color]) => {
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color, roughness: 0.7 })
    );
    box.position.set(x, h / 2, z);
    box.castShadow = box.receiveShadow = true;
    scene.add(box);
    surfaces.push(box);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box.geometry), new THREE.LineBasicMaterial({ color: 0x222222, transparent: true, opacity: 0.35 }));
    box.add(edges);
  });

  // Ось начала координат — помогает сверять позиции при отладке.
  const axes = new THREE.AxesHelper(0.3);
  axes.position.y = 0.002;
  scene.add(axes);
  return { scene, surfaces };
}

// --- Сессия -------------------------------------------------------------------
class SimSession extends EventTarget {
  constructor(init, options) {
    super();
    // options.frame — элемент страницы, в границах которого идёт сессия (студия).
    this._opts = options;
    this.mode = 'immersive-ar';
    this.environmentBlendMode = 'alpha-blend';
    this.interactionMode = 'screen-space';
    this.visibilityState = 'visible';
    this.inputSources = [];
    this.enabledFeatures = ['viewer', 'local', 'hit-test'];
    this.renderState = { baseLayer: null, depthNear: 0.1, depthFar: 1000, inlineVerticalFieldOfView: null };
    this._ended = false;
    this._callbacks = new Map();
    this._nextId = 1;
    this._hitSources = new Set();
    this._startedAt = performance.now();

    const overlayRoot = init.domOverlay && init.domOverlay.root;
    const wantsOverlay = [].concat(init.requiredFeatures || [], init.optionalFeatures || []).includes('dom-overlay');
    if (overlayRoot && wantsOverlay) {
      this.domOverlayState = { type: 'screen' };
      this.enabledFeatures.push('dom-overlay');
      this._overlay = overlayRoot;
    }
    // depth-sensing: карта глубины — лучами в комнату (кубы и пол), как у
    // телефона с ToF/ARCore Depth. Только cpu-optimized, как просит приложение.
    if ([].concat(init.requiredFeatures || [], init.optionalFeatures || []).includes('depth-sensing')) {
      this.enabledFeatures.push('depth-sensing');
      this.depthUsage = 'cpu-optimized';
      this.depthDataFormat = 'float32';
    }

    // Поза «телефона» в мире комнаты. local — начало там, где стартовала
    // сессия, с тем же курсом (как у ARCore).
    this._pos = new THREE.Vector3(START.x, EYE_HEIGHT, START.z);
    this._yaw = START.yaw;
    this._pitch = START.pitch;
    this._worldFromLocal = new THREE.Matrix4().compose(
      this._pos.clone(), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, this._yaw, 0)), new THREE.Vector3(1, 1, 1));
    this._localFromWorld = this._worldFromLocal.clone().invert();

    this._inputSource = {
      handedness: 'none', targetRayMode: 'screen', profiles: ['generic-touchscreen'],
      targetRaySpace: new SimSpace('target-ray'), gripSpace: null, gamepad: null,
    };

    this._setupWorld();
    this._setupInput();
    this._tick = this._tick.bind(this);
    this._raf = requestAnimationFrame(this._tick);
    console.info('[xr-sim] сессия immersive-ar: перетаскивание — поворот, клик — касание, WASD/QE — ходьба');
  }

  // --- API XRSession ----------------------------------------------------------
  updateRenderState(state) { Object.assign(this.renderState, state || {}); }

  requestReferenceSpace(type) {
    if (!['viewer', 'local', 'local-floor'].includes(type)) {
      return Promise.reject(new DOMException('Тип пространства ' + type + ' не поддерживается', 'NotSupportedError'));
    }
    return Promise.resolve(new SimSpace(type));
  }

  requestHitTestSource(opts) {
    const session = this;
    const src = { space: opts && opts.space, cancel() { session._hitSources.delete(src); } };
    this._hitSources.add(src);
    return Promise.resolve(src);
  }

  requestAnimationFrame(cb) {
    const id = this._nextId++;
    this._callbacks.set(id, cb);
    return id;
  }

  cancelAnimationFrame(id) { this._callbacks.delete(id); }

  end() {
    if (this._ended) return Promise.resolve();
    this._ended = true;
    cancelAnimationFrame(this._raf);
    this._teardown();
    // Как у браузера: событие end — асинхронно, после завершения вызова.
    return Promise.resolve().then(() => this.dispatchEvent(new Event('end')));
  }

  // --- Мир и рендер ----------------------------------------------------------
  _setupWorld() {
    const { scene, surfaces } = buildRoom();
    this._scene = scene;
    this._surfaces = surfaces;
    this._camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
    this._raycaster = new THREE.Raycaster();

    this._renderer = new THREE.WebGLRenderer({ antialias: true });
    this._renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this._renderer.shadowMap.enabled = true;
    this._renderer.shadowMap.type = THREE.PCFShadowMap;
    const canvas = this._renderer.domElement;
    canvas.className = 'xr-sim-world';
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:' + Z_WORLD + ';touch-action:none';
    document.body.appendChild(canvas);

    // Canvas приложения (.xr-canvas) — над комнатой; на телефоне так же
    // лежит WebXR-слой над видеопотоком камеры.
    // В рамке: комната, canvas приложения и dom-overlay — один прямоугольник
    // размером с телефон. transform у оверлея делает его границами для его
    // position: fixed-детей (иконки эффектов, заметки), как экран телефона.
    // !important: three.js (renderer.setSize) и сам симулятор задают canvas
    // размеры inline-стилями, а в рамке решает она.
    const box = ['left:var(--sim-x)', 'top:var(--sim-y)', 'right:auto', 'bottom:auto', 'width:var(--sim-w)', 'height:var(--sim-h)',
      'transform:var(--sim-t)', 'border-radius:var(--sim-r)'].map((r) => r + '!important;').join('');
    this._style = document.createElement('style');
    this._style.textContent =
      '.xr-canvas{z-index:' + (Z_WORLD + 1) + ';touch-action:none}' +
      'html.xr-sim-active,html.xr-sim-active body{overflow:hidden}' +
      'html.xr-sim-framed canvas.xr-sim-world,html.xr-sim-framed canvas.xr-canvas,html.xr-sim-framed .xr-overlay{' + box + '}' +
      'html.xr-sim-framed .xr-overlay{overflow:hidden}' +
      'html.xr-sim-framed:not(.xr-sim-inframe) canvas.xr-sim-world{box-shadow:0 0 0 12px #000,0 0 0 14px #2a3140,0 30px 90px rgba(0,0,0,.7)}' +
      '.xr-sim-backdrop{position:fixed;inset:0;z-index:' + (Z_WORLD - 1) + ';background:#0b0f16;color:#e9edf5;' +
      'font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}' +
      '.xr-sim-legend{position:absolute;left:32px;top:50%;transform:translateY(-50%);width:min(280px,calc(50vw - var(--sim-w)*var(--sim-s)/2 - 64px))}' +
      '.xr-sim-legend h2{margin:0 0 4px;font-size:18px}.xr-sim-legend p{margin:0 0 14px;opacity:.75}' +
      '.xr-sim-legend dl{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;margin:0}.xr-sim-legend dd{margin:0;opacity:.75}' +
      '.xr-sim-legend kbd{font:12px ui-monospace,monospace;padding:1px 6px;border-radius:6px;border:1px solid rgba(255,255,255,.25)}' +
      '@media (max-width:1100px){.xr-sim-legend{display:none}}';
    document.head.appendChild(this._style);
    document.documentElement.classList.add('xr-sim-active');

    // Рамка — там, где нет тача и окно шире телефона. На телефоне и в
    // dev/phone.html (узкий iframe) — на весь экран, как настоящий AR.
    this._frame = this._opts.frame || null;
    this._framed = Boolean(this._frame) || (window.matchMedia('(pointer: fine)').matches && window.innerWidth > 700);
    if (this._frame) {
      document.documentElement.classList.add('xr-sim-framed', 'xr-sim-inframe');
      this._frameObserver = new ResizeObserver(() => this._resize());
      this._frameObserver.observe(this._frame);
    } else if (this._framed) {
      document.documentElement.classList.add('xr-sim-framed');
      this._backdrop = document.createElement('div');
      this._backdrop.className = 'xr-sim-backdrop';
      this._backdrop.innerHTML =
        '<div class="xr-sim-legend"><h2>AR в виртуальной комнате</h2>' +
        '<p>Тот же AR-режим, что на телефоне, только вместо камеры — комната с кубами. Прицел ищет пол по центру экрана.</p>' +
        '<dl><dt>Перетаскивание</dt><dd>повернуть телефон</dd>' +
        '<dt>Клик</dt><dd>касание: поставить / переставить</dd>' +
        '<dt><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></dt><dd>идти, <kbd>Shift</kbd> — быстрее</dd>' +
        '<dt><kbd>Q</kbd> <kbd>E</kbd></dt><dd>ниже / выше</dd>' +
        '<dt><kbd>Esc</kbd></dt><dd>выйти</dd></dl></div>';
      document.body.appendChild(this._backdrop);
    }

    this._onResize = () => this._resize();
    window.addEventListener('resize', this._onResize);
    this._resize();
  }

  _resize() {
    let w = window.innerWidth, h = window.innerHeight;
    const root = document.documentElement.style;
    if (this._frame) {
      // В границах элемента страницы (просмотрщик студии), без масштаба.
      const r = this._frame.getBoundingClientRect();
      w = Math.max(1, Math.round(r.width));
      h = Math.max(1, Math.round(r.height));
      root.setProperty('--sim-x', r.left + 'px');
      root.setProperty('--sim-y', r.top + 'px');
      root.setProperty('--sim-w', w + 'px');
      root.setProperty('--sim-h', h + 'px');
      root.setProperty('--sim-t', 'none');
      root.setProperty('--sim-r', getComputedStyle(this._frame).borderRadius || '0');
    } else if (this._framed) {
      const s = Math.min(1, (window.innerHeight - 56) / PHONE.h);
      root.setProperty('--sim-x', '50%');
      root.setProperty('--sim-y', '50%');
      root.setProperty('--sim-w', PHONE.w + 'px');
      root.setProperty('--sim-h', PHONE.h + 'px');
      root.setProperty('--sim-s', String(s));
      root.setProperty('--sim-t', `translate(-50%,-50%) scale(${s})`);
      root.setProperty('--sim-r', '34px');
      w = PHONE.w;
      h = PHONE.h;
    }
    this._renderer.setSize(w, h, false);
    this._camera.aspect = w / h;
    // Камера телефона: в портрете ~60° по вертикали, в ландшафте ~65° по горизонтали.
    this._camera.fov = w <= h ? 60 : THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(32.5)) / (w / h)));
    this._camera.updateProjectionMatrix();

    // Слой приложения следует за размером окна (на телефоне — поворот экрана).
    const layer = this.renderState.baseLayer;
    if (layer) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      layer.framebufferWidth = Math.round(w * dpr);
      layer.framebufferHeight = Math.round(h * dpr);
      const canvas = document.querySelector('canvas.xr-canvas');
      if (canvas) { canvas.width = layer.framebufferWidth; canvas.height = layer.framebufferHeight; }
    }
  }

  _viewerWorld() {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(this._pitch, this._yaw, 0, 'YXZ'));
    return new THREE.Matrix4().compose(this._pos, q, new THREE.Vector3(1, 1, 1));
  }

  _tick(now) {
    if (this._ended) return;
    this._raf = requestAnimationFrame(this._tick);
    const dt = Math.min(0.1, (now - (this._last || now)) / 1000);
    this._last = now;
    this._move(dt);
    if (this.renderState.baseLayer && !this._sizedLayer) { this._sizedLayer = true; this._resize(); }

    const viewerWorld = this._viewerWorld();
    this._camera.near = this.renderState.depthNear;
    this._camera.far = this.renderState.depthFar;
    this._camera.updateProjectionMatrix();
    this._camera.matrixAutoUpdate = false;
    this._camera.matrix.copy(viewerWorld);
    this._camera.matrixWorldNeedsUpdate = true;
    this._camera.updateMatrixWorld(true);
    this._renderer.render(this._scene, this._camera);

    const frame = this._makeFrame(viewerWorld);
    this._lastFrame = frame;
    const callbacks = this._callbacks;
    this._callbacks = new Map();
    callbacks.forEach((cb) => {
      try { cb(now, frame); } catch (e) { console.error(e); }
    });
    frame._active = false;
  }

  _makeFrame(viewerWorld) {
    const session = this;
    const projection = new Float32Array(this._camera.projectionMatrix.elements);
    const inSpace = (space, worldMatrix) =>
      space && space.type === 'viewer'
        ? viewerWorld.clone().invert().multiply(worldMatrix)
        : this._localFromWorld.clone().multiply(worldMatrix);
    return {
      session,
      _active: true,
      predictedDisplayTime: performance.now(),
      getViewerPose(space) {
        const m = inSpace(space, viewerWorld);
        const transform = rigid(m);
        return {
          transform,
          emulatedPosition: false,
          views: [{ eye: 'none', transform, projectionMatrix: projection, recommendedViewportScale: null, requestViewportScale() {} }],
        };
      },
      getPose(space, base) {
        if (space === session._inputSource.targetRaySpace) return { transform: rigid(inSpace(base, viewerWorld)), emulatedPosition: false };
        return null;
      },
      // XRCPUDepthInformation: getDepthInMeters(u, v) — расстояние вдоль оси
      // взгляда до реальной поверхности в точке экрана (u вправо, v вниз).
      getDepthInformation() {
        if (!session.enabledFeatures.includes('depth-sensing')) return null;
        return {
          width: 160, height: 90, rawValueToMeters: 1, normDepthBufferFromNormView: { matrix: new Float32Array(16) },
          getDepthInMeters: (u, v) => session._depthAt(viewerWorld, u, v),
        };
      },
      getHitTestResults(source) {
        if (!session._hitSources.has(source)) return [];
        const hit = session._hitTest(viewerWorld);
        if (!hit) return [];
        return [{ getPose(space) { return { transform: rigid(inSpace(space, hit)), emulatedPosition: false }; } }];
      },
    };
  }

  _depthAt(viewerWorld, u, v) {
    const ndc = new THREE.Vector3(u * 2 - 1, 1 - v * 2, 0.5).unproject(this._camera);
    const origin = new THREE.Vector3().setFromMatrixPosition(viewerWorld);
    const dir = ndc.sub(origin).normalize();
    this._raycaster.set(origin, dir);
    this._raycaster.far = 8;
    const hit = this._raycaster.intersectObjects(this._surfaces, false)[0];
    if (!hit) return 0;
    const forward = new THREE.Vector3(0, 0, -1).transformDirection(viewerWorld);
    return hit.point.sub(origin).dot(forward);
  }

  // Луч из центра экрана. Как ARCore по умолчанию — только горизонтальные
  // плоскости: пол и верх кубов.
  _hitTest(viewerWorld) {
    if (performance.now() - this._startedAt < WARMUP_MS) return null;
    const origin = new THREE.Vector3().setFromMatrixPosition(viewerWorld);
    const dir = new THREE.Vector3(0, 0, -1).transformDirection(viewerWorld);
    this._raycaster.set(origin, dir);
    this._raycaster.far = 12;
    const hit = this._raycaster.intersectObjects(this._surfaces, false)[0];
    if (!hit || !hit.face) return null;
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    if (normal.y < 0.9) return null;
    return new THREE.Matrix4().makeTranslation(hit.point.x, hit.point.y, hit.point.z);
  }

  // --- Ввод -------------------------------------------------------------------
  _setupInput() {
    const keys = this._keys = new Set();
    const pointers = new Map();
    let drag = null;

    const inOverlay = (el) => this._overlay && el instanceof Node && this._overlay.contains(el);
    const isSceneTarget = (el) => el && el.matches && el.matches('canvas.xr-canvas, canvas.xr-sim-world');

    this._onKeyDown = (e) => {
      if (e.target && e.target.matches && e.target.matches('input, textarea, select')) return;
      if (e.code === 'Escape') { this.end(); return; }
      keys.add(e.code);
      if (/^(Arrow|Space)/.test(e.code)) e.preventDefault();
    };
    this._onKeyUp = (e) => keys.delete(e.code);
    this._onBlur = () => keys.clear();

    this._onPointerDown = (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false, target: e.target, scene: isSceneTarget(e.target) };
      else if (drag) drag.moved = true; // второй палец — это уже жест, не касание
    };
    this._onPointerMove = (e) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!drag || !drag.scene) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > DRAG_PX) drag.moved = true;
      if (!drag.moved) return;
      if (pointers.size >= 2) {
        // Два пальца — идти: вверх/вниз — вперёд/назад, вбок — в сторону.
        if (e.pointerId !== drag.id) return;
        this._walk(-dx * 0.005, dy * 0.005);
      } else {
        this._yaw -= dx * LOOK_RAD_PER_PX;
        this._pitch = THREE.MathUtils.clamp(this._pitch - dy * LOOK_RAD_PER_PX, -1.45, 1.2);
      }
    };
    this._onPointerUp = (e) => {
      pointers.delete(e.pointerId);
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      drag = null;
      if (d.moved || pointers.size) return;
      if (d.scene || inOverlay(d.target)) this._tap(d.target);
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    window.addEventListener('pointerdown', this._onPointerDown, true);
    window.addEventListener('pointermove', this._onPointerMove, true);
    window.addEventListener('pointerup', this._onPointerUp, true);
    window.addEventListener('pointercancel', this._onPointerUp, true);
    this._inOverlay = inOverlay;
  }

  // Касание экрана. Как в Chrome: если палец попал в dom-overlay, сначала
  // beforexrselect на этом элементе; preventDefault() отменяет select.
  _tap(target) {
    if (this._ended) return;
    if (this._inOverlay(target)) {
      const ev = new Event('beforexrselect', { bubbles: true, cancelable: true });
      target.dispatchEvent(ev);
      if (ev.defaultPrevented) return;
    }
    const frame = this._lastFrame;
    for (const type of ['selectend', 'select']) {
      const ev = new Event(type);
      ev.inputSource = this._inputSource;
      ev.frame = frame;
      this.dispatchEvent(ev);
    }
  }

  _walk(right, forward) {
    const s = Math.sin(this._yaw), c = Math.cos(this._yaw);
    this._pos.x += right * c - forward * s;
    this._pos.z += -right * s - forward * c;
  }

  _move(dt) {
    const k = this._keys;
    if (!k.size) return;
    const speed = WALK_MPS * dt * (k.has('ShiftLeft') || k.has('ShiftRight') ? 2.5 : 1);
    const f = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const r = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const u = (k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0);
    this._walk(r * speed, f * speed);
    this._pos.y = THREE.MathUtils.clamp(this._pos.y + u * speed, 0.2, 2.5);
  }

  _teardown() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    window.removeEventListener('pointerdown', this._onPointerDown, true);
    window.removeEventListener('pointermove', this._onPointerMove, true);
    window.removeEventListener('pointerup', this._onPointerUp, true);
    window.removeEventListener('pointercancel', this._onPointerUp, true);
    window.removeEventListener('resize', this._onResize);
    this._hitSources.clear();
    this._scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) [].concat(o.material).forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
    });
    this._renderer.dispose();
    this._renderer.domElement.remove();
    this._style.remove();
    if (this._backdrop) this._backdrop.remove();
    document.documentElement.classList.remove('xr-sim-active', 'xr-sim-framed', 'xr-sim-inframe');
    if (this._frameObserver) this._frameObserver.disconnect();
    ['--sim-x', '--sim-y', '--sim-w', '--sim-h', '--sim-s', '--sim-t', '--sim-r'].forEach((k) => document.documentElement.style.removeProperty(k));
  }
}
