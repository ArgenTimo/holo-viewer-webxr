// Редактор голо-эффектов вне AR: живой предпросмотр модели (three.js, те же
// шейдеры, что в AR) и настройки образа. Эффекты, которые считает сервис
// (глитч по багам анимации), здесь только включаются: пороги — оператора.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { HoloEffects, applyDefinitions } from './holo-effects.js';
import { PRESETS, applyLook, lookHash, normalize, presetLook, surpriseLook } from './look.js';

const PAIRS = [
  ['#63e6ff', '#ff4fd8'], ['#3dff7a', '#b7ff3d'], ['#ff3df2', '#3de1ff'], ['#ffd36b', '#ff8a3d'],
  ['#8be9ff', '#ffffff'], ['#b18cff', '#5cf2ff'], ['#ff6b6b', '#ffd93d'], ['#7cffcb', '#3d8bff'],
];

const pct = (v) => `${Math.round(v * 100)}%`;
const SHIMMER = [
  ['hologram', 'Голограмма', 0, 1, 0.05, pct],
  ['rim', 'Свечение контура', 0, 1, 0.05, pct],
  ['flicker', 'Мерцание', 0, 1, 0.05, pct],
  ['opacity', 'Непрозрачность', 0.1, 1, 0.05, pct],
  ['glitter', 'Глиттер', 0, 1, 0.01, (v) => (v === 0 ? 'нет' : v < 0.2 ? `${pct(v)} · единичные` : pct(v))],
  ['glitter_px', 'Размер искры', 1, 3, 1, (v) => `${v} px`],
  ['sweep_every_s', 'Полоса: как часто', 0, 30, 0.5, (v) => (v === 0 ? 'никогда' : `~${v} с`)],
  ['sweep_height_m', 'Полоса: высота', 0.01, 0.4, 0.01, (v) => `${Math.round(v * 100)} см`],
  ['sweep_speed_m_s', 'Полоса: скорость', 0.2, 5, 0.1, (v) => `${v.toFixed(1)} м/с`],
  ['sweep_strength', 'Полоса: сила', 0, 1, 0.05, pct],
];
const STYLE = [
  ['tint', 'Окраска поверхности', 0, 1, 0.05, pct],
  ['scanlines_per_m', 'Частота сканлиний', 40, 400, 10, (v) => `${v}/м`],
  ['scanline_strength', 'Глубина сканлиний', 0, 1, 0.05, pct],
  ['glow', 'Свечение', 0, 1, 0.05, pct],
  ['pixel_px', 'Пиксель глитча', 1, 4, 1, (v) => `${v} px`],
];
const WIRE = [
  ['opacity', 'Видимость сетки', 0, 1, 0.01, (v) => (v === 0 ? 'только в полосе' : pct(v))],
  ['color_mix', 'Цвет', 0, 1, 0.05, (v) => (v === 0 ? 'основной' : v === 1 ? 'второй' : pct(v))],
  ['sweep_every_s', 'Полоса: как часто', 0, 30, 0.5, (v) => (v === 0 ? 'никогда' : `~${v} с`)],
  ['sweep_height_m', 'Полоса: высота', 0.02, 0.6, 0.01, (v) => `${Math.round(v * 100)} см`],
  ['sweep_speed_m_s', 'Полоса: скорость', 0.2, 5, 0.1, (v) => `${v.toFixed(1)} м/с`],
  ['sweep_glow', 'Полоса: яркость', 0, 1, 0.05, pct],
];
const RAIN = [
  ['intensity', 'Интенсивность', 0, 1, 0.01, (v) => `${pct(v)} · ${v < 0.1 ? 'пара капель' : v < 0.35 ? 'морось' : v < 0.6 ? 'дождь' : v < 0.85 ? 'сильный' : 'ливень'}`],
  ['speed_m_s', 'Скорость падения', 0.5, 8, 0.1, (v) => `${v.toFixed(1)} м/с`],
  ['streak_m', 'Хвост капли', 0.02, 0.4, 0.01, (v) => `${Math.round(v * 100)} см`],
  ['trickle', 'Стекание по телу', 0, 1, 0.05, pct],
  ['drop_px', 'Брызги', 1, 4, 1, (v) => `${v} px`],
];

