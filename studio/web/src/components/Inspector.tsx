// The open effect: name + icon, launch (trigger / duration / loop), validation, the layer stack (drag to reorder,
// on / off, solo in the preview, duplicate, delete), every param (slider + number; any number → a curve in time with
// its graph), add a layer (grouped menu with what each layer does).
import { useState } from 'react'
import { ChevronDown, ChevronRight, Copy, Crosshair, GripVertical, Plus, Trash2, TriangleAlert, Waves } from 'lucide-react'
import { evaluate, iconSvg, isCurve } from '../engine'
import { clone, edit, useS, type Layer, type Param } from '../store'
import { Icon, Popover } from './ui'

const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : String(+v.toFixed(3)))

export function Inspector() {
  const doc = useS((s) => s.doc)
  const spec = useS((s) => s.spec)
  const check = useS((s) => s.check)
  const solo = useS((s) => s.solo)
  const [open, setOpen] = useState<Set<number>>(new Set([0]))
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  if (!doc || !spec) return <aside className="inspector" />
  const def = doc.definition
  const max = spec.limits.layers
  const toggle = (i: number) => { const n = new Set(open); if (n.has(i)) n.delete(i); else n.add(i); setOpen(n) }
  const move = (from: number, to: number) => {
    if (from === to) return
    edit('порядок слоёв', (d) => { const l = d.definition.layers; l.splice(to, 0, l.splice(from, 1)[0]) })
    setOpen(new Set([to]))
    if (solo !== null) useS.setState({ solo: null })
  }
  return <aside className="inspector">
    <div className="ins-head">
      <Popover title="иконка на панели AR" button={<Icon svg={iconSvg(doc.icon)} size={22} />}>
        {(close) => <div className="icon-grid">{spec.icons.map(([k, label]) =>
          <button type="button" key={k} title={label} className={k === doc.icon ? 'on' : ''} onClick={() => { edit('иконка', (d) => { d.icon = k }); close() }}>
            <Icon svg={iconSvg(k)} /></button>)}</div>}
      </Popover>
      <input className="name-in" value={doc.name} maxLength={60} placeholder="название эффекта" aria-label="Название эффекта"
             onChange={(e) => { const v = e.target.value; edit('название', (d) => { d.name = v }) }} />
    </div>

    <div className="launch">
      <label>Запуск
        <select value={def.trigger} onChange={(e) => { const v = e.target.value as 'always' | 'place'; edit('запуск', (d) => { d.definition.trigger = v }) }}>
          <option value="always">сразу при включении</option><option value="place">при постановке модели</option>
        </select></label>
      <label title="0 — эффект идёт, пока включён">Длится, с
        <input type="number" min={0} max={600} step={0.1} value={def.duration_s}
               onChange={(e) => { const v = Math.max(0, Math.min(600, Number(e.target.value) || 0)); edit('длительность', (d) => { d.definition.duration_s = v }) }} /></label>
      <label className="chk" title="по окончании начинать заново"><input type="checkbox" checked={!!def.loop} disabled={!def.duration_s}
               onChange={(e) => { const v = e.target.checked; edit('повтор', (d) => { d.definition.loop = v }) }} /> повторять</label>
    </div>

    {check && (check.errors.length > 0 || check.warnings.length > 0) && <div className="checks">
      {check.errors.map((x) => <div key={x} className="err"><TriangleAlert size={13} /> {x}</div>)}
      {check.warnings.map((x) => <div key={x} className="warn"><TriangleAlert size={13} /> {x}</div>)}
    </div>}

    <div className="layers-h">
      <b>Слои</b><span className="muted small">{def.layers.length} из {max} · сверху вниз = порядок наложения</span>
      {solo !== null && <button type="button" className="chip-btn on" onClick={() => useS.setState({ solo: null })} title="показывать все слои">соло: {solo + 1} ✕</button>}
    </div>
    <div className="layers">
      {def.layers.map((layer, i) => {
        const ls = spec.layers[layer.type]
        const isOpen = open.has(i)
        const off = layer.enabled === false
        return <div key={i} className={`layer ${off ? 'off' : ''} ${solo === i ? 'solo' : ''} ${over === i && drag !== null && drag !== i ? 'drop' : ''}`}
                    onDragOver={(e) => { if (drag !== null) { e.preventDefault(); setOver(i) } }}
                    onDrop={(e) => { e.preventDefault(); if (drag !== null) move(drag, i); setDrag(null); setOver(null) }}>
          <div className="layer-head" onClick={() => toggle(i)}>
            <span className="grip" draggable onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = 'move' }} onDragEnd={() => { setDrag(null); setOver(null) }}
                  onClick={(e) => e.stopPropagation()} title="перетащить"><GripVertical size={14} /></span>
            <input type="checkbox" checked={!off} title={off ? 'включить слой' : 'выключить слой'} onClick={(e) => e.stopPropagation()}
                   onChange={(e) => { const on = e.target.checked; edit(`слой ${i + 1} вкл`, (d) => { if (on) delete d.definition.layers[i].enabled; else d.definition.layers[i].enabled = false }) }} />
            {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <b className="ellipsis">{ls ? ls.label : layer.type}</b>
            <span className="muted small grp">{ls ? spec.groups.find(([g]) => g === ls.group)?.[1] : 'неизвестный'}</span>
            <span className="spacer" />
            <button type="button" className={`ico ${solo === i ? 'on' : ''}`} title="соло: показать в просмотре только этот слой (не сохраняется)"
                    onClick={(e) => { e.stopPropagation(); useS.setState({ solo: solo === i ? null : i }) }}><Crosshair size={13} /></button>
            <button type="button" className="ico" title="дублировать слой" disabled={def.layers.length >= max}
                    onClick={(e) => { e.stopPropagation(); edit('дубль слоя', (d) => { d.definition.layers.splice(i + 1, 0, clone(d.definition.layers[i])) }); setOpen(new Set([i + 1])) }}><Copy size={13} /></button>
            <button type="button" className="ico" title={def.layers.length <= 1 ? 'последний слой удалить нельзя' : 'удалить слой'} disabled={def.layers.length <= 1}
                    onClick={(e) => { e.stopPropagation(); edit('удалить слой', (d) => { d.definition.layers.splice(i, 1) }); useS.setState({ solo: null }) }}><Trash2 size={13} /></button>
          </div>
          {isOpen && <div className="layer-body">
            {!ls && <p className="note">Этот слой студия не знает: он сохранится как есть, но не рисуется.</p>}
            {ls?.note && <p className="note">{ls.note}</p>}
            {ls && !Object.keys(ls.params).length && <p className="note">Без настроек.</p>}
            {ls && Object.entries(ls.params).map(([k, p]) => <ParamRow key={k} i={i} k={k} p={p} layer={layer} />)}
          </div>}
        </div>
      })}
    </div>
    <AddLayer disabled={def.layers.length >= max} onAdded={(i) => setOpen(new Set([i]))} />
  </aside>
}

