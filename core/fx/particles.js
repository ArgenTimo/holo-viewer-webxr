// Объекты эффектов вне материала модели: частицы, разряды, свет.
//
// Живут в мировых координатах (группа в сцене, не внутри модели): дым и угли
// остаются в воздухе, когда модель двигается. Частицы вылетают из точек
// поверхности в текущей позе (Mesh.getVertexPosition учитывает скелет и
// морфы), поэтому следуют за анимацией. Точки выбраны заранее (SurfaceSampler)
// вместе с их высотой в позе покоя — так «с кромки распада» знает, какие
// точки сейчас горят.
import * as THREE from 'three';

const MAX_PARTICLES = 700;

// --- Как выглядит частица --------------------------------------------------------

export const LOOKS = {
  embers: { texture: 'hot', additive: true, spin: false },
  sparks: { texture: 'hot', additive: true, spin: false },
  flame: { texture: 'flame', additive: true, spin: false },
  smoke: { texture: 'puff', additive: false, spin: true },
  ash: { texture: 'flake', additive: false, spin: true },
  snow: { texture: 'soft', additive: false, spin: false },
  dust: { texture: 'soft', additive: true, spin: false },
  bubbles: { texture: 'ring', additive: false, spin: false },
  pixels: { texture: 'square', additive: true, spin: false },
};

const textures = new Map();

function makeTexture(kind) {
  if (textures.has(kind)) return textures.get(kind);
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const radial = (stops) => {
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    stops.forEach(([o, col]) => gr.addColorStop(o, col));
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
  };
  if (kind === 'hot') radial([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,0.9)'], [0.6, 'rgba(255,255,255,0.25)'], [1, 'rgba(255,255,255,0)']]);
  else if (kind === 'soft') radial([[0, 'rgba(255,255,255,1)'], [0.5, 'rgba(255,255,255,0.5)'], [1, 'rgba(255,255,255,0)']]);
  else if (kind === 'flame') {
    // Капля: узкая сверху, круглая снизу.
    const gr = g.createRadialGradient(32, 40, 2, 32, 40, 26);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.5, 'rgba(255,255,255,0.55)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(32, 2);
    g.bezierCurveTo(48, 24, 58, 38, 52, 50);
    g.bezierCurveTo(46, 64, 18, 64, 12, 50);
    g.bezierCurveTo(6, 38, 16, 24, 32, 2);
    g.fill();
  } else if (kind === 'puff') {
    for (let i = 0; i < 14; i++) {
      const x = 32 + (Math.random() - 0.5) * 26, y = 32 + (Math.random() - 0.5) * 26, r = 10 + Math.random() * 14;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(255,255,255,0.35)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 64, 64);
    }
  } else if (kind === 'flake') {
    g.fillStyle = 'rgba(255,255,255,1)';
    g.beginPath();
    g.moveTo(14, 20); g.lineTo(44, 10); g.lineTo(54, 38); g.lineTo(30, 54); g.lineTo(10, 40);
    g.fill();
  } else if (kind === 'ring') {
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 4;
    g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.beginPath(); g.arc(22, 22, 5, 0, Math.PI * 2); g.fill();
  } else {
    g.fillStyle = 'rgba(255,255,255,1)';
    g.fillRect(6, 6, 52, 52);
  }
  const tex = new THREE.CanvasTexture(c);
  textures.set(kind, tex);
  return tex;
}

const VERT = /* glsl */ `
attribute vec4 aColor;
attribute float aSize;
attribute float aRot;
uniform float uPxScale;
varying vec4 vColor;
varying float vRot;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * projectionMatrix[1][1] * uPxScale / max(-mv.z, 0.02);
  vColor = aColor;
  vRot = aRot;
}`;
const FRAG = /* glsl */ `
uniform sampler2D uMap;
varying vec4 vColor;
varying float vRot;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float c = cos(vRot), s = sin(vRot);
  p = mat2(c, -s, s, c) * p + 0.5;
  vec4 t = texture2D(uMap, p);
  gl_FragColor = vec4(vColor.rgb * t.rgb, vColor.a * t.a);
  if (gl_FragColor.a < 0.01) discard;
}`;

// --- Точки поверхности модели ------------------------------------------------------

