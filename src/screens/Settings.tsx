import { useState } from 'react'
import { call, message } from '../lib/api'
import { sync } from '../lib/store'
import type { SettingsMap, Team } from '../lib/types'
import { Chips, DraftNote, Err, F, toast, toggle, useDraft, useMeta } from '../ui'
import { SETTING_NAMES } from './Audit'
import { CountEditor } from './Counts'

type ListKey = Exclude<keyof SettingsMap, 'alerts' | 'tasks' | 'textile' | 'inventory' | 'signouts' | 'requests' | 'app' | 'stock_editors' | 'task_givers' | 'tzelem_people' | 'sign_desks' | 'guest_desks' | 'taps' | 'logo' | 'clearance_people' | 'cmd_sound' | 'cleaning' | 'week_plan' | 'stock_list' | 'library' | 'weekly' | 'presentation_template'>

export function SettingsScreen() {
  const { settings: s } = useMeta()
  return <>
    <Alerts key={'a' + s.alerts.version} />
    <TaskRules key={'k' + s.tasks.version} />
    <TextileRules key={'t' + s.textile.version} />
    <Checks key={'i' + s.inventory.version} />
    {s.tzelem_people && <TzelemPeople key={'tz' + s.tzelem_people.version} />}
    {s.sign_desks && <SignDesks key={'sd' + s.sign_desks.version} name="sign_desks" />}
    {s.guest_desks && <SignDesks key={'gd' + s.guest_desks.version} name="guest_desks" />}
    {s.stock_editors && <TeamSoldiers key={'se' + s.stock_editors.version} name="stock_editors" />}
    {s.task_givers && <TeamSoldiers key={'tg' + s.task_givers.version} name="task_givers" />}
    <SignoutRules key={'o' + s.signouts.version} />
    <Library key={'l' + s.library.version} />
    <Teams />
    {s.stock_list && <StockList key={'sl' + s.stock_list.version} />}
    {(['report_infra', 'report_security', 'work_types', 'inventory_categories', 'file_categories', 'meeting_partners'] as ListKey[]).filter((k) => s[k]).map((k) => <ListEditor key={k + s[k].version} k={k} />)}
  </>
}

export function useSave<K extends keyof SettingsMap>(k: K, version: number, done: () => void) {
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
  return <details className="card pad"><summary>מה מוצג במסך הבית</summary><div className="sec" style={{ gap: 16 }}>
    <DraftNote d={d} />
    <div className="two">
      <F label="להציג משימות כמה ימים לפני היעד"><input type="number" min={0} max={60} value={v.due_soon_days} onChange={(e) => d.set({ due_soon_days: +e.target.value })} /></F>
      <F label="להציג פגישות כמה ימים קדימה"><input type="number" min={0} max={60} value={v.meetings_ahead_days} onChange={(e) => d.set({ meetings_ahead_days: +e.target.value })} /></F>
    </div>
    <Err>{err}</Err><button className="btn main" disabled={busy} onClick={() => { const { version: _, ...x } = v; void save(x) }}>שמור</button>
  </div></details>
}

function TaskRules() {
  const { settings } = useMeta(), d = useDraft('set-tasks', () => ({ ...settings.tasks.value, version: settings.tasks.version })), v = d.value, { save, err, busy } = useSave('tasks', v.version, d.done)
  const n = (k: 'before_days' | 'near_hours' | 'ack_hours' | 'max_per_day', label: string, min: number, max: number) => <F label={label}><input type="number" min={min} max={max} value={v[k]} onChange={(e) => d.set({ [k]: +e.target.value })} /></F>
  const bad = !v.morning || !v.day_time || !v.day_end || v.morning >= '12:00' || [v.near_hours, v.ack_hours, v.max_per_day].some((x) => !(x >= 1) || !Number.isInteger(x)) || !(v.before_days >= 0) || !Number.isInteger(v.before_days)
  return <details className="card pad"><summary>תזכורות ועומס במשימות</summary><div className="sec" style={{ gap: 16 }}><DraftNote d={d} />
    <div className="two"><F label="סיכום הבוקר האישי" hint="לפני השעה הזו לא נשלחות תזכורות"><input type="time" max="11:59" value={v.morning} onChange={(e) => d.set({ morning: e.target.value })} /></F><F label="תזכורת ביום היעד"><input type="time" value={v.day_time} onChange={(e) => d.set({ day_time: e.target.value })} /></F>
      <F label="סוף יום העבודה" hint="למשימה בלי שעת יעד"><input type="time" value={v.day_end} onChange={(e) => d.set({ day_end: e.target.value })} /></F>{n('before_days', 'להזכיר כמה ימים לפני היעד', 0, 30)}{n('near_hours', 'להתריע כמה שעות לפני איחור', 1, 12)}{n('ack_hours', 'להתריע אם לא אושרה קבלה אחרי כמה שעות', 1, 72)}{n('max_per_day', 'כמה משימות ביום לאדם לפני סימון עומס', 1, 30)}</div>
    <p className="sub">במשימה דחופה ההתראה על קבלה שלא אושרה נשלחת אחרי שעה.</p>
    <Err>{err || (bad && 'בדוק את הערכים. סיכום הבוקר צריך להיות לפני 12:00, והמספרים שלמים.')}</Err><button className="btn main" disabled={busy || bad} onClick={() => { const { version: _, ...x } = v; void save(x) }}>שמור</button></div></details>
}

