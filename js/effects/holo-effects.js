// Голо-эффекты на three.js — по контракту holo-web (/api-docs/mobile.html §8–13).
//
// Одна голограмма в одном стиле (holo_style, решение 0033 holo-web): палитра,
// сканлинии, свечение, пиксель. Мерцание показывает её чуть-чуть всегда; в
// зоне глитча (дорожки сервиса + касания с реальным миром) поверхность
// становится этой голограммой целиком и сбоит; сетка рисует рёбра модели
// палитрой, по ней проходит полоса света. Все — через одни и те же функции
// (HOLO), как у эталона сервиса; арифметика — js/effects/holo-math.js.
import * as THREE from 'three';

import { DEFAULT_STYLE, contactShown, glitchTimeline, glitterDensity, rainLevels, sweepAt, wireAlpha } from './holo-math.js';

const MAX_VOLUMES = 24;

// Параметры по умолчанию из определений эффектов каталога (params); что
// пришло в каталоге — перекрывает (applyDefinitions).
const P = {
  glitch: { block_px: 2, dropout: 0.35, opacity: 0.35, jitter_m: 0.012, flicker_hz: 14, scanlines_per_m: 180, falloff: 0.35 },
  rain: { column_m: 0.004, rate_hz: 5, drop_life_s: 0.18, up_from: 0.15, trickle_speed_m_s: 0.07, trickle_m: 0.035 },
  shimmer: { scanlines_per_m: 140, scan_speed_m_s: 0.05, glitter_rate_hz: 5, glitter_life_s: 0.18 },
};

export function applyDefinitions(definitions) {
  const byId = Object.fromEntries((definitions || []).map((d) => [d.id, d.params || {}]));
  const take = (target, params) => {
    if (!params) return;
    for (const k of Object.keys(target)) if (typeof params[k] === 'number') target[k] = params[k];
  };
  take(P.glitch, byId.holo_glitch);
  take(P.rain, byId.holo_rain);
  take(P.shimmer, byId.holo_shimmer);
  return {
    color: byId.holo_glitch?.color || '#63e6ff',
    color2: byId.holo_glitch?.color2 || '#ff4fd8',
  };
}

const f = (v, n = 4) => Number(v).toFixed(n);

// Голограмма — одна для мерцания, глитча и сетки (mobile.html §12).
const HOLO = /* glsl */ `
uniform vec3 uGlitchColor;
uniform vec3 uGlitchColor2;
uniform float uStyleTint;
uniform float uStyleScan;
uniform float uStyleScanStrength;
uniform float uStyleGlow;
uniform float uStylePx;
vec3 holoPalette(vec3 p) { return mix(uGlitchColor, uGlitchColor2, 0.5 + 0.5 * sin(p.y * 3.0 + uGlitchTime * 0.7)); }
float holoScan(vec3 p) { return 0.5 + 0.5 * sin((p.y + uGlitchTime * 0.050) * uStyleScan * 6.2831); }
float holoLine(vec3 p) { return floor((p.y + uGlitchTime * 0.050) * uStyleScan); }
vec3 holoSurface(vec3 base, vec3 p, float amount) {
  float light = dot(base, vec3(0.299, 0.587, 0.114));
  vec3 holo = holoPalette(p) * (0.45 + 0.9 * light);
  vec3 c = mix(base, mix(base, holo, uStyleTint), amount);
  return c * (1.0 - amount * uStyleScanStrength * 0.7 * (1.0 - holoScan(p)));
}
float holoFresnel(vec3 p) {
  vec3 n = normalize(cross(dFdx(p), dFdy(p)));
  return pow(1.0 - abs(dot(n, normalize(cameraPosition - p))), 3.0);
}
`;