export class SurfaceSampler {
  // rest — Map(geometry → Float32Array высот покоя 0..1 по вершинам)
  constructor(root, restHeights) {
    this.samples = [];
    const meshes = [];
    root.traverse((o) => { if (o.isMesh && o.geometry?.attributes?.position && !o.name.startsWith('holo-')) meshes.push(o); });
    const total = meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0) || 1;
    for (const mesh of meshes) {
      const count = mesh.geometry.attributes.position.count;
      const take = Math.max(8, Math.round((4096 * count) / total));
      const h = restHeights.get(mesh.geometry);
      for (let i = 0; i < take; i++) {
        const index = Math.floor(Math.random() * count);
        this.samples.push({ mesh, index, h: h ? h[index] : Math.random() });
      }
    }
    this.v = new THREE.Vector3();
  }

  // Мировая точка случайной выборки; filter(h) — по высоте покоя.
  pick(target, filter) {
    const s = this.samples;
    if (!s.length) return null;
    let item = null;
    for (let tries = 0; tries < 12; tries++) {
      const c = s[Math.floor(Math.random() * s.length)];
      if (!filter || filter(c.h)) { item = c; break; }
    }
    if (!item) return null;
    item.mesh.getVertexPosition(item.index, target);
    return target.applyMatrix4(item.mesh.matrixWorld);
  }
}

// --- Частицы --------------------------------------------------------------------------

function srgb(hex, out) {
  const c = new THREE.Color(hex);
  c.getRGB(out, THREE.SRGBColorSpace);
  return out;
}

export class ParticleLayer {
  constructor(group) {
    this.group = group;
    this.count = 0;
    this.pos = new Float32Array(MAX_PARTICLES * 3);
    this.vel = new Float32Array(MAX_PARTICLES * 3);
    this.age = new Float32Array(MAX_PARTICLES);
    this.life = new Float32Array(MAX_PARTICLES);
    this.seed = new Float32Array(MAX_PARTICLES);
    this.color = new Float32Array(MAX_PARTICLES * 4);
    this.size = new Float32Array(MAX_PARTICLES);
    this.rot = new Float32Array(MAX_PARTICLES);
    this.spawnDebt = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.color, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aRot', new THREE.BufferAttribute(this.rot, 1).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: makeTexture('hot') }, uPxScale: { value: 400 } },
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    group.add(this.points);
    this.look = null;
    this.c0 = { r: 1, g: 1, b: 1 };
    this.c1 = { r: 1, g: 1, b: 1 };
    this.tmp = new THREE.Vector3();
  }

  setLook(lookKey) {
    if (this.look === lookKey) return;
    this.look = lookKey;
    const look = LOOKS[lookKey] || LOOKS.embers;
    this.material.uniforms.uMap.value = makeTexture(look.texture);
    this.material.blending = look.additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    this.material.needsUpdate = true;
    this.spin = look.spin;
  }

