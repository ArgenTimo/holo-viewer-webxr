// Движок эффектов v2: эффекты — стеки слоёв (core/fx/layers.js) из JSON.
//
// Один экземпляр на модель. Работает одинаково в AR (core/ar/session.js), в
// 3D-просмотре демо (core/preview.js) и в студии — поэтому эффект из студии в
// демо выглядит так же.
//
//   const fx = new FxEngine(gltfScene, { scene, holo: { model, definitions } });
//   fx.setPresets(list);  fx.setActive(['fx_burn']);  fx.onPlace(elapsed);
//   каждый кадр, после микшера: fx.update({ elapsed, dt, clipTime, pxScale });
//
// Шейдерные слои активных эффектов собираются в один кусок кода и встраиваются
// в материалы модели через core/fx/patcher.js (после голограммы holo-web).
// Пересборка — только когда меняется набор слоёв; параметры и кривые — это
// uniform'ы, их можно крутить хоть каждый кадр (студия так и делает).
import * as THREE from 'three';

import { evaluate } from './curves.js';
import { LAYERS } from './layers.js';
import { patchMaterial } from './patcher.js';
import { ArcLayer, LightLayer, ParticleLayer, SurfaceSampler } from './particles.js';
import { HoloEffects, applyDefinitions } from './holo/holo-effects.js';
import { normalize as normalizeLook, strip } from './holo/look.js';

const NOISE = /* glsl */ `
float fxHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float fxNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(fxHash(i), fxHash(i + vec3(1, 0, 0)), f.x), mix(fxHash(i + vec3(0, 1, 0)), fxHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(fxHash(i + vec3(0, 0, 1)), fxHash(i + vec3(1, 0, 1)), f.x), mix(fxHash(i + vec3(0, 1, 1)), fxHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fxFbm(vec3 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * fxNoise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; }
  return v / 0.9375;
}
vec2 fxVoronoi(vec3 x) {
  vec3 p = floor(x); vec3 f = fract(x);
  float d1 = 8.0, d2 = 8.0;
  for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec3 b = vec3(float(i), float(j), float(k));
    vec3 r = b - f + vec3(fxHash(p + b), fxHash(p + b + 13.1), fxHash(p + b + 27.7));
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  }
  return vec2(sqrt(d1), sqrt(d2) - sqrt(d1));
}
`;

const COMMON_HEAD = /* glsl */ `
uniform float uFxTime;
uniform float uFxMinY;
uniform float uFxHeight;
varying vec3 vFxRest;
varying float vFxH;
varying vec3 vFxWorld;
${NOISE}`;

// Френель: у освещаемых материалов — по гладкой нормали, иначе — по грани.
const FRESNEL = /* glsl */ `
float fxFr;
#if defined(STANDARD) || defined(PHONG) || defined(LAMBERT) || defined(TOON)
  fxFr = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));
#else
  fxFr = 1.0 - abs(dot(normalize(cross(dFdx(vFxWorld), dFdy(vFxWorld))), normalize(cameraPosition - vFxWorld)));
#endif
`;

const tmpColor = new THREE.Color();

function toSrgbVec(hex, out) {
  tmpColor.set(typeof hex === 'string' ? hex : '#ffffff');
  const o = {};
  tmpColor.getRGB(o, THREE.SRGBColorSpace);
  return out.set(o.r, o.g, o.b);
}

function evalParams(layer, spec, t) {
  const out = {};
  for (const [k, p] of Object.entries(spec.params)) {
    let v = layer[k] === undefined ? p.default : evaluate(layer[k], t);
    if (p.kind === 'number') {
      v = Number(v);
      if (!Number.isFinite(v)) v = p.default;
    } else if (p.kind === 'choice') {
      if (!p.options.some(([value]) => value === v)) v = p.default;
    } else if (p.kind === 'color') {
      if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) v = p.default;
    }
    out[k] = v;
  }
  return out;
}

