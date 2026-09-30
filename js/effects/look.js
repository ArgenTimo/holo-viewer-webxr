// «Образ» — как пользователь видит голограмму: палитра и настройки эффектов,
// которые считает само приложение (computed_by: app). Эффекты, которые считает
// сервис (holo_glitch по багам анимации), здесь только включаются/выключаются:
// их пороги задал оператор, это не вопрос вкуса (решение 0031 holo-web).
//
// Образ живёт в localStorage и передаётся ссылкой: …view.html?model=…#look=<base64>.
// Открывший ссылку видит ту же модель в том же стиле — ради этого всё и затевалось.
import { DEFAULT_RAIN, DEFAULT_SHIMMER, withDefaults } from './holo-math.js';

const STORAGE = 'holo-viewer.look.v1';

export const DEFAULT_LOOK = {
  v: 1,
  preset: 'hologram',
  palette: { color: '#63e6ff', color2: '#ff4fd8' },
  bugs: { on: true },                      // глитч по багам анимации (считает сервис)
  contact: { on: true, margin_m: 0.01 },   // глитч при касании реальных предметов
  shimmer: { on: true, ...DEFAULT_SHIMMER },
  rain: { on: false, ...DEFAULT_RAIN },
  materialize: { on: true, duration_s: 1.4 },
};

// Пресеты: готовые «образы» с именем — их показывают друзьям.
export const PRESETS = [
  {
    id: 'hologram', name: 'Голограмма', emoji: '🔷',
    look: { palette: { color: '#63e6ff', color2: '#ff4fd8' }, shimmer: { on: true, hologram: 0.35, rim: 0.45, glitter: 0.25, opacity: 0.9, sweep_every_s: 7 }, rain: { on: false } },
  },
  {
    id: 'ghost', name: 'Призрак', emoji: '👻',
    look: { palette: { color: '#dfe9ff', color2: '#7fa8ff' }, shimmer: { on: true, hologram: 0.6, rim: 0.8, flicker: 0.5, glitter: 0.15, opacity: 0.35, sweep_every_s: 4, sweep_direction: 'up' }, rain: { on: false } },
  },
  {
    id: 'matrix', name: 'Матрица', emoji: '💚',
    look: { palette: { color: '#3dff7a', color2: '#b7ff3d' }, shimmer: { on: true, hologram: 0.5, rim: 0.3, glitter: 0.1, opacity: 0.8, sweep_every_s: 3, sweep_strength: 0.9 }, rain: { on: true, intensity: 0.85, speed_m_s: 4.5, streak_m: 0.25, trickle: 0.2 } },
  },
  {
    id: 'neon', name: 'Неон-сити', emoji: '🌆',
    look: { palette: { color: '#ff3df2', color2: '#3de1ff' }, shimmer: { on: true, hologram: 0.3, rim: 0.9, glitter: 0.35, opacity: 1, sweep_every_s: 6 }, rain: { on: true, intensity: 0.45, speed_m_s: 3, streak_m: 0.14, trickle: 0.6 } },
  },
  {
    id: 'gold', name: 'Золото', emoji: '✨',
    look: { palette: { color: '#ffd36b', color2: '#ff8a3d' }, shimmer: { on: true, hologram: 0.15, rim: 0.6, glitter: 0.85, glitter_px: 1, opacity: 1, sweep_every_s: 0 }, rain: { on: false } },
  },
  {
    id: 'storm', name: 'Кибершторм', emoji: '⚡',
    look: { palette: { color: '#8be9ff', color2: '#ffffff' }, shimmer: { on: true, hologram: 0.4, rim: 0.5, flicker: 0.8, glitter: 0.3, opacity: 0.85, sweep_every_s: 2, sweep_speed_m_s: 2.5, sweep_strength: 1 }, rain: { on: true, intensity: 1, speed_m_s: 6, streak_m: 0.3, trickle: 0.8 } },
  },
];

// Образ из пресета поверх умолчаний.
export function presetLook(id) {
  const preset = PRESETS.find((p) => p.id === id) || PRESETS[0];
  return normalize({
    ...DEFAULT_LOOK,
    preset: preset.id,
    palette: { ...DEFAULT_LOOK.palette, ...preset.look.palette },
    shimmer: { ...DEFAULT_LOOK.shimmer, ...preset.look.shimmer },
    rain: { ...DEFAULT_LOOK.rain, ...preset.look.rain },
  });
}