  // p — параметры слоя на этот кадр; ctx — { dt, sampler, bounds, front, pxScale, active }
  update(p, ctx) {
    this.setLook(p.look);
    this.material.uniforms.uPxScale.value = ctx.pxScale;
    srgb(p.color, this.c0);
    srgb(p.color2, this.c1);
    const dt = ctx.dt;

    // Рождение.
    if (ctx.active && p.rate > 0) {
      this.spawnDebt += p.rate * dt;
      let n = Math.floor(this.spawnDebt);
      this.spawnDebt -= n;
      n = Math.min(n, 60);
      for (let i = 0; i < n && this.count < MAX_PARTICLES; i++) this.spawn(p, ctx);
    } else {
      this.spawnDebt = 0;
    }

    // Движение.
    const gravity = p.gravity, turb = p.turbulence;
    for (let i = 0; i < this.count; i++) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) { this.kill(i); i--; continue; }
      const k = i * 3, s = this.seed[i], a = this.age[i];
      if (turb > 0) {
        this.vel[k] += Math.sin(a * 3.1 + s * 17.0) * turb * dt;
        this.vel[k + 2] += Math.cos(a * 2.7 + s * 23.0) * turb * dt;
        this.vel[k + 1] += Math.sin(a * 1.9 + s * 11.0) * turb * 0.3 * dt;
      }
      this.vel[k + 1] -= gravity * dt;
      const drag = 1 - Math.min(0.9, 0.6 * dt);
      this.vel[k] *= drag; this.vel[k + 1] *= drag; this.vel[k + 2] *= drag;
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
      if (this.spin) this.rot[i] += (s - 0.5) * dt * 1.5;
      const life = a / this.life[i];
      const fadeIn = Math.min(1, life / 0.12), fadeOut = Math.min(1, (1 - life) / 0.45);
      const ci = i * 4;
      this.color[ci] = this.c0.r + (this.c1.r - this.c0.r) * life;
      this.color[ci + 1] = this.c0.g + (this.c1.g - this.c0.g) * life;
      this.color[ci + 2] = this.c0.b + (this.c1.b - this.c0.b) * life;
      this.color[ci + 3] = p.opacity * fadeIn * fadeOut;
      this.size[i] = Math.max(0.0005, p.size_m * (0.6 + 0.8 * s) * Math.max(0.05, 1 + p.grow * life));
    }
    const g = this.points.geometry;
    g.setDrawRange(0, this.count);
    for (const name of ['position', 'aColor', 'aSize', 'aRot']) g.attributes[name].needsUpdate = true;
  }

  spawn(p, ctx) {
    const v = this.tmp;
    let ok = null;
    const b = ctx.bounds;
    if (p.from === 'around') {
      const ang = Math.random() * Math.PI * 2, r = b.radius * (1.1 + Math.random() * 0.5);
      v.set(b.center.x + Math.cos(ang) * r, b.min.y + Math.random() * (b.max.y - b.min.y) * 1.1, b.center.z + Math.sin(ang) * r);
      ok = v;
    } else {
      let filter = null;
      if (p.from === 'top') filter = (h) => h > 0.82;
      else if (p.from === 'bottom') filter = (h) => h < 0.12;
      else if (p.from === 'edge' && ctx.front !== null && ctx.front !== undefined) {
        const f = ctx.front;
        filter = (h) => Math.abs(h - f) < 0.05;
      }
      ok = ctx.sampler && ctx.sampler.pick(v, filter);
      if (!ok && p.from === 'edge') return; // кромки ещё нет (или уже нет) — нечему лететь
      if (!ok) return;
    }
    const i = this.count++;
    const k = i * 3;
    this.pos[k] = v.x; this.pos[k + 1] = v.y; this.pos[k + 2] = v.z;
    let dx = 0, dy = 0, dz = 0;
    if (p.direction === 'up') dy = 1;
    else if (p.direction === 'down') dy = -1;
    else if (p.direction === 'out') {
      dx = v.x - b.center.x; dz = v.z - b.center.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l; dy = 0.25;
    }
    const sp = p.spread;
    dx += (Math.random() - 0.5) * 2 * sp; dy += (Math.random() - 0.5) * 2 * sp * 0.5; dz += (Math.random() - 0.5) * 2 * sp;
    const speed = p.speed_m_s * (0.6 + Math.random() * 0.8);
    const l = Math.hypot(dx, dy, dz) || 1;
    this.vel[k] = (dx / l) * speed; this.vel[k + 1] = (dy / l) * speed; this.vel[k + 2] = (dz / l) * speed;
    if (p.direction === 'none') { this.vel[k] *= 0.1; this.vel[k + 1] *= 0.1; this.vel[k + 2] *= 0.1; }
    this.age[i] = 0;
    this.life[i] = p.life_s * (0.7 + Math.random() * 0.6);
    this.seed[i] = Math.random();
    this.rot[i] = Math.random() * Math.PI * 2;
  }

  kill(i) {
    const last = --this.count;
    if (i === last) return;
    for (let c = 0; c < 3; c++) { this.pos[i * 3 + c] = this.pos[last * 3 + c]; this.vel[i * 3 + c] = this.vel[last * 3 + c]; }
    for (let c = 0; c < 4; c++) this.color[i * 4 + c] = this.color[last * 4 + c];
    this.age[i] = this.age[last]; this.life[i] = this.life[last]; this.seed[i] = this.seed[last];
    this.size[i] = this.size[last]; this.rot[i] = this.rot[last];
  }

  get alive() { return this.count > 0; }

  dispose() {
    this.group.remove(this.points);
    this.points.geometry.dispose();
    this.material.dispose();
  }
}

// --- Разряды: ломаные между близкими точками поверхности -----------------------------------

const ARC_SEGMENTS = 8;
// Линии WebGL всегда в 1 пиксель: каждый разряд — три слегка смещённые копии.
const ARC_COPIES = [[0, 0, 0], [0.0025, 0.0015, 0], [-0.002, -0.001, 0.002]];

