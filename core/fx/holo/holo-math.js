// Арифметика эффектов holo-web — по контракту API (/api-docs/mobile.html §8–11).
//
// Каждая функция повторяет эталон сервиса; dev/effects-check.html сверяет их с
// GET /api/v1/effects/holo_glitch/reference до 4 знаков. Меняете здесь —
// прогоните проверку.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round4 = (v) => Math.round(v * 10000) / 10000;

// --- Голо-глитч: что видно в момент времени (§8) -----------------------------

export function shownIntensity(score, sensitivity, strength = 0.5) {
  const level = clamp(sensitivity, 0, 1);
  const threshold = 0.6 * (1 - level);
  if (score <= threshold) return 0;
  const gain = 0.4 + 1.2 * clamp(strength, 0, 1) + 0.4 * (level - 0.5);
  return Math.min(1, ((score - threshold) / (1 - threshold)) * gain);
}

// Сила глитча зоны по кадрам с применёнными настройками (§8): порог и сила,
// выброс коротких «багов», нарастание/затухание; на зацикленном клипе баг
// через точку петли — один.
export function glitchTimeline(volume, fps, settings, loop) {
  const n = volume.intensity.length;
  const shown = volume.intensity.map((s) => shownIntensity(s, settings.sensitivity, settings.strength));
  if (n === 0) return shown;
  const minFrames = Math.max(1, Math.ceil(settings.min_duration_s * fps));
  const on = shown.map((v) => v > 0);
  const keep = new Array(n).fill(false);
  if (on.every(Boolean)) keep.fill(true);
  else {
    const start = loop ? on.indexOf(false) : 0;
    let run = [];
    const flush = () => {
      if (run.length >= minFrames) for (const f of run) keep[f] = true;
      run = [];
    };
    for (let k = 0; k < n; k += 1) {
      const f = (start + k) % n;
      if (on[f]) run.push(f);
      else flush();
    }
    flush();
  }
  const kept = shown.map((v, f) => (keep[f] ? v : 0));
  const fade = Math.round(settings.fade_s * fps);
  if (fade === 0) return kept;
  return kept.map((_, f) => {
    let best = 0;
    for (let d = -fade; d <= fade; d += 1) {
      let g = f + d;
      if (loop) g = ((g % n) + n) % n;
      else if (g < 0 || g >= n) continue;
      best = Math.max(best, kept[g] * (1 - Math.abs(d) / (fade + 1)));
    }
    return best;
  });
}

// --- Касание с реальным миром (§9) ------------------------------------------

// world — x y z точек касания; distanceTo(x,y,z) — знаковое расстояние до
// реального мира (минус — внутри). Возвращает до 8 сфер глитча.
export function contactSpheres(world, distanceTo, options) {
  const margin = Math.max(0, options.margin);
  const cluster = options.cluster ?? 0.06;
  const maxSpheres = options.maxSpheres ?? 8;
  const hits = [];
  for (let i = 0; i + 2 < world.length; i += 3) {
    const x = world[i], y = world[i + 1], z = world[i + 2];
    const d = distanceTo(x, y, z);
    if (!(d < margin)) continue;
    hits.push({ x, y, z, strength: clamp((margin - d) / (margin + 0.02), 0, 1) });
  }
  hits.sort((a, b) => b.strength - a.strength);
  const groups = [];
  for (const hit of hits) {
    const group = groups.find((g) => Math.hypot(g.seed[0] - hit.x, g.seed[1] - hit.y, g.seed[2] - hit.z) < cluster);
    if (group) {
      group.sx += hit.x; group.sy += hit.y; group.sz += hit.z; group.n += 1;
      group.members.push(hit);
    } else {
      groups.push({ sx: hit.x, sy: hit.y, sz: hit.z, n: 1, seed: [hit.x, hit.y, hit.z], peak: hit.strength, members: [hit] });
    }
  }
  return groups.slice(0, maxSpheres).map((g) => {
    const cx = g.sx / g.n, cy = g.sy / g.n, cz = g.sz / g.n;
    let spread = 0;
    for (const m of g.members) spread = Math.max(spread, Math.hypot(m.x - cx, m.y - cy, m.z - cz));
    return {
      center: [round4(cx), round4(cy), round4(cz)],
      radius: round4(Math.min(0.12, Math.max(0.03, spread + 0.025))),
      intensity: round4(g.peak),
    };
  });
}

