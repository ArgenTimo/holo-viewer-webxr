// Библиотека слоёв эффектов (движок v2).
//
// Эффект — стек слоёв. Слой — кирпичик с параметрами: описание здесь же
// (подписи, пределы, умолчания — из них студия строит слайдеры) и код.
// Виды слоёв:
//   shader   — кусок шейдера модели: поверхность, распад, геометрия;
//   particles, arcs, light — отдельные объекты сцены (core/fx/particles.js);
//   holo     — эффекты голограммы holo-web (core/fx/holo/holo-effects.js):
//              их считает проверенная реализация, слой лишь включает и настраивает.
//
// Параметр: { kind: 'number', min, max, step, default } | { kind: 'color', default }
//         | { kind: 'choice', options: [[value, label]...], default }.
// Любое number-значение в эффекте может быть кривой (core/fx/curves.js).
//
// В шейдере доступны (core/fx/engine.js, общий код):
//   vFxRest  — точка поверхности в позе покоя, в метрах от основания модели:
//              узоры «прилипают» к телу и не плывут при анимации;
//   vFxH     — высота точки в позе покоя, 0 у ног … 1 у макушки;
//   vFxWorld — точка в мире сейчас; uFxTime — секунды;
//   fxNoise(p), fxFbm(p), fxVoronoi(p) → vec2(F1, F2 − F1), fxHash(p), fxFresnel().

const num = (label, min, max, step, def, unit) => ({ kind: 'number', label, min, max, step, default: def, unit });
const color = (label, def) => ({ kind: 'color', label, default: def });
const choice = (label, options, def) => ({ kind: 'choice', label, options, default: def });

export const GROUPS = [
  ['surface', 'Поверхность'],
  ['dissolve', 'Распад'],
  ['geometry', 'Геометрия'],
  ['particles', 'Частицы'],
  ['light', 'Свет и разряды'],
  ['holo', 'Голограмма holo-web'],
];

const DIRECTIONS = [['noise', 'Пятнами'], ['up', 'Снизу вверх'], ['down', 'Сверху вниз']];

