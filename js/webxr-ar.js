// AR внутри страницы: WebXR (immersive-ar) + three.js.
//
// SceneView Web не отдаёт в JS свой WebXR, а системные просмотрщики
// (Scene Viewer, Quick Look) не позволяют добавить свои кнопки. Поэтому AR-режим
// рисует three.js: hit-test находит пол, касание ставит модель, поверх камеры
// (dom-overlay) — кнопки анимаций.
//
// Работает там, где есть WebXR AR: Chrome на Android с ARCore. В Safari на iOS
// WebXR нет — там остаётся Quick Look (js/ar.js).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const FADE_S = 0.25;

export async function isSupported() {
  if (!navigator.xr || !navigator.xr.isSessionSupported) return false;
  try { return await navigator.xr.isSessionSupported('immersive-ar'); } catch (e) { return false; }
}

// opts: {
//   title,
//   model: Promise<{ buffer: ArrayBuffer, embeddedCount: number }>,
//   onStart(), onEnd()
// }
// Вызывать прямо из обработчика нажатия: requestSession требует жеста пользователя,
// поэтому сессия запрашивается раньше, чем разбирается модель.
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
      optionalFeatures: ['dom-overlay', 'local-floor'],
      domOverlay: { root: overlay },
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

  // Модель и тень под ней живут в одной группе: её и переставляем.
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

  // --- Модель -----------------------------------------------------------------
  let mixer = null, clips = [], current = null, gltfScene = null, placed = false;
  setHint('Загрузка модели…');
  opts.model
    .then(({ buffer, embeddedCount }) => new Promise((resolve, reject) => {
      new GLTFLoader().parse(buffer, '', (gltf) => resolve({ gltf, embeddedCount }), reject);
    }))
    .then(({ gltf, embeddedCount }) => {
      if (ended) return;
      gltfScene = gltf.scene;
      gltfScene.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          // Кости уводят меш за пределы исходного bbox — не отсекать его по нему.
          o.frustumCulled = false;
        }
      });
      anchor.add(gltfScene);
      clips = gltf.animations;
      if (clips.length) {
        mixer = new THREE.AnimationMixer(gltfScene);
        buildClipButtons(clips, embeddedCount);
      }
      setHint(reticle.visible ? 'Коснитесь экрана, чтобы поставить модель' : 'Медленно ведите телефоном, чтобы найти пол');
    })
    .catch(() => setHint('Не удалось загрузить модель в AR.'));

  // --- Кнопки -----------------------------------------------------------------
  const clipsEl = $('xr-clips');
  clipsEl.textContent = '';
  const buttons = [];

  function buildClipButtons(list, embeddedCount) {
    list.forEach((clip, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'xr-clip' + (i >= embeddedCount ? ' xr-clip--catalog' : '');
      b.textContent = clip.name || 'Клип ' + (i + 1);
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => play(i));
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

  function play(i) {
    buttons.forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
    const next = i >= 0 ? mixer.clipAction(clips[i]) : null;
    if (current && current !== next) current.fadeOut(FADE_S);
    if (next) {
      next.reset().setLoop(THREE.LoopRepeat, Infinity).setEffectiveWeight(1);
      if (current && current !== next) next.fadeIn(FADE_S);
      next.play();
    }
    current = next;
  }

  // Касания по кнопкам не должны переставлять модель: гасим select для оверлея.
  function onBeforeSelect(e) {
    if (e.target.closest && e.target.closest('button, .xr-panel, .xr-top')) e.preventDefault();
  }
  overlay.addEventListener('beforexrselect', onBeforeSelect);

  const camPos = new THREE.Vector3();
  session.addEventListener('select', () => {
    if (!reticle.visible || !gltfScene) return;
    anchor.position.setFromMatrixPosition(reticle.matrix);
    // Лицом к зрителю: glTF-модели смотрят вдоль +Z.
    renderer.xr.getCamera().getWorldPosition(camPos);
    anchor.rotation.set(0, Math.atan2(camPos.x - anchor.position.x, camPos.z - anchor.position.z), 0);
    anchor.visible = true;
    sun.target.position.copy(anchor.position);
    sun.position.copy(anchor.position).add(new THREE.Vector3(0.6, 3, 1.2));
    if (!placed) {
      placed = true;
      if (clips.length && !current) play(0);
    }
    setHint('Коснитесь пола, чтобы переставить');
  });

  $('xr-exit').onclick = () => session.end();

  // --- Кадр -------------------------------------------------------------------
  const timer = new THREE.Timer();
  renderer.setAnimationLoop((time, frame) => {
    timer.update(time);
    if (frame && hitSource) {
      const hits = frame.getHitTestResults(hitSource);
      const pose = hits.length ? hits[0].getPose(renderer.xr.getReferenceSpace()) : null;
      if (pose) {
        if (!reticle.visible && gltfScene && !placed) setHint('Коснитесь экрана, чтобы поставить модель');
        reticle.visible = true;
        reticle.matrix.fromArray(pose.transform.matrix);
      } else {
        reticle.visible = false;
      }
    }
    if (mixer) mixer.update(timer.getDelta());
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
    $('xr-panel').hidden = true;
    overlay.hidden = true;
    opts.onEnd && opts.onEnd();
  });

  function setHint(text) {
    $('xr-hint').textContent = text;
    $('xr-hint').hidden = !text;
  }
}
