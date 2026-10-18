// «★ моя работа» (platform-wide, identical in every studio): the current model is one the user personally checked or
// edited — holo-hub /api/owner/lookup. UI only; hub down → no badge; hidden in record / render / sandbox tabs (frames).
import { useEffect, useState } from 'react'

const HUB = (() => {
  try { if (window.parent !== window && document.referrer) { const u = new URL(document.referrer); if (u.port === '8700') return u.origin } } catch { /* */ }
  return 'http://127.0.0.1:8700'
})()
const Q = new URLSearchParams(location.search)
const HIDDEN = Q.has('__rec') || Q.has('rec') || Q.has('render') || Q.has('local')
const KIND: Record<string, string> = { review: 'проверка', edit: 'правка', feedback: 'замечания', manual: 'вручную' }
interface Ev { at: number; kind: string; note?: string; source?: string }
interface Owner { marked: boolean; events?: Ev[] }

const p2 = (n: number) => String(n).padStart(2, '0')
const fmt = (e: Ev) => {
  const d = new Date(e.at * 1000)
  return `${d.getDate()}.${p2(d.getMonth() + 1)} ${p2(d.getHours())}:${p2(d.getMinutes())} · ${KIND[e.kind] ?? e.kind}: ${e.note ?? ''}${e.source ? ` (${e.source})` : ''}`
}

export function OwnerBadge({ studio, modelId, name }: { studio: 'texture' | 'anim' | 'fx'; modelId: string | null | undefined; name?: string | null }) {
  const [o, setO] = useState<Owner | null>(null)
  useEffect(() => {
    setO(null)
    if (HIDDEN || !modelId) return
    let live = true
    const load = () => {
      const q = new URLSearchParams({ studio, model_id: modelId })
      if (name) q.set('name', name)
      fetch(`${HUB}/api/owner/lookup?${q}`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (live) setO(j) }).catch(() => { if (live) setO(null) })
    }
    load()
    const t = setInterval(load, 60000)
    return () => { live = false; clearInterval(t) }
  }, [studio, modelId, name])
  if (HIDDEN || !o?.marked) return null
  const title = ['★ моя работа — вы лично проверяли или правили эту модель', ...(o.events ?? []).slice(-3).map(fmt)].join('\n')
  return <span title={title} style={{ fontSize: 11, fontWeight: 600, lineHeight: '16px', padding: '0 6px', borderRadius: 9, color: '#f5c84c',
    background: 'rgba(245,200,76,.13)', border: '1px solid rgba(245,200,76,.55)', whiteSpace: 'nowrap', cursor: 'help', flex: 'none' }}>★ моя работа</span>
}