export class ArcLayer {
  constructor(group) {
    this.group = group;
    this.max = 12;
    this.positions = new Float32Array(this.max * ARC_COPIES.length * ARC_SEGMENTS * 2 * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.lines = new THREE.LineSegments(geo, this.material);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 6;
    group.add(this.lines);
    this.bolts = [];
    this.a = new THREE.Vector3();
    this.b = new THREE.Vector3();
  }

  update(p, ctx) {
    this.material.color.set(p.color);
    const count = Math.max(0, Math.min(this.max, Math.round(Number(p.count) || 0)));
    while (this.bolts.length < count) this.bolts.push({ ttl: 0, pts: null });
    this.bolts.length = count;
    let n = 0;
    for (const bolt of this.bolts) {
      bolt.ttl -= ctx.dt;
      if (bolt.ttl <= 0 && ctx.active) {
        bolt.ttl = (0.5 + Math.random()) / Math.max(0.5, p.hz);
        bolt.show = 0.05 + Math.random() * 0.07;
        bolt.pts = this.makeBolt(p, ctx);
      }
      bolt.show -= ctx.dt;
      if (!bolt.pts || bolt.show <= 0) continue;
      for (const [ox, oy, oz] of ARC_COPIES) {
        for (let s = 0; s < ARC_SEGMENTS; s++) {
          const o = (n * ARC_SEGMENTS + s) * 6;
          const a = bolt.pts[s], b = bolt.pts[s + 1];
          this.positions[o] = a[0] + ox; this.positions[o + 1] = a[1] + oy; this.positions[o + 2] = a[2] + oz;
          this.positions[o + 3] = b[0] + ox; this.positions[o + 4] = b[1] + oy; this.positions[o + 5] = b[2] + oz;
        }
        n += 1;
      }
    }
    this.lines.geometry.setDrawRange(0, n * ARC_SEGMENTS * 2);
    this.lines.geometry.attributes.position.needsUpdate = true;
    this.material.opacity = 0.95;
  }

  makeBolt(p, ctx) {
    if (!ctx.sampler) return null;
    if (!ctx.sampler.pick(this.a)) return null;
    let found = false;
    for (let i = 0; i < 10; i++) {
      if (ctx.sampler.pick(this.b) && this.a.distanceTo(this.b) < p.length_m && this.a.distanceTo(this.b) > p.length_m * 0.25) { found = true; break; }
    }
    if (!found) this.b.copy(this.a).add(new THREE.Vector3((Math.random() - 0.5) * p.length_m, Math.random() * p.length_m * 0.5, (Math.random() - 0.5) * p.length_m));
    const pts = [];
    const len = this.a.distanceTo(this.b);
    for (let s = 0; s <= ARC_SEGMENTS; s++) {
      const k = s / ARC_SEGMENTS;
      const q = this.a.clone().lerp(this.b, k);
      if (s > 0 && s < ARC_SEGMENTS) {
        const j = p.jag * len * 0.25;
        q.x += (Math.random() - 0.5) * 2 * j; q.y += (Math.random() - 0.5) * 2 * j; q.z += (Math.random() - 0.5) * 2 * j;
      }
      pts.push([q.x, q.y, q.z]);
    }
    return pts;
  }

  get alive() { return this.bolts.some((b) => b.show > 0); }

  dispose() {
    this.group.remove(this.lines);
    this.lines.geometry.dispose();
    this.material.dispose();
  }
}

// --- Свет от эффекта: точечный источник у модели ------------------------------------------

// The effect's lights stay in the scene once created and are only dimmed when an effect goes off: in three.js a
// change in the NUMBER of lights recompiles the shaders of every lit material of the model — switching to or from
// an effect with a light (Электричество, Тление, Горение…) froze the view for a moment, on a real GPU for seconds.
const LIGHT_POOL = new WeakMap(); // group -> [{ light, used }]

export class LightLayer {
  constructor(group) {
    this.group = group;
    let pool = LIGHT_POOL.get(group);
    if (!pool) LIGHT_POOL.set(group, (pool = []));
    this.slot = pool.find((s) => !s.used);
    if (!this.slot) {
      this.slot = { light: new THREE.PointLight(0xffffff, 0, 3, 2), used: false };
      group.add(this.slot.light);
      pool.push(this.slot);
    }
    this.slot.used = true;
    this.light = this.slot.light;
  }

  update(p, ctx) {
    const b = ctx.bounds;
    this.light.color.set(p.color);
    this.light.intensity = ctx.active ? p.intensity : 0;
    this.light.position.set(b.center.x, b.min.y + (b.max.y - b.min.y) * p.height, b.center.z + b.radius * 0.6);
  }

  get alive() { return false; }

  dispose() {
    this.light.intensity = 0;
    this.slot.used = false;
  }
}