function AddLayer({ disabled, onAdded }: { disabled: boolean; onAdded: (i: number) => void }) {
  const spec = useS((s) => s.spec)!
  return <Popover title={disabled ? 'достигнут предел слоёв publishing-studio' : 'добавить слой'} button={<span className={`add-layer ${disabled ? 'dis' : ''}`}><Plus size={14} /> слой</span>}>
    {(close) => <div className="add-menu">{spec.groups.map(([g, label]) => <div key={g}>
      <div className="sec">{label}</div>
      <div className="add-row">{Object.entries(spec.layers).filter(([, l]) => l.group === g).map(([type, l]) =>
        <button type="button" key={type} disabled={disabled} title={l.note ?? ''} onClick={() => {
          const layer: Layer = { type, ...Object.fromEntries(Object.entries(l.params).map(([k, p]) => [k, clone(p.default)])) }
          let at = 0
          edit('добавить слой', (d) => { d.definition.layers.push(layer); at = d.definition.layers.length - 1 })
          onAdded(at); close()
        }}>{l.label}</button>)}</div>
    </div>)}</div>}
  </Popover>
}

function ParamRow({ i, k, p, layer }: { i: number; k: string; p: Param; layer: Layer }) {
  const v = layer[k] ?? p.default
  const set = (val: unknown) => edit(`${i}.${k}`, (d) => { d.definition.layers[i][k] = val })
  if (p.kind === 'color') return <div className="param">
    <span className="pl">{p.label}</span>
    <span className="pc"><input type="color" value={String(v)} onChange={(e) => set(e.target.value)} /><code>{String(v)}</code></span>
  </div>
  if (p.kind === 'choice') return <div className="param">
    <span className="pl">{p.label}</span>
    <select value={String(v)} onChange={(e) => set(e.target.value)}>{p.options!.map(([val, t]) => <option key={val} value={val}>{t}</option>)}</select>
  </div>
  const curve = isCurve(v)
  const toCurve = () => {
    if (curve) { const c = v as { ramp?: number[]; pulse?: number[]; flicker?: number[] }; set((c.ramp ?? c.pulse ?? c.flicker)![1]) }
    else set({ ramp: [p.min, Number(v)], seconds: 3, ease: 'out' })
  }
  return <div className={`param ${curve ? 'has-curve' : ''}`}>
    <span className="pl">{p.label}{p.unit ? `, ${p.unit}` : ''}</span>
    {!curve && <span className="pn">
      <input type="range" min={p.min} max={p.max} step={p.step} value={Number(v)} onChange={(e) => set(Number(e.target.value))} />
      <input type="number" className="num" min={p.min} max={p.max} step={p.step} value={fmt(Number(v))}
             onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) set(n) }} />
    </span>}
    <button type="button" className={`ico curve ${curve ? 'on' : ''}`} title={curve ? 'сделать постоянным' : 'менять во времени (кривая)'} onClick={toCurve}><Waves size={13} /></button>
    {curve && <CurveEditor value={v as Record<string, unknown>} p={p} set={set} />}
  </div>
}

