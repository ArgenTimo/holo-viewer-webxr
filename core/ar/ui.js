// Интерфейс поверх AR — один для демо и для просмотрщика студии.
//
// Разметка собирается здесь и только здесь, стили — core/ar/ar.css. Демо
// показывает её поверх камеры (WebXR dom-overlay), студия — поверх виртуальной
// комнаты симулятора. Поэтому то, что видно в студии, и есть то, что увидит
// человек с телефоном.
import { iconLabel, iconSvg } from '../fx/icons.js';

const ROTATE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/></svg>';
const CLOSE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function el(tag, cls, parent) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (parent) parent.appendChild(e);
  return e;
}

// Корень оверлея (создаётся один раз на страницу).
export function arOverlay() {
  let root = document.getElementById('xr-overlay');
  if (root) return root._ui;
  root = el('div', 'xr-overlay', document.body);
  root.id = 'xr-overlay';
  root.hidden = true;

  const top = el('div', 'xr-top', root);
  const exit = el('button', 'xr-round xr-exit', top);
  exit.type = 'button';
  exit.setAttribute('aria-label', 'Выйти из AR');
  exit.innerHTML = CLOSE_SVG;
  const title = el('span', 'xr-title', top);
  const rotate = el('button', 'xr-round xr-rotate', top);
  rotate.type = 'button';
  rotate.setAttribute('aria-label', 'Повернуть модель');
  rotate.title = 'Повернуть модель';
  rotate.innerHTML = ROTATE_SVG;
  rotate.hidden = true;

  const hint = el('p', 'xr-hint', root);
  hint.setAttribute('role', 'status');
  const rail = el('div', 'xr-rail', root);
  rail.setAttribute('role', 'toolbar');
  rail.setAttribute('aria-label', 'Эффекты');
  const fxName = el('p', 'xr-fxname', root);
  fxName.hidden = true;
  const note = el('p', 'xr-note', root);
  note.hidden = true;
  const panel = el('div', 'xr-panel', root);
  panel.hidden = true;
  const clips = el('div', 'xr-clips', panel);

  const ui = {
    root, exit, title, rotate, hint, rail, fxName, note, panel, clips,

    show(text) { title.textContent = text || ''; root.hidden = false; },
    hide() {
      root.hidden = true;
      rail.textContent = '';
      clips.textContent = '';
      panel.hidden = true;
      rotate.hidden = true;
      ui.setNote('');
      fxName.hidden = true;
    },
    setHint(text) { hint.textContent = text || ''; hint.hidden = !text; },
    setNote(text) { note.textContent = text || ''; note.hidden = !text; },

    // Название эффекта на пару секунд — иконка без подписи понятна не всем.
    flashName(text) {
      fxName.textContent = text;
      fxName.hidden = false;
      clearTimeout(ui._nameTimer);
      ui._nameTimer = setTimeout(() => { fxName.hidden = true; }, 1600);
    },

    // presets: [{ id, name, icon }], isOn(id) → bool, onToggle(id)
    renderEffects(presets, isOn, onToggle) {
      rail.textContent = '';
      for (const p of presets) {
        const b = el('button', 'xr-fx', rail);
        b.type = 'button';
        b.dataset.id = p.id;
        const label = p.name || iconLabel(p.icon);
        b.title = label;
        b.setAttribute('aria-label', label);
        b.setAttribute('aria-pressed', String(isOn(p.id)));
        // iconSvg — разметка из констант core/fx/icons.js; ключ из данных только выбирает её.
        b.innerHTML = iconSvg(p.icon);
        b.addEventListener('click', () => onToggle(p.id, label));
      }
    },
    syncEffects(isOn) {
      for (const b of rail.querySelectorAll('.xr-fx')) b.setAttribute('aria-pressed', String(isOn(b.dataset.id)));
    },

    // playlist: [{ index, name }], onPlay(index | -1)
    renderClips(playlist, onPlay) {
      clips.textContent = '';
      for (const p of playlist) {
        const b = el('button', 'xr-clip', clips);
        b.type = 'button';
        b.textContent = p.name;
        b.dataset.index = String(p.index);
        b.setAttribute('aria-pressed', 'false');
        b.addEventListener('click', () => onPlay(p.index));
      }
      const stop = el('button', 'xr-clip xr-clip--stop', clips);
      stop.type = 'button';
      stop.textContent = '■';
      stop.setAttribute('aria-label', 'Остановить анимацию');
      stop.addEventListener('click', () => onPlay(-1));
      panel.hidden = false;
    },
    syncClips(index) {
      for (const b of clips.querySelectorAll('.xr-clip[data-index]')) b.setAttribute('aria-pressed', String(Number(b.dataset.index) === index));
    },
  };
  root._ui = ui;
  return ui;
}

// Касания по интерфейсу не должны ставить модель: гасим select для кнопок.
export function isUiTarget(target) {
  return Boolean(target && target.closest && target.closest('button, .xr-panel, .xr-top, .xr-rail'));
}
