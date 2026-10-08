// The engine of the demo (core/), loaded at runtime from the studio server — the studio shows effects with exactly
// the code the AR demo runs. Two views:
//   3D  — core/preview.js (orbit, studio light) driven by the studio's own clock: play / pause / scrub / speed;
//   AR  — the demo's real AR session (core/ar/session.js) inside the WebXR simulator (core/sim/), in a phone frame.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Doc, Layer, Model } from './store'

type Any = any
export const core: Record<string, Any> = {}
const load = (p: string) => import(/* @vite-ignore */ p)

export async function loadCore() {
  const [curves, icons, preview, loader, api] = await Promise.all([
    load('/core/fx/curves.js'), load('/core/fx/icons.js'), load('/core/preview.js'), load('/core/model-loader.js'), load('/core/api.js')])
  Object.assign(core, { curves, icons, preview, loader, api })
}
export const evaluate = (v: unknown, t: number): number => core.curves?.evaluate(v, t) ?? Number(v)
export const isCurve = (v: unknown): boolean => !!core.curves?.isCurve(v)
export const iconSvg = (k: string): string => core.icons?.iconSvg(k) ?? ''

/** the preset the engine shows for the open effect (solo = only that layer) */
export function asPreset(doc: Doc, solo: number | null = null) {
  const layers: Layer[] = solo === null ? doc.definition.layers
    : doc.definition.layers.map((l, i) => (i === solo ? { ...l, enabled: true } : { ...l, enabled: false }))
  return { id: doc.key, name: doc.name || 'Без названия', icon: doc.icon, definition: { ...doc.definition, layers } }
}

// ---------------------------------------------------------------- a loaded model (shared by both views)
let catalogCache: Any = null
export interface Loaded { buffer: ArrayBuffer; playlist: { index: number; name: string }[]; defaultIndex: number; holo: Any; model: Any }

export async function loadModel(m: Model, onProgress: (k: number) => void): Promise<Loaded> {
  if (!catalogCache) catalogCache = (await core.api.catalog(core.api.resolveBase())).catalog
  const entry = (catalogCache.models || []).find((x: Any) => x.id === m.id)
  if (!entry) { catalogCache = null; throw new Error('модели нет в каталоге publishing-studio') }
  const l = await core.loader.loadModel(entry, catalogCache, (got: number, total: number) => total && onProgress(got / total))
  return { ...l, model: entry }
}
export function refreshCatalog() { catalogCache = null }

