// «Claude работает» (holo-hub, 2026-10-12 — added by the platform session; the SAME file in every studio): a progress bar
// for this studio's Claude sessions — «Claude работает · 1:20 из ~3 мин · шаг: Edit(clips.py)». Data: holo-hub
// GET /api/agents/activity?studio=<id> (the hub reads the sessions' terminals: spinner, tool lines, Claude's own «~3 мин»;
// an explicit MCP report_progress wins). No ETA → a moving bar + elapsed time. «готово ✓» for a few seconds, then gone.
// UI only; hub down → nothing; hidden in record / render / sandbox frames.
import { useEffect, useState, type CSSProperties } from 'react'

const HUB = (() => {
  try { if (window.parent !== window && document.referrer) { const u = new URL(document.referrer); if (u.port === '8700') return u.origin } } catch { /* */ }
  return 'http://127.0.0.1:8700'
})()
const Q = new URLSearchParams(location.search)
const HIDDEN = Q.has('__rec') || Q.has('rec') || Q.has('render') || Q.has('local')

export interface ActRow { studio: string; session: string; title: string | null; state: 'working' | 'background' | 'dialog' | 'done'; started_at: number
  elapsed_s: number; step: string | null; eta_s: number | null; eta_text: string | null; eta_source: string | null; eta_from: number | null; progress: number | null; overdue: boolean }

let rowsCache: Record<string, ActRow[]> = {}
const subs = new Set<() => void>()
const polling = new Set<string>()
function poll(studio: string) {
  if (polling.has(studio) || HIDDEN) return
  polling.add(studio)
  const tick = () => {
    if (!subs.size) { polling.delete(studio); return }
    if (document.visibilityState === 'hidden') { setTimeout(tick, 4000); return }
    fetch(`${HUB}/api/agents/activity?studio=${encodeURIComponent(studio)}`).then((r) => (r.ok ? r.json() : [])).then((j: ActRow[]) => {
      rowsCache = { ...rowsCache, [studio]: j }; subs.forEach((f) => f())
    }).catch(() => { rowsCache = { ...rowsCache, [studio]: [] }; subs.forEach((f) => f()) })
      .finally(() => setTimeout(tick, (rowsCache[studio] ?? []).length ? 2000 : 4000))
  }
  tick()
}

export function useClaudeActivity(studio: string, session?: string | null): ActRow[] {
  const [, set] = useState(0)
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const f = () => set((n) => n + 1); subs.add(f); poll(studio); return () => { subs.delete(f) } }, [studio])
  const rows = (rowsCache[studio] ?? []).filter((r) => !session || r.session === session)
  useEffect(() => { if (!rows.length) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [rows.length])
  void now
  return rows
}

const mmss = (s: number) => { s = Math.max(0, Math.round(s)); return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const etaTxt = (s: number) => (s >= 90 ? `~${Math.round(s / 60)} мин` : `~${Math.round(s)} с`)

/** live numbers of a row (elapsed ticks locally between polls) */
function live(r: ActRow) {
  const el = r.state === 'done' ? r.elapsed_s : Date.now() / 1000 - r.started_at
  let p = r.progress
  let overdue = r.overdue
  if (r.state !== 'done' && r.eta_s && r.eta_source === 'claude') {   // between polls: move with the clock
    const f = (Date.now() / 1000 - (r.eta_from ?? r.started_at)) / r.eta_s
    p = Math.min(0.95, Math.max(0, f)); overdue = f > 1
  }
  return { el, p, overdue }
}

const CSS = `@keyframes ca-move { 0% { left: -40% } 100% { left: 100% } }`
let cssIn = false
const injectCss = () => { if (cssIn) return; cssIn = true; const s = document.createElement('style'); s.textContent = CSS; document.head.appendChild(s) }

function Bar({ p, done, width }: { p: number | null; done: boolean; width: number }) {
  const box: CSSProperties = { position: 'relative', width, height: 5, borderRadius: 3, background: 'rgba(255,255,255,.12)', overflow: 'hidden', flex: 'none' }
  const col = done ? '#4fc38a' : '#7aa8ff'
  if (p == null && !done) return <span style={box}><span style={{ position: 'absolute', top: 0, bottom: 0, width: '40%', background: col, borderRadius: 3, animation: 'ca-move 1.4s linear infinite' }} /></span>
  return <span style={box}><span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${Math.round((done ? 1 : p ?? 0) * 100)}%`, background: col, borderRadius: 3, transition: 'width .8s' }} /></span>
}

/** one line per working session: «Claude работает · 1:20 из ~3 мин · шаг: Edit(…)» + bar. compact = top bar */
export function ClaudeActivity({ studio, session, compact }: { studio: string; session?: string | null; compact?: boolean }) {
  const rows = useClaudeActivity(studio, session)
  if (HIDDEN || !rows.length) return null
  injectCss()
  const shown = compact ? rows.slice(0, 1) : rows
  return <span style={{ display: 'inline-flex', flexDirection: compact ? 'row' : 'column', gap: compact ? 8 : 3, minWidth: 0, flex: compact ? '0 1 auto' : undefined,
    padding: compact ? 0 : '3px 8px', fontSize: 11.5 }}>
    {shown.map((r) => {
      const { el, p, overdue } = live(r)
      const done = r.state === 'done'
      const head = done ? 'Claude: готово ✓' : r.state === 'dialog' ? 'Claude ждёт ответа в терминале' : r.state === 'background' ? 'Claude ждёт фоновую задачу' : 'Claude работает'
      const time = done ? mmss(el) : r.eta_s ? (overdue ? `${mmss(el)} — дольше обещанного (${etaTxt(r.eta_s)})` : `${mmss(el)} из ${etaTxt(r.eta_s)}`) : mmss(el)
      const tip = [`${head}${r.title ? ` — сессия «${r.title}»` : ''}`, `прошло ${mmss(el)}`,
        r.eta_s ? `оценка: ${etaTxt(r.eta_s)}${r.eta_text ? ` («${r.eta_text}»)` : ''}${r.eta_source === 'report' ? ' (report_progress)' : ''}` : 'оценки времени нет — полоса без процента',
        r.step ? `шаг: ${r.step}` : ''].filter(Boolean).join('\n')
      return <span key={r.session} title={tip} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0, whiteSpace: 'nowrap', flex: compact ? 'none' : undefined,
        color: done ? '#4fc38a' : overdue ? '#e6a23c' : r.state === 'dialog' ? '#e6a23c' : '#cfd8ea' }}>
        <Bar p={p} done={done} width={compact ? 70 : 120} />
        <b style={{ fontWeight: 600 }}>{compact && !done && r.state === 'working' ? 'Claude' : head}</b>
        <span style={{ opacity: 0.85 }}>· {time}</span>
        {r.step && !done && !compact && <span style={{ opacity: 0.7, overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 520 }}>· шаг: {r.step}</span>}
        {!compact && !session && r.title && <span style={{ opacity: 0.55 }}>· {r.title}</span>}
      </span>
    })}
    {compact && rows.length > 1 && <span style={{ opacity: 0.6 }}>+{rows.length - 1}</span>}
  </span>
}