type Curve = { ramp?: [number, number]; pulse?: [number, number]; flicker?: [number, number]; seconds?: number; delay_s?: number; loop?: string; ease?: string; hz?: number }

function CurveEditor({ value, p, set }: { value: Record<string, unknown>; p: Param; set: (v: unknown) => void }) {
  const c = value as Curve
  const kind = c.ramp ? 'ramp' : c.pulse ? 'pulse' : 'flicker'
  const pair = (c.ramp ?? c.pulse ?? c.flicker)!
  const up = (ch: Partial<Curve>) => set({ ...c, ...ch })
  const setPair = (j: number, n: number) => { const np = [...pair] as [number, number]; np[j] = n; up({ [kind]: np } as Partial<Curve>) }
  const span = kind === 'ramp' ? Math.max(2, ((c.delay_s ?? 0) + (c.seconds ?? 1)) * (c.loop && c.loop !== 'once' ? 2.5 : 1.3)) : Math.max(2, 3 / (c.hz || 1))
  const W = 260, H = 54
  const pts = Array.from({ length: 97 }, (_, n) => {
    const t = (n / 96) * span
    const y = (evaluate(c, t) - p.min) / ((p.max - p.min) || 1)
    return `${(n / 96) * W},${H - 3 - Math.max(0, Math.min(1, y)) * (H - 6)}`
  }).join(' ')
  const num = (label: string, val: number, on: (n: number) => void, step = p.step) =>
    <label>{label}<input type="number" className="num" step={step} value={+val.toFixed(4)} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) on(n) }} /></label>
  return <div className="curve-ed">
    <svg viewBox={`0 0 ${W} ${H}`} className="curve-graph" preserveAspectRatio="none" aria-label="график параметра во времени">
      <line x1="0" y1={H - 3} x2={W} y2={H - 3} className="axis" />
      <polyline points={pts} />
      <text x="2" y="10">{fmt(p.max)}</text><text x="2" y={H - 6}>{fmt(p.min)}</text><text x={W - 30} y={H - 6}>{fmt(span)} с</text>
    </svg>
    <div className="curve-fields">
      <label>Как<select value={kind} onChange={(e) => {
        const k = e.target.value
        set(k === 'ramp' ? { ramp: [...pair], seconds: 3, ease: 'out' } : { [k]: [...pair], hz: k === 'pulse' ? 1 : 8 })
      }}><option value="ramp">рампа</option><option value="pulse">пульс</option><option value="flicker">мерцание</option></select></label>
      {num(kind === 'ramp' ? 'от' : 'мин', pair[0], (n) => setPair(0, n))}
      {num(kind === 'ramp' ? 'до' : 'макс', pair[1], (n) => setPair(1, n))}
      {kind === 'ramp' ? <>
        {num('за, с', c.seconds ?? 1, (n) => up({ seconds: Math.max(0.05, n) }), 0.1)}
        {num('задержка, с', c.delay_s ?? 0, (n) => up({ delay_s: Math.max(0, n) }), 0.1)}
        <label>повтор<select value={c.loop ?? 'once'} onChange={(e) => up({ loop: e.target.value })}>
          <option value="once">один раз</option><option value="loop">по кругу</option><option value="pingpong">туда-обратно</option></select></label>
        <label>ход<select value={c.ease ?? 'linear'} onChange={(e) => up({ ease: e.target.value })}>
          <option value="linear">ровно</option><option value="in">разгон</option><option value="out">торможение</option><option value="inout">плавно</option></select></label>
      </> : num('частота, Гц', c.hz ?? 1, (n) => up({ hz: Math.max(0.01, n) }), 0.1)}
    </div>
  </div>
}
