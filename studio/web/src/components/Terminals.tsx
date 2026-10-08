// Claude sessions of the studio in PTY terminals (pattern of holo-studio / animation studio): tabs, new, continue a
// stopped one, close. Each session drives the studio through MCP «fx» (layers, the open effect, captures, saving).
import { useEffect, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { api, handlers, toast } from '../store'

interface Ses { id: string; title: string; alive: boolean }

function TermView({ s, active }: { s: Ses; active: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const fit = useRef<FitAddon | null>(null)
  const term = useRef<Terminal | null>(null)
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
    sock.onmessage = (m) => t.write(m.data as string)
    sock.onopen = () => { try { fit.current?.fit() } catch { /* hidden */ } sock.send(`\x00resize:${t.rows}x${t.cols}`) }
    const a = t.onData((d) => sock.readyState === 1 && sock.send(d))
    const b = t.onResize(({ rows, cols }) => sock.readyState === 1 && sock.send(`\x00resize:${rows}x${cols}`))
    return () => { a.dispose(); b.dispose(); sock.close() }
  }, [s.id, s.alive])
  useEffect(() => {
    if (!active) return
    const doFit = () => { try { fit.current?.fit() } catch { /* not laid out */ } }
    const ro = new ResizeObserver(doFit); if (box.current) ro.observe(box.current)
    setTimeout(() => { doFit(); term.current?.focus() }, 30)
    return () => ro.disconnect()
  }, [active])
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
    <div className="cl-body">
      {!list.length && <div className="cl-card"><button type="button" className="primary" onClick={create}>новая сессия Claude</button>
        <span className="muted small">первый запуск в новой папке спросит о доверии к ней — ответь в терминале</span></div>}
      {cur && !cur.alive && <div className="cl-card">Сессия «{cur.title}» не запущена.
        <button type="button" className="primary" onClick={() => api(`/api/sessions/${cur.id}/restore`, { method: 'POST' }).then(refresh)}>продолжить разговор</button></div>}
      {list.map((s) => <TermView key={s.id} s={s} active={s.id === active} />)}
    </div>
  </div>
}