// GLSL одного слоя: u — префикс его uniform'ов, t — его время.
export const LAYERS = {
  // --- Поверхность --------------------------------------------------------------
  tint: {
    group: 'surface', kind: 'shader', label: 'Оттенок',
    params: {
      color: color('Цвет', '#63e6ff'),
      amount: num('Сила', 0, 1, 0.01, 0.5),
      mode: choice('Смешивание', [['mix', 'Заменить'], ['multiply', 'Умножить'], ['screen', 'Осветлить']], 'mix'),
    },
    glsl: (u) => ({
      fragment: `
      vec3 tc = ${u}mode < 0.5 ? mix(col, ${u}color * (0.35 + 0.9 * dot(col, vec3(0.299, 0.587, 0.114))), ${u}amount)
              : ${u}mode < 1.5 ? mix(col, col * ${u}color, ${u}amount)
              : mix(col, 1.0 - (1.0 - col) * (1.0 - ${u}color), ${u}amount);
      col = tc;`,
    }),
  },
  rim: {
    group: 'surface', kind: 'shader', label: 'Свечение по контуру',
    params: {
      color: color('Цвет', '#63e6ff'),
      power: num('Ширина (меньше — шире)', 0.5, 8, 0.1, 3),
      intensity: num('Яркость', 0, 4, 0.05, 1.2),
    },
    glsl: (u) => ({ fragment: `col += ${u}color * pow(fxFresnel(), ${u}power) * ${u}intensity;` }),
  },
  scanlines: {
    group: 'surface', kind: 'shader', label: 'Сканлинии',
    params: {
      color: color('Цвет', '#63e6ff'),
      density: num('Линий на метр', 10, 600, 1, 140),
      speed: num('Скорость, м/с', -2, 2, 0.01, 0.08),
      strength: num('Сила', 0, 1, 0.01, 0.5),
      thickness: num('Толщина', 0.05, 0.95, 0.01, 0.4),
    },
    glsl: (u) => ({
      fragment: `{
      float s = fract((vFxWorld.y + uFxTime * ${u}speed) * ${u}density);
      float line = step(1.0 - ${u}thickness, s);
      col = mix(col, col * 0.4 + ${u}color * 0.8, line * ${u}strength);
      }`,
    }),
  },
  emissive: {
    group: 'surface', kind: 'shader', label: 'Свечение',
    params: { color: color('Цвет', '#ff7a2b'), intensity: num('Яркость', 0, 3, 0.01, 0.6) },
    glsl: (u) => ({ fragment: `col += ${u}color * ${u}intensity;` }),
  },
  heat: {
    group: 'surface', kind: 'shader', label: 'Жар от края',
    params: {
      color: color('Цвет', '#ff5a1a'),
      from: choice('Откуда', [['bottom', 'Снизу'], ['top', 'Сверху']], 'bottom'),
      height: num('Высота, доля', 0.02, 1, 0.01, 0.35),
      intensity: num('Яркость', 0, 4, 0.05, 1.5),
      flicker: num('Дрожание', 0, 1, 0.01, 0.4),
    },
    glsl: (u) => ({
      fragment: `{
      float hh = ${u}from < 0.5 ? vFxH : 1.0 - vFxH;
      float n = fxFbm(vFxRest * 6.0 + vec3(0.0, -uFxTime * 1.5, 0.0));
      float k = 1.0 - smoothstep(0.0, ${u}height, hh - (n - 0.5) * ${u}flicker * ${u}height);
      col = mix(col, col * 0.6, k * 0.5) + ${u}color * k * ${u}intensity;
      }`,
    }),
  },
  char: {
    group: 'surface', kind: 'shader', label: 'Обугливание',
    params: {
      coverage: num('Охват', 0, 1, 0.01, 0.6),
      darkness: num('Чернота', 0, 1, 0.01, 0.85),
      crack_scale: num('Трещины, частота', 2, 60, 0.5, 14),
      crack_width: num('Трещины, ширина', 0.01, 0.3, 0.005, 0.08),
      glow_color: color('Цвет тления', '#ff5a14'),
      glow: num('Яркость тления', 0, 6, 0.05, 2.4),
      pulse_hz: num('Пульс, Гц', 0, 4, 0.05, 0.8),
    },
    glsl: (u) => ({
      fragment: `{
      float n = fxFbm(vFxRest * 3.0);
      float burnt = smoothstep(${u}coverage - 0.08, ${u}coverage + 0.02, 1.0 - n);
      vec2 vor = fxVoronoi(vFxRest * ${u}crack_scale);
      float crack = 1.0 - smoothstep(0.0, ${u}crack_width, vor.y);
      float pulse = 0.55 + 0.45 * sin(uFxTime * ${u}pulse_hz * 6.2831 + fxHash(floor(vFxRest * ${u}crack_scale)) * 6.2831);
      float ember = fxNoise(vFxRest * 9.0 + vec3(0.0, uFxTime * 0.6, 0.0));
      vec3 coal = col * (1.0 - ${u}darkness) + vec3(0.02, 0.015, 0.012) * ${u}darkness;
      col = mix(col, coal, burnt);
      col += ${u}glow_color * crack * burnt * ${u}glow * pulse * (0.4 + 0.8 * ember);
      }`,
    }),
  },
  frost: {
    group: 'surface', kind: 'shader', label: 'Иней',
    params: {
      color: color('Цвет', '#cfefff'),
      amount: num('Сила', 0, 1, 0.01, 0.7),
      crystal_scale: num('Кристаллы, частота', 4, 80, 1, 30),
      sparkle: num('Искорки', 0, 1, 0.01, 0.5),
    },
    glsl: (u) => ({
      fragment: `{
      vec2 vor = fxVoronoi(vFxRest * ${u}crystal_scale);
      float edges = 1.0 - smoothstep(0.0, 0.06, vor.y);
      float fr = fxFresnel();
      vec3 ice = mix(col * vec3(0.7, 0.85, 1.0), ${u}color, 0.5 + 0.3 * edges) + ${u}color * fr * 0.8;
      col = mix(col, ice, ${u}amount);
      float sp = step(1.0 - ${u}sparkle * 0.06, fxHash(floor(vFxRest * 140.0) + floor(uFxTime * 3.0)));
      col += vec3(1.0) * sp * ${u}amount;
      }`,
    }),
  },
  metal: {
    group: 'surface', kind: 'shader', label: 'Металл',
    params: {
      color: color('Цвет', '#ffcf5a'),
      amount: num('Сила', 0, 1, 0.01, 0.85),
      shine: num('Блеск', 0, 2, 0.01, 0.9),
      glints: num('Блёстки', 0, 1, 0.01, 0.3),
    },
    glsl: (u) => ({
      fragment: `{
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      float fr = fxFresnel();
      vec3 m = ${u}color * (0.25 + 1.1 * l) + mix(${u}color, vec3(1.0), 0.5) * pow(fr, 2.0) * ${u}shine;
      col = mix(col, m, ${u}amount);
      float g = step(1.0 - ${u}glints * 0.05, fxHash(floor(vFxRest * 90.0) + floor(uFxTime * 4.0)));
      col += mix(${u}color, vec3(1.0), 0.6) * g * 1.5 * ${u}amount;
      }`,
    }),
  },
  pixelate: {
    group: 'surface', kind: 'shader', label: 'Цифровые пиксели',
    params: {
      color: color('Цвет', '#3dff7a'),
      size_px: num('Пиксель, точек экрана', 1, 12, 1, 4),
      amount: num('Доля пикселей', 0, 1, 0.01, 0.2),
      hz: num('Смена, Гц', 0, 30, 0.5, 8),
    },
    glsl: (u) => ({
      fragment: `{
      vec2 cell = floor(gl_FragCoord.xy / ${u}size_px);
      float r = fxHash(vec3(cell, floor(uFxTime * ${u}hz)));
      if (r < ${u}amount) col = mix(col, ${u}color * (0.8 + 0.6 * r / max(${u}amount, 0.001)), 0.85);
      }`,
    }),
  },
  fade: {
    group: 'surface', kind: 'opacity', label: 'Прозрачность',
    params: { opacity: num('Непрозрачность', 0.05, 1, 0.01, 0.45) },
  },

  // --- Распад ---------------------------------------------------------------------
  dissolve: {
    group: 'dissolve', kind: 'shader', label: 'Растворение',
    params: {
      progress: num('Сколько исчезло', 0, 1, 0.005, 0.35),
      direction: choice('Как идёт', DIRECTIONS, 'up'),
      noise_scale: num('Рваность края', 0.5, 20, 0.1, 5),
      edge_width: num('Ширина кромки', 0, 0.25, 0.005, 0.06),
      edge_color: color('Кромка, ядро', '#ffd36b'),
      edge_color2: color('Кромка, край', '#ff3d00'),
      edge_glow: num('Яркость кромки', 0, 6, 0.05, 2.5),
    },
    glsl: (u) => ({
      fragment: `{
      float n = fxFbm(vFxRest * ${u}noise_scale);
      float v = ${u}direction < 0.5 ? n : ${u}direction < 1.5 ? vFxH * 0.85 + n * 0.15 : (1.0 - vFxH) * 0.85 + n * 0.15;
      float p = ${u}progress * (1.0 + ${u}edge_width) - ${u}edge_width * 0.5;
      if (v < p) discard;
      float e = 1.0 - smoothstep(0.0, ${u}edge_width, v - p);
      if (${u}edge_width > 0.0 && ${u}progress > 0.001) col = mix(col, mix(${u}edge_color2, ${u}edge_color, e * e) * ${u}edge_glow, e);
      }`,
    }),
    // Где сейчас фронт распада (0..1 по высоте) — оттуда летят угли и пепел.
    front: (p) => (p.direction === 'up' ? p.progress : p.direction === 'down' ? 1 - p.progress : null),
  },

  // --- Геометрия ------------------------------------------------------------------
  wobble: {
    group: 'geometry', kind: 'shader', label: 'Колыхание',
    params: {
      amplitude: num('Размах, м', 0, 0.08, 0.001, 0.01),
      frequency: num('Частота по телу', 0.5, 30, 0.1, 6),
      speed: num('Скорость', 0, 10, 0.05, 2),
    },
    glsl: (u) => ({
      vertexProject: `mvPosition.xyz += fxViewNormal * (fxNoise(vFxRest * ${u}frequency + vec3(0.0, uFxTime * ${u}speed, 0.0)) - 0.5) * 2.0 * ${u}amplitude;
      gl_Position = projectionMatrix * mvPosition;`,
    }),
  },
  breathe: {
    group: 'geometry', kind: 'shader', label: 'Дыхание',
    params: { amplitude: num('Размах, м', 0, 0.05, 0.001, 0.006), hz: num('Частота, Гц', 0.05, 4, 0.05, 0.6) },
    glsl: (u) => ({
      vertexProject: `mvPosition.xyz += fxViewNormal * (0.5 + 0.5 * sin(uFxTime * ${u}hz * 6.2831)) * ${u}amplitude;
      gl_Position = projectionMatrix * mvPosition;`,
    }),
  },
  jitter: {
    group: 'geometry', kind: 'shader', label: 'Сдвиг полос',
    params: {
      amplitude: num('Сдвиг, м', 0, 0.1, 0.001, 0.02),
      slices: num('Полос на метр', 2, 200, 1, 40),
      chance: num('Доля полос', 0, 1, 0.01, 0.25),
      hz: num('Смена, Гц', 0, 30, 0.5, 10),
    },
    glsl: (u) => ({
      vertexProject: `{
      float sl = floor(vFxRest.y * ${u}slices);
      float tk = floor(uFxTime * ${u}hz);
      if (fxHash(vec3(sl, tk, 1.7)) < ${u}chance) {
        mvPosition.x += (fxHash(vec3(sl, tk, 9.1)) - 0.5) * 2.0 * ${u}amplitude;
        gl_Position = projectionMatrix * mvPosition;
      }
      }`,
    }),
  },

  // --- Частицы ----------------------------------------------------------------------
  particles: {
    group: 'particles', kind: 'particles', label: 'Частицы',
    params: {
      look: choice('Вид', [
        ['embers', 'Угли'], ['sparks', 'Искры'], ['flame', 'Пламя'], ['smoke', 'Дым'], ['ash', 'Пепел'],
        ['snow', 'Снег'], ['dust', 'Пыльца'], ['bubbles', 'Пузыри'], ['pixels', 'Пиксели'],
      ], 'embers'),
      from: choice('Откуда', [['surface', 'С поверхности'], ['edge', 'С кромки распада'], ['top', 'Сверху'], ['bottom', 'От ног'], ['around', 'Вокруг']], 'surface'),
      rate: num('Сколько в секунду', 0, 400, 1, 40),
      life_s: num('Живёт, с', 0.1, 6, 0.05, 1.6),
      size_m: num('Размер, м', 0.002, 0.6, 0.001, 0.02),
      speed_m_s: num('Скорость, м/с', 0, 4, 0.01, 0.35),
      direction: choice('Направление', [['up', 'Вверх'], ['down', 'Вниз'], ['out', 'От тела'], ['none', 'Никуда']], 'up'),
      spread: num('Разброс', 0, 1, 0.01, 0.35),
      turbulence: num('Завихрения', 0, 2, 0.01, 0.4),
      gravity: num('Тяжесть', -3, 3, 0.05, 0),
      color: color('Цвет, начало', '#ffd36b'),
      color2: color('Цвет, конец', '#ff3d00'),
      opacity: num('Непрозрачность', 0, 1, 0.01, 1),
      grow: num('Рост к концу', 0, 4, 0.05, 0.5),
    },
  },
  arcs: {
    group: 'light', kind: 'arcs', label: 'Разряды',
    params: {
      color: color('Цвет', '#9fe8ff'),
      count: num('Сколько сразу', 1, 12, 1, 3),
      hz: num('Вспышек в секунду', 0.5, 30, 0.5, 8),
      length_m: num('Длина, м', 0.05, 1, 0.01, 0.35),
      jag: num('Изломанность', 0, 1, 0.01, 0.5),
    },
  },
  light: {
    group: 'light', kind: 'light', label: 'Свет от эффекта',
    params: {
      color: color('Цвет', '#ff8a3d'),
      intensity: num('Яркость', 0, 20, 0.1, 4),
      height: num('Высота, доля', 0, 1.2, 0.01, 0.4),
    },
  },

  // --- Голограмма holo-web ------------------------------------------------------------
  holo_style: {
    group: 'holo', kind: 'holo', label: 'Стиль голограммы',
    params: {
      color: color('Цвет 1', '#63e6ff'), color2: color('Цвет 2', '#ff4fd8'),
      tint: num('Окраска', 0, 1, 0.01, 0.6), scanlines_per_m: num('Сканлиний на метр', 40, 400, 1, 160),
      scanline_strength: num('Сила сканлиний', 0, 1, 0.01, 0.5), glow: num('Свечение', 0, 1, 0.01, 0.6),
      pixel_px: num('Пиксель', 1, 4, 1, 2),
    },
  },
  holo_shimmer: {
    group: 'holo', kind: 'holo', label: 'Мерцание',
    params: {
      hologram: num('Голограмма', 0, 1, 0.01, 0.3), rim: num('Контур', 0, 1, 0.01, 0.4),
      flicker: num('Мигание', 0, 1, 0.01, 0.25), glitter: num('Глиттер', 0, 1, 0.01, 0.3),
      glitter_px: num('Глиттер, пиксель', 1, 3, 1, 1), sweep_every_s: num('Полоса раз в, с', 0, 30, 0.5, 7),
      sweep_height_m: num('Полоса, высота м', 0.01, 0.4, 0.01, 0.08), sweep_speed_m_s: num('Полоса, скорость', 0.2, 5, 0.05, 1.2),
      sweep_strength: num('Полоса, сила', 0, 1, 0.01, 0.7),
      sweep_direction: choice('Полоса идёт', [['down', 'Вниз'], ['up', 'Вверх']], 'down'),
      opacity: num('Непрозрачность', 0.1, 1, 0.01, 1),
    },
  },
  holo_rain: {
    group: 'holo', kind: 'holo', label: 'Голо-дождь',
    params: {
      intensity: num('Сила', 0, 1, 0.01, 0.35), speed_m_s: num('Скорость', 0.5, 8, 0.1, 3),
      streak_m: num('Длина струй', 0.02, 0.4, 0.01, 0.12), trickle: num('Стекание', 0, 1, 0.01, 0.5),
      drop_px: num('Капля, пиксель', 1, 4, 1, 1),
    },
  },
  holo_wireframe: {
    group: 'holo', kind: 'holo', label: 'Сетка',
    params: {
      opacity: num('Видимость', 0, 1, 0.01, 0.5), color_mix: num('Цвет 1 → 2', 0, 1, 0.01, 0),
      sweep_every_s: num('Полоса раз в, с', 0, 30, 0.5, 5), sweep_height_m: num('Полоса, высота м', 0.02, 0.6, 0.01, 0.15),
      sweep_speed_m_s: num('Полоса, скорость', 0.2, 5, 0.05, 0.8), sweep_glow: num('Полоса, свечение', 0, 1, 0.01, 0.8),
      sweep_direction: choice('Полоса идёт', [['down', 'Вниз'], ['up', 'Вверх']], 'down'),
    },
  },
  holo_bugs: {
    group: 'holo', kind: 'holo', label: 'Глитч по багам анимации', requires: 'glitch',
    note: 'Места багов считает holo-web для каждой пары модель × анимация.',
    params: {},
  },
  holo_contact: {
    group: 'holo', kind: 'holo', label: 'Глитч при касании', requires: 'contact',
    note: 'Где модель уходит в пол или в предметы. Точки касания считает holo-web.',
    params: { margin_m: num('Запас, м', 0, 0.1, 0.005, 0.01) },
  },
  materialize: {
    group: 'holo', kind: 'holo', label: 'Появление',
    params: { duration_s: num('Длительность, с', 0.4, 4, 0.1, 1.4) },
  },
};

export function layerSpec(type) {
  return LAYERS[type] || null;
}

// Слой с недостающими параметрами из умолчаний.
export function withLayerDefaults(layer) {
  const spec = LAYERS[layer.type];
  if (!spec) return { ...layer };
  const out = { ...layer };
  for (const [k, p] of Object.entries(spec.params)) if (out[k] === undefined) out[k] = p.default;
  return out;
}

export function newLayer(type) {
  return withLayerDefaults({ type });
}
