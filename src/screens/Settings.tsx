import { useState } from 'react'
import { call, message } from '../lib/api'
import { sync } from '../lib/store'
import type { SettingsMap, Team } from '../lib/types'
import { Check, Chips, DraftNote, Err, F, toast, toggle, useDraft, useMeta } from '../ui'
import { SETTING_NAMES } from './Audit'

const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']
type ListKey = Exclude<keyof SettingsMap, 'alerts' | 'textile' | 'inventory' | 'weekly' | 'presentation_template'>

export function SettingsScreen() {
  const { settings: s } = useMeta()
  return <>
    <Alerts key={'a' + s.alerts.version} />
    <TextileRules key={'t' + s.textile.version} />
    <Weekly key={'w' + s.weekly.version} />
    <Checks key={'i' + s.inventory.version} />
    <Teams />
    {(['daily_template', 'weekly_template', 'work_types', 'inventory_categories', 'meeting_partners'] as ListKey[]).map((k) => <ListEditor key={k + s[k].version} k={k} />)}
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
  const { settings, people } = useMeta(), d = useDraft('set-alerts', () => ({ ...settings.alerts.value, version: settings.alerts.version })), v = d.value
  const { save, err, busy } = useSave('alerts', v.version, d.done), bad = v.daily_report_deadline <= v.daily_report_time
  return <details className="card pad"><summary>שעות והתראות</summary><div className="sec" style={{ gap: 16 }}>
    <DraftNote d={d} />
    <div className="two"><F label="שעת ההתראה לדוח היומי"><input type="time" value={v.daily_report_time} onChange={(e) => d.set({ daily_report_time: e.target.value })} /></F>
    <F label="אם לא מולא עד" hint="תישלח תזכורת נוספת, והתראה למנהל"><input type="time" value={v.daily_report_deadline} onChange={(e) => d.set({ daily_report_deadline: e.target.value })} /></F></div>
    <Chips label="ימים שבהם מגישים" options={DAYS.map((x, i) => [String(i), x])} value={v.daily_report_days.map(String)} onChange={(x) => d.set({ daily_report_days: toggle(v.daily_report_days.map(String), x).map(Number).sort() })} />
    <Chips label="מי אחראי על הדוח היומי" options={people.filter((p) => p.active || v.daily_report_people.includes(p.id)).map((p) => [p.id, p.full_name])} value={v.daily_report_people} onChange={(x) => d.set({ daily_report_people: toggle(v.daily_report_people, x) })} />
    <div className="two">
      <F label="להציג משימות כמה ימים לפני היעד"><input type="number" min={0} max={60} value={v.due_soon_days} onChange={(e) => d.set({ due_soon_days: +e.target.value })} /></F>
      <F label="להציג פגישות כמה ימים קדימה"><input type="number" min={0} max={60} value={v.meetings_ahead_days} onChange={(e) => d.set({ meetings_ahead_days: +e.target.value })} /></F>
    </div>
    <Err>{err || (bad && 'השעה השנייה צריכה להיות אחרי שעת ההתראה.')}</Err><button className="btn main" disabled={busy || bad} onClick={() => { const { version: _, ...x } = v; void save(x) }}>שמור</button>
  </div></details>
}

function TextileRules() {
  const { settings } = useMeta(), d = useDraft('set-textile', () => ({ ...settings.textile.value, version: settings.textile.version })), { save, err, busy } = useSave('textile', d.value.version, d.done)
  return <details className="card pad"><summary>תזכורות טקסטיל</summary><div className="sec" style={{ gap: 16 }}>
    <F label="להזכיר למבצע אחרי כמה ימים בביצוע"><input type="number" min={1} max={90} value={d.value.stale_days} onChange={(e) => d.set({ stale_days: +e.target.value })} /></F>
    <Err>{err}</Err><button className="btn main" disabled={busy || d.value.stale_days < 1} onClick={() => save({ stale_days: d.value.stale_days })}>שמור</button></div></details>
}

function Weekly() {
  const { settings: s } = useMeta(), here = location.origin + location.pathname
  const d = useDraft('set-weekly', () => ({ ...s.weekly.value, site: s.weekly.value.site || here, version: s.weekly.version })), v = d.value, { save, err, busy } = useSave('weekly', v.version, d.done), bad = v.prepare >= v.time
  return <details className="card pad"><summary>סיכום שבועי במייל</summary><div className="sec" style={{ gap: 16 }}><DraftNote d={d} />
    <Chips label="יום השליחה" options={DAYS.map((x, i) => [String(i), x])} value={String(v.day)} onChange={(x) => d.set({ day: +x })} />
    <div className="two"><F label="שעת הכנת הטיוטה" hint="מכאן ועד השליחה אפשר לערוך"><input type="time" value={v.prepare} onChange={(e) => d.set({ prepare: e.target.value })} /></F><F label="שעת השליחה"><input type="time" value={v.time} onChange={(e) => d.set({ time: e.target.value })} /></F></div>
    <Check label="לשלוח אוטומטית בשעה הזו" checked={v.send} onChange={(send) => d.set({ send })} /><Check label="לצרף מצגת למייל" checked={v.deck} onChange={(deck) => d.set({ deck })} />
    <F label="ברכה קבועה"><textarea value={v.greeting} onChange={(e) => d.set({ greeting: e.target.value })} /></F>
    <F label="כתובת האפליקציה" hint="לכאן יובילו הקישורים במייל"><input className="ltr" type="url" value={v.site} onChange={(e) => d.set({ site: e.target.value })} /></F>
    <p className="sub">המייל נשלח לכל מנהל פעיל שיש לו כתובת מייל בכרטיס המשתמש.</p>
    <Err>{err || (bad && 'שעת השליחה צריכה להיות אחרי שעת ההכנה.')}</Err><button className="btn main" disabled={busy || bad || !/^https?:\/\//.test(v.site)} onClick={() => { const { version: _, ...x } = v; void save(x) }}>שמור</button>
    <DeckTitles key={s.presentation_template.version} /></div></details>
}
function DeckTitles() {
  const { settings: s } = useMeta(), d = useDraft('set-deck', () => ({ t: s.presentation_template.value, version: s.presentation_template.version })), { save, err, busy } = useSave('presentation_template', d.value.version, d.done), t = d.value.t
  return <details><summary>כותרות קבועות במצגת</summary><div className="sec" style={{ gap: 12 }}>{(Object.keys(t) as (keyof typeof t)[]).map((k) => <F key={k} label={s.presentation_template.value[k]}><input value={t[k]} maxLength={60} onChange={(e) => d.set({ t: { ...t, [k]: e.target.value } })} /></F>)}
    <Err>{err}</Err><button className="btn main" disabled={busy || Object.values(t).some((x) => !x.trim())} onClick={() => save(t)}>שמור כותרות</button></div></details>
}
function Checks() {
  const { settings: s } = useMeta(), d = useDraft('set-inventory', () => ({ ...s.inventory.value, version: s.inventory.version })), { save, err, busy } = useSave('inventory', d.value.version, d.done)
  return <details className="card pad"><summary>בדיקות ציוד</summary><div className="sec" style={{ gap: 16 }}><F label="להציג בדיקות כמה ימים מראש"><input type="number" min={1} max={365} value={d.value.check_days} onChange={(e) => d.set({ check_days: +e.target.value })} /></F>
    <Err>{err}</Err><button className="btn main" disabled={busy || d.value.check_days < 1} onClick={() => save({ check_days: d.value.check_days })}>שמור</button></div></details>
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
