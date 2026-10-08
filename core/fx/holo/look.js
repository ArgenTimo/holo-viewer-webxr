// «Образ» голограммы holo-web: палитра и настройки эффектов, которые считает
// само приложение (мерцание, дождь, сетка, касание, появление). Движок эффектов
// (core/fx/engine.js) собирает его из слоёв holo_* активных эффектов и отдаёт
// проверенной реализации holo-effects.js; normalize держит значения в пределах.
import { DEFAULT_RAIN, DEFAULT_SHIMMER, DEFAULT_STYLE, DEFAULT_WIREFRAME, withDefaults } from './holo-math.js';

const { color: _c, color2: _c2, ...STYLE_KNOBS } = DEFAULT_STYLE;

export const DEFAULT_LOOK = {
  v: 1,
  preset: 'custom',
  palette: { color: '#63e6ff', color2: '#ff4fd8' },
  bugs: { on: true },                      // глитч по багам анимации (считает сервис)
  contact: { on: true, margin_m: 0.01 },   // глитч при касании реальных предметов
  shimmer: { on: true, ...DEFAULT_SHIMMER },
  rain: { on: false, ...DEFAULT_RAIN },
  materialize: { on: true, duration_s: 1.4 },
  // Вид всех эффектов (holo_style): палитра выше, остальное здесь.
  style: { ...STYLE_KNOBS },
  wireframe: { on: false, ...DEFAULT_WIREFRAME },
};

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
  const style = clampAll(withDefaults(DEFAULT_LOOK.style, r.style), {
    tint: [0, 1], scanlines_per_m: [40, 400], scanline_strength: [0, 1], glow: [0, 1], pixel_px: [1, 4],
  });
  const wireframe = clampAll(withDefaults(DEFAULT_LOOK.wireframe, r.wireframe), {
    opacity: [0, 1], color_mix: [0, 1], sweep_every_s: [0, 30], sweep_height_m: [0.02, 0.6], sweep_speed_m_s: [0.2, 5], sweep_glow: [0, 1],
  });
  if (wireframe.sweep_direction !== 'up') wireframe.sweep_direction = 'down';
  return {
    v: 1,
    preset: typeof r.preset === 'string' ? r.preset.slice(0, 24) : 'custom',
    palette: { color: hex(r.palette?.color, DEFAULT_LOOK.palette.color), color2: hex(r.palette?.color2, DEFAULT_LOOK.palette.color2) },
    bugs: withDefaults(DEFAULT_LOOK.bugs, r.bugs),
    contact,
    shimmer,
    rain,
    materialize,
    style,
    wireframe,
  };
}

// Настройки дождя и мерцания для контроллера эффектов (без поля on).
export function strip(settings) {
  const { on, ...rest } = settings;
  return rest;
}
