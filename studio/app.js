// Holo Studio: собрать эффект, посмотреть его в AR-интерфейсе демо, сохранить в
// holo-web и вынести иконкой на панель AR.
//
// Просмотр — настоящая AR-сессия демо (core/ar/session.js) в симуляторе
// (core/sim/), показанная в рамке телефона: интерфейс и эффекты здесь те же,
// что увидит человек с телефоном. На панели AR — эффекты, отмеченные
// «В AR», в их порядке, и текущий, если его там нет.
import * as Api from '../core/api.js';
import { loadModel } from '../core/model-loader.js';
import { BUILTIN_PRESETS } from '../core/fx/presets.js';
import { iconSvg } from '../core/fx/icons.js';
import { newLayer } from '../core/fx/layers.js';
import { renderEditor } from './editor.js';
import * as Holo from './holo-web.js';

const $ = (id) => document.getElementById(id);
const base = Api.resolveBase();
const DRAFT_KEY = 'holo-studio.draft';
const clone = (v) => JSON.parse(JSON.stringify(v));

const state = {
  catalog: null,
  loaded: null,
  model: null,
  saved: [],          // эффекты из holo-web (listEffectPresets)
  doc: null,          // открытый эффект: { key, id?, name, icon, definition, version? }
  dirty: false,
  ctrl: null,
  viewerToken: 0,
  restarting: false,
};

function toast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function status(text, kind) {
  const s = $('save-status');
  s.textContent = text || '';
  s.className = 'status' + (kind ? ' ' + kind : '');
}

// --- Открытый эффект ------------------------------------------------------------------

function docFrom(p, asCopy) {
  return {
    key: asCopy || !p.id || !p.id.startsWith('fxp_') ? 'draft' : p.id,
    id: asCopy || !p.id || !p.id.startsWith('fxp_') ? undefined : p.id,
    name: p.name,
    icon: p.icon || 'star',
    version: asCopy ? undefined : p.version,
    definition: clone(p.definition),
  };
}

function asPreset(doc) {
  return { id: doc.key, name: doc.name || 'Без названия', icon: doc.icon, definition: doc.definition };
}

function openDoc(doc, { force } = {}) {
  if (!force && state.dirty && !confirm('В открытом эффекте есть несохранённые изменения. Открыть другой?')) return false;
  state.doc = doc;
  state.dirty = false;
  $('editor')._open = new Set([0]);
  renderAll();
  saveDraft();
  if (state.ctrl) {
    state.ctrl.setPresets(railPresets());
    state.ctrl.setActive([doc.key]);
  }
  return true;
}

function markDirty() {
  state.dirty = true;
  status(state.doc.id ? 'Есть несохранённые изменения' : 'Новый эффект — ещё не сохранён', 'dirty');
  saveDraft();
}

function saveDraft() {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ doc: state.doc, dirty: state.dirty })); } catch (e) { /* приватный режим */ }
}

function restoreDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    if (d && d.doc && d.doc.definition && Array.isArray(d.doc.definition.layers)) return d;
  } catch (e) { /* мусор */ }
  return null;
}

const hooks = {
  live: () => { markDirty(); },
  structure: () => { markDirty(); if (state.ctrl) state.ctrl.setPresets(railPresets()); renderLibrary(); },
  meta: () => { markDirty(); if (state.ctrl) state.ctrl.setPresets(railPresets()); renderLibrary(); },
  duplicate: () => {
    const copy = docFrom({ ...asPreset(state.doc), name: state.doc.name + ' — копия' }, true);
    if (openDoc(copy)) markDirty();
  },
};

// --- Панель AR в просмотре ---------------------------------------------------------------