function shaders() {
  const R = P.rain, S = P.shimmer;
  const COMMON = /* glsl */ `
uniform int uGlitchCount;
uniform vec4 uGlitchSpheres[${MAX_VOLUMES}];
uniform float uGlitchIntensity[${MAX_VOLUMES}];
uniform float uGlitchTime;
uniform float uGlitchJitter;
uniform float uGlitchFlicker;
uniform float uGlitchFalloff;
uniform float uShimSweepY;
uniform float uShimSweepH;
uniform float uShimSweepStrength;
uniform float uRevealOn;
uniform float uRevealY;
varying vec3 vGlitchWorld;

float glitchHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float rareHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float glitchMask(vec3 world) {
  float mask = 0.0;
  for (int i = 0; i < ${MAX_VOLUMES}; i++) {
    if (i >= uGlitchCount) break;
    vec4 sphere = uGlitchSpheres[i];
    float d = distance(world, sphere.xyz);
    float edge = 1.0 - smoothstep(sphere.w * (1.0 - uGlitchFalloff), sphere.w, d);
    mask = max(mask, edge * uGlitchIntensity[i]);
  }
  float band = 1.0 - smoothstep(uShimSweepH * 0.3, uShimSweepH * 0.5, abs(world.y - uShimSweepY));
  mask = max(mask, band * uShimSweepStrength);
  // Материализация: полоса глитча там, где модель как раз собирается.
  if (uRevealOn > 0.5) mask = max(mask, 1.0 - smoothstep(0.0, 0.12, uRevealY - world.y));
  return mask;
}
`;
  const FRAG_UNIFORMS = /* glsl */ `
${HOLO}
uniform float uGlitchOpacity;
uniform float uGlitchBlock;
uniform float uGlitchDropout;
uniform float uGlitchScan;
uniform float uGlitchStyle;
uniform float uRainOn;
uniform float uRainFalling;
uniform float uRainTrickling;
uniform float uRainSplashing;
uniform float uRainSpeed;
uniform float uRainTail;
uniform float uRainPx;
uniform float uRainGap;
uniform float uShimOn;
uniform float uShimHologram;
uniform float uShimRim;
uniform float uShimFlicker;
uniform float uShimGlitter;
uniform float uShimGlitterPx;
float rainStreak(vec3 p, float seed, float cell, float speed, float tail, float gap, float density) {
  vec2 column = floor(p.xz / cell);
  if (rareHash(column + seed) > density) return 0.0;
  float phase = glitchHash(column * 1.91 + seed * 3.7);
  float d = mod(p.y + uGlitchTime * speed * (0.8 + 0.4 * phase) + phase * gap * 7.0, gap);
  if (d > tail) return 0.0;
  float k = 1.0 - d / tail;
  return k * k;
}
`;
  const VERTEX = /* glsl */ `
#include <project_vertex>
{
  vec4 glitchWorld = modelMatrix * vec4(transformed, 1.0);
  vGlitchWorld = glitchWorld.xyz;
  float gm = glitchMask(glitchWorld.xyz);
  if (gm > 0.001) {
    float slice = floor(glitchWorld.y * 60.0);
    float tick = floor(uGlitchTime * uGlitchFlicker);
    if (glitchHash(vec2(slice, tick)) > 0.55) {
      mvPosition.x += (glitchHash(vec2(slice + 7.0, tick)) - 0.5) * 2.0 * uGlitchJitter * gm;
      gl_Position = projectionMatrix * mvPosition;
    }
  }
}
`;
  const FRAGMENT = /* glsl */ `
#include <dithering_fragment>
{
  // Ещё не собравшаяся часть модели не рисуется.
  if (uRevealOn > 0.5 && vGlitchWorld.y > uRevealY) discard;
}
// Поверхность как её рисует файл — до всякой голограммы.
vec3 holoBase = gl_FragColor.rgb;
{
  // Мерцание: немного голограммы всегда, свечение по контуру, глиттер.
  if (uShimOn > 0.5) {
    vec3 p = vGlitchWorld;
    float fresnel = holoFresnel(p);
    vec3 c = holoSurface(gl_FragColor.rgb, p, uShimHologram * 0.6);
    float flutter = glitchHash(vec2(floor(uGlitchTime * 24.0), 3.3));
    float dip = step(0.97, glitchHash(vec2(floor(uGlitchTime * 6.0), 9.1)));
    c *= 1.0 - uShimFlicker * (0.06 * flutter + 0.25 * dip);
    c += holoPalette(p) * uShimRim * fresnel * (0.35 + 0.65 * uStyleGlow);
    // Глиттер как брызги дождя: пиксель вспыхивает сразу и гаснет, цвет
    // палитры с белым сердечником.
    vec2 cell = floor(gl_FragCoord.xy / uShimGlitterPx);
    float t = uGlitchTime * ${f(S.glitter_rate_hz, 2)} + glitchHash(cell * 0.53) * 23.0;
    float slot = floor(t);
    float age = fract(t) / ${f(S.glitter_rate_hz * S.glitter_life_s, 3)};
    if (age < 1.0 && rareHash(cell * 1.3 + slot * 2.1) < uShimGlitter * (0.5 + 1.5 * fresnel)) {
      float flash = (1.0 - age) * (1.0 - age);
      vec3 tint = glitchHash(cell + slot) < 0.5 ? uGlitchColor : uGlitchColor2;
      vec3 spark = mix(tint, vec3(1.0), 0.6) * (1.1 + 0.5 * flash) * (1.0 + 0.4 * uStyleGlow);
      c = mix(c, spark, clamp(flash * 1.1, 0.0, 0.95));
    }
    gl_FragColor.rgb = c;
  }
}
{
  // Глитч: та же голограмма, целиком, сбоящая — строки вырываются целиком,
  // пиксели выпадают, мерцает, вспыхивают пиксели палитры.
  float gm = glitchMask(vGlitchWorld);
  if (gm > 0.001) {
    float look = smoothstep(0.0, 0.35, gm);
    vec3 p = vGlitchWorld;
    float tick = floor(uGlitchTime * uGlitchFlicker);
    float block = max(uStylePx, uGlitchBlock);
    float band = floor(gl_FragCoord.y / (block * 1.5));
    float lines = uGlitchStyle > 1.5 ? step(0.5, glitchHash(vec2(band, floor(tick * 0.5)))) : uGlitchStyle;
    vec2 square = floor(gl_FragCoord.xy / block);
    vec2 segment = vec2(floor(gl_FragCoord.x / (block * 18.0) + glitchHash(vec2(band, tick)) * 9.0), band);
    vec2 px = mix(square, segment, lines);
    float dropped = look * max(uGlitchDropout, 1.0 - uGlitchOpacity);
    if (rareHash(vec2(holoLine(p), tick)) < dropped * 0.45) discard;
    if (glitchHash(px + tick * 7.3) < dropped * 0.3) discard;
    vec3 c = holoSurface(holoBase, p, 1.0);
    c *= 0.85 + 0.3 * glitchHash(px * 1.31 + tick);
    c *= 0.8 + 0.4 * glitchHash(vec2(tick, 5.1));
    vec3 pixel = glitchHash(px * 2.17 + tick * 5.1) < 0.5 ? uGlitchColor : uGlitchColor2;
    if (glitchHash(px * 0.73 + tick * 2.3) < 0.05 + 0.1 * look) c = mix(c, pixel * (1.0 + 0.8 * uStyleGlow), 0.8);
    c += holoPalette(p) * holoFresnel(p) * uStyleGlow * 0.8;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, c, look);
  }
}
{
  if (uRainOn > 0.5) {
    vec3 p = vGlitchWorld;
    vec3 facet = normalize(cross(dFdx(p), dFdy(p)));
    float fall = max(
      rainStreak(p, 0.0, ${f(R.column_m)}, uRainSpeed, uRainTail, uRainGap, uRainFalling),
      rainStreak(p, 17.0, ${f(R.column_m)}, uRainSpeed * 1.35, uRainTail * 0.75, uRainGap * 1.3, uRainFalling * 0.6)
    );
    float wetSide = smoothstep(-0.35, 0.2, facet.y);
    float run = rainStreak(p, 41.0, ${f(R.column_m * 0.75)}, ${f(R.trickle_speed_m_s, 3)}, ${f(R.trickle_m, 3)}, 0.25, uRainTrickling) * wetSide;
    float up = smoothstep(${f(R.up_from, 3)}, 0.75, facet.y);
    float splash = 0.0;
    if (up > 0.0) {
      vec2 cell = floor(gl_FragCoord.xy / uRainPx);
      float t = uGlitchTime * ${f(R.rate_hz, 2)} + glitchHash(cell * 0.37) * 17.0;
      float slot = floor(t);
      float age = fract(t) / ${f(R.rate_hz * R.drop_life_s, 3)};
      if (age < 1.0 && rareHash(cell + slot * 1.7) < uRainSplashing * up) splash = (1.0 - age) * (1.0 - age);
    }
    float wet = max(max(fall, run * 0.85), splash);
    if (wet > 0.01) {
      float tick = floor(uGlitchTime * uGlitchFlicker);
      vec2 column = floor(p.xz / ${f(R.column_m)});
      vec3 tint = glitchHash(column * 0.61) < 0.55 ? uGlitchColor : uGlitchColor2;
      vec3 drop = mix(tint, vec3(1.0), smoothstep(0.75, 1.0, wet) * 0.6);
      if (wet > 0.6 && glitchHash(gl_FragCoord.xy + tick * 2.9) < 0.12) discard;
      vec3 under = gl_FragColor.rgb * vec3(0.8, 1.0, 1.15);
      gl_FragColor.rgb = mix(under, drop * (1.1 + 0.5 * wet), clamp(wet * 1.1, 0.0, 0.95));
    }
  }
}
`;
  return { COMMON, FRAG_UNIFORMS, VERTEX, FRAGMENT };
}

