// The view: 3D (orbit, studio light, the studio clock — the timeline below drives it) or AR (the demo's AR UI in the
// WebXR simulator, in a phone frame). Model and animation pickers on top; loading is shown with progress. Answers
// capture requests (Claude's capture_view): grabs the view (optionally at effect time t) and uploads it.
import { useEffect, useRef, useState } from 'react'
import { Box, Smartphone, Video } from 'lucide-react'
import { asPreset, core, loadModel, View3D, ViewAR, type Loaded } from '../engine'
import { busy, handlers, patchState, toast, useS } from '../store'
import { OwnerBadge } from './OwnerBadge'

export const view: { v3: View3D | null; ar: ViewAR | null } = { v3: null, ar: null }
/** backgrounds of the 3D view (state.bg) — the dark gradient as before, graphite, neutral grey, light, white */
export const BGS: Record<string, [string, string]> = {
  dark: ['radial-gradient(ellipse at 50% 40%, #232836, #101217)', 'тёмный'], graphite: ['#2a2e35', 'графит'],
  grey: ['#7a7a7a', 'серый'], light: ['#d9dce1', 'светлый'], white: ['#ffffff', 'белый'],
}

export function Viewport() {
  const st = useS((s) => s.st)
  const models = useS((s) => s.models)
  const modelsErr = useS((s) => s.modelsErr)
  const doc = useS((s) => s.doc)
  const solo = useS((s) => s.solo)
  const presets = useS((s) => s.presets)
  const canvas = useRef<HTMLCanvasElement>(null)
  const phone = useRef<HTMLDivElement>(null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [msg, setMsg] = useState('')
  const [anims, setAnims] = useState<{ index: number; name: string }[]>([])
  const [anim, setAnim] = useState(-1)
  const [qv, setQv] = useState(() => core.api?.quality?.() ?? 'auto')     // graphics quality (core/api.js, publishing-studio 0038)

  // the 3D view lives as long as the page
  useEffect(() => {
    view.v3 = new View3D(canvas.current!)
    view.ar = new ViewAR(phone.current!)
    view.v3.onError = (e) => toast('ошибка движка эффектов в кадре: ' + e.message + ' — просмотр продолжает работать', 'err')
    return () => { view.v3?.dispose(); view.ar?.stop(); view.v3 = null; view.ar = null }
  }, [])

  // the model: the state's, else the first one with animations
  const model = models.find((m) => m.id === st.model_id) ?? null
  useEffect(() => {
    if (!models.length || model) return
    const first = models.find((m) => m.animations > 0) ?? models.find((m) => m.rig_id) ?? models[0]
    patchState({ model_id: first.id })
  }, [models, model])
  useEffect(() => {
    if (!model) return
    let alive = true
    setLoaded(null); setMsg('')
    busy('model', `модель «${model.name}»…`)
    loadModel(model, (k) => busy('model', `модель «${model.name}» ${Math.round(k * 100)}%`))
      .then(async (l) => {
        if (!alive) return
        await view.v3!.show(l)
        setAnims(view.v3!.animations); setAnim(view.v3!.currentAnimation)
        setLoaded(l)
      })
      .catch((e) => alive && setMsg((e as Error).message))
      .finally(() => busy('model', null))
    return () => { alive = false }
  }, [model?.id, qv])                                                       // eslint-disable-line react-hooks/exhaustive-deps

  // the effect into the views (every edit: new uniforms; structure changes rebuild the shader in the engine)
  useEffect(() => {
    if (!doc || !loaded) return
    const p = asPreset(doc, solo)
    view.v3?.setEffect(p)
    if (st.view === 'ar') view.ar?.setEffect(railPresets(p), doc.key)
  }, [doc, solo, loaded, st.view])                                         // eslint-disable-line react-hooks/exhaustive-deps

  const railPresets = (cur: ReturnType<typeof asPreset>) => {
    const list = presets.filter((p) => p.in_ui).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((p) => (p.id === cur.id ? cur : { id: p.id, name: p.name, icon: p.icon, definition: p.definition }))
    if (!list.some((p) => p.id === cur.id)) list.push(cur)
    return list
  }

  // AR on / off
  useEffect(() => {
    if (!loaded || !doc) return
    if (st.view === 'ar') {
      view.v3?.pv.pause()
      setMsg('запуск AR-просмотра…')
      view.ar!.start(loaded, railPresets(asPreset(doc, solo)), doc.key, setMsg)
    } else {
      view.ar?.stop()
      view.v3?.pv.resume()
    }
  }, [st.view, loaded])                                                    // eslint-disable-line react-hooks/exhaustive-deps

  // light and textures of the 3D view (state: the user, Claude or the platform)
  useEffect(() => { if (loaded) view.v3?.setLight(st.light ?? 'studio') }, [st.light, loaded])
  useEffect(() => { if (loaded) view.v3?.setTextures(st.textures !== false) }, [st.textures, loaded])

  // playback from the state (Claude / platform can set it)
  useEffect(() => { if (view.v3) { view.v3.speed = st.speed; view.v3.playing = !st.paused } }, [st.speed, st.paused])
  useEffect(() => {
    if (!st.animation || !view.v3) return
    const a = view.v3.animations.find((x) => x.name === st.animation)
    if (a) { view.v3.play(a.index); setAnim(a.index) }
  }, [st.animation, loaded])

  // capture_view
  useEffect(() => {
    const h = async (e: { type: string; [k: string]: unknown }) => {
      if (e.type !== 'capture_request') return
      const id = String(e.id)
      try {
        const want = String(e.viewport ?? 'main')
        const useAr = want === 'ar' || (want === 'main' && useS.getState().st.view === 'ar')
        if (want === 'ar' && useS.getState().st.view !== 'ar') throw new Error('AR-просмотр не открыт (set_state view=ar)')
        if (!useAr && typeof e.t === 'number') { view.v3!.seek(e.t); view.v3!.playing = false }
        const blob = useAr ? await view.ar!.grab() : await view.v3!.grab()
        if (!useAr && typeof e.t === 'number') view.v3!.playing = !useS.getState().st.paused
        await fetch(`/api/capture/${id}`, { method: 'POST', body: blob })
      } catch (err) {
        await fetch(`/api/capture/${id}?error=${encodeURIComponent((err as Error).message)}`, { method: 'POST' })
      }
    }
    handlers.add(h); return () => { handlers.delete(h) }
  }, [])

  return <section className="viewport">
    <div className="vp-bar">
      <div className="seg">
        <button type="button" className={st.view === '3d' ? 'on' : ''} onClick={() => patchState({ view: '3d' })} title="3D: вращение, пауза, перемотка"><Box size={14} /> 3D</button>
        <button type="button" className={st.view === 'ar' ? 'on' : ''} onClick={() => patchState({ view: 'ar' })} title="как увидит человек с телефоном: AR-интерфейс демо в виртуальной комнате"><Smartphone size={14} /> AR</button>
      </div>
      <label className="vp-field">модель
        <select value={st.model_id ?? ''} onChange={(e) => patchState({ model_id: e.target.value, animation: null })} disabled={!models.length}>
          {!models.length && <option value="">{modelsErr ? 'каталог недоступен' : 'загрузка…'}</option>}
          {models.map((m) => <option key={m.id} value={m.id}>{m.name}{m.animations ? ` · ${m.animations} анимац.` : ''}</option>)}
        </select></label>
      <OwnerBadge studio="fx" modelId={st.model_id} name={model?.name} />
      {st.view === '3d' && anims.length > 0 && <label className="vp-field"><Video size={13} />
        <select value={anim} onChange={(e) => { const i = Number(e.target.value); view.v3?.play(i); setAnim(i); patchState({ animation: anims.find((a) => a.index === i)?.name ?? null }) }}>
          {anims.map((a) => <option key={a.index} value={a.index}>{a.name}</option>)}
        </select></label>}
      {st.view === '3d' && <label className="vp-field">свет
        <select value={st.light ?? 'studio'} onChange={(e) => patchState({ light: e.target.value as 'studio' })}>
          <option value="studio">студия</option><option value="neutral">нейтральный</option><option value="hard">жёсткий (рельеф)</option><option value="flat">ровный</option>
        </select></label>}
      <label className="vp-field" title="качество текстур модели (publishing-studio отдаёт лёгкие варианты; авто — по устройству)">графика
        <select value={qv} onChange={(e) => { core.api.setQuality(e.target.value); setQv(e.target.value) }}>
          {(core.api?.QUALITIES ?? [['auto', 'авто']]).map(([id, label]: [string, string]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
      {st.view === '3d' && <label className="vp-field">фон
        <select value={st.bg ?? 'dark'} onChange={(e) => patchState({ bg: e.target.value })}>
          {Object.entries(BGS).map(([id, [, label]]) => <option key={id} value={id}>{label}</option>)}
        </select></label>}
      {st.view === '3d' && <label className="vp-field" title="без текстур: форма и эффекты — для слабых устройств"><input type="checkbox" checked={st.textures !== false}
        onChange={(e) => patchState({ textures: e.target.checked })} /> текстуры</label>}
      <span className="spacer" />
      {st.view === '3d' && <span className="muted small">перетаскивание — вращать · колесо — ближе</span>}
      {st.view === 'ar' && <span className="muted small">перетаскивание — повернуть телефон · WASD — идти · Q/E — ниже/выше</span>}
    </div>
    <div className="vp-body" style={{ background: st.view === '3d' ? (BGS[st.bg ?? 'dark'] ?? BGS.dark)[0] : undefined }}>
      <canvas ref={canvas} className="vp-canvas" style={{ display: st.view === '3d' ? 'block' : 'none' }} />
      <div className="phone-wrap" style={{ display: st.view === 'ar' ? 'flex' : 'none' }}><div className="phone" ref={phone} /></div>
      {(msg || modelsErr) && <div className="vp-msg">{modelsErr ? `${modelsErr}` : msg}</div>}
      {!loaded && !msg && !modelsErr && <div className="vp-msg muted">загрузка модели…</div>}
    </div>
  </section>
}
