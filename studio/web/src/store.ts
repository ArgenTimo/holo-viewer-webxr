// Data layer of the studio: REST + WebSocket of the studio server, the open effect (server-side working draft) with
// undo / redo, the studio state (model, view, playback), saved effects and the layer library from the engine.
import { create } from 'zustand'

export interface Param { kind: 'number' | 'color' | 'choice'; label: string; min: number; max: number; step: number; default: unknown; unit?: string; options?: [string, string][] }
export interface LayerSpec { group: string; kind: string; label: string; note: string | null; requires: string | null; params: Record<string, Param> }
export interface Spec { groups: [string, string][]; layers: Record<string, LayerSpec>; icons: [string, string][]; templates: Preset[]; limits: { layers: number; params: number; bytes: number } }
export type Layer = { type: string; enabled?: boolean; [k: string]: unknown }
export interface Definition { trigger: 'always' | 'place'; duration_s: number; loop: boolean; layers: Layer[] }
export interface Doc { key: string; id?: string; name: string; icon: string; definition: Definition; version?: number; from?: string }
export interface Preset { id: string; name: string; icon?: string; definition: Definition; version?: number; in_ui?: boolean; order?: number; revs?: number }
export interface Check { errors: string[]; warnings: string[]; bytes?: number; params?: number }
export type LightMode = 'studio' | 'neutral' | 'hard' | 'flat'
/** «?local=1»: a private sandbox tab (marketing-studio's recording, holo-marketing/docs/INTEGRATION.md): the state and the
 *  effect draft live only in this tab — nothing is sent to the server, no events; ?model=&view=ar|3d&anim=&preset= */
const Q = new URLSearchParams(location.search)
export const LOCAL = Q.get('local') === '1'
export const REC = Q.get('rec')
export interface StudioState { model_id: string | null; view: '3d' | 'ar'; animation: string | null; speed: number; paused: boolean; light?: LightMode; textures?: boolean; bg?: string }
export interface Model { id: string; name: string; rig_id: string | null; animations: number; thumbnail: string | null; height_m?: number }

export async function api<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path.startsWith('/') ? path : `/api/${path}`, { headers: { 'Content-Type': 'application/json' }, ...init })
  if (!r.ok) {
    const t = await r.text()
    let msg = t
    try { msg = JSON.parse(t).detail ?? JSON.parse(t).error ?? t } catch { /* plain */ }
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg))
  }
  const t = await r.text()
  return (t ? JSON.parse(t) : null) as T
}
export const send = <T = unknown>(method: string, path: string, body?: unknown) => api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
export const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v))

interface Edit { doc: Doc; label: string; author: string }
interface S {
  client: number | null; connected: boolean
  spec: Spec | null; presets: Preset[]; presetsErr: string | null; models: Model[]; modelsErr: string | null
  doc: Doc | null; dirty: boolean; rev: number; check: Check | null; lastAuthor: string | null
  undo: Edit[]; redo: Edit[]
  st: StudioState
  solo: number | null                        // preview-only: show just this layer
  busy: Record<string, string>               // background work shown in the top bar: key -> what is happening
  toast: { text: string; kind: 'ok' | 'err' | 'info'; t: number } | null
}
export const useS = create<S>(() => ({
  client: null, connected: false, spec: null, presets: [], presetsErr: null, models: [], modelsErr: null,
  doc: null, dirty: false, rev: 0, check: null, lastAuthor: null, undo: [], redo: [],
  st: { model_id: null, view: '3d', animation: null, speed: 1, paused: false, light: 'studio', textures: true }, solo: null, busy: {}, toast: null,
}))

export const toast = (text: string, kind: 'ok' | 'err' | 'info' = 'info') => useS.setState({ toast: { text, kind, t: Date.now() } })
export const busy = (key: string, what: string | null) => useS.setState((s) => {
  const b = { ...s.busy }
  if (what) b[key] = what; else delete b[key]
  return { busy: b }
})

// ---------------------------------------------------------------- the open effect: edit, undo, sync with the server
let pushTimer: ReturnType<typeof setTimeout> | null = null
let lastLabel = '', lastLabelAt = 0

/** change the open effect: fn mutates a copy. Edits with the same label within 1.2 s merge into one undo step
 * (dragging a slider is one step). live = no structure change (the engine only needs new uniforms). */
export function edit(label: string, fn: (d: Doc) => void) {
  const s = useS.getState()
  if (!s.doc) return
  const next = clone(s.doc)
  fn(next)
  const merge = label === lastLabel && Date.now() - lastLabelAt < 1200
  lastLabel = label; lastLabelAt = Date.now()
  useS.setState({ doc: next, dirty: true, redo: [], undo: merge ? s.undo : [...s.undo, { doc: s.doc, label, author: 'user' }].slice(-200) })
  schedulePush()
}

function schedulePush() {
  if (LOCAL) return                                         // sandbox: the server's draft is not touched
  if (pushTimer) clearTimeout(pushTimer)
  pushTimer = setTimeout(pushDraft, 350)
}

async function pushDraft() {
  const s = useS.getState()
  if (!s.doc) return
  try {
    const r = await send<{ rev: number; check: Check }>('PUT', '/api/draft', { doc: s.doc, dirty: s.dirty, origin: String(s.client) })
    useS.setState({ rev: r.rev, check: r.check })
  } catch (e) { toast('черновик не сохранился на сервере: ' + (e as Error).message, 'err') }
}