function createUniforms() {
  const G = P.glitch;
  return {
    uGlitchCount: { value: 0 },
    uGlitchSpheres: { value: Array.from({ length: MAX_VOLUMES }, () => new THREE.Vector4()) },
    uGlitchIntensity: { value: new Array(MAX_VOLUMES).fill(0) },
    uGlitchTime: { value: 0 },
    uGlitchColor: { value: new THREE.Color('#63e6ff') },
    uGlitchColor2: { value: new THREE.Color('#ff4fd8') },
    uGlitchOpacity: { value: G.opacity },
    uGlitchBlock: { value: G.block_px },
    uGlitchDropout: { value: G.dropout },
    uGlitchJitter: { value: G.jitter_m },
    uGlitchFlicker: { value: G.flicker_hz },
    uGlitchScan: { value: G.scanlines_per_m },
    uGlitchFalloff: { value: G.falloff },
    uGlitchStyle: { value: 0 },
    uRainOn: { value: 0 }, uRainFalling: { value: 0 }, uRainTrickling: { value: 0 }, uRainSplashing: { value: 0 },
    uRainSpeed: { value: 3 }, uRainTail: { value: 0.12 }, uRainPx: { value: 1 }, uRainGap: { value: 1 },
    uShimOn: { value: 0 }, uShimHologram: { value: 0 }, uShimRim: { value: 0 }, uShimFlicker: { value: 0 },
    uShimGlitter: { value: 0 }, uShimGlitterPx: { value: 1 },
    uShimSweepY: { value: -1e5 }, uShimSweepH: { value: 0.08 }, uShimSweepStrength: { value: 0 },
    uRevealOn: { value: 0 }, uRevealY: { value: 0 },
    uStyleTint: { value: DEFAULT_STYLE.tint }, uStyleScan: { value: DEFAULT_STYLE.scanlines_per_m },
    uStyleScanStrength: { value: DEFAULT_STYLE.scanline_strength }, uStyleGlow: { value: DEFAULT_STYLE.glow },
    uStylePx: { value: DEFAULT_STYLE.pixel_px },
    uWireOpacity: { value: 0 }, uWireMix: { value: 0 }, uWireSweepY: { value: -1e5 }, uWireSweepH: { value: 0.15 }, uWireGlow: { value: 0 },
  };
}