function TextileRules() {
  const { settings } = useMeta(), d = useDraft('set-textile', () => ({ ...settings.textile.value, version: settings.textile.version })), { save, err, busy } = useSave('textile', d.value.version, d.done)
  return <details className="card pad"><summary>תזכורות טקסטיל</summary><div className="sec" style={{ gap: 16 }}>
    <F label="להזכיר למבצע אחרי כמה ימים בביצוע"><input type="number" min={1} max={90} value={d.value.stale_days} onChange={(e) => d.set({ stale_days: +e.target.value })} /></F>
    <Err>{err}</Err><button className="btn main" disabled={busy || d.value.stale_days < 1} onClick={() => save({ stale_days: d.value.stale_days })}>שמור</button></div></details>
}

function Library() {
  const { settings: s } = useMeta(), d = useDraft('set-library', () => ({ ...s.library.value, version: s.library.version })), { save, err, busy } = useSave('library', d.value.version, d.done), n = d.value.max_mb
  return <details className="card pad"><summary>ספריית מסמכים</summary><div className="sec" style={{ gap: 16 }}><F label="גודל מרבי לקובץ, ב-MB" hint="אחרי ההקטנה האוטומטית. השרת החינמי מקבל עד 50MB לקובץ."><input type="number" min={1} max={50} value={n} onChange={(e) => d.set({ max_mb: +e.target.value })} /></F>
    <Err>{err}</Err><button className="btn main" disabled={busy || !(n >= 1 && n <= 50) || !Number.isInteger(n)} onClick={() => save({ max_mb: n })}>שמור</button></div></details>
}
function Checks() {
  const { settings: s } = useMeta(), d = useDraft('set-inventory', () => ({ ...s.inventory.value, version: s.inventory.version })), { save, err, busy } = useSave('inventory', d.value.version, d.done)
  return <details className="card pad"><summary>בדיקות ציוד</summary><div className="sec" style={{ gap: 16 }}><F label="להציג בדיקות כמה ימים מראש"><input type="number" min={1} max={365} value={d.value.check_days} onChange={(e) => d.set({ check_days: +e.target.value })} /></F>
    <Err>{err}</Err><button className="btn main" disabled={busy || d.value.check_days < 1} onClick={() => save({ check_days: d.value.check_days })}>שמור</button></div></details>
}

function TzelemPeople() {
  const { settings: s, people } = useMeta(), { value, version } = s.tzelem_people, [v, set] = useState(value), { save, err, busy } = useSave('tzelem_people', version, () => {})
  return <details className="card pad"><summary>{SETTING_NAMES.tzelem_people}</summary><div className="sec" style={{ gap: 16 }}><p className="sub">מנהלים רואים הכול. מי שנבחר כאן רואה את כל הספירות, כולל שמות ומספרים, ממלא ספירה חדשה מהרשימה האחרונה, וגם עורך, מאשר, מחזיר לתיקון ומוחק ספירות. בדוחות אחרים אין לו הרשאה כזו.</p>
    <Chips label="מי ממלא" options={people.filter((p) => (p.active && p.role !== 'manager' && p.role !== 'reservist') || v.includes(p.id)).map((p) => [p.id, p.full_name])} value={v} onChange={(x) => set(toggle(v, x))} />
    <Err>{err}</Err><button className="btn main" disabled={busy} onClick={() => void save(v)}>שמור</button></div></details>
}

export function ClearancePeople() {
  const { settings: s, people } = useMeta(), { value, version } = s.clearance_people, [v, set] = useState(value), { save, err, busy } = useSave('clearance_people', version, () => {})
  return <details className="card pad"><summary>{SETTING_NAMES.clearance_people}</summary><div className="sec" style={{ gap: 16 }}><p className="sub">מנהלים תמיד רואים. מי שנבחר כאן רואה ומעדכן את הסיווגים של כל החיילים.</p>
    <Chips label="מי עוד רואה" options={people.filter((p) => (p.active && p.role !== 'manager' && p.role !== 'reservist') || v.includes(p.id)).map((p) => [p.id, p.full_name])} value={v} onChange={(x) => set(toggle(v, x))} />
    <Err>{err}</Err><button className="btn main" disabled={busy} onClick={() => void save(v)}>שמור</button></div></details>
}