// ---------------------------------------------------------------- 3D view with the studio clock
export class View3D {
  pv: Any
  clock = 0
  playing = true
  speed = 1
  key: string | null = null
  onTick: ((t: number) => void) | null = null
  private sig = ''
  private needCompile = false
  private compiling = false
  private failed = false
  private base: { env: Any; lights: [Any, number][] } | null = null
  onError: ((e: Error) => void) | null = null
  constructor(canvas: HTMLCanvasElement) {
    const pv = new core.preview.Preview(canvas, { autoRotate: false })
    this.pv = pv
    pv.orbit.auto = false
    pv.frame = (t: number) => this.frame(t)
  }
  private frame(t: number) {
    const pv = this.pv
    pv.timer.update(t)
    const real = Math.min(0.1, pv.timer.getDelta())
    const dt = this.playing ? real * this.speed : 0
    this.clock += dt
    const o = pv.orbit
    pv.camera.position.set(o.target.x + o.dist * Math.cos(o.pitch) * Math.sin(o.yaw), o.target.y + o.dist * Math.sin(o.pitch),
      o.target.z + o.dist * Math.cos(o.pitch) * Math.cos(o.yaw))
    pv.camera.lookAt(o.target)
    if (pv.mixer) pv.mixer.update(dt)
    if (pv.engine) {
      pv.root.updateMatrixWorld(true)
      pv.renderer.getDrawingBufferSize(pv.size)
      try {
        pv.engine.update({ elapsed: this.clock, dt, clipTime: pv.current ? pv.current.time : 0, loop: true, pxScale: pv.size.y / 2 })
      } catch (e) {
        // an exception here used to stop three.js's loop for good (a frozen view); keep drawing, say it once
        if (!this.failed) { this.failed = true; console.error(e); this.onError?.(e as Error) }
      }
    }
    // A new set of layers means new shader programs (the model's materials, particles, arcs). Compiled in the
    // render call they froze the tab (~0.3 s per switch to «Электричество» on an RTX 3070, every time: three.js
    // drops programs nobody uses). compileAsync builds them in parallel (KHR_parallel_shader_compile); until they
    // are ready the view keeps its last frame and the UI stays responsive.
    if (this.needCompile && pv.renderer.compileAsync) {
      this.needCompile = false
      this.compiling = true
      pv.renderer.compileAsync(pv.scene, pv.camera).catch(() => {}).finally(() => { this.compiling = false })
    }
    if (!this.compiling) pv.renderer.render(pv.scene, pv.camera)
    this.onTick?.(this.clock)
  }
  async show(l: Loaded) {
    await this.pv.load({ buffer: l.buffer.slice(0), playlist: l.playlist, defaultIndex: l.defaultIndex, holo: l.holo })
    if (l.defaultIndex >= 0) this.pv.play(l.defaultIndex)
  }
  setEffect(preset: Any) {
    this.failed = false
    const e = this.pv.engine
    this.pv.presets = [preset]
    if (!e) return
    e.setPresets([preset])
    if (this.key !== preset.id || !e.isActive(preset.id)) { this.key = preset.id; e.setActive([preset.id], 0); this.restartAt(0) }
    const sig = preset.definition.layers.map((l: Any) => `${l.type}:${l.enabled === false ? 0 : 1}`).join(',')
    if (sig !== this.sig) { this.sig = sig; this.needCompile = true }
  }
  /** effect from the start (and the animation) */
  replay() { this.seek(0); this.pv.engine?.onPlace(0) }
  restartAt(t: number) { this.clock = t }
  seek(t: number) {
    this.clock = Math.max(0, t)
    const e = this.pv.engine
    if (e && this.key && !e.isActive(this.key)) e.setActive([this.key], 0)    // one-shot effects switch off at the end
    if (this.pv.mixer) this.pv.mixer.setTime(this.clock)
  }
  play(index: number) { this.pv.play(index) }
  /** light presets of the 3D view (core/preview.js has a hemisphere, a key and a rim light + an environment) */
  setLight(mode: string) {
    const pv = this.pv
    if (!this.base) {                                   // remember the preview's own setup once
      this.base = { env: pv.scene.environment, lights: [] as [Any, number][] }
      pv.scene.traverse((o: Any) => { if (o.isLight) this.base!.lights.push([o, o.intensity]) })
    }
    const k = { studio: [1, 1, 1, 1], neutral: [1.3, 0.7, 0.4, 0.8], hard: [0.15, 1.9, 0, 0.12], flat: [2.2, 0, 0, 0] }[mode] ?? [1, 1, 1, 1]
    for (const [o, i0] of this.base.lights) {
      const f = o.isHemisphereLight ? k[0] : o === pv.key ? k[1] : k[2]
      o.intensity = i0 * f
    }
    pv.scene.environment = k[3] > 0 ? this.base.env : null
    pv.scene.environmentIntensity = k[3]
  }
  /** textures off: the model's shape and the effects alone (light for weak devices, or to judge the effect) */
  setTextures(on: boolean) {
    this.pv.root?.traverse((o: Any) => {
      if (!o.isMesh) return
      for (const m of [].concat(o.material)) {
        const mm = m as Any
        if (!mm.userData.__maps) mm.userData.__maps = { map: mm.map, normalMap: mm.normalMap, roughnessMap: mm.roughnessMap, metalnessMap: mm.metalnessMap, color: mm.color?.clone() }
        const s = mm.userData.__maps
        mm.map = on ? s.map : null; mm.normalMap = on ? s.normalMap : null
        mm.roughnessMap = on ? s.roughnessMap : null; mm.metalnessMap = on ? s.metalnessMap : null
        if (mm.color && s.color) { if (on) mm.color.copy(s.color); else mm.color.set('#b9bec8') }
        mm.needsUpdate = true
      }
    })
    this.needCompile = true
  }
  get animations(): { index: number; name: string }[] { return this.pv.playlist || [] }
  get currentAnimation(): number { return this.pv.currentIndex ?? -1 }
  async grab(): Promise<Blob> {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    for (let i = 0; i < 100 && this.compiling; i++) await new Promise((r) => setTimeout(r, 50))   // shaders ready first
    this.frame(performance.now())
    const src: HTMLCanvasElement = this.pv.renderer.domElement            // transparent WebGL canvas -> on the studio's background
    const out = document.createElement('canvas')
    out.width = src.width; out.height = src.height
    const g = out.getContext('2d')!
    const flat = getComputedStyle(src.parentElement ?? src).backgroundColor        // the view's background (state.bg)
    if (flat && flat !== 'rgba(0, 0, 0, 0)') g.fillStyle = flat
    else {
      const grad = g.createRadialGradient(out.width / 2, out.height * 0.4, 0, out.width / 2, out.height * 0.4, Math.max(out.width, out.height) * 0.7)
      grad.addColorStop(0, '#232836'); grad.addColorStop(1, '#101217')
      g.fillStyle = grad
    }
    g.fillRect(0, 0, out.width, out.height)
    g.drawImage(src, 0, 0)
    return new Promise((res, rej) => out.toBlob((b: Blob | null) => (b ? res(b) : rej(new Error('no frame'))), 'image/png'))
  }
  dispose() { this.pv.dispose() }
}