// Сетка (mobile.html §13): рёбра цветом палитры, слабо, вдоль сканлиний; полоса
// света их подсвечивает, не глитчит. В зоне глитча рёбра распадаются вместе с ним.
function wireShaders(COMMON) {
  return {
    vertex: `#include <project_vertex>
vGlitchWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
gl_Position.z -= 0.0006 * gl_Position.w;
`,
    fragmentHead: `${COMMON}
${HOLO}
uniform float uWireOpacity;
uniform float uWireMix;
uniform float uWireSweepY;
uniform float uWireSweepH;
uniform float uWireGlow;`,
    fragment: `#include <dithering_fragment>
{
  if (uRevealOn > 0.5 && vGlitchWorld.y > uRevealY) discard;
  vec3 p = vGlitchWorld;
  float bandHalf = uWireSweepH * 0.5;
  float lit = (1.0 - smoothstep(bandHalf * 0.4, bandHalf, abs(p.y - uWireSweepY))) * uWireGlow;
  float gm = glitchMask(p);
  float tick = floor(uGlitchTime * 14.0);
  if (gm > 0.05 && glitchHash(floor(gl_FragCoord.xy / max(uStylePx, 2.0)) + tick) < gm * 0.6) discard;
  vec3 color = mix(uGlitchColor, uGlitchColor2, uWireMix);
  float alpha = uWireOpacity * (0.55 + 0.45 * holoScan(p)) + lit * 0.5;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(color * (1.0 + lit * (1.0 + uStyleGlow)) + vec3(lit * 0.35 * uStyleGlow), clamp(alpha, 0.0, 1.0));
}
`,
  };
}