function uiSaved() {
  return state.saved.filter((p) => p.in_ui).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

function railPresets() {
  const cur = state.doc ? asPreset(state.doc) : null;
  const list = uiSaved().map((p) => (cur && p.id === cur.id ? cur : { id: p.id, name: p.name, icon: p.icon, definition: p.definition }));
  if (cur && !list.some((p) => p.id === cur.id)) list.push(cur);
  return list;
}

// --- Библиотека ------------------------------------------------------------------------------

function libItem(p, opts) {
  const li = document.createElement('li');
  li.className = 'lib-item';
  const current = state.doc && ((opts.saved && state.doc.id === p.id) || (!opts.saved && state.doc.key === 'draft' && state.doc.from === p.id));
  li.setAttribute('aria-current', String(Boolean(current)));
  const ic = document.createElement('span');
  ic.className = 'lib-ic';
  ic.innerHTML = iconSvg(current ? state.doc.icon : p.icon); // константы core/fx/icons.js
  const text = document.createElement('span');
  text.className = 'lib-text';
  const b = document.createElement('b');
  b.textContent = current ? state.doc.name || 'Без названия' : p.name;
  const small = document.createElement('small');
  const layers = (current ? state.doc.definition : p.definition).layers.length;
  small.textContent = `${layers} ${layers === 1 ? 'слой' : layers < 5 ? 'слоя' : 'слоёв'}` + (opts.saved ? ` · v${p.version}` : '') + (current && state.dirty ? ' · изменён' : '');
  text.append(b, small);
  li.append(ic, text);
  const tools = document.createElement('span');
  tools.className = 'lib-tools';
  if (opts.saved) {
    if (p.in_ui) {
      for (const [label, d] of [['↑', -1], ['↓', 1]]) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = label;
        btn.title = d < 0 ? 'Выше на панели' : 'Ниже на панели';
        btn.addEventListener('click', (e) => { e.stopPropagation(); moveInUi(p.id, d); });
        tools.append(btn);
      }
    }
    const lab = document.createElement('label');
    lab.title = 'Показывать иконкой на панели AR в демо';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = Boolean(p.in_ui);
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => toggleUi(p.id, cb.checked));
    lab.append(cb, 'В AR');
    lab.addEventListener('click', (e) => e.stopPropagation());
    tools.append(lab);
  }
  li.append(tools);
  li.addEventListener('click', () => {
    if (opts.saved) openDoc(docFrom(p));
    else {
      const d = docFrom(p, true);
      d.from = p.id;
      openDoc(d);
    }
  });
  return li;
}

function renderLibrary() {
  const ui = uiSaved();
  const rest = state.saved.filter((p) => !p.in_ui);
  $('list-ui').replaceChildren(...ui.map((p) => libItem(p, { saved: true })));
  $('list-saved').replaceChildren(...rest.map((p) => libItem(p, { saved: true })));
  $('list-templates').replaceChildren(...BUILTIN_PRESETS.map((p) => libItem(p, { saved: false })));
  $('list-ui-empty').hidden = ui.length > 0;
  $('list-saved-empty').hidden = rest.length > 0 || !Holo.signedIn();
  $('list-saved-empty').textContent = 'Здесь появятся эффекты, сохранённые в holo-web.';
}

function renderAuth() {
  const who = Holo.signedIn();
  $('login-form').hidden = Boolean(who);
  $('who').hidden = !who;
  $('who-email').textContent = who || '';
  $('save-btn').disabled = !state.doc;
  $('save-btn').title = who ? '' : 'Сначала войдите под оператором holo-web';
}

function renderAll() {
  renderLibrary();
  renderAuth();
  if (state.doc) {
    const editorHooks = { ...hooks };
    if (state.doc.id) editorHooks.remove = removeCurrent;
    renderEditor($('editor'), state.doc, editorHooks);
    if (!state.dirty) status(state.doc.id ? `Сохранён в holo-web · v${state.doc.version}` : 'Черновик — ещё не сохранён');
  }
}

// --- holo-web ------------------------------------------------------------------------------

async function refreshSaved() {
  if (!Holo.signedIn()) { state.saved = []; renderAll(); return; }
  try {
    state.saved = await Holo.listPresets();
  } catch (e) {
    state.saved = [];
    toast(e.message);
  }
  renderAll();
  if (state.ctrl) state.ctrl.setPresets(railPresets());
}

async function saveCurrent() {
  if (!state.doc) return;
  if (!Holo.signedIn()) { $('login-email').focus(); status('Войдите, чтобы сохранить', 'err'); return; }
  if (!state.doc.name.trim()) { $('ed-name').focus(); status('Дайте эффекту название', 'err'); return; }
  $('save-btn').disabled = true;
  status('Сохраняю…');
  try {
    const r = await Holo.savePreset({ id: state.doc.id, name: state.doc.name.trim(), icon: state.doc.icon, definition: state.doc.definition });
    state.doc.id = r.id;
    state.doc.key = r.id;
    state.doc.version = r.version;
    delete state.doc.from;
    state.dirty = false;
    await refreshSaved();
    status(`Сохранён в holo-web · v${r.version}`);
    if (state.ctrl) { state.ctrl.setPresets(railPresets()); state.ctrl.setActive([state.doc.key]); }
    saveDraft();
  } catch (e) {
    status(e.message, 'err');
  } finally {
    $('save-btn').disabled = false;
  }
}

async function removeCurrent() {
  const d = state.doc;
  if (!d || !d.id || !confirm(`Удалить «${d.name}» из holo-web? Из демо он тоже пропадёт.`)) return;
  try {
    await Holo.deletePreset(d.id);
    toast('Удалён');
    await refreshSaved();
    openDoc(docFrom(BUILTIN_PRESETS[0], true), { force: true });
  } catch (e) { status(e.message, 'err'); }
}

async function pushUi(list) {
  const items = state.saved.map((p) => ({ id: p.id, in_ui: list.includes(p.id), order: Math.max(0, list.indexOf(p.id)) }));
  try {
    await Holo.setUi(items);
    await refreshSaved();
  } catch (e) { toast(e.message); await refreshSaved(); }
}

