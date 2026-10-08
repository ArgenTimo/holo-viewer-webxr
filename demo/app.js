// Holo — демо: выбрать модель, посмотреть с эффектами, поставить у себя в комнате.
//
// Модели, анимации и эффекты — из API holo-web (по умолчанию — тот же адрес,
// что у страницы: scripts/serve.py проксирует API). AR:
//   Android + Chrome + ARCore — прямо на странице (core/ar/session.js);
//   iPhone — Quick Look (эффекты и анимации там не переключить);
//   компьютер — QR-код на эту же модель;
//   везде — «Попробовать в браузере»: тот же AR в виртуальной комнате.
import * as Api from '../core/api.js';
import * as Platform from '../core/platform.js';
import { loadModel } from '../core/model-loader.js';
import { Preview } from '../core/preview.js';
import { presetsFromCatalog } from '../core/fx/presets.js';
import { iconSvg } from '../core/fx/icons.js';

const $ = (id) => document.getElementById(id);
const base = Api.resolveBase();

const state = {
  catalog: null,
  models: [],
  model: null,
  loaded: null,
  presets: [],
  active: [],
  touchedEffects: false,
  clip: -1,
  loadToken: 0,
  xr: 'browser',
  xrModule: null,
  inAr: false,
};

const preview = new Preview($('scene'));
preview.onActiveChange = (ids) => { state.active = ids; syncFxChips(); };

// --- Мелочи интерфейса -----------------------------------------------------------------

function toast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2400);
}

function showNotice(text, retry) {
  $('notice-text').textContent = text;
  $('notice').hidden = false;
  $('notice-retry').onclick = () => { $('notice').hidden = true; retry(); };
}

function loader(on, text, pct) {
  $('loader').hidden = !on;
  if (text) $('loader-text').textContent = text;
  $('loader-bar').style.width = (pct || 0) + '%';
}