// ---------------------------------------------------------------- AR view (the demo's AR UI in the simulator)
export class ViewAR {
  ctrl: Any = null
  token = 0
  restarting = false
  frame: HTMLElement
  constructor(frame: HTMLElement) { this.frame = frame }
  async start(l: Loaded, presets: Any[], activeKey: string, onMsg: (m: string) => void) {
    const token = ++this.token
    if (this.ctrl) { this.restarting = true; this.ctrl.end(); await new Promise((r) => setTimeout(r, 60)) }
    if (token !== this.token) return
    this.restarting = false
    const sim = (window as Any).HoloXrSim
    sim.install({ frame: this.frame })
    try {
      const xr = await load('/core/ar/session.js')
      const ctrl = await xr.start({
        title: l.model.name || l.model.id, model: Promise.resolve(l), presets, active: [activeKey], holo: l.holo, autoPlace: true,
        onEnd: () => {
          if (this.ctrl === ctrl) this.ctrl = null
          sim.uninstall()
          if (!this.restarting && token === this.token) setTimeout(() => { if (token === this.token) this.start(l, presets, activeKey, onMsg) }, 400)
        },
      })
      this.ctrl = ctrl
      onMsg('')
    } catch (e) {
      sim.uninstall()
      onMsg('AR-просмотр не запустился: ' + ((e as Error).message || e))
    }
  }
  setEffect(presets: Any[], key: string) { if (this.ctrl) { this.ctrl.setPresets(presets); this.ctrl.setActive([key]) } }
  replay(key: string) { if (this.ctrl) { this.ctrl.setActive([]); this.ctrl.setActive([key]) } }
  async grab(): Promise<Blob> {
    const c = document.querySelector<HTMLCanvasElement>('canvas.xr-canvas')
    if (!c) throw new Error('AR-просмотр не идёт')
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('no frame'))), 'image/png'))
  }
  stop() { this.token++; this.restarting = true; this.ctrl?.end(); this.ctrl = null }
}