// Незнакомое отбрасывается, недостающее — по умолчанию, числа — в пределах.
export function normalize(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d);
  const clampAll = (obj, limits) => {
    for (const [k, [lo, hi]] of Object.entries(limits)) obj[k] = Math.min(hi, Math.max(lo, Number(obj[k])));
    return obj;
  };
  const shimmer = withDefaults({ on: true, ...DEFAULT_SHIMMER }, r.shimmer);
  clampAll(shimmer, {
    hologram: [0, 1], rim: [0, 1], flicker: [0, 1], glitter: [0, 1], glitter_px: [1, 3], sweep_every_s: [0, 30],
    sweep_height_m: [0.01, 0.4], sweep_speed_m_s: [0.2, 5], sweep_strength: [0, 1], opacity: [0.1, 1],
  });
  if (shimmer.sweep_direction !== 'up') shimmer.sweep_direction = 'down';
  const rain = clampAll(withDefaults({ on: false, ...DEFAULT_RAIN }, r.rain), {
    intensity: [0, 1], speed_m_s: [0.5, 8], streak_m: [0.02, 0.4], trickle: [0, 1], drop_px: [1, 4],
  });
  const contact = clampAll(withDefaults(DEFAULT_LOOK.contact, r.contact), { margin_m: [0, 0.1] });
  const materialize = clampAll(withDefaults(DEFAULT_LOOK.materialize, r.materialize), { duration_s: [0.4, 4] });
  return {
    v: 1,
    preset: typeof r.preset === 'string' ? r.preset.slice(0, 24) : 'custom',
    palette: { color: hex(r.palette?.color, DEFAULT_LOOK.palette.color), color2: hex(r.palette?.color2, DEFAULT_LOOK.palette.color2) },
    bugs: withDefaults(DEFAULT_LOOK.bugs, r.bugs),
    contact,
    shimmer,
    rain,
    materialize,
  };
}

export function loadLook() {
  const fromLink = readLookFromUrl();
  if (fromLink) { saveLook(fromLink); return { look: fromLink, fromLink: true }; }
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) || 'null');
    if (saved) return { look: normalize(saved), fromLink: false };
  } catch (e) { /* приватный режим или мусор */ }
  return { look: presetLook('hologram'), fromLink: false };
}

export function saveLook(look) {
  try { localStorage.setItem(STORAGE, JSON.stringify(look)); } catch (e) { /* приватный режим */ }
}

// --- Ссылка с образом ---------------------------------------------------------

function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromBase64Url(text) {
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function lookHash(look) {
  return '#look=' + toBase64Url(JSON.stringify(look));
}

export function readLookFromUrl() {
  const m = /[#&]look=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (!m) return null;
  try { return normalize(JSON.parse(fromBase64Url(m[1]))); } catch (e) { return null; }
}

// «Удиви меня»: случайный, но всегда красивый образ — палитра из
// сочетающихся пар, умеренные значения.
const PAIRS = [
  ['#63e6ff', '#ff4fd8'], ['#3dff7a', '#b7ff3d'], ['#ff3df2', '#3de1ff'], ['#ffd36b', '#ff8a3d'],
  ['#8be9ff', '#ffffff'], ['#b18cff', '#5cf2ff'], ['#ff6b6b', '#ffd93d'], ['#7cffcb', '#3d8bff'],
];
export function surpriseLook(current) {
  const r = Math.random;
  const pick = (a) => a[Math.floor(r() * a.length)];
  const [color, color2] = pick(PAIRS);
  return normalize({
    ...current,
    preset: 'custom',
    palette: { color, color2 },
    shimmer: {
      ...current.shimmer, on: true,
      hologram: 0.2 + r() * 0.5, rim: 0.3 + r() * 0.6, flicker: r() * 0.6, glitter: r() * 0.7,
      opacity: r() < 0.35 ? 0.35 + r() * 0.4 : 1,
      sweep_every_s: pick([0, 2, 4, 7]), sweep_direction: r() < 0.5 ? 'down' : 'up', sweep_strength: 0.5 + r() * 0.5,
    },
    rain: { ...current.rain, on: r() < 0.45, intensity: 0.2 + r() * 0.8, speed_m_s: 2 + r() * 4, streak_m: 0.06 + r() * 0.25 },
  });
}

// Настройки дождя и мерцания для контроллера эффектов (без поля on).
export function strip(settings) {
  const { on, ...rest } = settings;
  return rest;
}