export class FxEngine {
  // opts: { scene — куда класть частицы/свет (мир), holo: { model: modelEffects()|null, definitions }, contactAvailable }
  constructor(root, opts = {}) {
    this.root = root;
    this.scene = opts.scene || root.parent || root;
    this.holoModel = opts.holo?.model || null;
    this.contactAvailable = Boolean(opts.contactAvailable);
    if (opts.holo?.definitions) applyDefinitions(opts.holo.definitions);

    this.group = new THREE.Group();
    new LightLayer(this.group).dispose();                // one effect light from the start, dimmed (see LightLayer)
    this.group.name = 'fx-world';
    this.scene.add(this.group);

    this.presets = [];
    this.active = new Map();        // id → { start }
    this.objects = new Map();       // `${id}:${i}` → ParticleLayer | ArcLayer | LightLayer
    this.signature = '';
    this.instances = [];
    this.uniforms = {
      uFxTime: { value: 0 },
      uFxMinY: { value: 0 },
      uFxHeight: { value: 1.7 },
    };
    this.lastHolo = '';
    this.lastOpacity = 1;
    this.onAutoOff = null;

    this.computeRest();
    // Голограмма holo-web — первой: её код в материале идёт раньше слоёв v2.
    this.holo = new HoloEffects(root);
    this.materials = [...this.holo.originals.keys()];
    this.sampler = new SurfaceSampler(root, this.restHeights);
    this.rebuild(true);
  }