// Контроллер эффектов одной модели. root — сцена glTF (в AR — внутри якоря).
export class HoloEffects {
  constructor(root) {
    this.root = root;
    this.uniforms = createUniforms();
    this.glitch = null;          // настройки holo_glitch модели (от оператора, не редактируются)
    this.glitchVisible = true;
    this.track = null;           // дорожка текущего клипа { fps, duration_s, volumes }
    this.timelines = null;
    this.timelinesLoop = true;
    this.bones = [];
    this.contacts = [];
    this.shimmer = null;
    this.reveal = null;          // { start, duration }
    this.originals = new Map();
    this.depthPass = [];
    this.wires = [];
    this.wireframe = null;
    this.point = new THREE.Vector3();
    this.refreshBounds();
    const { COMMON, FRAG_UNIFORMS, VERTEX, FRAGMENT } = shaders();
    this.common = COMMON;
    const patched = new Set();
    root.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      for (const m of [].concat(o.material)) {
        if (patched.has(m)) continue;
        patched.add(m);
        this.originals.set(m, { opacity: m.opacity, transparent: m.transparent, depthFunc: m.depthFunc });
        const uniforms = this.uniforms;
        m.onBeforeCompile = (shader) => {
          Object.assign(shader.uniforms, uniforms);
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>\n${COMMON}`)
            .replace('#include <project_vertex>', VERTEX);
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\n${COMMON}\n${FRAG_UNIFORMS}`)
            .replace('#include <dithering_fragment>', FRAGMENT);
        };
        m.customProgramCacheKey = () => 'holo-effects-2';
        m.needsUpdate = true;
      }
    });
  }

  // Габариты модели в мире — для полосы мерцания и материализации. Звать после
  // того, как модель поставлена (в AR — после каждой перестановки).
  refreshBounds() {
    this.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.root);
    if (!box.isEmpty()) { this.top = box.max.y; this.bottom = box.min.y; }
    else { this.top = 1.8; this.bottom = 0; }
  }

  setPalette(color, color2) {
    this.uniforms.uGlitchColor.value.set(color);
    this.uniforms.uGlitchColor2.value.set(color2);
  }

  // Вид всех эффектов (holo_style, решение 0033): палитра, сканлинии, свечение, пиксель.
  setStyle(style) {
    const u = this.uniforms, s = { ...DEFAULT_STYLE, ...(style || {}) };
    this.setPalette(s.color, s.color2);
    u.uStyleTint.value = s.tint;
    u.uStyleScan.value = s.scanlines_per_m;
    u.uStyleScanStrength.value = s.scanline_strength;
    u.uStyleGlow.value = s.glow;
    u.uStylePx.value = s.pixel_px;
  }

  // Сетка (holo_wireframe) или null.
  setWireframe(settings) {
    this.wireframe = settings || null;
    const u = this.uniforms;
    if (settings && !this.wires.length) this.buildWires();
    for (const w of this.wires) w.visible = Boolean(settings);
    u.uWireOpacity.value = wireAlpha(settings?.opacity ?? 0);
    u.uWireMix.value = settings?.color_mix ?? 0;
    u.uWireSweepH.value = settings?.sweep_height_m ?? 0.15;
    u.uWireGlow.value = settings?.sweep_glow ?? 0;
    if (!settings) u.uWireSweepY.value = -1e5;
  }

  buildWires() {
    const { vertex, fragmentHead, fragment } = wireShaders(this.common);
    const material = new THREE.MeshBasicMaterial({ wireframe: true, transparent: true, depthWrite: false });
    const uniforms = this.uniforms;
    const common = this.common;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${common}`)
        .replace('#include <project_vertex>', vertex);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${fragmentHead}`)
        .replace('#include <dithering_fragment>', fragment);
    };
    material.customProgramCacheKey = () => 'holo-wire-1';
    const meshes = [];
    this.root.traverse((o) => { if (o.isMesh && o.name !== 'holo-depth' && o.name !== 'holo-wire') meshes.push(o); });
    for (const mesh of meshes) {
      let wire;
      if (mesh.isSkinnedMesh) {
        wire = new THREE.SkinnedMesh(mesh.geometry, material);
        wire.bind(mesh.skeleton, mesh.bindMatrix);
        wire.bindMode = mesh.bindMode;
      } else {
        wire = new THREE.Mesh(mesh.geometry, material);
      }
      if (mesh.morphTargetInfluences) wire.morphTargetInfluences = mesh.morphTargetInfluences;
      wire.name = 'holo-wire';
      wire.renderOrder = 3;
      wire.frustumCulled = false;
      mesh.add(wire);
      this.wires.push(wire);
    }
  }

  // Голо-глитч по багам анимации: настройки оператора и видимость (иконка в AR).
  setGlitch(settings, visible = true) {
    this.glitch = settings;
    this.glitchVisible = visible;
    this.timelines = null;
    if (settings) {
      this.uniforms.uGlitchJitter.value = P.glitch.jitter_m * (0.5 + settings.strength);
      this.uniforms.uGlitchStyle.value = settings.style === 'lines' ? 1 : settings.style === 'mixed' ? 2 : 0;
    }
  }

  // Дорожка сервиса для клипа, который сейчас играет, или null.
  setTrack(clipTrack) {
    this.track = clipTrack;
    this.timelines = null;
    const sanitize = THREE.PropertyBinding.sanitizeNodeName;
    this.bones = (clipTrack?.volumes || []).slice(0, MAX_VOLUMES).map((v) =>
      this.root.getObjectByName(sanitize(v.bone)) || this.root.getObjectByName(v.bone) || null);
  }

  setContacts(spheres) { this.contacts = spheres || []; }

  setRain(settings, signal = 1) {
    const u = this.uniforms;
    if (!settings) { u.uRainOn.value = 0; return; }
    const l = rainLevels(settings, signal);
    u.uRainOn.value = l.on ? 1 : 0;
    u.uRainFalling.value = l.falling;
    u.uRainTrickling.value = l.trickling;
    u.uRainSplashing.value = l.splashing;
    u.uRainSpeed.value = l.speed;
    u.uRainTail.value = l.tail;
    u.uRainPx.value = l.drop_px;
    u.uRainGap.value = l.gap_m;
  }

  setShimmer(settings) {
    this.shimmer = settings;
    const u = this.uniforms;
    u.uShimOn.value = settings ? 1 : 0;
    u.uShimHologram.value = settings?.hologram ?? 0;
    u.uShimRim.value = settings?.rim ?? 0;
    u.uShimFlicker.value = settings?.flicker ?? 0;
    u.uShimGlitter.value = glitterDensity(settings?.glitter ?? 0);
    u.uShimGlitterPx.value = settings?.glitter_px ?? 1;
    u.uShimSweepH.value = settings?.sweep_height_m ?? 0.08;
    u.uShimSweepStrength.value = settings?.sweep_strength ?? 0;
    if (!settings) u.uShimSweepY.value = -1e5;
    this.applyOpacity(settings?.opacity ?? 1);
  }

  // Материализация: модель собирается из голо-пикселей снизу вверх.
  materialize(elapsed, duration = 1.4) {
    this.refreshBounds();
    this.reveal = { start: elapsed, duration };
    this.uniforms.uRevealOn.value = 1;
    this.uniforms.uRevealY.value = this.bottom - 0.05;
  }

  // Каждый кадр, после микшера: время клипа ведёт дорожку, elapsed — всё остальное.
  update(clipTime, loop, elapsed) {
    const u = this.uniforms;
    u.uGlitchTime.value = elapsed;
    if (this.reveal) {
      const k = (elapsed - this.reveal.start) / this.reveal.duration;
      if (k >= 1) { this.reveal = null; u.uRevealOn.value = 0; }
      else u.uRevealY.value = this.bottom - 0.05 + (this.top - this.bottom + 0.2) * (1 - (1 - k) * (1 - k));
    }
    if (this.shimmer) u.uShimSweepY.value = sweepAt(elapsed, this.shimmer, this.top, this.bottom) ?? -1e5;
    if (this.wireframe) u.uWireSweepY.value = sweepAt(elapsed, this.wireframe, this.top, this.bottom) ?? -1e5;

    let count = 0;
    const track = this.track;
    if (track && this.glitch && this.glitchVisible) {
      const volumes = track.volumes.slice(0, MAX_VOLUMES - Math.min(this.contacts.length, 8));
      if (!this.timelines || this.timelinesLoop !== loop) {
        this.timelines = track.volumes.map((v) => glitchTimeline(v, track.fps, this.glitch, loop));
        this.timelinesLoop = loop;
      }
      const d = track.duration_s;
      let t = clipTime;
      if (d > 0) t = loop ? ((t % d) + d) % d : Math.min(Math.max(t, 0), d);
      const pos = t * track.fps, i = Math.floor(pos);
      volumes.forEach((v, n) => {
        const bone = this.bones[n];
        if (!bone) return;
        const line = this.timelines[n];
        const a = line[Math.min(i, line.length - 1)] ?? 0, b = line[Math.min(i + 1, line.length - 1)] ?? 0;
        this.point.set(v.center[0], v.center[1], v.center[2]).applyMatrix4(bone.matrixWorld);
        u.uGlitchSpheres.value[count].set(this.point.x, this.point.y, this.point.z, v.radius * this.glitch.radius_scale);
        u.uGlitchIntensity.value[count] = a + (b - a) * (pos - i);
        count += 1;
      });
    }
    const strength = this.glitch ? this.glitch.strength : 0.5;
    const scale = this.glitch ? this.glitch.radius_scale : 1;
    for (const c of this.contacts) {
      if (count >= MAX_VOLUMES) break;
      u.uGlitchSpheres.value[count].set(c.center[0], c.center[1], c.center[2], c.radius * scale);
      u.uGlitchIntensity.value[count] = contactShown(c.intensity, strength);
      count += 1;
    }
    u.uGlitchCount.value = count;
  }

  // Полупрозрачность модели целиком (§11): сначала глубина, потом цвет.
  applyOpacity(opacity) {
    const see = opacity < 0.999;
    for (const [m, o] of this.originals) {
      const transparent = o.transparent || see;
      if (m.transparent !== transparent) m.needsUpdate = true;
      m.transparent = transparent;
      m.opacity = o.opacity * opacity;
      m.depthFunc = see ? THREE.LessEqualDepth : o.depthFunc;
    }
    if (see && !this.depthPass.length) this.buildDepthPass();
    for (const { mesh, depth } of this.depthPass) {
      depth.visible = see;
      mesh.renderOrder = see ? 2 : 0;
    }
  }

  buildDepthPass() {
    const depthOnly = new THREE.MeshBasicMaterial({
      colorWrite: false, depthWrite: true, transparent: true,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    const meshes = [];
    this.root.traverse((o) => { if (o.isMesh && o.name !== 'holo-depth' && o.name !== 'holo-wire') meshes.push(o); });
    for (const mesh of meshes) {
      let depth;
      if (mesh.isSkinnedMesh) {
        depth = new THREE.SkinnedMesh(mesh.geometry, depthOnly);
        depth.bind(mesh.skeleton, mesh.bindMatrix);
        depth.bindMode = mesh.bindMode;
      } else {
        depth = new THREE.Mesh(mesh.geometry, depthOnly);
      }
      if (mesh.morphTargetInfluences) depth.morphTargetInfluences = mesh.morphTargetInfluences;
      depth.name = 'holo-depth';
      depth.renderOrder = 1;
      depth.frustumCulled = false;
      depth.visible = false;
      mesh.add(depth);
      this.depthPass.push({ mesh, depth });
    }
  }
}

export { MAX_VOLUMES };