export function open(opts) {
  let look = normalize(opts.look);
  const author = opts.effects.authorLook();
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  // --- Каркас ---------------------------------------------------------------------
  const root = el('div', 'fx-editor');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Редактор голо-эффектов');
  const stage = el('div', 'fx-editor__stage');
  const canvas = el('canvas');
  stage.appendChild(canvas);
  const stageBar = el('div', 'fx-editor__stagebar');
  stage.appendChild(stageBar);
  const panel = el('div', 'fx-editor__panel');
  const head = el('div', 'fx-editor__head');
  head.appendChild(el('strong', '', 'Голо-эффекты'));
  const close = el('button', 'btn btn--sm btn--ghost', 'Готово');
  close.type = 'button';
  head.appendChild(close);
  panel.appendChild(head);
  const tabs = el('div', 'fx-tabs');
  const body = el('div', 'fx-editor__body');
  panel.appendChild(tabs);
  panel.appendChild(body);
  const foot = el('div', 'fx-editor__foot');
  const surprise = el('button', 'btn', '🎲 Удиви меня');
  const share = el('button', 'btn btn--primary', '🔗 Поделиться образом');
  [surprise, share].forEach((b) => { b.type = 'button'; foot.appendChild(b); });
  panel.appendChild(foot);
  root.appendChild(stage);
  root.appendChild(panel);
  document.body.appendChild(root);
  document.body.classList.add('fx-editor-open');

  // --- Предпросмотр -------------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0f16);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 50);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(1.5, 3, 2);
  scene.add(sun);
  const grid = new THREE.GridHelper(6, 30, 0x2a3a55, 0x1a2436);
  scene.add(grid);

  let effects = null, mixer = null, action = null, clips = [], playlist = [], modelHeight = 1.7;
  const timer = new THREE.Timer();
  let yaw = 0.6, pitch = 0.12, dist = 3.2, dragging = false, lastX = 0, lastY = 0, idle = 0;

  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(stage);

  canvas.addEventListener('pointerdown', (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    yaw -= (e.clientX - lastX) * 0.008;
    pitch = Math.min(0.9, Math.max(-0.2, pitch + (e.clientY - lastY) * 0.005));
    lastX = e.clientX; lastY = e.clientY; idle = 0;
  });
  canvas.addEventListener('pointerup', () => { dragging = false; });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); dist = Math.min(8, Math.max(1, dist * (1 + Math.sign(e.deltaY) * 0.1))); }, { passive: false });

  opts.model.then((m) => new Promise((resolve, reject) => new GLTFLoader().parse(m.buffer, '', (g) => resolve({ g, m }), reject)))
    .then(({ g, m }) => {
      if (!root.isConnected) return;
      const model = g.scene;
      model.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
      scene.add(model);
      const box = new THREE.Box3().setFromObject(model);
      modelHeight = Math.max(0.3, box.max.y - box.min.y);
      dist = modelHeight * 1.9;
      clips = g.animations;
      playlist = (m.playlist || []).filter((p) => clips[p.index]);
      applyDefinitions(opts.definitions);
      effects = new HoloEffects(model);
      effects.refreshBounds();
      apply();
      effects.materialize(timer.getElapsed(), look.materialize.duration_s);
      if (playlist.length) {
        mixer = new THREE.AnimationMixer(model);
        buildClipBar();
        playClip(m.defaultIndex >= 0 ? m.defaultIndex : playlist[0].index);
      } else {
        stageBar.appendChild(el('span', 'muted', 'Проверенных анимаций нет — модель в позе покоя'));
      }
    })
    .catch(() => stageBar.appendChild(el('span', 'muted', 'Модель ещё грузится или не открылась')));

  function buildClipBar() {
    const replay = el('button', 'btn btn--sm btn--ghost', '✦ Появление');
    replay.type = 'button';
    replay.addEventListener('click', () => effects && effects.materialize(timer.getElapsed(), look.materialize.duration_s));
    stageBar.appendChild(replay);
    playlist.forEach((p) => {
      const b = el('button', 'btn btn--sm btn--ghost clip-btn', p.name);
      b.type = 'button';
      b._index = p.index;
      b.addEventListener('click', () => playClip(p.index));
      stageBar.appendChild(b);
    });
  }

  function playClip(index) {
    if (!mixer) return;
    if (action) action.stop();
    action = mixer.clipAction(clips[index]).reset().setLoop(THREE.LoopRepeat, Infinity).play();
    stageBar.querySelectorAll('.clip-btn').forEach((b) => b.setAttribute('aria-pressed', String(b._index === index)));
    effects.setTrack(null);
    const entry = playlist.find((p) => p.index === index);
    if (entry && entry.animation_id && opts.effects.glitchSettings) {
      opts.effects.trackFor(entry.animation_id, entry.clip).then((t) => { if (action && action.getClip() === clips[index]) effects.setTrack(t); });
    }
  }

  let frame = 0;
  (function loop() {
    frame = requestAnimationFrame(loop);
    timer.update();
    const dt = timer.getDelta();
    if (!dragging) { idle += dt; if (idle > 2) yaw += dt * 0.25; }
    const cy = modelHeight * 0.55;
    camera.position.set(Math.sin(yaw) * Math.cos(pitch) * dist, cy + Math.sin(pitch) * dist, Math.cos(yaw) * Math.cos(pitch) * dist);
    camera.lookAt(0, cy, 0);
    if (mixer) mixer.update(dt);
    if (effects) {
      scene.updateMatrixWorld(true);
      effects.update(action ? action.time : 0, true, timer.getElapsed());
    }
    renderer.render(scene, camera);
  })();

  // --- Применить образ ------------------------------------------------------------
  let saveTimer = 0;
  function apply() {
    if (effects) applyLook(effects, look, opts.effects.glitchSettings);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => opts.onLook(look), 250);
  }
  function change(next, rerender = false) {
    look = normalize(next);
    apply();
    if (rerender) showTab(currentTab);
  }

  // --- Вкладки --------------------------------------------------------------------
  const TABS = [
    ['looks', 'Образы'], ['palette', 'Стиль'], ['shimmer', 'Мерцание'], ['wireframe', 'Сетка'], ['rain', 'Дождь'],
    ['appear', 'Появление'], ['contact', 'Касание'], ['bugs', 'Баги'],
  ];
  let currentTab = 'looks';
  TABS.forEach(([id, label]) => {
    const t = el('button', 'fx-tab', label);
    t.type = 'button';
    t.dataset.tab = id;
    t.addEventListener('click', () => showTab(id));
    tabs.appendChild(t);
  });

  function toggle(label, on, onChange, hint) {
    const row = el('label', 'fx-toggle');
    const input = el('input');
    input.type = 'checkbox';
    input.checked = on;
    input.addEventListener('change', () => onChange(input.checked));
    row.appendChild(input);
    row.appendChild(el('span', '', label));
    const wrap = el('div', 'fx-field');
    wrap.appendChild(row);
    if (hint) wrap.appendChild(el('p', 'muted fx-hint', hint));
    return wrap;
  }
  function sliders(group, spec) {
    const wrap = el('div', 'fx-sliders');
    spec.forEach(([key, label, lo, hi, step, fmt]) => {
      const row = el('label', 'fx-slider');
      const top = el('span', 'fx-slider__top');
      top.appendChild(el('span', '', label));
      const value = el('span', 'fx-slider__value', fmt(look[group][key]));
      top.appendChild(value);
      const input = el('input');
      Object.assign(input, { type: 'range', min: lo, max: hi, step, value: look[group][key] });
      input.addEventListener('input', () => {
        const v = Number(input.value);
        value.textContent = fmt(v);
        change({ ...look, preset: 'custom', [group]: { ...look[group], [key]: v } });
      });
      row.appendChild(top);
      row.appendChild(input);
      wrap.appendChild(row);
    });
    return wrap;
  }

  function showTab(id) {
    currentTab = id;
    tabs.querySelectorAll('.fx-tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === id)));
    body.textContent = '';
    if (id === 'looks') {
      const grid = el('div', 'fx-presets');
      const cards = author ? [{ id: 'author', name: 'Авторский', emoji: '🎬', make: () => normalize({ ...look, ...author, preset: 'author' }) }] : [];
      PRESETS.forEach((p) => cards.push({ id: p.id, name: p.name, emoji: p.emoji, make: () => presetLook(p.id) }));
      cards.forEach((c) => {
        const b = el('button', 'fx-preset');
        b.type = 'button';
        b.setAttribute('aria-pressed', String(look.preset === c.id));
        b.appendChild(el('span', 'fx-preset__emoji', c.emoji));
        b.appendChild(el('span', '', c.name));
        b.addEventListener('click', () => {
          const next = c.make();
          next.bugs = look.bugs; next.contact = look.contact; next.materialize = look.materialize;
          change(next, true);
          if (effects) effects.materialize(timer.getElapsed(), look.materialize.duration_s);
        });
        grid.appendChild(b);
      });
      body.appendChild(grid);
      body.appendChild(el('p', 'muted fx-hint', 'Образ — это палитра и настройки всех эффектов. Поделитесь им ссылкой: друг откроет модель в том же стиле.'));
    }
    if (id === 'palette') {
      const pairs = el('div', 'fx-pairs');
      PAIRS.forEach(([a, b]) => {
        const sw = el('button', 'fx-pair');
        sw.type = 'button';
        sw.style.background = `linear-gradient(135deg, ${a} 0 50%, ${b} 50% 100%)`;
        sw.setAttribute('aria-label', `${a} и ${b}`);
        sw.addEventListener('click', () => change({ ...look, preset: 'custom', palette: { color: a, color2: b } }, true));
        pairs.appendChild(sw);
      });
      body.appendChild(pairs);
      ['color', 'color2'].forEach((key, i) => {
        const row = el('label', 'fx-color');
        row.appendChild(el('span', '', i ? 'Второй цвет' : 'Основной цвет'));
        const input = el('input');
        input.type = 'color';
        input.value = look.palette[key];
        input.addEventListener('input', () => change({ ...look, preset: 'custom', palette: { ...look.palette, [key]: input.value } }));
        row.appendChild(input);
        body.appendChild(row);
      });
      body.appendChild(el('p', 'muted fx-hint', 'Один вид на все эффекты: мерцание, глитч на багах и касаниях, дождь и сетка рисуются этой палитрой и этими сканлиниями.'));
      body.appendChild(sliders('style', STYLE));
    }
    if (id === 'wireframe') {
      body.appendChild(toggle('Сетка включена', look.wireframe.on, (on) => change({ ...look, preset: 'custom', wireframe: { ...look.wireframe, on } }),
        'Полигональная сетка модели цветом палитры; по ней проходит полоса света — подсвечивает, не глитчит.'));
      const dir = el('div', 'fx-seg');
      [['down', 'Полоса ↓'], ['up', 'Полоса ↑']].forEach(([v, label]) => {
        const b = el('button', '', label);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(look.wireframe.sweep_direction === v));
        b.addEventListener('click', () => change({ ...look, preset: 'custom', wireframe: { ...look.wireframe, sweep_direction: v } }, true));
        dir.appendChild(b);
      });
      body.appendChild(dir);
      body.appendChild(sliders('wireframe', WIRE));
    }
    if (id === 'shimmer') {
      body.appendChild(toggle('Мерцание включено', look.shimmer.on, (on) => change({ ...look, preset: 'custom', shimmer: { ...look.shimmer, on } })));
      const dir = el('div', 'fx-seg');
      [['down', 'Полоса ↓'], ['up', 'Полоса ↑']].forEach(([v, label]) => {
        const b = el('button', '', label);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(look.shimmer.sweep_direction === v));
        b.addEventListener('click', () => change({ ...look, preset: 'custom', shimmer: { ...look.shimmer, sweep_direction: v } }, true));
        dir.appendChild(b);
      });
      body.appendChild(dir);
      body.appendChild(sliders('shimmer', SHIMMER));
    }
    if (id === 'rain') {
      body.appendChild(toggle('Дождь включён', look.rain.on, (on) => change({ ...look, preset: 'custom', rain: { ...look.rain, on } }),
        'В AR дождь включается иконкой 🌧 — его можно ещё и связать с погодой.'));
      body.appendChild(sliders('rain', RAIN));
    }
    if (id === 'appear') {
      body.appendChild(toggle('Модель материализуется при появлении', look.materialize.on,
        (on) => change({ ...look, materialize: { ...look.materialize, on } }), 'Собирается из голо-пикселей снизу вверх, когда вы ставите её в AR. Лучший момент для видео.'));
      body.appendChild(sliders('materialize', [['duration_s', 'Длительность', 0.4, 4, 0.1, (v) => `${v.toFixed(1)} с`]]));
      const replay = el('button', 'btn', '▶ Показать');
      replay.type = 'button';
      replay.addEventListener('click', () => effects && effects.materialize(timer.getElapsed(), look.materialize.duration_s));
      body.appendChild(replay);
    }
    if (id === 'contact') {
      if (!opts.effects.hasContactPoints) {
        body.appendChild(el('p', 'muted', 'Для этой модели сервис ещё не посчитал точки касания — касание в AR не сработает.'));
      }
      body.appendChild(toggle('Глитч при касании реальных предметов', look.contact.on,
        (on) => change({ ...look, contact: { ...look.contact, on } }),
        'Работает в AR: там, где модель уходит в пол, стол или стену, появляется глитч. На телефонах с датчиком глубины — со всеми предметами, иначе — с полом.'));
      body.appendChild(sliders('contact', [['margin_m', 'Зазор касания', 0, 0.1, 0.005, (v) => `${Math.round(v * 100)} см`]]));
    }
    if (id === 'bugs') {
      if (!opts.effects.glitchSettings) {
        body.appendChild(el('p', 'muted', 'Для этой модели глитч по багам не включён на сервисе.'));
      } else {
        body.appendChild(toggle('Закрывать баги анимации голо-глитчем', look.bugs.on, (on) => change({ ...look, bugs: { on } }),
          'Места, где анимация ломает модель, находит сервис; его настройки задал автор модели и здесь не меняются.'));
      }
    }
  }
  showTab('looks');

  // --- Низ -------------------------------------------------------------------------
  surprise.addEventListener('click', () => {
    change(surpriseLook(look), true);
    if (effects) effects.materialize(timer.getElapsed(), look.materialize.duration_s);
  });
  share.addEventListener('click', () => {
    const url = opts.shareUrl() + lookHash(look);
    const done = () => { share.textContent = '✓ Ссылка скопирована'; setTimeout(() => { share.textContent = '🔗 Поделиться образом'; }, 1800); };
    if (navigator.share && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
      navigator.share({ title: `${opts.title} — мой голо-образ`, url }).catch(() => {});
      return;
    }
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(done, () => window.prompt('Скопируйте ссылку:', url));
  });

  function shut() {
    cancelAnimationFrame(frame);
    ro.disconnect();
    clearTimeout(saveTimer);
    opts.onLook(look);
    renderer.dispose();
    root.remove();
    document.body.classList.remove('fx-editor-open');
    document.removeEventListener('keydown', onKey);
  }
  function onKey(e) { if (e.key === 'Escape') shut(); }
  close.addEventListener('click', shut);
  document.addEventListener('keydown', onKey);
}
