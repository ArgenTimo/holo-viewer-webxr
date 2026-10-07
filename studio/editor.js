// Редактор одного эффекта: имя, иконка, запуск, стек слоёв.
//
// Контролы строятся из описаний слоёв (core/fx/layers.js). Любое число можно
// превратить в кривую во времени (∿): рампа, пульс или мерцание. Значения
// меняются прямо в объекте эффекта — движок читает их каждый кадр, поэтому
// просмотр отзывается сразу; hooks.structure() — когда изменился состав слоёв.
import { isCurve } from '../core/fx/curves.js';
import { ICON_KEYS, iconLabel, iconSvg } from '../core/fx/icons.js';
import { GROUPS, LAYERS, newLayer } from '../core/fx/layers.js';

function el(tag, attrs, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v !== null && v !== undefined) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c) e.append(c);
  return e;
}

const fmt = (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3).replace(/0+$/, '').replace(/\.$/, ''));

// doc: { name, icon, definition }; hooks: { live(), structure(), meta(), remove?(), duplicate(), saved }
export function renderEditor(root, doc, hooks) {
  const open = root._open || (root._open = new Set([0]));
  root.textContent = '';
  const def = doc.definition;

  // --- Имя и иконка ---------------------------------------------------------
  const iconBtn = el('button', { class: 'ed-icon', type: 'button', title: 'Иконка: ' + iconLabel(doc.icon), 'aria-label': 'Выбрать иконку' });
  iconBtn.innerHTML = iconSvg(doc.icon); // разметка из констант core/fx/icons.js
  const name = el('input', { class: 'ed-name', type: 'text', id: 'ed-name', value: doc.name, maxlength: '60', 'aria-label': 'Название эффекта' });
  name.addEventListener('input', () => { doc.name = name.value; hooks.meta(); });
  root.append(el('div', { class: 'ed-head' }, iconBtn, name));

  const grid = el('div', { class: 'icon-grid', hidden: true });
  for (const key of ICON_KEYS) {
    const b = el('button', { type: 'button', title: iconLabel(key), 'aria-label': iconLabel(key), 'aria-pressed': String(key === doc.icon) });
    b.innerHTML = iconSvg(key);
    b.addEventListener('click', () => { doc.icon = key; hooks.meta(); renderEditor(root, doc, hooks); });
    grid.append(b);
  }
  iconBtn.addEventListener('click', () => { grid.hidden = !grid.hidden; });
  root.append(grid);

  // --- Запуск -------------------------------------------------------------------
  const trigger = el('select', { id: 'ed-trigger' },
    el('option', { value: 'always', text: 'Сразу при включении' }),
    el('option', { value: 'place', text: 'При постановке модели' }));
  trigger.value = def.trigger;
  trigger.addEventListener('change', () => { def.trigger = trigger.value; hooks.live(); });
  const duration = el('input', { id: 'ed-duration', type: 'number', min: '0', max: '600', step: '0.1', value: String(def.duration_s) });
  duration.addEventListener('input', () => { def.duration_s = Math.max(0, Math.min(600, Number(duration.value) || 0)); hooks.live(); });
  const loop = el('input', { id: 'ed-loop', type: 'checkbox' });
  loop.checked = !!def.loop;
  loop.addEventListener('change', () => { def.loop = loop.checked; hooks.live(); });
  root.append(el('div', { class: 'ed-row' },
    el('label', { class: 'ed-field' }, 'Запуск', trigger),
    el('label', { class: 'ed-field' }, 'Длится, с (0 — всегда)', duration),
    el('label', { class: 'ed-check', style: 'align-self:end;padding-bottom:6px' }, loop, 'Повторять')));

  // --- Слои ----------------------------------------------------------------------
  root.append(el('h3', { class: 'ed-h', text: `Слои · ${def.layers.length}` }));
  def.layers.forEach((layer, i) => root.append(layerCard(layer, i)));

  const addBtn = el('button', { class: 'add-layer', type: 'button', text: '＋ Добавить слой' });
  const menu = el('div', { class: 'add-menu', hidden: true });
  for (const [g, label] of GROUPS) {
    const row = el('div');
    for (const [type, spec] of Object.entries(LAYERS)) {
      if (spec.group !== g) continue;
      row.append(el('button', {
        type: 'button', text: spec.label,
        onclick: () => {
          if (def.layers.length >= 16) return;
          def.layers.push(newLayer(type));
          open.add(def.layers.length - 1);
          hooks.structure();
          renderEditor(root, doc, hooks);
        },
      }));
    }
    menu.append(el('h4', { text: label }), row);
  }
  addBtn.addEventListener('click', () => { menu.hidden = !menu.hidden; });
  root.append(addBtn, menu);

  root.append(el('div', { class: 'ed-foot' },
    el('button', { class: 'btn btn-small', type: 'button', text: 'Копия', onclick: hooks.duplicate }),
    hooks.remove ? el('button', { class: 'btn btn-small btn-danger', type: 'button', text: 'Удалить из holo-web', onclick: hooks.remove }) : null));

  function layerCard(layer, i) {
    const spec = LAYERS[layer.type];
    const card = el('div', { class: 'layer' + (layer.enabled === false ? ' off' : '') });
    const enabled = el('input', { type: 'checkbox', title: 'Слой включён', 'aria-label': 'Слой включён' });
    enabled.checked = layer.enabled !== false;
    enabled.addEventListener('click', (e) => e.stopPropagation());
    enabled.addEventListener('change', () => {
      if (enabled.checked) delete layer.enabled; else layer.enabled = false;
      card.classList.toggle('off', !enabled.checked);
      hooks.structure();
    });
    const move = (d) => (e) => {
      e.stopPropagation();
      const j = i + d;
      if (j < 0 || j >= def.layers.length) return;
      [def.layers[i], def.layers[j]] = [def.layers[j], def.layers[i]];
      hooks.structure();
      renderEditor(root, doc, hooks);
    };
    const head = el('div', { class: 'layer-head' },
      enabled,
      el('b', { text: spec ? spec.label : layer.type }),
      el('span', { class: 'k', text: spec ? (GROUPS.find(([g]) => g === spec.group) || [, ''])[1] : 'неизвестный' }),
      el('button', { type: 'button', title: 'Выше', 'aria-label': 'Выше', text: '↑', onclick: move(-1) }),
      el('button', { type: 'button', title: 'Ниже', 'aria-label': 'Ниже', text: '↓', onclick: move(1) }),
      el('button', {
        type: 'button', title: 'Удалить слой', 'aria-label': 'Удалить слой', text: '✕',
        onclick: (e) => {
          e.stopPropagation();
          if (def.layers.length <= 1) return;
          def.layers.splice(i, 1);
          hooks.structure();
          renderEditor(root, doc, hooks);
        },
      }));
    const body = el('div', { class: 'layer-body', hidden: !open.has(i) });
    head.addEventListener('click', () => {
      body.hidden = !body.hidden;
      if (body.hidden) open.delete(i); else open.add(i);
    });
    card.append(head, body);
    if (!spec) {
      body.append(el('p', { class: 'layer-note', text: 'Этот слой студия не знает: он сохранится как есть, но не рисуется.' }));
      return card;
    }
    if (spec.note) body.append(el('p', { class: 'layer-note', text: spec.note }));
    if (!Object.keys(spec.params).length) body.append(el('p', { class: 'layer-note', text: 'Без настроек.' }));
    for (const [key, p] of Object.entries(spec.params)) body.append(paramControl(layer, key, p));
    return card;
  }

  function paramControl(layer, key, p) {
    const wrap = el('div', { class: 'param' });
    const label = el('span', { text: p.label });
    if (p.kind === 'color') {
      const input = el('input', { type: 'color', value: layer[key] || p.default, 'aria-label': p.label });
      input.addEventListener('input', () => { layer[key] = input.value; hooks.live(); });
      wrap.append(el('div', { class: 'param-top' }, label), input);
      return wrap;
    }
    if (p.kind === 'choice') {
      const sel = el('select', { 'aria-label': p.label });
      for (const [value, text] of p.options) sel.append(el('option', { value, text }));
      sel.value = layer[key] ?? p.default;
      sel.addEventListener('change', () => { layer[key] = sel.value; hooks.live(); });
      wrap.append(el('div', { class: 'param-top' }, label), sel);
      return wrap;
    }
    // Число или кривая.
    const curveOn = isCurve(layer[key]);
    const value = el('span', { class: 'v' });
    const curveBtn = el('button', { class: 'curve-btn', type: 'button', title: 'Менять во времени', 'aria-pressed': String(curveOn), text: '∿' });
    curveBtn.addEventListener('click', () => {
      const cur = isCurve(layer[key]) ? null : layer[key];
      if (cur === null) {
        const c = layer[key];
        layer[key] = c.ramp ? c.ramp[1] : c.pulse ? c.pulse[1] : c.flicker ? c.flicker[1] : p.default;
      } else {
        const v = Number(cur ?? p.default);
        layer[key] = { ramp: [p.min, v], seconds: 3 };
      }
      hooks.live();
      renderEditor(root, doc, hooks);
    });
    wrap.append(el('div', { class: 'param-top' }, label, value, curveBtn));
    if (!curveOn) {
      const v0 = Number(layer[key] ?? p.default);
      const range = el('input', { type: 'range', min: String(p.min), max: String(p.max), step: String(p.step), value: String(v0), 'aria-label': p.label });
      value.textContent = fmt(v0);
      range.addEventListener('input', () => { layer[key] = Number(range.value); value.textContent = fmt(layer[key]); hooks.live(); });
      wrap.append(range);
      return wrap;
    }
    value.textContent = 'кривая';
    wrap.append(curveEditor(layer, key, p));
    return wrap;
  }

  function curveEditor(layer, key, p) {
    const c = layer[key];
    const kind = c.ramp ? 'ramp' : c.pulse ? 'pulse' : 'flicker';
    const box = el('div', { class: 'curve' });
    const num = (labelText, get, set, step = p.step) => {
      const input = el('input', { type: 'number', step: String(step), value: String(get()) });
      input.addEventListener('input', () => { const n = Number(input.value); if (Number.isFinite(n)) { set(n); hooks.live(); } });
      return el('label', { class: 'ed-field' }, labelText, input);
    };
    const kindSel = el('select', {},
      el('option', { value: 'ramp', text: 'Рампа' }), el('option', { value: 'pulse', text: 'Пульс' }), el('option', { value: 'flicker', text: 'Мерцание' }));
    kindSel.value = kind;
    kindSel.addEventListener('change', () => {
      const pair = c.ramp || c.pulse || c.flicker || [p.min, p.max];
      layer[key] = kindSel.value === 'ramp' ? { ramp: [...pair], seconds: 3 } : { [kindSel.value]: [...pair], hz: kindSel.value === 'pulse' ? 1 : 8 };
      hooks.live();
      renderEditor(root, doc, hooks);
    });
    box.append(el('label', { class: 'ed-field' }, 'Как', kindSel));
    const pair = c.ramp || c.pulse || c.flicker;
    box.append(num(kind === 'ramp' ? 'От' : 'Мин', () => pair[0], (n) => { pair[0] = n; }));
    box.append(num(kind === 'ramp' ? 'До' : 'Макс', () => pair[1], (n) => { pair[1] = n; }));
    if (kind === 'ramp') {
      box.append(num('За, с', () => c.seconds, (n) => { c.seconds = Math.max(0.05, n); }, 0.1));
      box.append(num('Задержка, с', () => c.delay_s || 0, (n) => { c.delay_s = Math.max(0, n); }, 0.1));
      const loopSel = el('select', {},
        el('option', { value: 'once', text: 'Один раз' }), el('option', { value: 'loop', text: 'По кругу' }), el('option', { value: 'pingpong', text: 'Туда-обратно' }));
      loopSel.value = c.loop || 'once';
      loopSel.addEventListener('change', () => { c.loop = loopSel.value; hooks.live(); });
      box.append(el('label', { class: 'ed-field' }, 'Повтор', loopSel));
      const easeSel = el('select', {},
        el('option', { value: 'linear', text: 'Ровно' }), el('option', { value: 'in', text: 'Разгон' }),
        el('option', { value: 'out', text: 'Торможение' }), el('option', { value: 'inout', text: 'Плавно' }));
      easeSel.value = c.ease || 'linear';
      easeSel.addEventListener('change', () => { c.ease = easeSel.value; hooks.live(); });
      box.append(el('label', { class: 'ed-field' }, 'Ход', easeSel));
    } else {
      box.append(num('Частота, Гц', () => c.hz, (n) => { c.hz = Math.max(0.01, n); }, 0.1));
    }
    return box;
  }
}
