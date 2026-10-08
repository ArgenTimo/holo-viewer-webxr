// Small shared UI: toast line, popover, confirm dialog (no native confirm/alert — they block the page).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useS } from '../store'

export function Toast() {
  const t = useS((s) => s.toast)
  const [shown, setShown] = useState<typeof t>(null)
  useEffect(() => {
    if (!t) return
    setShown(t)
    const h = setTimeout(() => setShown(null), t.kind === 'err' ? 8000 : 3500)
    return () => clearTimeout(h)
  }, [t])
  if (!shown) return null
  return <div className={`toast t-${shown.kind}`} role="status" onClick={() => setShown(null)}>{shown.text}</div>
}

export function Popover({ button, children, align = 'left', title }: { button: ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; title?: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', f); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', f); document.removeEventListener('keydown', k) }
  }, [open])
  return <div className="pop" ref={ref}>
    <button type="button" className={`pop-btn ${open ? 'on' : ''}`} title={title} onClick={() => setOpen(!open)}>{button}</button>
    {open && <div className={`pop-menu ${align}`}>{children(() => setOpen(false))}</div>}
  </div>
}

let ask: ((q: { text: string; ok: string; danger?: boolean }) => Promise<boolean>) | null = null
export const confirmBox = (text: string, ok = 'да', danger = false) => (ask ? ask({ text, ok, danger }) : Promise.resolve(true))

export function ConfirmHost() {
  const [q, setQ] = useState<{ text: string; ok: string; danger?: boolean; res: (v: boolean) => void } | null>(null)
  useEffect(() => { ask = (x) => new Promise((res) => setQ({ ...x, res })); return () => { ask = null } }, [])
  if (!q) return null
  const done = (v: boolean) => { q.res(v); setQ(null) }
  return <div className="modal-back" onMouseDown={() => done(false)}>
    <div className="modal" onMouseDown={(e) => e.stopPropagation()} role="dialog">
      <p>{q.text}</p>
      <div className="row end">
        <button type="button" onClick={() => done(false)}>отмена</button>
        <button type="button" autoFocus className={q.danger ? 'danger' : 'primary'} onClick={() => done(true)}>{q.ok}</button>
      </div>
    </div>
  </div>
}

export const Icon = ({ svg, size = 18 }: { svg: string; size?: number }) =>
  <span className="fx-icon" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />   // constants of core/fx/icons.js