  // Поза покоя в метрах от основания модели (атрибут fxRest) и высота 0..1.
  computeRest() {
    const root = this.root;
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert();
    const v = new THREE.Vector3();
    const meshes = [];
    root.traverse((o) => { if (o.isMesh && o.geometry?.attributes?.position) meshes.push(o); });
    let minY = Infinity, maxY = -Infinity, maxR = 0;
    const rest = new Map();
    for (const mesh of meshes) {
      if (rest.has(mesh.geometry)) continue;
      const count = mesh.geometry.attributes.position.count;
      const arr = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        mesh.getVertexPosition(i, v);
        v.applyMatrix4(mesh.matrixWorld).applyMatrix4(inv);
        arr[i * 3] = v.x; arr[i * 3 + 1] = v.y; arr[i * 3 + 2] = v.z;
        if (v.y < minY) minY = v.y;
        if (v.y > maxY) maxY = v.y;
        const r = Math.hypot(v.x, v.z);
        if (r > maxR) maxR = r;
      }
      rest.set(mesh.geometry, arr);
      mesh.geometry.setAttribute('fxRest', new THREE.BufferAttribute(arr, 3));
    }
    if (!Number.isFinite(minY)) { minY = 0; maxY = 1.7; }
    const height = Math.max(0.05, maxY - minY);
    this.restMinY = minY;
    this.restHeight = height;
    this.restRadius = Math.max(0.15, Math.min(maxR, height * 0.6));
    this.uniforms.uFxMinY.value = minY;
    this.uniforms.uFxHeight.value = height;
    this.restHeights = new Map();
    for (const [geo, arr] of rest) {
      const h = new Float32Array(arr.length / 3);
      for (let i = 0; i < h.length; i++) h[i] = (arr[i * 3 + 1] - minY) / height;
      this.restHeights.set(geo, h);
    }
  }

  // --- Набор эффектов и какие включены -----------------------------------------------

  setPresets(list) {
    this.presets = (list || []).filter((p) => p && p.definition && Array.isArray(p.definition.layers));
    for (const id of [...this.active.keys()]) if (!this.preset(id)) this.active.delete(id);
    this.rebuild();
  }

  preset(id) { return this.presets.find((p) => p.id === id) || null; }

  // Слой применим к этой модели? (глитч по багам — если сервис его посчитал и т. п.)
  layerAvailable(layer) {
    const spec = LAYERS[layer.type];
    if (!spec || layer.enabled === false) return false;
    if (spec.requires === 'glitch') return Boolean(this.holoModel?.glitchSettings);
    if (spec.requires === 'contact') return Boolean(this.holoModel?.hasContactPoints && this.contactAvailable);
    return true;
  }

  isAvailable(preset) {
    return preset.definition.layers.some((l) => this.layerAvailable(l));
  }

  isActive(id) { return this.active.has(id); }
  activeIds() { return [...this.active.keys()]; }

  setActive(ids, elapsed = this.elapsed || 0) {
    const want = new Set(ids);
    for (const id of [...this.active.keys()]) if (!want.has(id)) this.active.delete(id);
    for (const id of want) if (!this.active.has(id) && this.preset(id)) this.start(id, elapsed);
    this.rebuild();
  }

  toggle(id, elapsed = this.elapsed || 0) {
    if (this.active.has(id)) this.active.delete(id);
    else if (this.preset(id)) this.start(id, elapsed);
    this.rebuild();
    return this.active.has(id);
  }

  start(id, elapsed) {
    this.active.set(id, { start: elapsed });
    const p = this.preset(id);
    const mat = p && p.definition.layers.find((l) => l.type === 'materialize' && l.enabled !== false);
    if (mat && this.placed !== false) this.holo.materialize(elapsed, Number(evaluate(mat.duration_s, 0)) || 1.4);
  }

  // Модель поставлена (AR) или показана (просмотр): эффекты «при постановке» — заново.
  onPlace(elapsed = this.elapsed || 0) {
    this.placed = true;
    this.holo.refreshBounds();
    for (const [id, st] of this.active) {
      const p = this.preset(id);
      if (p && p.definition.trigger === 'place') st.start = elapsed;
    }
    for (const id of this.active.keys()) {
      const p = this.preset(id);
      const mat = p && p.definition.layers.find((l) => l.type === 'materialize' && l.enabled !== false);
      if (mat) this.holo.materialize(elapsed, Number(evaluate(mat.duration_s, 0)) || 1.4);
    }
  }

  // Дорожка глитча сервиса для играющего клипа и сферы касаний — как раньше.
  setTrack(track) { this.holo.setTrack(track); }
  setContacts(spheres) { this.holo.setContacts(spheres); }
  get contactMargin() {
    for (const id of this.active.keys()) {
      const l = this.preset(id)?.definition.layers.find((x) => x.type === 'holo_contact' && x.enabled !== false);
      if (l) return Number(evaluate(l.margin_m, 0)) || 0.01;
    }
    return null;
  }

  // --- Сборка шейдера ---------------------------------------------------------------------

  rebuild(force = false) {
    const inst = [];
    for (const id of this.active.keys()) {
      const p = this.preset(id);
      if (!p) continue;
      p.definition.layers.forEach((layer, i) => {
        const spec = LAYERS[layer.type];
        if (!spec || spec.kind !== 'shader' || !this.layerAvailable(layer)) return;
        inst.push({ id, i, type: layer.type, spec });
      });
    }
    const sig = inst.map((x) => `${x.id}:${x.i}:${x.type}`).join(',');
    if (!force && sig === this.signature) return;
    this.signature = sig;
    this.instances = inst;

    const heads = [], vparts = [], fparts = [];
    // Uniform'ы прошлых сборок не трогаем: материалы с ними ещё могут жить
    // до перекомпиляции, а лишнее имя в объекте uniforms безвредно.
    inst.forEach((x, n) => {
      const u = `uF${n}_`;
      x.prefix = u;
      for (const [k, p] of Object.entries(x.spec.params)) {
        const name = u + k;
        if (p.kind === 'color') {
          if (!this.uniforms[name] || !this.uniforms[name].value.isVector3) this.uniforms[name] = { value: new THREE.Vector3(1, 1, 1) };
          heads.push(`uniform vec3 ${name};`);
        } else {
          if (!this.uniforms[name] || typeof this.uniforms[name].value !== 'number') this.uniforms[name] = { value: 0 };
          heads.push(`uniform float ${name};`);
        }
      }
      const code = x.spec.glsl(u);
      if (code.vertexProject) vparts.push(`{\n${code.vertexProject}\n}`);
      if (code.fragment) fparts.push(`{\n${code.fragment.replaceAll('fxFresnel()', 'fxFr')}\n}`);
    });

    const parts = {
      uniforms: this.uniforms,
      vertexHead: `attribute vec3 fxRest;\n${COMMON_HEAD}\n${heads.join('\n')}`,
      vertexBegin: 'vFxRest = fxRest - vec3(0.0, uFxMinY, 0.0);\nvFxH = clamp((fxRest.y - uFxMinY) / uFxHeight, 0.0, 1.0);',
      vertexProject: `vFxWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
#ifdef USE_SKINNING
vec3 fxObjN = objectNormal;
#else
vec3 fxObjN = normal;
#endif
vec3 fxViewNormal = normalize(normalMatrix * fxObjN);
${vparts.join('\n')}`,
      fragmentHead: `${COMMON_HEAD}\n${heads.join('\n')}`,
      fragment: fparts.length ? `{\n${FRESNEL}\nvec3 col = gl_FragColor.rgb;\n${fparts.join('\n')}\ngl_FragColor.rgb = col;\n}` : '',
    };
    for (const m of this.materials) patchMaterial(m, 'fx', parts);

    // Тень рисуется без наших шейдеров: пока модель растворяется, тень от
    // целого тела выглядела бы фальшиво — на это время модель тень не отбрасывает.
    const dissolving = inst.some((x) => x.type === 'dissolve');
    if (!this.shadowCasters) {
      this.shadowCasters = [];
      this.root.traverse((o) => { if (o.isMesh && o.castShadow) this.shadowCasters.push(o); });
    }
    for (const o of this.shadowCasters) o.castShadow = !dissolving;
  }

  // --- Кадр --------------------------------------------------------------------------------

  // ctx: { elapsed, dt, clipTime, loop, pxScale }
  update(ctx) {
    const elapsed = ctx.elapsed;
    this.elapsed = elapsed;
    const dt = Math.min(0.1, Math.max(0, ctx.dt ?? 0.016));
    this.uniforms.uFxTime.value = elapsed;

    // Время каждого эффекта; одноразовые по окончании выключаются.
    const times = new Map();
    for (const [id, st] of [...this.active]) {
      const p = this.preset(id);
      if (!p) continue;
      const d = Number(p.definition.duration_s) || 0;
      let t = elapsed - st.start;
      if (d > 0) {
        if (p.definition.loop) t %= d;
        else if (t > d) {
          this.active.delete(id);
          this.rebuild();
          if (this.onAutoOff) this.onAutoOff(id);
          continue;
        }
      }
      times.set(id, t);
    }

    // Uniform'ы шейдерных слоёв.
    for (const x of this.instances) {
      const t = times.get(x.id);
      if (t === undefined) continue;
      const layer = this.preset(x.id).definition.layers[x.i];
      const v = evalParams(layer, x.spec, t);
      for (const [k, p] of Object.entries(x.spec.params)) {
        const uni = this.uniforms[x.prefix + k];
        if (p.kind === 'color') toSrgbVec(v[k], uni.value);
        else if (p.kind === 'choice') uni.value = Math.max(0, p.options.findIndex(([value]) => value === v[k]));
        else uni.value = v[k];
      }
    }

    // Голограмма holo-web, прозрачность, частицы, разряды, свет.
    const holoLayers = [];
    let opacity = 1;
    const bounds = this.bounds();
    const wantObjects = new Set();
    for (const [id, t] of times) {
      const p = this.preset(id);
      let front = null;
      p.definition.layers.forEach((layer, i) => {
        if (!this.layerAvailable(layer)) return;
        const spec = LAYERS[layer.type];
        if (spec.kind === 'holo') holoLayers.push({ type: layer.type, params: evalParams(layer, spec, t) });
        else if (spec.kind === 'opacity') opacity *= evalParams(layer, spec, t).opacity;
        else if (layer.type === 'dissolve' && front === null) front = spec.front(evalParams(layer, spec, t));
      });
      p.definition.layers.forEach((layer, i) => {
        const spec = LAYERS[layer.type];
        if (!spec || !this.layerAvailable(layer) || !['particles', 'arcs', 'light'].includes(spec.kind)) return;
        const key = `${id}:${i}:${layer.type}`;
        wantObjects.add(key);
        let obj = this.objects.get(key);
        if (!obj) {
          obj = spec.kind === 'particles' ? new ParticleLayer(this.group) : spec.kind === 'arcs' ? new ArcLayer(this.group) : new LightLayer(this.group);
          this.objects.set(key, obj);
        }
        obj.lastParams = evalParams(layer, spec, t);
        obj.update(obj.lastParams, { dt, sampler: this.sampler, bounds, front, pxScale: ctx.pxScale || 400, active: true });
      });
    }
    // Выключенные эффекты: частицы догорают, потом объект убирается.
    // An object fades out with ITS OWN last parameters: the layer now at the same place may be another one (the
    // studio edits one effect, id «draft»: after «Электричество» the arcs' slot held a holo layer without `count`,
    // ArcLayer.update threw every frame and the view froze for good — three.js stops its loop on an exception).
    for (const [key, obj] of [...this.objects]) {
      if (wantObjects.has(key)) continue;
      if (obj.alive && obj.lastParams) obj.update(obj.lastParams, { dt, sampler: this.sampler, bounds, front: null, pxScale: ctx.pxScale || 400, active: false });
      else { obj.dispose(); this.objects.delete(key); }
    }

    this.applyHolo(holoLayers, opacity);
    this.holo.update(ctx.clipTime || 0, ctx.loop !== false, elapsed);
  }

  // Мир модели сейчас: основание, центр, радиус (для «вокруг», света).
  bounds() {
    const pos = new THREE.Vector3().setFromMatrixPosition(this.root.matrixWorld);
    const scale = new THREE.Vector3().setFromMatrixScale(this.root.matrixWorld).y || 1;
    const h = this.restHeight * scale;
    const minY = pos.y + this.restMinY * scale;
    return {
      center: new THREE.Vector3(pos.x, minY + h / 2, pos.z),
      min: { y: minY }, max: { y: minY + h },
      radius: this.restRadius * scale,
    };
  }

  // Слои holo_* активных эффектов → образ для проверенной реализации holo-web.
  applyHolo(layers, opacity) {
    const by = (type) => layers.filter((l) => l.type === type).map((l) => l.params);
    const last = (type) => by(type).slice(-1)[0] || null;
    const style = last('holo_style');
    const shimmer = last('holo_shimmer');
    const rain = last('holo_rain');
    const wire = last('holo_wireframe');
    const contact = last('holo_contact');
    const look = normalizeLook({
      preset: 'custom',
      palette: style ? { color: style.color, color2: style.color2 } : undefined,
      style: style || undefined,
      bugs: { on: by('holo_bugs').length > 0 },
      contact: { on: Boolean(contact), margin_m: contact ? contact.margin_m : 0.01 },
      shimmer: shimmer ? { ...shimmer, on: true } : { on: false },
      rain: rain ? { ...rain, on: true } : { on: false },
      wireframe: wire ? { ...wire, on: true } : { on: false },
    });
    const sig = JSON.stringify(look);
    const h = this.holo;
    if (sig !== this.lastHolo) {
      const prev = this.lastLook;
      this.lastHolo = sig;
      this.lastLook = look;
      h.setStyle({ ...look.style, color: look.palette.color, color2: look.palette.color2 });
      if (!prev || prev.bugs.on !== look.bugs.on || !h.glitch) h.setGlitch(this.holoModel?.glitchSettings || null, look.bugs.on);
      h.setShimmer(look.shimmer.on ? strip(look.shimmer) : null);
      h.setRain(look.rain.on ? strip(look.rain) : null);
      h.setWireframe(look.wireframe.on ? strip(look.wireframe) : null);
      this.lastOpacity = -1;
    }
    const total = (look.shimmer.on ? look.shimmer.opacity : 1) * opacity;
    if (Math.abs(total - this.lastOpacity) > 0.004) {
      this.lastOpacity = total;
      h.applyOpacity(total);
    }
  }

  dispose() {
    for (const obj of this.objects.values()) obj.dispose();
    this.objects.clear();
    this.scene.remove(this.group);
    for (const m of this.materials) patchMaterial(m, 'fx', null);
  }
}