export function undo() {
  const s = useS.getState()
  const e = s.undo[s.undo.length - 1]
  if (!e || !s.doc) return
  useS.setState({ doc: e.doc, undo: s.undo.slice(0, -1), redo: [...s.redo, { doc: s.doc, label: e.label, author: e.author }], dirty: true })
  lastLabel = ''
  toast('отменено: ' + e.label)
  schedulePush()
}
export function redo() {
  const s = useS.getState()
  const e = s.redo[s.redo.length - 1]
  if (!e || !s.doc) return
  useS.setState({ doc: e.doc, redo: s.redo.slice(0, -1), undo: [...s.undo, { doc: s.doc, label: e.label, author: e.author }], dirty: true })
  lastLabel = ''
  schedulePush()
}

/** open another effect (keeps it undoable: «открыть» is a step too) */
export function openDoc(doc: Doc, label: string, dirty = false) {
  const s = useS.getState()
  useS.setState({ doc: clone(doc), dirty, solo: null, redo: [], undo: s.doc ? [...s.undo, { doc: s.doc, label, author: 'user' }].slice(-200) : [] })
  lastLabel = ''
  schedulePush()
}

/** the server's draft changed by someone else (Claude, the platform): take it, as an undoable step */
async function pullDraft(author: string, note: string | null) {
  const d = await api<{ doc: Doc; dirty: boolean; rev: number; check: Check; author: string }>('/api/draft')
  const s = useS.getState()
  useS.setState({ doc: d.doc, dirty: d.dirty, rev: d.rev, check: d.check, lastAuthor: author,
    undo: s.doc ? [...s.undo, { doc: s.doc, label: note || author, author }].slice(-200) : s.undo, redo: [] })
  if (author.startsWith('claude')) toast(`Claude: ${note || 'изменил эффект'}`, 'info')
}

// ---------------------------------------------------------------- loading + events
export async function loadPresets() {
  try { useS.setState({ presets: await api<Preset[]>('/api/presets'), presetsErr: null }) }
  catch (e) { useS.setState({ presetsErr: (e as Error).message }) }
}
export async function loadModels() {
  busy('models', 'каталог publishing-studio…')
  try { useS.setState({ models: await api<Model[]>('/api/models'), modelsErr: null }) }
  catch (e) { useS.setState({ modelsErr: (e as Error).message }) }
  finally { busy('models', null) }
}
export async function patchState(ch: Partial<StudioState>) {
  useS.setState((s) => ({ st: { ...s.st, ...ch } }))
  if (LOCAL) return
  try { await send('PATCH', '/api/state', { ...ch, origin: String(useS.getState().client) }) } catch { /* offline: keep local */ }
}

export type Handler = (e: { type: string; [k: string]: unknown }) => void
export const handlers = new Set<Handler>()

export function connect() {
  if (LOCAL) { useS.setState({ connected: true }); return () => {} }      // sandbox: no events in, nothing out
  let ws: WebSocket | null = null, stop = false, retry = 500
  const open = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
    ws.onopen = () => { retry = 500; useS.setState({ connected: true }) }
    ws.onmessage = (m) => {
      const e = JSON.parse(m.data)
      if (e.type === 'hello') {
        useS.setState({ client: e.client })
        ws?.send(JSON.stringify({ type: 'build', current: true }))
      }
      const mine = String(e.origin ?? '') === String(useS.getState().client)
      if (e.type === 'draft' && !mine) pullDraft(String(e.author ?? '?'), (e.note as string) ?? null).catch(() => {})
      if (e.type === 'state' && !mine) api<StudioState>('/api/state').then((st) => useS.setState({ st })).catch(() => {})
      if (e.type === 'presets') loadPresets()
      handlers.forEach((h) => h(e))
    }
    ws.onclose = () => { useS.setState({ connected: false }); if (!stop) setTimeout(open, (retry = Math.min(retry * 2, 8000))) }
  }
  open()
  const active = () => { if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'active' })) }
  window.addEventListener('pointerdown', active); window.addEventListener('keydown', active); window.addEventListener('focus', active)
  return () => { stop = true; ws?.close() }
}

export async function boot() {
  const [spec, d, st] = await Promise.all([
    api<Spec>('/api/spec'), api<{ doc: Doc; dirty: boolean; rev: number; check: Check }>('/api/draft'), api<StudioState>('/api/state')])
  const local = LOCAL ? { ...st, model_id: Q.get('model') ?? st.model_id, view: (Q.get('view') as StudioState['view']) ?? st.view,
    animation: Q.get('anim') ?? st.animation, paused: false, speed: 1 } : st
  useS.setState({ spec, doc: d.doc, dirty: d.dirty, rev: d.rev, check: d.check, st: local })
  await loadPresets(); loadModels()
  const pid = LOCAL ? Q.get('preset') : null
  const p = pid ? useS.getState().presets.find((x) => x.id === pid) : null
  if (p) useS.setState({ doc: { key: p.id, id: p.id, name: p.name, icon: p.icon ?? 'sparkles', definition: p.definition, version: p.version } })
}

export const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10, m100 = n % 100
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many
}
