// Timeline of the open effect (3D view): play / pause (Space), from the start (Home), scrub by dragging, speed;
// one track per layer with the graphs of its curves — what changes when. In AR the time runs by itself (↺ restarts).
import { useEffect, useRef, useState } from 'react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import { evaluate, isCurve } from '../engine'
import { patchState, useS, type Doc } from '../store'
import { view } from './Viewport'

const LABEL = 150                                     // px, the layer names column (--tl-label)
const COLORS = ['#a77bff', '#5ad1ff', '#ffb35a', '#6fe39b', '#ff6f8f', '#e6e66f']

function curveEnd(doc: Doc): number {
  let end = 0
  for (const l of doc.definition.layers) for (const v of Object.values(l)) {
    if (!isCurve(v)) continue
    const c = v as { ramp?: number[]; seconds?: number; delay_s?: number; loop?: string; hz?: number }
    end = Math.max(end, c.ramp ? (c.delay_s ?? 0) + (c.seconds ?? 1) * (c.loop && c.loop !== 'once' ? 2 : 1) : 2 / (c.hz || 1))
  }
  return end
}

export function Timeline() {
  const doc = useS((s) => s.doc)
  const spec = useS((s) => s.spec)
  const st = useS((s) => s.st)
  const [t, setT] = useState(0)
  const track = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)

  useEffect(() => {                                  // the view's clock → the playhead (~20 fps is enough)
    let last = 0
    const v = view.v3
    if (!v) return
    v.onTick = (c) => { const now = performance.now(); if (now - last > 50) { last = now; setT(c) } }
    return () => { if (v) v.onTick = null }
  }, [view.v3])                                      // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, .xterm')) return
      if (e.code === 'Space') { e.preventDefault(); patchState({ paused: !useS.getState().st.paused }) }
      if (e.code === 'Home') { e.preventDefault(); view.v3?.replay() }
    }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [])

  if (!doc || !spec) return <div className="timeline" />
  const d = doc.definition
  const W = d.duration_s > 0 ? d.duration_s : Math.max(6, Math.ceil(curveEnd(doc) * 1.25))
  const shown = d.duration_s > 0 ? (d.loop ? t % W : Math.min(t, W)) : t % W
  const seekAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect()
    const k = Math.max(0, Math.min(1, (clientX - r.left - LABEL) / Math.max(1, r.width - LABEL)))
    view.v3?.seek(k * W); setT(k * W)
  }
  const ar = st.view === 'ar'
  return <div className={`timeline ${ar ? 'ar' : ''}`}>
    <div className="tl-ctrl">
      <button type="button" className="ico big" title={st.paused ? 'играть (пробел)' : 'пауза (пробел)'} disabled={ar} onClick={() => patchState({ paused: !st.paused })}>
        {st.paused ? <Play size={16} /> : <Pause size={16} />}</button>
      <button type="button" className="ico big" title="с начала (Home)" onClick={() => (ar ? view.ar?.replay(doc.key) : view.v3?.replay())}><RotateCcw size={15} /></button>
      <span className="tl-time">{ar ? 'AR: время идёт само' : `${shown.toFixed(2)} / ${W.toFixed(1)} с`}</span>
      <label className="small muted">скорость <select value={st.speed} disabled={ar} onChange={(e) => patchState({ speed: Number(e.target.value) })}>
        {[0.1, 0.25, 0.5, 1, 2].map((x) => <option key={x} value={x}>{x}×</option>)}</select></label>
      <span className="muted small">{d.duration_s > 0 ? (d.loop ? 'повторяется' : 'один раз') : 'идёт, пока включён'}</span>
    </div>
    <div className="tl-tracks" ref={track} style={{ ['--tl-label' as string]: `${LABEL}px` }}
         onPointerDown={(e) => { if (ar) return; dragging.current = true; (e.target as HTMLElement).setPointerCapture(e.pointerId); seekAt(e.clientX) }}
         onPointerMove={(e) => { if (dragging.current) seekAt(e.clientX) }}
         onPointerUp={() => { dragging.current = false }}>
      {d.layers.map((l, i) => {
        const ls = spec.layers[l.type]
        const curves = Object.entries(l).filter(([, v]) => isCurve(v))
        return <div key={i} className={`tl-row ${l.enabled === false ? 'off' : ''}`}>
          <span className="tl-label ellipsis" title={ls?.label}>{i + 1}. {ls?.label ?? l.type}</span>
          <svg className="tl-svg" viewBox="0 0 400 22" preserveAspectRatio="none">
            {!curves.length && <line x1="0" y1="11" x2="400" y2="11" className="flat" />}
            {curves.map(([k, v], n) => {
              const p = ls?.params[k]
              const lo = p?.min ?? 0, hi = p?.max ?? 1
              const pts = Array.from({ length: 121 }, (_, j) => {
                const y = (evaluate(v, (j / 120) * W) - lo) / ((hi - lo) || 1)
                return `${(j / 120) * 400},${20 - Math.max(0, Math.min(1, y)) * 18}`
              }).join(' ')
              return <polyline key={k} points={pts} style={{ stroke: COLORS[n % COLORS.length] }}><title>{p?.label ?? k}</title></polyline>
            })}
          </svg>
        </div>
      })}
      {!ar && <div className="tl-head" style={{ left: `calc(var(--tl-label) + (100% - var(--tl-label)) * ${shown / W})` }} />}
    </div>
  </div>
}
