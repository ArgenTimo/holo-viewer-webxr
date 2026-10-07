// AR внутри страницы: WebXR (immersive-ar) + three.js, общий для демо и студии.
//
// hit-test находит пол, касание ставит модель лицом к зрителю, повторное —
// переставляет. Поверх камеры (dom-overlay) — интерфейс core/ar/ui.js:
// эффекты иконками справа, анимации лентой снизу. Эффекты — движок v2
// (core/fx/engine.js): стеки слоёв из каталога holo-web или встроенные.
//
// Анимации — только проверенные оператором (playlist): клипы, встроенные в
// файл модели, не проверены и не показываются (руководство API holo-web, §5).
//
// Работает там, где есть WebXR AR: Chrome на Android с ARCore, а также в
// симуляторе (core/sim/) — виртуальная комната вместо камеры.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { FxEngine } from '../fx/engine.js';
import { ContactSensor, contactGlitch, realWorldDistance } from '../fx/holo/contact.js';
import { arOverlay, isUiTarget } from './ui.js';

const FADE_S = 0.25;

// opts: {
//   title,
//   model: Promise<{ buffer, playlist: [{ index, name, animation_id, clip }], defaultIndex }>,
//   presets: [effect preset], active: [ids] — включены при старте,
//   holo: { model: modelEffects(), definitions } | null,
//   onActiveChange(ids), onStart(), onEnd(), onEngine(engine),
//   autoPlace — поставить модель самой, как только найден пол (студия)
// }
// Вызывать прямо из обработчика нажатия: requestSession требует жеста пользователя.
// Возвращает управление сессией: { end(), setPresets(list), setActive(ids), engine }.
export async function start(opts) {
  const ui = arOverlay();
  let ended = false;
  ui.show(opts.title);
  ui.setHint('Запуск AR…');

  let session;
  try {
    session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
      // depth-sensing — для касания с реальными предметами; нет — останется пол.
      optionalFeatures: ['dom-overlay', 'local-floor', 'depth-sensing'],
      domOverlay: { root: ui.root },
      depthSensing: { usagePreference: ['cpu-optimized'], dataFormatPreference: ['luminance-alpha', 'float32'] },
    });
  } catch (e) {
    ui.hide();
    throw e;
  }
  opts.onStart && opts.onStart();

  // --- Сцена ----------------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local');
  renderer.domElement.className = 'xr-canvas';
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.01, 50);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x666677, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(0.6, 3, 1.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 0.1;
  sun.shadow.camera.far = 10;
  ['left', 'bottom'].forEach((k) => { sun.shadow.camera[k] = -1.5; });
  ['right', 'top'].forEach((k) => { sun.shadow.camera[k] = 1.5; });
  scene.add(sun);
  scene.add(sun.target);

  const reticle = new THREE.Mesh(
    new THREE.RingGeometry(0.09, 0.115, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xa77bff, transparent: true, opacity: 0.95 })
  );
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  scene.add(reticle);

  const anchor = new THREE.Group();
  anchor.visible = false;
  scene.add(anchor);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.3 }));
  shadow.receiveShadow = true;
  anchor.add(shadow);

  await renderer.xr.setSession(session);

  // --- Hit-test ---------------------------------------------------------------
  let hitSource = null;
  session.requestReferenceSpace('viewer')
    .then((space) => session.requestHitTestSource({ space }))
    .then((src) => { hitSource = src; })
    .catch(() => ui.setHint('Это устройство не умеет искать поверхности.'));

  // --- Эффекты ----------------------------------------------------------------
  let presets = opts.presets || [];
  let engine = null, sensor = null;
  let activeIds = [...(opts.active || [])];
  const timer = new THREE.Timer();

  function isOn(id) { return engine ? engine.isActive(id) : activeIds.includes(id); }
  function visiblePresets() { return engine ? presets.filter((p) => engine.isAvailable(p)) : presets; }
  function renderRail() {
    ui.renderEffects(visiblePresets(), isOn, (id, label) => {
      if (!engine) return;
      const on = engine.toggle(id, timer.getElapsed());
      activeIds = engine.activeIds();
      ui.syncEffects(isOn);
      if (on) ui.flashName(label);
      opts.onActiveChange && opts.onActiveChange(activeIds);
    });
  }
  renderRail();

  // --- Модель -----------------------------------------------------------------
  let mixer = null, clips = [], playlist = [], current = null, currentIndex = -1, gltfScene = null, placed = false;
  let defaultIndex = -1;
  ui.setHint('Загрузка модели…');
  opts.model
    .then((m) => new Promise((resolve, reject) => {
      new GLTFLoader().parse(m.buffer, '', (gltf) => resolve({ gltf, m }), reject);
    }))
    .then(({ gltf, m }) => {
      if (ended) return;
      gltfScene = gltf.scene;
      gltfScene.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          o.frustumCulled = false;
        }
      });
      anchor.add(gltfScene);
      clips = gltf.animations;
      playlist = (m.playlist || []).filter((p) => clips[p.index]);
      defaultIndex = m.defaultIndex ?? -1;
      if (playlist.length) {
        mixer = new THREE.AnimationMixer(gltfScene);
        ui.renderClips(playlist, play);
      }

      engine = new FxEngine(gltfScene, { scene, holo: opts.holo || null, contactAvailable: true });
      engine.onAutoOff = () => { activeIds = engine.activeIds(); ui.syncEffects(isOn); opts.onActiveChange && opts.onActiveChange(activeIds); };
      engine.placed = false;
      engine.setPresets(presets);
      engine.setActive(activeIds.filter((id) => presets.some((p) => p.id === id)), 0);
      renderRail();
      opts.onEngine && opts.onEngine(engine);
      const hm = opts.holo && opts.holo.model;
      if (hm && hm.hasContactPoints) {
        hm.contactPoints().then((set) => { if (set && !ended) sensor = new ContactSensor(set, gltfScene); });
      }
      ui.setHint(reticle.visible ? 'Коснитесь экрана, чтобы поставить модель' : 'Медленно ведите телефоном, чтобы найти пол');
    })
    .catch(() => ui.setHint('Не удалось загрузить модель в AR.'));

  function play(index) {
    ui.syncClips(index);
    const next = index >= 0 ? mixer.clipAction(clips[index]) : null;
    if (current && current !== next) current.fadeOut(FADE_S);
    if (next) {
      next.reset().setLoop(THREE.LoopRepeat, Infinity).setEffectiveWeight(1);
      if (current && current !== next) next.fadeIn(FADE_S);
      next.play();
    }
    current = next;
    currentIndex = index;
    // Дорожка глитча сервиса для этой анимации.
    if (engine) {
      engine.setTrack(null);
      const entry = playlist.find((p) => p.index === index);
      const hm = opts.holo && opts.holo.model;
      if (entry && entry.animation_id && hm && hm.glitchSettings) {
        hm.trackFor(entry.animation_id, entry.clip).then((track) => {
          if (currentIndex === index && engine) engine.setTrack(track);
        });
      }
    }
  }

  function onBeforeSelect(e) {
    if (isUiTarget(e.target)) e.preventDefault();
  }
  ui.root.addEventListener('beforexrselect', onBeforeSelect);

  const camPos = new THREE.Vector3();
  session.addEventListener('select', place);
  function place() {
    if (!reticle.visible || !gltfScene) return;
    anchor.position.setFromMatrixPosition(reticle.matrix);
    renderer.xr.getCamera().getWorldPosition(camPos);
    anchor.rotation.set(0, Math.atan2(camPos.x - anchor.position.x, camPos.z - anchor.position.z), 0);
    anchor.visible = true;
    sun.target.position.copy(anchor.position);
    sun.position.copy(anchor.position).add(new THREE.Vector3(0.6, 3, 1.2));
    anchor.updateMatrixWorld(true);
    if (engine) engine.onPlace(timer.getElapsed());
    if (!placed) {
      placed = true;
      ui.rotate.hidden = false;
      if (playlist.length && !current) play(defaultIndex >= 0 ? defaultIndex : playlist[0].index);
    }
    ui.setHint('Коснитесь пола, чтобы переставить');
  }

  ui.rotate.onclick = () => {
    anchor.rotation.y += Math.PI / 4;
    anchor.updateMatrixWorld(true);
  };
  ui.exit.onclick = () => session.end();

  // --- Кадр -------------------------------------------------------------------
  const size = new THREE.Vector2();
  renderer.setAnimationLoop((time, frame) => {
    timer.update(time);
    const dt = timer.getDelta();
    const refSpace = renderer.xr.getReferenceSpace();
    if (frame && hitSource) {
      const hits = frame.getHitTestResults(hitSource);
      const pose = hits.length ? hits[0].getPose(refSpace) : null;
      if (pose) {
        if (!reticle.visible && gltfScene && !placed) ui.setHint('Коснитесь экрана, чтобы поставить модель');
        reticle.visible = true;
        reticle.matrix.fromArray(pose.transform.matrix);
        if (opts.autoPlace && !placed && gltfScene && engine) place();
      } else {
        reticle.visible = false;
      }
    }
    if (mixer) mixer.update(dt);
    if (engine) {
      gltfScene.updateMatrixWorld(true);
      const margin = engine.contactMargin;
      if (sensor && placed && margin !== null) {
        let depth = null;
        if (frame && frame.getDepthInformation) {
          const pose = frame.getViewerPose(refSpace);
          const view = pose && pose.views[0];
          try {
            const info = view && frame.getDepthInformation(view);
            if (info) depth = { info, view };
          } catch (e) { depth = null; }
        }
        engine.setContacts(contactGlitch(sensor, realWorldDistance(anchor.position.y, depth), margin));
      } else {
        engine.setContacts([]);
      }
      renderer.getDrawingBufferSize(size);
      engine.update({ elapsed: timer.getElapsed(), dt, clipTime: current ? current.time : 0, loop: true, pxScale: size.y / 2 });
    }
    renderer.render(scene, camera);
  });

  // --- Выход ------------------------------------------------------------------
  session.addEventListener('end', () => {
    ended = true;
    renderer.setAnimationLoop(null);
    if (hitSource) hitSource.cancel();
    ui.root.removeEventListener('beforexrselect', onBeforeSelect);
    if (engine) engine.dispose();
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) [].concat(o.material).forEach((m) => {
        Object.values(m).forEach((v) => { if (v && v.isTexture) v.dispose(); });
        m.dispose();
      });
    });
    renderer.dispose();
    renderer.domElement.remove();
    ui.hide();
    opts.onEnd && opts.onEnd();
  });

  return {
    end: () => session.end(),
    get engine() { return engine; },
    setPresets(list) {
      presets = list || [];
      if (engine) engine.setPresets(presets);
      renderRail();
    },
    setActive(ids) {
      activeIds = [...ids];
      if (engine) engine.setActive(activeIds, timer.getElapsed());
      ui.syncEffects(isOn);
    },
  };
}