export function contactShown(intensity, strength) {
  return Math.min(1, Math.max(0, intensity) * (0.6 + 0.8 * clamp(strength, 0, 1)));
}

// --- Голо-дождь (§10) ---------------------------------------------------------

export function rainLevels(settings, signal = 1) {
  const k = clamp(settings.intensity * signal, 0, 1);
  const on = signal > 0;
  return {
    on,
    falling: on ? 0.0006 + 0.14 * k * k : 0,
    gap_m: 1.5 - 1.2 * k,
    trickling: on ? settings.trickle * (0.002 + 0.03 * k) : 0,
    splashing: on ? 0.005 + 0.06 * k : 0,
    speed: settings.speed_m_s,
    tail: settings.streak_m,
    drop_px: settings.drop_px,
  };
}

// --- Голо-мерцание (§11) ------------------------------------------------------

export function sweepHash(cycle) {
  const v = Math.sin(cycle * 127.1) * 43758.5453;
  return v - Math.floor(v);
}

export function sweepAt(time, settings, top, bottom) {
  const every = settings.sweep_every_s;
  if (every <= 0) return null;
  const h = settings.sweep_height_m;
  const path = top - bottom + 2 * h;
  const crossing = path / settings.sweep_speed_m_s;
  const period = Math.max(every, crossing * 1.05);
  const cycle = Math.floor(time / period);
  const start = cycle * period + sweepHash(cycle) * (period - crossing) * 0.9;
  const travelled = (time - start) * settings.sweep_speed_m_s;
  if (travelled < 0 || travelled > path) return null;
  return settings.sweep_direction === 'up' ? bottom - h + travelled : top + h - travelled;
}

export function glitterDensity(glitter) {
  const g = clamp(glitter, 0, 1);
  return g === 0 ? 0 : 0.00002 + 0.035 * g * g * g;
}

// --- Настройки по умолчанию (как в каталоге сервиса) -------------------------

export const DEFAULT_GLITCH = {
  sensitivity: 0.5, strength: 0.5, min_duration_s: 0.2, fade_s: 0.15, radius_scale: 1,
  style: 'pixels', contact: true, contact_margin_m: 0.01,
};
export const DEFAULT_RAIN = { intensity: 0.35, speed_m_s: 3, streak_m: 0.12, trickle: 0.5, drop_px: 1 };
export const DEFAULT_SHIMMER = {
  hologram: 0.3, rim: 0.4, flicker: 0.25, glitter: 0.3, glitter_px: 1, sweep_every_s: 7,
  sweep_height_m: 0.08, sweep_speed_m_s: 1.2, sweep_strength: 0.7, sweep_direction: 'down', opacity: 1,
};

// Незнакомые поля отбрасываются, пропущенные берутся по умолчанию.
// holo_style и holo_wireframe (решение 0033 holo-web): умолчания сервиса.
export const DEFAULT_STYLE = {
  color: '#63e6ff', color2: '#ff4fd8', tint: 0.6, scanlines_per_m: 160, scanline_strength: 0.5, glow: 0.6, pixel_px: 2,
};
export const DEFAULT_WIREFRAME = {
  opacity: 0.5, color_mix: 0, sweep_every_s: 5, sweep_height_m: 0.15, sweep_speed_m_s: 0.8, sweep_glow: 0.8, sweep_direction: 'down',
};

export function withDefaults(defaults, value) {
  const out = { ...defaults };
  if (value && typeof value === 'object') {
    for (const key of Object.keys(defaults)) {
      if (typeof value[key] === typeof defaults[key]) out[key] = value[key];
    }
  }
  return out;
}

// Альфа рёбер сетки из «видимости» 0..1: квадратичная кривая, максимум 0.15
// (mobile.html §13; wireAlpha в shared/src/effects.ts holo-web).
export function wireAlpha(opacity) {
  const o = Math.min(1, Math.max(0, opacity));
  return 0.15 * o * o;
}
