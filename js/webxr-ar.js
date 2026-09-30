// AR внутри страницы: WebXR (immersive-ar) + three.js.
//
// SceneView Web не отдаёт в JS свой WebXR, а системные просмотрщики
// (Scene Viewer, Quick Look) не позволяют добавить свои кнопки. Поэтому AR-режим
// рисует three.js: hit-test находит пол, касание ставит модель, поверх камеры
// (dom-overlay) — анимации и иконки эффектов.
//
// Анимации — только проверенные оператором анимации каталога (playlist);
// клипы, встроенные в файл модели, не проверены и не показываются (руководство
// API, раздел 5). Эффекты — по контракту holo-web (решение 0031): глитч по
// багам — дорожки сервиса; касание с реальным миром, дождь, мерцание,
// материализация — считаются здесь, в реальном времени.
//
// Работает там, где есть WebXR AR: Chrome на Android с ARCore. В Safari на iOS
// WebXR нет — там остаётся Quick Look (js/ar.js).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { ContactSensor, contactGlitch, realWorldDistance } from './effects/contact.js';
import { HoloEffects, applyDefinitions } from './effects/holo-effects.js';
import { strip } from './effects/look.js';

const FADE_S = 0.25;

export async function isSupported() {
  if (!navigator.xr || !navigator.xr.isSessionSupported) return false;
  try { return await navigator.xr.isSessionSupported('immersive-ar'); } catch (e) { return false; }
}

// Иконки эффектов в AR: [ключ образа, подпись, svg-путь].
const FX_ICONS = [
  ['bugs', 'Баги анимации', '<path d="M4 4h6v6H4zM14 14h6v6h-6zM14 4h6v3h-6zM4 17h3v3H4z"/><path d="M10 10l4 4" stroke-dasharray="2 2"/>'],
  ['contact', 'Касание предметов', '<path d="M8 13V5a1.5 1.5 0 0 1 3 0v6M11 11V4a1.5 1.5 0 0 1 3 0v7M14 11V6a1.5 1.5 0 0 1 3 0v8c0 4-2.5 6-6 6s-5-2-6.5-5L3 11a1.5 1.5 0 0 1 2.5-1.5L8 13"/>'],
  ['shimmer', 'Мерцание', '<path d="M12 2l1.8 5.5L19 9l-5.2 1.6L12 16l-1.8-5.4L5 9l5.2-1.5z"/><path d="M19 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>'],
  ['rain', 'Дождь', '<path d="M7 3l-2 5M12 3l-2 5M17 3l-2 5M9 12l-2 5M14 12l-2 5M19 12l-2 5"/>'],
  ['materialize', 'Появление', '<path d="M4 20h16M6 16h12M8 12h8M10 8h4M11.5 4h1"/>'],
];

