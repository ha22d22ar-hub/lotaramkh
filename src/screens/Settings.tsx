import { useState } from 'react'
import { call, message } from '../lib/api'
import { ROLES } from '../lib/model'
import { sync } from '../lib/store'
import type { Role, SettingsMap, Team } from '../lib/types'
import { Chips, DraftNote, Err, F, toast, toggle, useDraft, useMeta } from '../ui'
import { SETTING_NAMES } from './Audit'

const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']
type ListKey = Exclude<keyof SettingsMap, 'alerts' | 'textile'>

export function SettingsScreen() {
  const { settings: s } = useMeta()
  return <>
    <Alerts key={'a' + s.alerts.version} />
    <TextileRules key={'t' + s.textile.version} />
    <Teams />
    {(['weekly_template', 'work_types', 'inventory_categories', 'meeting_partners', 'presentation_template'] as ListKey[]).map((k) => <ListEditor key={k + s[k].version} k={k} />)}
  </>
}

function useSave<K extends keyof SettingsMap>(k: K, version: number, done: () => void) {
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const save = async (value: SettingsMap[K]) => {
    setBusy(true); setErr('')
    try { await call('save_setting', { p_key: k, p_base: version, p_value: value }); done(); toast('ההגדרה נשמרה'); await sync() } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  return { save, err, busy }
}

function Alerts() {
  const { settings } = useMeta(), d = useDraft('set-alerts', () => ({ ...settings.alerts.value, version: settings.alerts.version })), v = d.value
  const { save, err, busy } = useSave('alerts', v.version, d.done)
  return <details className="card pad"><summary>שעות והתראות</summary><div className="sec" style={{ gap: 16 }}>
    <DraftNote d={d} />
    <F label="שעת הגשת הדוח היומי"><input type="time" value={v.daily_report_time} onChange={(e) => d.set({ daily_report_time: e.target.value })} /></F>
    <Chips label="ימים שבהם מגישים" options={DAYS.map((x, i) => [String(i), x])} value={v.daily_report_days.map(String)} onChange={(x) => d.set({ daily_report_days: toggle(v.daily_report_days.map(String), x).map(Number).sort() })} />
    <Chips label="מי מגיש דוח יומי" options={Object.entries(ROLES)} value={v.daily_report_roles} onChange={(x) => d.set({ daily_report_roles: toggle(v.daily_report_roles, x) as Role[] })} />
    <div className="two">
      <F label="להציג משימות כמה ימים לפני היעד"><input type="number" min={0} max={60} value={v.due_soon_days} onChange={(e) => d.set({ due_soon_days: +e.target.value })} /></F>
      <F label="להציג פגישות כמה ימים קדימה"><input type="number" min={0} max={60} value={v.meetings_ahead_days} onChange={(e) => d.set({ meetings_ahead_days: +e.target.value })} /></F>
    </div>
    <Err>{err}</Err><button className="btn main" disabled={busy} onClick={() => { const { version: _, ...x } = v; void save(x) }}>שמור</button>
  </div></details>
}

function TextileRules() {
  const { settings } = useMeta(), d = useDraft('set-textile', () => ({ ...settings.textile.value, version: settings.textile.version })), { save, err, busy } = useSave('textile', d.value.version, d.done)
  return <details className="card pad"><summary>תזכורות טקסטיל</summary><div className="sec" style={{ gap: 16 }}>
    <F label="להזכיר למבצע אחרי כמה ימים בביצוע"><input type="number" min={1} max={90} value={d.value.stale_days} onChange={(e) => d.set({ stale_days: +e.target.value })} /></F>
    <Err>{err}</Err><button className="btn main" disabled={busy || d.value.stale_days < 1} onClick={() => save({ stale_days: d.value.stale_days })}>שמור</button></div></details>
}

function ListEditor({ k }: { k: ListKey }) {
  const { settings } = useMeta(), d = useDraft('set-' + k, () => ({ items: settings[k].value, version: settings[k].version, add: '' })), { items, add, version } = d.value
  const { save, err, busy } = useSave(k, version, d.done)
  const all = add.trim() ? [...items, add.trim()] : items
  return <details className="card pad"><summary>{SETTING_NAMES[k]}</summary><div className="sec" style={{ gap: 12 }}>
    <DraftNote d={d} />
    {items.map((x, i) => <div key={i} style={{ display: 'flex', gap: 8 }}>
      <input aria-label={`פריט ${i + 1}`} value={x} onChange={(e) => d.set({ items: items.map((y, j) => (j === i ? e.target.value : y)) })} />
      <button className="btn danger" aria-label={'הסר את ' + x} onClick={() => d.set({ items: items.filter((_, j) => j !== i) })}>הסר</button></div>)}
    <div style={{ display: 'flex', gap: 8 }}><input aria-label="פריט חדש" placeholder="פריט חדש" value={add} onChange={(e) => d.set({ add: e.target.value })} />
      <button className="btn" disabled={!add.trim()} onClick={() => d.set({ items: all, add: '' })}>הוסף</button></div>
    <Err>{err}</Err><button className="btn main" disabled={busy || !all.length} onClick={() => save([...new Set(all.map((x) => x.trim()).filter(Boolean))])}>שמור</button>
  </div></details>
}

function Teams() {
  const { teams } = useMeta(), [name, setName] = useState(''), [err, setErr] = useState('')
  const put = async (t: Partial<Team> & { name: string }) => {
    setErr('')
    try { await call('save_team', { p_id: t.id ?? crypto.randomUUID(), p_base: t.version ?? 0, p_name: t.name, p_active: t.active ?? true }); await sync(); toast('הצוות נשמר'); return true } catch (e) { setErr(message(e)); return false }
  }
  const rename = (t: Team) => { const n = prompt('שם הצוות', t.name); if (n?.trim() && n !== t.name) void put({ ...t, name: n }) }
  return <details className="card pad"><summary>צוותים</summary><div className="sec" style={{ gap: 12 }}>
    {teams.map((t) => <div key={t.id} className="btns" style={{ alignItems: 'center' }}><b style={{ flex: '2 1 160px' }}>{t.name}{!t.active && ' (לא פעיל)'}</b>
      <button className="btn" onClick={() => rename(t)}>שינוי שם</button><button className="btn" onClick={() => put({ ...t, active: !t.active })}>{t.active ? 'הפוך ללא פעיל' : 'הפעל'}</button></div>)}
    <div style={{ display: 'flex', gap: 8 }}><input aria-label="צוות חדש" placeholder="צוות חדש" value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn main" disabled={!name.trim()} onClick={async () => { if (await put({ name })) setName('') }}>הוסף</button></div>
    <Err>{err}</Err></div></details>
}
