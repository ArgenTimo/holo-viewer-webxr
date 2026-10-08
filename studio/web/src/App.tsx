// holo-effects-studio: library | view + timeline | inspector, Claude below. One effect open at a time; it lives on
// the server (the working draft), so Claude and the platform edit the same one.
import { useEffect, useState } from 'react'
import { boot, connect, REC, toast } from './store'
import { installRec } from './rec'
import { loadCore } from './engine'
import { Inspector } from './components/Inspector'
import { Library } from './components/Library'
import { Terminals } from './components/Terminals'
import { Timeline } from './components/Timeline'
import { TopBar } from './components/TopBar'
import { ConfirmHost, Toast } from './components/ui'
import { Viewport } from './components/Viewport'

export default function App() {
  const [ready, setReady] = useState(false)
  const [err, setErr] = useState('')
  const [claude, setClaude] = useState(() => localStorage.getItem('fx:claude') === '1')
  useEffect(() => {
    const stop = connect()
    loadCore().then(boot).then(() => { setReady(true); if (REC) installRec() }).catch((e) => { setErr((e as Error).message); toast((e as Error).message, 'err') })
    return stop
  }, [])
  useEffect(() => { try { localStorage.setItem('fx:claude', claude ? '1' : '0') } catch { /* private mode */ } }, [claude])
  if (!ready) return <div className="boot">{err ? <><b>Студия не запустилась</b><span>{err}</span></> : 'загрузка студии эффектов…'}</div>
  return <div className={`app ${claude ? 'with-claude' : ''}`}>
    <TopBar claude={claude} setClaude={setClaude} />
    <Library />
    <main className="center"><Viewport /><Timeline /></main>
    <Inspector />
    {claude && <Terminals />}
    <Toast /><ConfirmHost />
  </div>
}
