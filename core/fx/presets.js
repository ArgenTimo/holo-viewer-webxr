// Встроенные эффекты — шаблоны студии и набор демо, пока в holo-web нет
// сохранённых. Формат тот же, что хранит holo-web (effect_presets каталога):
// { id, name, icon, definition: { trigger, duration_s, loop, layers } }.
//   trigger 'always' — время эффекта идёт с момента включения;
//           'place'  — перезапускается при каждой постановке модели в AR.
//   duration_s > 0 и loop — цикл; без loop — эффект один раз и выключается.

const ramp = (a, b, seconds, extra) => ({ ramp: [a, b], seconds, ...extra });
const pulse = (a, b, hz) => ({ pulse: [a, b], hz });
const flicker = (a, b, hz) => ({ flicker: [a, b], hz });

export const BUILTIN_PRESETS = [
  {
    id: 'fx_hologram', name: 'Голограмма', icon: 'hologram',
    definition: {
      trigger: 'place', duration_s: 0, loop: false,
      layers: [
        { type: 'holo_style', color: '#63e6ff', color2: '#ff4fd8', tint: 0.6, glow: 0.7 },
        { type: 'holo_shimmer', hologram: 0.35, rim: 0.45, glitter: 0.25, opacity: 0.9, sweep_every_s: 7 },
        { type: 'materialize', duration_s: 1.4 },
      ],
    },
  },
  {
    id: 'fx_smolder', name: 'Тление', icon: 'ember',
    definition: {
      trigger: 'always', duration_s: 0, loop: false,
      layers: [
        { type: 'char', coverage: ramp(0, 0.62, 4, { ease: 'out' }), darkness: 0.85, crack_scale: 14, crack_width: 0.08, glow_color: '#ff5a14', glow: 2.6, pulse_hz: 0.8 },
        { type: 'heat', color: '#ff4a10', from: 'bottom', height: 0.18, intensity: 0.8, flicker: 0.6 },
        { type: 'particles', look: 'embers', from: 'surface', rate: 28, life_s: 1.8, size_m: 0.012, speed_m_s: 0.3, direction: 'up', spread: 0.4, turbulence: 0.6, gravity: 0, color: '#ffd36b', color2: '#ff2a00', opacity: 1, grow: 0 },
        { type: 'particles', look: 'smoke', from: 'top', rate: 4, life_s: 3, size_m: 0.18, speed_m_s: 0.18, direction: 'up', spread: 0.3, turbulence: 0.4, gravity: 0, color: '#4a4440', color2: '#9a948e', opacity: 0.35, grow: 2 },
        { type: 'light', color: '#ff6a2b', intensity: flicker(1.5, 3.5, 6), height: 0.3 },
      ],
    },
  },
  {
    id: 'fx_burn', name: 'Горение', icon: 'flame',
    definition: {
      trigger: 'always', duration_s: 7, loop: true,
      layers: [
        { type: 'char', coverage: ramp(0.2, 0.75, 6), darkness: 0.9, crack_scale: 18, crack_width: 0.07, glow_color: '#ff6a00', glow: 3, pulse_hz: 1.4 },
        { type: 'dissolve', progress: ramp(0, 1.02, 6, { ease: 'in', delay_s: 0.3 }), direction: 'up', noise_scale: 6, edge_width: 0.07, edge_color: '#fff0a8', edge_color2: '#ff3d00', edge_glow: 3 },
        { type: 'particles', look: 'flame', from: 'edge', rate: 140, life_s: 0.7, size_m: 0.07, speed_m_s: 0.55, direction: 'up', spread: 0.25, turbulence: 0.8, gravity: 0, color: '#ffe08a', color2: '#ff2000', opacity: 0.9, grow: -0.4 },
        { type: 'particles', look: 'embers', from: 'edge', rate: 60, life_s: 1.6, size_m: 0.012, speed_m_s: 0.8, direction: 'up', spread: 0.6, turbulence: 1, gravity: 0, color: '#ffd36b', color2: '#ff2a00', opacity: 1, grow: 0 },
        { type: 'particles', look: 'smoke', from: 'edge', rate: 10, life_s: 2.6, size_m: 0.22, speed_m_s: 0.35, direction: 'up', spread: 0.4, turbulence: 0.5, gravity: 0, color: '#3a3532', color2: '#8c8680', opacity: 0.4, grow: 2.5 },
        { type: 'light', color: '#ff7a2b', intensity: flicker(3, 7, 9), height: 0.35 },
      ],
    },
  },
  {
    id: 'fx_ash', name: 'Пепел', icon: 'ash',
    definition: {
      trigger: 'always', duration_s: 6, loop: true,
      layers: [
        { type: 'dissolve', progress: ramp(0, 1.02, 5, { ease: 'inout' }), direction: 'noise', noise_scale: 4, edge_width: 0.05, edge_color: '#ffffff', edge_color2: '#6b6460', edge_glow: 1.2 },
        { type: 'particles', look: 'ash', from: 'edge', rate: 180, life_s: 2.2, size_m: 0.01, speed_m_s: 0.25, direction: 'up', spread: 0.8, turbulence: 1.4, gravity: -0.1, color: '#d8d2cc', color2: '#3a3634', opacity: 0.9, grow: 0 },
      ],
    },
  },
  {
    id: 'fx_ice', name: 'Лёд', icon: 'ice',
    definition: {
      trigger: 'always', duration_s: 0, loop: false,
      layers: [
        { type: 'frost', color: '#d6f3ff', amount: ramp(0, 0.85, 3, { ease: 'out' }), crystal_scale: 30, sparkle: 0.6 },
        { type: 'rim', color: '#bfeaff', power: 2.5, intensity: 0.9 },
        { type: 'particles', look: 'snow', from: 'around', rate: 30, life_s: 3, size_m: 0.012, speed_m_s: 0.2, direction: 'down', spread: 0.3, turbulence: 0.5, gravity: 0, color: '#ffffff', color2: '#cfefff', opacity: 0.9, grow: 0 },
        { type: 'particles', look: 'smoke', from: 'bottom', rate: 6, life_s: 2.5, size_m: 0.2, speed_m_s: 0.08, direction: 'out', spread: 0.6, turbulence: 0.3, gravity: 0, color: '#eaf8ff', color2: '#ffffff', opacity: 0.18, grow: 2 },
      ],
    },
  },
  {
    id: 'fx_electric', name: 'Электричество', icon: 'bolt',
    definition: {
      trigger: 'always', duration_s: 0, loop: false,
      layers: [
        { type: 'rim', color: '#7fdcff', power: 2, intensity: pulse(0.6, 1.8, 2.5) },
        { type: 'arcs', color: '#bff0ff', count: 4, hz: 10, length_m: 0.35, jag: 0.55 },
        { type: 'jitter', amplitude: 0.012, slices: 50, chance: 0.12, hz: 14 },
        { type: 'particles', look: 'sparks', from: 'surface', rate: 35, life_s: 0.5, size_m: 0.008, speed_m_s: 1.2, direction: 'out', spread: 1, turbulence: 0, gravity: 2, color: '#ffffff', color2: '#59c8ff', opacity: 1, grow: 0 },
        { type: 'light', color: '#6fd2ff', intensity: flicker(0.5, 5, 14), height: 0.6 },
      ],
    },
  },
  {
    id: 'fx_ghost', name: 'Призрак', icon: 'ghost',
    definition: {
      trigger: 'always', duration_s: 0, loop: false,
      layers: [
        { type: 'tint', color: '#bcd4ff', amount: 0.5, mode: 'mix' },
        { type: 'rim', color: '#e6efff', power: 2.2, intensity: 1.4 },
        { type: 'fade', opacity: pulse(0.3, 0.5, 0.3) },
        { type: 'wobble', amplitude: 0.006, frequency: 4, speed: 1.2 },
        { type: 'particles', look: 'dust', from: 'surface', rate: 14, life_s: 2.5, size_m: 0.01, speed_m_s: 0.08, direction: 'up', spread: 0.6, turbulence: 0.6, gravity: 0, color: '#e6efff', color2: '#7fa8ff', opacity: 0.8, grow: 0 },
      ],
    },
  },
  {
    id: 'fx_gold', name: 'Золото', icon: 'gold',
    definition: {
      trigger: 'always', duration_s: 0, loop: false,
      layers: [
        { type: 'metal', color: '#ffcf5a', amount: 0.9, shine: 1, glints: 0.35 },
        { type: 'particles', look: 'dust', from: 'surface', rate: 10, life_s: 1.6, size_m: 0.008, speed_m_s: 0.05, direction: 'up', spread: 0.5, turbulence: 0.3, gravity: 0, color: '#fff2b0', color2: '#ffb000', opacity: 1, grow: 0 },
      ],
    },
  },
  {
    id: 'fx_digital', name: 'Цифра', icon: 'pixel',
    definition: {
      trigger: 'always', duration_s: 0, loop: false,
      layers: [
        { type: 'tint', color: '#3dff7a', amount: 0.35, mode: 'mix' },
        { type: 'scanlines', color: '#3dff7a', density: 120, speed: 0.15, strength: 0.6, thickness: 0.35 },
        { type: 'pixelate', color: '#b7ff3d', size_px: 4, amount: 0.12, hz: 10 },
        { type: 'particles', look: 'pixels', from: 'top', rate: 40, life_s: 1.4, size_m: 0.015, speed_m_s: 0.6, direction: 'down', spread: 0.2, turbulence: 0, gravity: 0, color: '#b7ff3d', color2: '#1f8f3a', opacity: 1, grow: 0 },
      ],
    },
  },
  {
    id: 'fx_holo_rain', name: 'Голо-дождь', icon: 'rain',
    definition: {
      trigger: 'always', duration_s: 0, loop: false,
      layers: [
        { type: 'holo_style', color: '#63e6ff', color2: '#ff4fd8' },
        { type: 'holo_rain', intensity: 0.55, speed_m_s: 3.5, streak_m: 0.14, trickle: 0.6 },
      ],
    },
  },
  {
    id: 'fx_wire', name: 'Сетка', icon: 'wireframe',
    definition: {
      trigger: 'always', duration_s: 0, loop: false,
      layers: [
        { type: 'holo_style', color: '#63e6ff', color2: '#ff4fd8' },
        { type: 'holo_wireframe', opacity: 0.6, sweep_every_s: 4 },
      ],
    },
  },
  {
    id: 'fx_bugs', name: 'Глитч по багам', icon: 'glitch',
    definition: {
      trigger: 'always', duration_s: 0, loop: false,
      layers: [{ type: 'holo_bugs' }, { type: 'holo_contact', margin_m: 0.01 }],
    },
  },
];

// Набор демо, пока в holo-web нет своих эффектов.
export const DEMO_DEFAULT_IDS = ['fx_hologram', 'fx_smolder', 'fx_burn', 'fx_ice', 'fx_electric', 'fx_ghost', 'fx_gold', 'fx_bugs'];

export function builtinPreset(id) {
  return BUILTIN_PRESETS.find((p) => p.id === id) || null;
}

// Эффекты для интерфейса AR: из каталога holo-web (effect_presets), а если их
// там нет — встроенный набор.
export function presetsFromCatalog(catalog) {
  const list = Array.isArray(catalog && catalog.effect_presets) ? catalog.effect_presets : [];
  const valid = list.filter((p) => p && typeof p.id === 'string' && p.definition && Array.isArray(p.definition.layers));
  return valid.length ? valid : DEMO_DEFAULT_IDS.map(builtinPreset);
}
