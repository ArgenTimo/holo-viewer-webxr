// Claude sessions of the studio in PTY terminals (pattern of holo-studio / animation studio): tabs, new, continue a
// stopped one, close. Each session drives the studio through MCP «fx» (layers, the open effect, captures, saving).
import { useEffect, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { ClaudeActivity } from './ClaudeActivity'
import { api, handlers, toast } from '../store'

interface Ses { id: string; title: string; alive: boolean }

function TermView({ s, active }: { s: Ses; active: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const fit = useRef<FitAddon | null>(null)
  const term = useRef<Terminal | null>(null)
  const sockRef = useRef<WebSocket | null>(null)
  const sent = useRef('')
  // syncTerm (2026-10-12): fit to the VISIBLE box and always tell the pty its size. One session has several viewers (hub
  // iframe, a standalone tab, a collapsed panel) and the last resize wins — the TUI then drew for a wrong height (the
  // reply squeezed into a few rows, the input high up, an empty area below). Re-claimed on show / focus / click.
  const syncTerm = (force = false) => {
    const t = term.current, b = box.current, so = sockRef.current
    if (!t || !b || b.offsetHeight < 60 || b.offsetWidth < 120) return            // hidden / collapsed: keep the last size
    try { fit.current?.fit() } catch { return }
    const k = `${t.rows}x${t.cols}`
    if (so && so.readyState === 1 && (force || k !== sent.current)) { so.send(`\x00resize:${k}`); sent.current = k }
    if (force) t.scrollToBottom()
  }
  useEffect(() => {
    const t = new Terminal({ fontSize: 12, fontFamily: 'ui-monospace, Menlo, monospace', cursorBlink: true, scrollback: 5000,
      theme: { background: '#11131a', foreground: '#d7dbe3' }, allowProposedApi: true })
    const f = new FitAddon(); t.loadAddon(f); t.open(box.current!); fit.current = f; term.current = t
    return () => { t.dispose(); term.current = null }
  }, [])
  useEffect(() => {
    const t = term.current
    if (!t) return
    t.reset()
    const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/pty/${s.id}`)
    sockRef.current = sock; sent.current = ''
    sock.onmessage = (m) => t.write(m.data as string)
    sock.onopen = () => syncTerm(true)
    const a = t.onData((d) => sock.readyState === 1 && sock.send(d))
    const b = t.onResize(({ rows, cols }) => sock.readyState === 1 && sock.send(`\x00resize:${rows}x${cols}`))
    return () => { a.dispose(); b.dispose(); sock.close() }
  }, [s.id, s.alive])
  useEffect(() => {
    if (!active) return
    const b = box.current
    const ro = new ResizeObserver(() => syncTerm()); if (b) ro.observe(b)
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) syncTerm(true) }); if (b) io.observe(b)
    const reclaim = () => syncTerm(true)
    window.addEventListener('focus', reclaim); window.addEventListener('resize', reclaim); document.addEventListener('visibilitychange', reclaim)
    b?.addEventListener('pointerdown', reclaim); b?.addEventListener('focusin', reclaim)
    const tm = setTimeout(() => { syncTerm(true); term.current?.focus() }, 30)
    return () => {
      ro.disconnect(); io.disconnect(); clearTimeout(tm)
      window.removeEventListener('focus', reclaim); window.removeEventListener('resize', reclaim); document.removeEventListener('visibilitychange', reclaim)
      b?.removeEventListener('pointerdown', reclaim); b?.removeEventListener('focusin', reclaim)
    }
  }, [active])                                                     // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={box} className="xterm-box" style={{ display: active ? 'block' : 'none' }} />
}

export function Terminals() {
  const [list, setList] = useState<Ses[]>([])
  const [active, setActive] = useState<string | null>(null)
  const refresh = () => api<Ses[]>('/api/sessions').then((ss) => { setList(ss); setActive((a) => (a && ss.some((x) => x.id === a) ? a : ss[ss.length - 1]?.id ?? null)) }).catch(() => {})
  useEffect(() => { refresh(); const h = (e: { type: string }) => { if (e.type === 'session') refresh() }; handlers.add(h); return () => { handlers.delete(h) } }, [])
  const create = async () => { try { const s = await api<Ses>('/api/sessions', { method: 'POST', body: '{}' }); await refresh(); setActive(s.id) } catch (e) { toast((e as Error).message, 'err') } }
  const cur = list.find((s) => s.id === active)
  return <div className="claude">
    <div className="cl-tabs">
      <b className="small">Claude</b>
      {list.map((s) => <span key={s.id} className={`cl-tab ${s.id === active ? 'on' : ''}`} onClick={() => setActive(s.id)}>
        <span className={s.alive ? 'ok' : 'muted'}>●</span>{s.title}
        <X size={12} className="x" onClick={(e) => { e.stopPropagation(); api(`/api/sessions/${s.id}`, { method: 'DELETE' }).then(refresh) }} />
      </span>)}
      <button type="button" className="ico" onClick={create} title="новая сессия Claude"><Plus size={14} /></button>
      <span className="muted small">Claude видит слои движка, правит открытый эффект (Ctrl+Z отменит), делает снимки просмотра</span>
    </div>
    <ClaudeActivity studio="fx" session={active} />
    <div className="cl-body">
      {!list.length && <div className="cl-card"><button type="button" className="primary" onClick={create}>новая сессия Claude</button>
        <span className="muted small">первый запуск в новой папке спросит о доверии к ней — ответь в терминале</span></div>}
      {cur && !cur.alive && <div className="cl-card">Сессия «{cur.title}» не запущена.
        <button type="button" className="primary" onClick={() => api(`/api/sessions/${cur.id}/restore`, { method: 'POST' }).then(refresh)}>продолжить разговор</button></div>}
      {list.map((s) => <TermView key={s.id} s={s} active={s.id === active} />)}
    </div>
  </div>
}