function SignDesks({ name }: { name: 'sign_desks' | 'guest_desks' }) {
  const { settings: s, people, teams } = useMeta(), { value, version } = s[name], [v, set] = useState(value), { save, err, busy } = useSave(name, version, () => {})
  return <details className="card pad"><summary>{SETTING_NAMES[name]}</summary><div className="sec" style={{ gap: 16 }}><p className="sub">{name === 'guest_desks' ? 'בצוות שנבחר אפשר להחתים גם חיילים שאין להם משתמש באפליקציה. המנהלים ומפקד הצוות מחתימים תמיד, וכאן אפשר להוסיף עוד אנשים. מי שמחתים רואה מספר אישי וטלפון של החותמים.' : 'בצוות שנבחר, רק האחראים והמנהלים מחתימים על הציוד, במכשיר שלהם. הציוד הזה לא מופיע במסך החתימה הרגיל.'}</p>
    <Chips label="באיזה צוותים" options={teams.filter((t) => t.active || v[t.id]).map((t) => [t.id, t.name])} value={Object.keys(v)} onChange={(id) => set(v[id] ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== id)) : { ...v, [id]: [] })} />
    {teams.filter((t) => v[t.id]).map((t) => <Chips key={t.id} label={`מי מחתים ב${t.name}`} options={people.filter((p) => (p.active && p.role !== 'manager' && p.role !== 'reservist') || v[t.id].includes(p.id)).map((p) => [p.id, p.full_name])} value={v[t.id]} onChange={(x) => set({ ...v, [t.id]: toggle(v[t.id], x) })} />)}
    <Err>{err}</Err><button className="btn main" disabled={busy} onClick={() => void save(v)}>שמור</button></div></details>
}

function TeamSoldiers({ name }: { name: 'stock_editors' | 'task_givers' }) {
  const { settings: s, people, teams } = useMeta(), { value, version } = s[name], [v, set] = useState(value), { save, err, busy } = useSave(name, version, () => {})
  return <details className="card pad"><summary>{SETTING_NAMES[name]}</summary><div className="sec" style={{ gap: 16 }}><p className="sub">{name === 'task_givers' ? 'מנהלים ומפקדי צוותים כבר נותנים משימות. כאן בוחרים חיילים שיוכלו לתת משימות לחיילים בצוות שלהם בלבד.' : 'מנהלים ומפקדי צוותים כבר עורכים. כאן בוחרים חיילים שיוכלו להוסיף ולעדכן את המלאי של הצוות שלהם בלבד.'}</p>
    {teams.filter((t) => t.active).map((t) => { const l = people.filter((p) => p.role === 'soldier' && p.active && p.team_id === t.id); return l.length > 0 && <Chips key={t.id} label={t.name} options={l.map((p) => [p.id, p.full_name])} value={v} onChange={(x) => set(toggle(v, x))} /> })}
    <Err>{err}</Err><button className="btn main" disabled={busy} onClick={() => void save(v)}>שמור</button></div></details>
}

function SignoutRules() {
  const { settings: s, people } = useMeta(), d = useDraft('set-signouts', () => ({ ...s.signouts.value, version: s.signouts.version })), { save, err, busy } = useSave('signouts', d.value.version, d.done), v = d.value.report_to
  return <details className="card pad"><summary>חתימה על ציוד</summary><div className="sec" style={{ gap: 16 }}><p className="sub">מפקדי המחלקה שהציוד שייך לה מקבלים הודעה תמיד. כאן בוחרים מי עוד מקבל. אם לא נבחר אף אחד, כל המנהלים מקבלים.</p>
    <Chips label="מי עוד מקבל הודעה על כל חתימה" options={people.filter((p) => p.active || v.includes(p.id)).map((p) => [p.id, p.full_name])} value={v} onChange={(x) => d.set({ report_to: toggle(v, x) })} />
    <Err>{err}</Err><button className="btn main" disabled={busy} onClick={() => save({ report_to: v })}>שמור</button></div></details>
}

function StockList() {
  const { settings: s } = useMeta(), d = useDraft('set-stock', () => ({ list: s.stock_list.value.map((c) => ({ ...c, have: null })), version: s.stock_list.version })), { save, err, busy } = useSave('stock_list', d.value.version, d.done), list = d.value.list
  return <details className="card pad"><summary>{SETTING_NAMES.stock_list}</summary><div className="sec" style={{ gap: 12 }}><DraftNote d={d} /><p className="sub">הפריטים והכמויות שיופיעו בכל ספירה חדשה. ספירות שכבר הוגשו לא משתנות.</p>
    <CountEditor setup list={list} onChange={(l) => d.set({ list: l.map((c) => ({ ...c, have: null })) })} />
    <Err>{err}</Err><button className="btn main" disabled={busy} onClick={() => save(list.filter((c) => c.name.trim()).map((c) => ({ name: c.name.trim(), want: c.want, ...(c.group?.trim() && { group: c.group.trim() }) })))}>שמור</button></div></details>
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
