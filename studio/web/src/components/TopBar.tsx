// Top bar: platform studio switcher, the open effect's status, undo / redo (Ctrl+Z / Ctrl+Shift+Z), save to holo-web
// (Ctrl+S), more (copy, export / copy JSON), what runs in the background (rule: background work is always visible).
import { useEffect, useState } from 'react'
import { Bot, Clapperboard, Copy, Download, Loader2, MoreHorizontal, Redo2, Save, Undo2 } from 'lucide-react'
import { clone, edit, openDoc, redo, send, toast, undo, useS } from '../store'
import { StudioSwitch } from './StudioSwitch'
import { Popover } from './ui'
import { ClaudeActivity } from './ClaudeActivity'

export async function save() {
  const s = useS.getState()
  if (!s.doc) return
  if (!s.doc.name.trim()) { toast('дайте эффекту название', 'err'); return }
  if (s.check?.errors.length) { toast('publishing-studio не примет: ' + s.check.errors.join('; '), 'err'); return }
  useS.setState((x) => ({ busy: { ...x.busy, save: 'сохраняю в publishing-studio…' } }))
  try {
    await send('PUT', '/api/draft', { doc: s.doc, dirty: true, origin: String(s.client) })
    const r = await send<{ id: string; version: number }>('POST', '/api/presets/save', { origin: String(s.client) })
    useS.setState((x) => ({ dirty: false, doc: x.doc ? { ...x.doc, id: r.id, key: r.id, version: r.version, from: undefined } : x.doc }))
    toast(`сохранён в publishing-studio · v${r.version}`, 'ok')
  } catch (e) { toast((e as Error).message, 'err') }
  finally { useS.setState((x) => { const b = { ...x.busy }; delete b.save; return { busy: b } }) }
}

/** «🎬 AR-демо»: marketing-studio films the open model with the open effect in the demo app's AR UI (simulated room) —
 *  through the platform (holo-hub /api/marketing/request); a saved effect is used as saved, else the server's draft */
async function orderArDemo() {
  const s = useS.getState()
  const hub = 'http://127.0.0.1:8700'
  try {
    const r = await fetch(hub + '/api/marketing/request', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'ar_demo', mode: 'auto', fx_model_id: s.st.model_id, preset: s.doc?.id && !s.dirty ? s.doc.id : undefined }) })
    const j = await r.json()
    if (!r.ok) throw new Error(j.detail ?? r.status)
    toast(`AR-демо заказано: ${j.title} — идёт в marketing-studio`, 'ok')
  } catch (e) { toast('ролик: ' + (e as Error).message, 'err') }
}

export function TopBar({ claude, setClaude }: { claude: boolean; setClaude: (v: boolean) => void }) {
  const { doc, dirty, undo: u, redo: r, busy, connected, lastAuthor } = useS()
  const [, tick] = useState(0)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod) return
      const inField = (e.target as HTMLElement).closest('input, textarea, .xterm')
      if (e.key.toLowerCase() === 's') { e.preventDefault(); save() }
      else if (!inField && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo() }
      else if (!inField && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); redo() }
    }
    window.addEventListener('keydown', k)
    const b = (e: BeforeUnloadEvent) => { if (useS.getState().dirty) e.preventDefault() }
    window.addEventListener('beforeunload', b)
    const t = setInterval(() => tick((x) => x + 1), 1000)
    return () => { window.removeEventListener('keydown', k); window.removeEventListener('beforeunload', b); clearInterval(t) }
  }, [])
  const status = !doc ? '' : dirty ? (doc.id ? `изменён · был v${doc.version}` : 'новый — не сохранён') : doc.id ? `сохранён · v${doc.version}` : 'черновик'
  const json = () => JSON.stringify({ name: doc?.name, icon: doc?.icon, definition: doc?.definition }, null, 2)
  const jobs = Object.entries(busy)
  return <header className="topbar">
    <StudioSwitch />
    <span className="sep" />
    <div className="doc-status">
      <b className="ellipsis">{doc?.name || '—'}</b>
      <span className={`chip ${dirty ? 'warn' : doc?.id ? 'ok' : ''}`}>{status}</span>
      {lastAuthor?.startsWith('claude') && <span className="chip claude" title="последнюю правку сделал Claude — Ctrl+Z отменит">Claude</span>}
    </div>
    <div className="tb-group">
      <button type="button" className="ico" disabled={!u.length} onClick={undo} title={u.length ? `отменить: ${u[u.length - 1].label} (Ctrl+Z)` : 'нечего отменять'}><Undo2 size={16} /></button>
      <button type="button" className="ico" disabled={!r.length} onClick={redo} title={r.length ? `вернуть: ${r[r.length - 1].label} (Ctrl+Shift+Z)` : 'нечего возвращать'}><Redo2 size={16} /></button>
    </div>
    <ClaudeActivity studio="fx" compact />
    <span className="spacer" />
    {jobs.length > 0 && <div className="activity" title={jobs.map(([, v]) => v).join('\n')}><Loader2 size={14} className="spin" /> {jobs[0][1]}{jobs.length > 1 ? ` · ещё ${jobs.length - 1}` : ''}</div>}
    {!connected && <span className="chip warn" title="нет связи с сервером студии — переподключаюсь">нет связи</span>}
    <button type="button" className="ico" disabled={!useS.getState().st.model_id} onClick={orderArDemo}
            title="снять AR-демо этой модели с этим эффектом (marketing-studio): интерфейс приложения в виртуальной комнате; несохранённые правки — из черновика"><Clapperboard size={16} /></button>
    <button type="button" className={`ico ${claude ? 'on' : ''}`} onClick={() => setClaude(!claude)} title="сессии Claude студии"><Bot size={16} /></button>
    <Popover align="right" title="ещё" button={<MoreHorizontal size={16} />}>
      {(close) => <>
        <button type="button" className="menu-item" disabled={!doc} onClick={() => { if (doc) openDoc({ ...clone(doc), key: 'draft', id: undefined, version: undefined, name: doc.name + ' — копия' }, 'копия', true); close() }}><Copy size={14} /> копия эффекта</button>
        <button type="button" className="menu-item" disabled={!doc} onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([json()], { type: 'application/json' })); a.download = `${doc?.name || 'effect'}.json`; a.click(); close() }}><Download size={14} /> экспорт JSON</button>
        <button type="button" className="menu-item" disabled={!doc} onClick={() => { navigator.clipboard.writeText(json()).then(() => toast('JSON скопирован', 'ok')); close() }}><Copy size={14} /> копировать JSON</button>
        <button type="button" className="menu-item" disabled={!doc} onClick={() => { edit('сбросить соло', () => {}); useS.setState({ solo: null }); close() }}>показать все слои</button>
      </>}
    </Popover>
    <button type="button" className="primary" disabled={!doc} onClick={save} title="сохранить в publishing-studio (Ctrl+S): новая версия, история — в студии"><Save size={15} /> сохранить</button>
  </header>
}