// actions: [{ label, href?, onClick?, primary? }]
function modal(title, text, actions, qrText) {
  $('modal-title').textContent = title;
  $('modal-text').textContent = text;
  const qr = $('modal-qr');
  qr.hidden = !qrText;
  if (qrText) Platform.renderQr(qr, qrText);
  const box = $('modal-actions');
  box.textContent = '';
  for (const a of actions || []) {
    const el = document.createElement(a.href ? 'a' : 'button');
    el.className = 'btn ' + (a.primary ? 'btn-primary' : 'btn-ghost');
    el.textContent = a.label;
    if (a.href) { el.href = a.href; el.rel = 'noopener'; }
    else { el.type = 'button'; el.addEventListener('click', () => { closeModal(); a.onClick(); }); }
    box.appendChild(el);
  }
  $('modal').hidden = false;
  $('modal-close').focus();
}
function closeModal() { $('modal').hidden = true; }
$('modal-close').addEventListener('click', closeModal);
$('modal').addEventListener('click', (e) => { if (e.target === $('modal')) closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

function shareUrl() {
  const u = new URL(location.href);
  u.hash = '';
  u.search = '';
  if (state.model) u.searchParams.set('model', state.model.id);
  const api = new URLSearchParams(location.search).get('api');
  if (api) u.searchParams.set('api', api);
  return u.href;
}

// --- Модели -------------------------------------------------------------------------------

function renderModels() {
  const box = $('models');
  box.textContent = '';
  box.hidden = state.models.length < 2;
  for (const m of state.models) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'model-card';
    b.setAttribute('role', 'listitem');
    b.dataset.id = m.id;
    const thumb = document.createElement('span');
    thumb.className = 'thumb';
    const url = m.thumbnail && Api.safeUrl(m.thumbnail.url);
    if (url) thumb.style.backgroundImage = 'url("' + url.replace(/["\\]/g, encodeURIComponent) + '")';
    else thumb.textContent = (m.name || '?').trim().charAt(0).toUpperCase();
    const name = document.createElement('span');
    name.textContent = m.name || m.id;
    b.append(thumb, name);
    b.addEventListener('click', () => select(m));
    box.appendChild(b);
  }
}

function describe(m) {
  const parts = [];
  if (m.height_m) parts.push(String(m.height_m).replace('.', ',') + ' м');
  parts.push(m.rig_id ? 'с анимацией' : 'статичная');
  return parts.join(' · ');
}

async function select(m) {
  if (state.inAr) return;
  const token = ++state.loadToken;
  state.model = m;
  state.loaded = null;
  history.replaceState(null, '', shareUrl());
  document.title = (m.name || 'Модель') + ' — Holo';
  for (const b of $('models').children) b.setAttribute('aria-current', String(b.dataset.id === m.id));
  $('model-name').textContent = m.name || m.id;
  $('model-meta').textContent = describe(m);
  $('fx-group').hidden = true;
  $('anim-group').hidden = true;
  renderQualityChips(m);
  $('ar-btn').disabled = true;
  $('sim-btn').disabled = true;
  $('ar-note').hidden = true;
  loader(true, 'Загрузка модели…', 0);
  preview.unload();

  try {
    const loaded = await loadModel(m, state.catalog, (got, total) => {
      if (token !== state.loadToken) return;
      const pct = total ? Math.min(100, Math.round((got / total) * 100)) : 0;
      loader(true, total ? `Загрузка ${pct} % · ${Api.formatBytes(total)}` : `Загрузка… ${Api.formatBytes(got)}`, pct);
    });
    if (token !== state.loadToken) return;
    loader(true, 'Подготовка…', 100);
    preview.setPresets(state.presets);
    await preview.load(loaded);
    if (token !== state.loadToken) return;
    state.loaded = loaded;

    // Эффекты: выбранные пользователем сохраняются между моделями; в первый раз — первый доступный.
    const available = state.presets.filter((p) => preview.isAvailable(p));
    state.active = state.active.filter((id) => available.some((p) => p.id === id));
    if (!state.touchedEffects && !state.active.length && available[0]) state.active = [available[0].id];
    preview.setActive(state.active);
    renderFxChips(available);
    renderAnimChips(loaded);
    loader(false);
    $('stage-hint').hidden = false;
    setTimeout(() => { $('stage-hint').hidden = true; }, 4000);
    wireArButton();
  } catch (e) {
    if (token !== state.loadToken) return;
    loader(false);
    showNotice(e.message || 'Не удалось открыть модель.', () => select(m));
  }
}

// --- Эффекты и анимации на модели ------------------------------------------------------------

function renderFxChips(available) {
  const box = $('fx-chips');
  box.textContent = '';
  $('fx-group').hidden = !available.length;
  for (const p of available) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.dataset.id = p.id;
    // iconSvg — разметка из констант core/fx/icons.js.
    b.innerHTML = iconSvg(p.icon);
    b.append(document.createTextNode(p.name));
    b.addEventListener('click', () => {
      state.touchedEffects = true;
      state.active = state.active.includes(p.id) ? state.active.filter((x) => x !== p.id) : state.active.concat(p.id);
      preview.setActive(state.active);
      syncFxChips();
    });
    box.appendChild(b);
  }
  syncFxChips();
}

// Графика (holo-web, решение 0038): у модели есть лёгкие варианты текстур — выбор как в играх, запоминается.
function renderQualityChips(m) {
  const box = $('quality-chips');
  box.textContent = '';
  const has = (m.files || []).filter((f) => f.format === 'glb').length > 1;
  $('quality-group').hidden = !has;
  if (!has) return;
  const cur = Api.quality();
  for (const [id, label] of Api.QUALITIES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip text';
    b.textContent = id === 'auto' ? `авто (${(Api.QUALITIES.find(([q]) => q === Api.effectiveQuality('auto')) || [, ''])[1]})` : label;
    b.setAttribute('aria-pressed', String(id === cur));
    b.addEventListener('click', () => {
      if (id === Api.quality()) return;
      Api.setQuality(id);
      select(state.model);        // перезагрузить модель в выбранном качестве
    });
    box.appendChild(b);
  }
}

function syncFxChips() {
  for (const b of $('fx-chips').children) b.setAttribute('aria-pressed', String(state.active.includes(b.dataset.id)));
}

function renderAnimChips(loaded) {
  const box = $('anim-chips');
  box.textContent = '';
  $('anim-group').hidden = !loaded.playlist.length;
  const set = (index) => {
    state.clip = index;
    preview.play(index);
    for (const b of box.children) b.setAttribute('aria-pressed', String(Number(b.dataset.index) === index));
  };
  for (const p of loaded.playlist) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip text anim';
    b.dataset.index = String(p.index);
    b.textContent = p.name;
    b.addEventListener('click', () => set(p.index));
    box.appendChild(b);
  }
  if (loaded.playlist.length) {
    const stop = document.createElement('button');
    stop.type = 'button';
    stop.className = 'chip text anim';
    stop.dataset.index = '-1';
    stop.textContent = 'Стоп';
    stop.addEventListener('click', () => set(-1));
    box.appendChild(stop);
    set(loaded.defaultIndex);
  }
}

// --- AR ------------------------------------------------------------------------------------

function wireArButton() {
  const m = state.model;
  const btn = $('ar-btn');
  const sys = Platform.systemAr(m);
  $('sim-btn').disabled = false;
  btn.disabled = false;
  $('ar-btn-text').textContent = !Platform.isMobile && state.xr !== 'ok' ? 'Открыть на телефоне' : 'Смотреть у себя в комнате';
  if (Platform.isIOS && !sys.mode) {
    btn.disabled = true;
    $('ar-note').textContent = sys.note;
    $('ar-note').hidden = false;
  } else if (Platform.isIOS) {
    $('ar-note').textContent = 'На iPhone эффекты и анимации видны в «Попробовать в браузере».';
    $('ar-note').hidden = false;
  }
}