// opts: {
//   title,
//   model: Promise<{ buffer, playlist: [{ index, name, animation_id, clip }], defaultIndex }>,
//   effects: { definitions, model (modelEffects()), look, onLook(look) } | null,
//   onStart(), onEnd()
// }
// Вызывать прямо из обработчика нажатия: requestSession требует жеста пользователя.
export async function start(opts) {
  const $ = (id) => document.getElementById(id);
  const overlay = $('xr-overlay');
  let ended = false;
  overlay.hidden = false;
  $('xr-title').textContent = opts.title || '';
  setHint('Запуск AR…');

  let session;
  try {
    session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
      // depth-sensing — для касания с реальными предметами; нет — останется пол.
      optionalFeatures: ['dom-overlay', 'local-floor', 'depth-sensing'],
      domOverlay: { root: overlay },
      depthSensing: { usagePreference: ['cpu-optimized'], dataFormatPreference: ['luminance-alpha', 'float32'] },
    });
  } catch (e) {
    overlay.hidden = true;
    throw e;
  }
  opts.onStart && opts.onStart();

  // --- Сцена ----------------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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
    new THREE.MeshBasicMaterial({ color: 0x63e6ff, transparent: true, opacity: 0.9 })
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
    .catch(() => setHint('Это устройство не умеет искать поверхности (hit-test).'));

  // --- Эффекты ----------------------------------------------------------------
  const fx = opts.effects;
  let look = fx ? fx.look : null;
  let effects = null, sensor = null;

  function applyLook() {
    if (!effects || !look) return;
    effects.setPalette(look.palette.color, look.palette.color2);
    effects.setGlitch(fx.model.glitchSettings, look.bugs.on);
    effects.setShimmer(look.shimmer.on ? strip(look.shimmer) : null);
    effects.setRain(look.rain.on ? strip(look.rain) : null, 1);
    renderFxIcons();
  }

  const fxEl = $('xr-fx');
  fxEl.textContent = '';
  function renderFxIcons() {
    fxEl.textContent = '';
    if (!fx) return;
    FX_ICONS.forEach(([key, label, svg]) => {
      if (key === 'bugs' && !fx.model.glitchSettings) return;
      if (key === 'contact' && !sensor) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'xr-fx';
      b.title = label;
      b.setAttribute('aria-label', label);
      const on = key === 'materialize' ? look.materialize.on : look[key].on;
      b.setAttribute('aria-pressed', String(on));
      // svg — константа из FX_ICONS выше, не внешние данные.
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${svg}</svg>`;
      b.addEventListener('click', () => {
        look = { ...look, preset: 'custom', [key]: { ...look[key], on: !look[key].on } };
        fx.onLook && fx.onLook(look);
        applyLook();
        if (key === 'materialize' && look.materialize.on && placed) effects.materialize(timer.getElapsed(), look.materialize.duration_s);
      });
      fxEl.appendChild(b);
    });
  }

  // --- Модель -----------------------------------------------------------------
  let mixer = null, clips = [], playlist = [], current = null, currentIndex = -1, gltfScene = null, placed = false;
  let defaultIndex = -1;
  setHint('Загрузка модели…');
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
        buildClipButtons();
      } else {
        setNote('Проверенных анимаций для этой модели пока нет.');
      }
      if (fx) {
        const palette = applyDefinitions(fx.definitions);
        effects = new HoloEffects(gltfScene);
        effects.setPalette(palette.color, palette.color2);
        applyLook();
        fx.model.contactPoints().then((set) => {
          if (!set || ended) return;
          sensor = new ContactSensor(set, gltfScene);
          renderFxIcons();
        });
      }
      setHint(reticle.visible ? 'Коснитесь экрана, чтобы поставить модель' : 'Медленно ведите телефоном, чтобы найти пол');
    })
    .catch(() => setHint('Не удалось загрузить модель в AR.'));

  // --- Кнопки анимаций ------------------------------------------------------------
  const clipsEl = $('xr-clips');
  clipsEl.textContent = '';
  const buttons = [];

  function buildClipButtons() {
    playlist.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'xr-clip xr-clip--catalog';
      b.textContent = p.name;
      b.setAttribute('aria-pressed', 'false');
      b._index = p.index;
      b.addEventListener('click', () => play(p.index));
      buttons.push(b);
      clipsEl.appendChild(b);
    });
    const stop = document.createElement('button');
    stop.type = 'button';
    stop.className = 'xr-clip xr-clip--stop';
    stop.textContent = '■';
    stop.setAttribute('aria-label', 'Остановить анимацию');
    stop.addEventListener('click', () => play(-1));
    clipsEl.appendChild(stop);
    $('xr-panel').hidden = false;
  }

  function play(index) {
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b._index === index)));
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
    if (effects) {
      effects.setTrack(null);
      const entry = playlist.find((p) => p.index === index);
      if (entry && entry.animation_id && fx.model.glitchSettings) {
        fx.model.trackFor(entry.animation_id, entry.clip).then((track) => {
          if (currentIndex === index && effects) effects.setTrack(track);
        });
      }
    }
  }

  function onBeforeSelect(e) {
    if (e.target.closest && e.target.closest('button, .xr-panel, .xr-top, .xr-fx-bar')) e.preventDefault();
  }
  overlay.addEventListener('beforexrselect', onBeforeSelect);

  const camPos = new THREE.Vector3();
  session.addEventListener('select', () => {
    if (!reticle.visible || !gltfScene) return;
    anchor.position.setFromMatrixPosition(reticle.matrix);
    renderer.xr.getCamera().getWorldPosition(camPos);
    anchor.rotation.set(0, Math.atan2(camPos.x - anchor.position.x, camPos.z - anchor.position.z), 0);
    anchor.visible = true;
    sun.target.position.copy(anchor.position);
    sun.position.copy(anchor.position).add(new THREE.Vector3(0.6, 3, 1.2));
    if (effects) {
      anchor.updateMatrixWorld(true);
      effects.refreshBounds();
      if (look && look.materialize.on) effects.materialize(timer.getElapsed(), look.materialize.duration_s);
    }
    if (!placed) {
      placed = true;
      if (playlist.length && !current) play(defaultIndex >= 0 ? defaultIndex : playlist[0].index);
    }
    setHint('Коснитесь пола, чтобы переставить');
  });

  $('xr-exit').onclick = () => session.end();

  // --- Кадр -------------------------------------------------------------------
  const timer = new THREE.Timer();
  renderer.setAnimationLoop((time, frame) => {
    timer.update(time);
    const refSpace = renderer.xr.getReferenceSpace();
    if (frame && hitSource) {
      const hits = frame.getHitTestResults(hitSource);
      const pose = hits.length ? hits[0].getPose(refSpace) : null;
      if (pose) {
        if (!reticle.visible && gltfScene && !placed) setHint('Коснитесь экрана, чтобы поставить модель');
        reticle.visible = true;
        reticle.matrix.fromArray(pose.transform.matrix);
      } else {
        reticle.visible = false;
      }
    }
    if (mixer) mixer.update(timer.getDelta());
    else timer.getDelta();
    if (effects) {
      gltfScene.updateMatrixWorld(true);
      if (sensor && placed && look.contact.on) {
        let depth = null;
        if (frame && frame.getDepthInformation) {
          const pose = frame.getViewerPose(refSpace);
          const view = pose && pose.views[0];
          try {
            const info = view && frame.getDepthInformation(view);
            if (info) depth = { info, view };
          } catch (e) { depth = null; }
        }
        effects.setContacts(contactGlitch(sensor, realWorldDistance(anchor.position.y, depth), look.contact.margin_m));
      } else {
        effects.setContacts([]);
      }
      effects.update(current ? current.time : 0, true, timer.getElapsed());
    }
    renderer.render(scene, camera);
  });

  // --- Выход ------------------------------------------------------------------
  session.addEventListener('end', () => {
    ended = true;
    renderer.setAnimationLoop(null);
    if (hitSource) hitSource.cancel();
    overlay.removeEventListener('beforexrselect', onBeforeSelect);
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) [].concat(o.material).forEach((m) => {
        Object.values(m).forEach((v) => { if (v && v.isTexture) v.dispose(); });
        m.dispose();
      });
    });
    renderer.dispose();
    renderer.domElement.remove();
    clipsEl.textContent = '';
    fxEl.textContent = '';
    $('xr-panel').hidden = true;
    setNote('');
    overlay.hidden = true;
    opts.onEnd && opts.onEnd();
  });

  function setHint(text) {
    $('xr-hint').textContent = text;
    $('xr-hint').hidden = !text;
  }
  function setNote(text) {
    const el = $('xr-note');
    if (!el) return;
    el.textContent = text;
    el.hidden = !text;
  }
}
