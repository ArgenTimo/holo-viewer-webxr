// Library: search; new / import; the AR panel of the demo (which saved effects it shows, in which order); saved
// effects with their version history (open any version; saving it = restore); templates (open as a copy).
import { useState } from 'react'
import { ArrowDown, ArrowUp, FileUp, History, Plus, Search, Trash2 } from 'lucide-react'
import { iconSvg } from '../engine'
import { api, loadPresets, openDoc, plural, send, toast, useS, type Definition, type Preset } from '../store'
import { confirmBox, Icon } from './ui'

const when = (t: number) => new Date(t * 1000).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const layersN = (d: Definition) => `${d.layers.length} ${plural(d.layers.length, 'слой', 'слоя', 'слоёв')}`

async function guardDirty(): Promise<boolean> {
  const s = useS.getState()
  if (!s.dirty || !s.doc) return true
  return confirmBox(`В «${s.doc.name}» есть несохранённые изменения. Открыть другой эффект? (вернуться можно через Ctrl+Z)`, 'открыть')
}
export async function openPreset(p: Preset) {
  if (!(await guardDirty())) return
  openDoc({ key: p.id, id: p.id, name: p.name, icon: p.icon || 'star', version: p.version, definition: p.definition }, `открыт «${p.name}»`)
}
export async function openTemplate(p: Preset) {
  if (!(await guardDirty())) return
  openDoc({ key: 'draft', name: p.name, icon: p.icon || 'star', definition: p.definition, from: p.id }, `шаблон «${p.name}»`, false)   // untouched template: nothing to lose
}