$('ar-btn').addEventListener('click', () => {
  const m = state.model;
  if (!m || !state.loaded) return;
  if (state.xr === 'ok') { startAr(false); return; }
  const sys = Platform.systemAr(m);
  if (Platform.isIOS) { if (sys.mode) Platform.launchSystemAr(sys, m); return; }
  if (Platform.isAndroid) { androidHelp(sys); return; }
  modal('Откройте на телефоне',
    'Наведите камеру телефона на код — откроется эта же модель, и её можно будет поставить у себя в комнате. Или посмотрите AR прямо здесь.',
    [{ label: 'Попробовать в браузере', onClick: () => startAr(true), primary: true }],
    shareUrl());
});

$('sim-btn').addEventListener('click', () => startAr(true));

function androidHelp(sys) {
  const b = Platform.androidBrowser();
  const viewer = sys.mode === 'sceneviewer' ? [{ label: 'Открыть в Google Scene Viewer', onClick: () => Platform.launchSystemAr(sys, state.model) }] : [];
  const sim = { label: 'Попробовать в браузере', onClick: () => startAr(true) };
  if (state.xr === 'browser') {
    modal('Откройте в Chrome',
      (b.inApp ? 'Во встроенном браузере приложения' : b.mi ? 'В браузере Mi' : 'В этом браузере') +
      ' AR не работает. Откройте эту же ссылку в Google Chrome.',
      [{ label: 'Открыть в Chrome', href: Platform.chromeIntentUrl(shareUrl()), primary: true }, ...viewer, sim]);
    return;
  }
  if (state.xr === 'insecure') {
    modal('Нужна защищённая ссылка', 'AR в браузере работает только по адресу https://. Откройте ссылку, которую вам прислали, целиком.', [...viewer, sim]);
    return;
  }
  modal('Нужны сервисы Google Play для AR',
    'Без них телефон не видит пол. Установите их в Google Play и вернитесь на эту страницу.',
    [{ label: 'Установить из Google Play', href: Platform.ARCORE_PLAY_URL, primary: true }, ...viewer, sim]);
}

async function startAr(sim) {
  if (state.inAr || !state.loaded) return;
  const xrSim = window.HoloXrSim;
  if (sim && !xrSim) { toast('Симулятор недоступен'); return; }
  state.inAr = true;
  if (sim) xrSim.install();
  preview.pause();
  const finish = () => {
    state.inAr = false;
    if (sim) xrSim.uninstall();
    preview.resume();
  };
  try {
    const xr = sim ? await import('../core/ar/session.js') : await (state.xrModule || import('../core/ar/session.js'));
    await xr.start({
      title: state.model.name || state.model.id,
      model: Promise.resolve(state.loaded),
      presets: state.presets,
      active: state.active,
      holo: state.loaded.holo,
      onActiveChange: (ids) => { state.active = ids; state.touchedEffects = true; preview.setActive(ids); syncFxChips(); },
      onEnd: finish,
    });
  } catch (e) {
    finish();
    if (sim) toast('Не удалось запустить AR в браузере');
    else androidHelp(Platform.systemAr(state.model));
  }
}

// Вернулись из Google Play — проверяем AR снова, без перезагрузки.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || state.xr === 'ok' || !Platform.isAndroid) return;
  state.xr = await Platform.webxrState();
  if (state.xr === 'ok') {
    state.xrModule = import('../core/ar/session.js');
    closeModal();
    toast('AR готов — можно смотреть у себя в комнате');
    if (state.model) wireArButton();
  }
});

// --- Старт ------------------------------------------------------------------------------------

async function boot() {
  loader(true, 'Загрузка каталога…', 0);
  Platform.webxrState().then((s) => {
    state.xr = Platform.isIOS ? 'browser' : s;
    // Модуль AR — заранее, чтобы запрос сессии успел, пока действует касание.
    if (state.xr === 'ok') state.xrModule = import('../core/ar/session.js');
    if (state.model && state.loaded) wireArButton();
  });
  try {
    const r = await Api.catalog(base);
    state.catalog = r.catalog;
  } catch (e) {
    loader(false);
    showNotice(Api.errorText(e), boot);
    return;
  }
  state.models = (state.catalog.models || []).filter(Api.isSupported);
  state.presets = presetsFromCatalog(state.catalog);
  if (!state.models.length) {
    loader(false);
    $('model-name').textContent = 'Скоро здесь появятся модели';
    $('model-meta').textContent = 'Каталог пока пуст';
    return;
  }
  renderModels();
  const wanted = new URLSearchParams(location.search).get('model');
  select(state.models.find((m) => m.id === wanted) || state.models[0]);
}

boot();
