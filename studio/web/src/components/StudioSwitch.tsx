// The platform's studio switcher (same as holo-studio / animation studio): inside the hub → postMessage hub:goto,
// standalone → the hub with ?open=<id>.
import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'

const HUB = 'http://127.0.0.1:8700'
interface St { id: string; title: string; subtitle: string; color: string; up: boolean }
const inHub = window.parent !== window

export function StudioSwitch() {
  const [list, setList] = useState<St[]>([])
  const [open, setOpen] = useState(false)
  useEffect(() => { if (open && !list.length) fetch(HUB + '/api/studios').then((r) => r.json()).then(setList).catch(() => setList([])) }, [open, list.length])
  const go = (id: string) => { if (inHub) window.parent.postMessage({ type: 'hub:goto', studio: id }, '*'); else location.href = `${HUB}/?open=${id}` }
  const goTab = (tab: string) => { if (inHub) window.parent.postMessage({ type: 'hub:goto', tab }, '*'); else location.href = `${HUB}/?open=${tab}` }
  return <div className="pop">
    <button type="button" className="brand-btn" onClick={() => setOpen(!open)} title="студии платформы holo">
      <span className="dot" style={{ background: '#a77bff' }} /><small className="plat">holo-studio /</small> effects-studio <ChevronDown size={13} />
    </button>
    {open && <div className="pop-menu left" onMouseLeave={() => setOpen(false)}>
      {!list.length && <div className="muted small pad">платформа (holo-hub :8700) не отвечает</div>}
      {list.map((s) => <button key={s.id} type="button" className={`menu-item ${s.id === 'fx' ? 'on' : ''}`} disabled={s.id === 'fx'} onClick={() => go(s.id)}>
        <span className="dot" style={{ background: s.up ? s.color : '#555' }} /><b>{s.title}</b><span className="muted small">{s.subtitle}</span></button>)}
      {list.length > 0 && <><hr /><button type="button" className="menu-item" onClick={() => goTab('catalog')}>каталог работ</button>
        <button type="button" className="menu-item" onClick={() => goTab('tasks')}>задачи Claude</button></>}
    </div>}
  </div>
}