export function Library() {
  const { presets, presetsErr, spec, doc, dirty } = useS()
  const [q, setQ] = useState('')
  const [hist, setHist] = useState<string | null>(null)
  if (!spec) return <aside className="library" />
  const match = (p: Preset) => !q || p.name.toLowerCase().includes(q.toLowerCase()) || p.definition.layers.some((l) => (spec.layers[l.type]?.label ?? l.type).toLowerCase().includes(q.toLowerCase()))
  const ui = presets.filter((p) => p.in_ui).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name))
  const rest = presets.filter((p) => !p.in_ui)
  const pushUi = async (ids: string[]) => {
    try { await send('PUT', '/api/presets/ui', { items: presets.map((p) => ({ id: p.id, in_ui: ids.includes(p.id), order: Math.max(0, ids.indexOf(p.id)) })) }) }
    catch (e) { toast((e as Error).message, 'err') }
  }
  const uiIds = ui.map((p) => p.id)
  const moveUi = (id: string, d: number) => { const l = [...uiIds]; const i = l.indexOf(id), j = i + d; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; pushUi(l) }
  const remove = async (p: Preset) => {
    if (!(await confirmBox(`Удалить «${p.name}» из publishing-studio? Из демо он тоже пропадёт. Версии останутся в истории студии.`, 'удалить', true))) return
    try { await send('DELETE', `/api/presets/${p.id}`); toast('удалён', 'ok') } catch (e) { toast((e as Error).message, 'err') }
  }
  const newEffect = async () => {
    if (!(await guardDirty())) return
    const rim = spec.layers.rim
    openDoc({ key: 'draft', name: 'Новый эффект', icon: 'sparkle', definition: { trigger: 'always', duration_s: 0, loop: false,
      layers: [{ type: 'rim', ...Object.fromEntries(Object.entries(rim.params).map(([k, p]) => [k, p.default])) }] } }, 'новый эффект', true)
  }
  const importJson = async (f: File) => {
    try {
      const j = JSON.parse(await f.text())
      const definition = j.definition ?? j
      if (!Array.isArray(definition.layers)) throw new Error('нет definition.layers')
      if (!(await guardDirty())) return
      openDoc({ key: 'draft', name: j.name ?? f.name.replace(/\.json$/, ''), icon: j.icon ?? 'star', definition }, `импорт ${f.name}`, true)
    } catch (e) { toast('не JSON эффекта: ' + (e as Error).message, 'err') }
  }
  const Item = ({ p, saved, inUi }: { p: Preset; saved: boolean; inUi?: boolean }) => {
    const current = doc && (saved ? doc.id === p.id : doc.key === 'draft' && doc.from === p.id)
    const name = current ? doc!.name : p.name
    return <li className={`lib-item ${current ? 'cur' : ''}`}>
      <button type="button" className="lib-main" onClick={() => (saved ? openPreset(p) : openTemplate(p))} title={saved ? 'открыть' : 'открыть копию шаблона'}>
        <Icon svg={iconSvg(current ? doc!.icon : p.icon || 'star')} size={20} />
        <span className="lib-text"><b className="ellipsis">{name}</b>
          <small>{layersN(current ? doc!.definition : p.definition)}{saved ? ` · v${p.version}` : ''}{current && dirty ? ' · изменён' : ''}</small></span>
      </button>
      {saved && <span className="lib-tools">
        {inUi && <><button type="button" className="ico" title="выше на панели" onClick={() => moveUi(p.id, -1)}><ArrowUp size={12} /></button>
          <button type="button" className="ico" title="ниже на панели" onClick={() => moveUi(p.id, 1)}><ArrowDown size={12} /></button></>}
        <label className="ar-chk" title="показывать иконкой на панели AR в демо"><input type="checkbox" checked={!!p.in_ui}
          onChange={(e) => pushUi(e.target.checked ? [...uiIds, p.id] : uiIds.filter((x) => x !== p.id))} />AR</label>
        <button type="button" className={`ico ${hist === p.id ? 'on' : ''}`} title={`история версий (${p.revs ?? 0})`} onClick={() => setHist(hist === p.id ? null : p.id)}><History size={12} /></button>
        <button type="button" className="ico" title="удалить из publishing-studio" onClick={() => remove(p)}><Trash2 size={12} /></button>
      </span>}
      {hist === p.id && <Revs id={p.id} />}
    </li>
  }
  return <aside className="library">
    <div className="lib-top">
      <div className="search"><Search size={14} /><input placeholder="поиск: имя, слой" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="row">
        <button type="button" className="primary grow" onClick={newEffect}><Plus size={14} /> новый эффект</button>
        <label className="btn" title="открыть эффект из JSON-файла"><FileUp size={14} /><input type="file" accept=".json,application/json" hidden
               onChange={(e) => { const f = e.target.files?.[0]; if (f) importJson(f); e.target.value = '' }} /></label>
      </div>
    </div>
    <div className="lib-scroll">
      {presetsErr && <div className="lib-err">{presetsErr} <button type="button" className="link" onClick={loadPresets}>повторить</button></div>}
      <div className="sec">На панели AR <span className="muted">— как в демо, по порядку</span></div>
      <ul>{ui.filter(match).map((p) => <Item key={p.id} p={p} saved inUi />)}</ul>
      {!ui.length && <p className="empty">Пусто. Отметьте «AR» у сохранённого эффекта — демо покажет его иконкой.</p>}
      <div className="sec">Сохранённые в publishing-studio</div>
      <ul>{rest.filter(match).map((p) => <Item key={p.id} p={p} saved />)}</ul>
      {!rest.length && !presetsErr && <p className="empty">Здесь появятся эффекты, сохранённые в publishing-studio.</p>}
      <div className="sec">Шаблоны <span className="muted">— открываются копией</span></div>
      <ul>{spec.templates.filter(match).map((p) => <Item key={p.id} p={p} saved={false} />)}</ul>
    </div>
  </aside>
}

interface Rev { id: string; version: number | null; author: string | null; note: string | null; created_at: number; definition: Definition }

function Revs({ id }: { id: string }) {
  const [list, setList] = useState<Rev[] | null>(null)
  if (list === null) { api<Rev[]>(`/api/presets/${id}/revs`).then(setList).catch(() => setList([])); return <div className="revs muted small">…</div> }
  return <div className="revs">
    {!list.length && <div className="muted small">версий нет</div>}
    {list.map((r, n) => <div key={r.id} className="rev">
      <span className="small"><b>v{r.version ?? '?'}</b> {when(r.created_at)} · {r.author === 'user' ? 'вы' : r.author}{n === 0 ? ' · текущая' : ''}</span>
      {r.note && <span className="muted small ellipsis">{r.note}</span>}
      <span className="muted small">{layersN(r.definition)}</span>
      {n > 0 && <button type="button" className="link" title="открыть эту версию (сохранение сделает её новейшей)" onClick={async () => {
        if (!(await guardDirty())) return
        try { await send('POST', `/api/revs/${r.id}/open`) } catch (e) { toast((e as Error).message, 'err') }
      }}>открыть</button>}
    </div>)}
  </div>
}
