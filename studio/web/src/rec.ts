// Recording mode for marketing-studio (holo-marketing/docs/INTEGRATION.md §1, format «AR-демо без съёмки»): the studio
// as /?local=1&rec=ar&view=ar&model=<id>[&preset=<id>] (sandbox: nothing reaches the server) exposes window.__rec.
// The recorder steps the page in VIRTUAL time (CDP), sets the simulated phone's pose per frame and switches the effect
// at given moments; frames are screenshots of the phone (the real AR UI of the demo app, not a re-creation).
import { view } from './components/Viewport'
import { useS } from './store'

type V3 = [number, number, number]
const sim = () => (window as unknown as { __xrSim?: { _pos: { set: (x: number, y: number, z: number) => void; toArray: () => V3 }; _yaw: number; _pitch: number } }).__xrSim

export function installRec() {
  const rec = {
    version: 1,
    /** the AR session runs, the model is placed (autoPlace) and its first frames are drawn */
    async ready(timeoutMs = 120000) {
      const t0 = performance.now()
      while (performance.now() - t0 < timeoutMs) {
        if (view.ar?.ctrl && sim() && document.querySelector('canvas.xr-canvas')) { await new Promise((r) => setTimeout(r, 1500)); return }
        await new Promise((r) => setTimeout(r, 200))
      }
      throw new Error('rec: AR-просмотр не запустился')
    },
    pose() { const s = sim(); return s ? { pos: s._pos.toArray(), yaw: s._yaw, pitch: s._pitch } : null },
    setPose(p: { pos: V3; yaw: number; pitch: number }) { const s = sim(); if (!s) return; s._pos.set(...p.pos); s._yaw = p.yaw; s._pitch = p.pitch },
    /** the effect of the open preset on / off (the demo's own effect rail does the same) */
    effect(on: boolean) { const key = useS.getState().doc?.key; view.ar?.ctrl?.setActive(on && key ? [key] : []) },
    phoneRect(): [number, number, number, number] {
      const r = document.querySelector('.phone')!.getBoundingClientRect()
      return [r.x, r.y, r.width, r.height]
    },
  }
  ;(window as unknown as { __rec: typeof rec }).__rec = rec
  document.documentElement.classList.add('rec-mode')
}