function toggleUi(id, on) {
  const list = uiSaved().map((p) => p.id).filter((x) => x !== id);
  if (on) list.push(id);
  pushUi(list);
}

function moveInUi(id, d) {
  const list = uiSaved().map((p) => p.id);
  const i = list.indexOf(id), j = i + d;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  pushUi(list);
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').hidden = true;
  try {
    await Holo.signIn($('login-email').value.trim(), $('login-password').value);
    $('login-password').value = '';
    await refreshSaved();
  } catch (err) {
    $('login-error').textContent = err.message;
    $('login-error').hidden = false;
  }
});
$('logout').addEventListener('click', () => { Holo.signOut(); refreshSaved(); });
$('save-btn').addEventListener('click', saveCurrent);
$('new-btn').addEventListener('click', () => {
  const d = { key: 'draft', name: 'Новый эффект', icon: 'sparkle', definition: { trigger: 'always', duration_s: 0, loop: false, layers: [newLayer('rim')] } };
  if (openDoc(d)) markDirty();
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveCurrent(); }
});
window.addEventListener('beforeunload', (e) => { if (state.dirty && state.doc.id) e.preventDefault(); });

// --- Просмотр ---------------------------------------------------------------------------------

function frameMsg(text) {
  $('frame-msg').textContent = text || '';
  $('frame-msg').hidden = !text;
}

async function startViewer() {
  const token = ++state.viewerToken;
  if (state.ctrl) {
    state.restarting = true;
    state.ctrl.end();
    await new Promise((r) => setTimeout(r, 50));
  }
  if (token !== state.viewerToken || !state.loaded) return;
  state.restarting = false;
  const sim = window.HoloXrSim;
  sim.install({ frame: $('frame') });
  frameMsg('');
  try {
    const xr = await import('../core/ar/session.js');
    const ctrl = await xr.start({
      title: state.model.name || state.model.id,
      model: Promise.resolve(state.loaded),
      presets: railPresets(),
      active: state.doc ? [state.doc.key] : [],
      holo: state.loaded.holo,
      autoPlace: true,
      onEnd: () => {
        if (state.ctrl === ctrl) state.ctrl = null;
        sim.uninstall();
        // ✕ или Esc в студии — просто перезапуск просмотра.
        if (!state.restarting && token === state.viewerToken) setTimeout(() => { if (token === state.viewerToken) startViewer(); }, 400);
      },
    });
    state.ctrl = ctrl;
  } catch (e) {
    sim.uninstall();
    frameMsg('Не удалось запустить просмотр: ' + (e.message || e));
  }
}

$('replay-btn').addEventListener('click', () => {
  if (!state.ctrl || !state.doc) return;
  state.ctrl.setActive([]);
  state.ctrl.setActive([state.doc.key]);
});

async function selectModel(m) {
  state.model = m;
  state.loaded = null;
  frameMsg('Загрузка модели…');
  if (state.ctrl) { state.restarting = true; state.ctrl.end(); }
  try {
    state.loaded = await loadModel(m, state.catalog, (got, total) => {
      if (total) frameMsg(`Загрузка модели… ${Math.round((got / total) * 100)} %`);
    });
    if (state.model !== m) return;
    startViewer();
  } catch (e) {
    frameMsg(e.message);
  }
}

// --- Старт -------------------------------------------------------------------------------------

async function boot() {
  const draft = restoreDraft();
  state.doc = draft ? draft.doc : docFrom(BUILTIN_PRESETS[1], true);
  state.dirty = draft ? draft.dirty : false;
  if (!draft) state.doc.from = BUILTIN_PRESETS[1].id;
  renderAll();
  refreshSaved();

  try {
    state.catalog = (await Api.catalog(base)).catalog;
  } catch (e) {
    frameMsg('Каталог holo-web недоступен: ' + Api.errorText(e) + ' Запустите стенд: bash scripts/stand-up.sh в holo-web.');
    return;
  }
  const models = (state.catalog.models || []).filter(Api.isSupported);
  const sel = $('model-select');
  sel.textContent = '';
  for (const m of models) {
    const o = document.createElement('option');
    o.value = m.id;
    o.textContent = m.name || m.id;
    sel.append(o);
  }
  sel.disabled = !models.length;
  if (!models.length) { frameMsg('В каталоге нет моделей.'); return; }
  const wanted = new URLSearchParams(location.search).get('model');
  const first = models.find((m) => m.id === wanted) || models.find((m) => (m.approved_animations || []).length) || models.find((m) => m.rig_id) || models[0];
  sel.value = first.id;
  sel.addEventListener('change', () => selectModel(models.find((m) => m.id === sel.value)));
  selectModel(first);
}

boot();
