import { useState } from 'react'
import { canCreate, has, isLate, isOpen, KIND_LIST, KINDS, activityDate, matches, ROLES, canMessage } from '../lib/model'
import { signOut, useStore } from '../lib/store'
import { GreetPick } from '../Greet'
import { PushCard } from '../Push'
import { CalendarCard } from '../Calendar'
import { FaceCard } from '../Face'
import { fmtDate, PRESETS, preset, today, type Preset } from '../lib/dates'
import { canWeek, openWeek } from './Week'
import { canControl } from './Control'
import type { Kind } from '../lib/types'
import { go } from '../nav'
import { F, Pick, RecList, useMeta, useName } from '../ui'

export function KindList({ kind, initial }: { kind: Kind; initial?: string | null }) {
  const { records } = useStore(), m = useMeta(), name = useName()
  const [q, setQ] = useState(''), [status, setStatus] = useState(initial ?? (kind === 'task' ? 'active' : '')), [team, setTeam] = useState(''), [period, setPeriod] = useState(''), [type, setType] = useState(''), [day, setDay] = useState('')
  const range = day ? { from: day, to: day } : period ? preset(period as Preset) : null, report = kind === 'report'
  const st = Object.entries(KINDS[kind].statuses)
  const items = [...records.values()].filter((r) => r.kind === kind && !r.data.routine && (!team || r.team_id === team) && matches(r, q, name)
    && (!range || (r.on_date! >= range.from && r.on_date! <= range.to)) && (!type || (type === 'dept' ? !!r.data.dept : r.data.report_type === type))
    && (!status || (status === 'active' ? isOpen(r) : status === 'late' ? isLate(r) : status === 'today' ? isOpen(r) && r.due_date === today() : status === 'mine' ? isOpen(r) && r.assignees.includes(m.me.id) : r.status === status)))
    .sort((a, b) => kind === 'inventory' || kind === 'file' ? a.title.localeCompare(b.title, 'he')
      : kind === 'task' && ['active', 'mine', 'today', 'late'].includes(status) ? (a.due_date ?? '9').localeCompare(b.due_date ?? '9') : activityDate(b).localeCompare(activityDate(a)))
  return <>
    {kind === 'report'
      ? <div className="btns"><button className="btn main" onClick={() => go('new/report?type=daily')}>דוח יומי</button><button className="btn main" onClick={() => canWeek(m) ? openWeek() : go('new/report?type=weekly')}>סיכום שבועי</button></div>
      : canCreate(m, kind) && <button className="btn main big" onClick={() => go('new/' + kind)}>{KINDS[kind].add}</button>}
    {kind === 'task' && <div className="btns">{canControl(m) && <button className="btn" onClick={() => go('control')}>שליטה</button>}<button className="btn" onClick={() => go('gantt')}>גאנט</button><button className="btn" onClick={() => go('print/plan')}>תוכנית שבועית</button><button className="btn" onClick={() => go('routines')}>פעולות יומיות</button></div>}
    <input type="search" aria-label="חיפוש ברשימה" placeholder="חיפוש ברשימה" value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="two">
      {st.length > 1 && <Pick label="סטטוס" value={status} onChange={setStatus} empty="הכול" options={[...(kind === 'task' ? [['active', 'כל הפתוחות'], ['mine', 'שלי'], ['today', 'להיום'], ['late', 'באיחור']] as [string, string][] : []), ...st]} />}
      {m.teams.length > 1 && m.me.role !== 'soldier' && <Pick label="צוות" value={team} onChange={setTeam} empty="כל הצוותים" options={m.teams.map((t) => [t.id, t.name])} />}
    </div>
    {report && <div className="two">
      <Pick label="סוג דוח" value={type} onChange={setType} empty="כל הדוחות" options={[['daily', 'דוחות יומיים'], ['weekly', 'סיכומי שבוע'], ...(canWeek(m) ? [['dept', 'סיכומים שנשלחים במייל'] as [string, string]] : [])]} />
      <Pick label="תקופה" value={period} onChange={(p) => { setPeriod(p); setDay('') }} empty="כל הזמן" options={PRESETS.map((p) => [p, p])} />
      <F label="תאריך מסוים"><input type="date" value={day} onChange={(e) => { setDay(e.target.value); setPeriod('') }} /></F></div>}
    {report && <p aria-live="polite"><b>{items.length} {type === 'daily' ? 'דוחות יומיים' : type ? 'סיכומי שבוע' : 'דוחות'}</b>{day && ` מ-${fmtDate(day)}`}</p>}
    <RecList items={items} empty={`אין כאן ${KINDS[kind].many}.`} showKind={kind === 'report'} />
  </>
}

export function Add() {
  const m = useMeta()
  const items: [string, string, string][] = KIND_LIST.filter((k) => canCreate(m, k)).flatMap((k): [string, string, string][] =>
    k === 'report' ? [['new/report?type=daily', 'דוח יומי', 'מה נעשה היום'], ['new/report?type=weekly', 'סיכום שבועי', 'לפי התבנית שהמנהל הגדיר']]
      : [['new/' + k, KINDS[k].one, { task: 'משהו שצריך לבצע', doc: 'משהו שכבר בוצע', textile: 'עבודה של מחלקת טקסטיל, עם כמות ותמונה', meeting: 'פגישה שתהיה או שהייתה', inventory: 'ציוד או חומר, עם תמונה וכמות', move: '', file: 'מצגת, מסמך, תמונה, סרטון או קישור', routine: 'פעולה שנפתחת לבד בכל יום, עם אחראי ורשימת בדיקה' }[k]!]])
  if (canMessage(m)) items.push(['messages/new', 'הודעה לחיילים', 'קופצת על המסך של כל אחד עד שהוא מאשר שקרא'])
  return <div className="card">{items.map(([to, t, s]) => <button key={to} className="row" onClick={() => go(to)}><span className="grow"><b>{t}</b><span className="sub">{s}</span></span></button>)}</div>
}

const ICONS: Record<string, string> = {
  requests: 'M4 17V7l3-3h10l3 3v10zM4 11h16M8 14h1M15 14h1M6 17v3M18 17v3',
  signouts: 'M3 20h18M5 16l1-4L16 2l3 3L9 15zM14 4l3 3', messages: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5', 'list/file': 'M3 6h6l2 3h10v10H3z', 'list/inventory': 'M12 3l9 5v8l-9 5-9-5V8zM3 8l9 5 9-5M12 13v8',
  routines: 'M4 6l2 2 3-3M4 15l2 2 3-3M13 7h7M13 16h7', people: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 3.5a4 4 0 0 1 0 7M19 14.5a5 5 0 0 1 3 4.5v2',
}
type Link = [string, string]
/** שישה מסכים שימושיים ככפתורים גדולים, וכל השאר בקבוצות סגורות. חוסרים, בדיקות ותנועות נפתחים ממסך המלאי. */
export function More() {
  const m = useMeta(), { pending } = useStore(), boss = m.me.role === 'manager', on = (ok: boolean, ...l: Link[]) => (ok ? l : [])
  const main: Link[] = [...on(m.me.role !== 'reservist', ['requests', 'בקשות'], ['signouts', 'חתימה על ציוד']), ['messages', 'הודעות'], ['list/file', 'מסמכים'], ['list/inventory', 'מלאי'], ['routines', 'פעולות יומיות'], ['people', 'אנשים']]
  const groups: [string, Link[]][] = [
    ['משימות ותכנון', [...on(canControl(m), ['control', 'שליטה במשימות']), ['list/meeting', KINDS.meeting.many], ...on(boss || !!m.musters?.some((x) => x.mark), ['musters', 'מסדרים']), ['gantt', 'גאנט'], ['print/plan', 'תוכנית עבודה שבועית']]],
    ['תיעוד ודוחות', [['list/doc', KINDS.doc.many], ['list/textile', KINDS.textile.many], ['list/report', KINDS.report.many], ['metrics', 'מדדים'], ['history', 'היסטוריה וחקירה לאחור'], ['export', 'ייצוא נתונים']]],
    ['ניהול המערכת', [...on(has(m, 'users'), ['users', 'משתמשים']), ...on(boss, ['safe', 'כספת סיסמאות']), ...on(has(m, 'settings'), ['settings', 'הגדרות']), ...on(has(m, 'audit'), ['audit', 'יומן ביקורת']), ...on(boss, ['library/log', 'יומן ייצוא'])]],
  ]
  const out = async () => {
    if (!pending.size) { if (confirm('להתנתק מהמכשיר הזה?')) await signOut(); return }
    if (confirm(`יש ${pending.size} שינויים שעוד לא נשלחו. הם יישארו במכשיר ויישלחו כשתתחבר שוב עם אותו משתמש. להתנתק?`)) await signOut()
  }
  return <>
    <div className="more-grid">{main.map(([to, t]) => <button key={to} className="btn" onClick={() => go(to)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={ICONS[to]} /></svg>{t}</button>)}</div>
    {groups.filter(([, l]) => l.length).map(([t, l]) => <details key={t} name="more" className="card more-group"><summary><span className="grow">{t}<span className="sub">{l.map((x) => x[1]).join(', ')}</span></span></summary>
      {l.map(([to, x]) => <button key={to} className="row" onClick={() => go(to)}><b>{x}</b></button>)}</details>)}
    <details name="more" className="card more-group"><summary><span className="grow">החשבון שלי<span className="sub">{m.me.full_name}, {ROLES[m.me.role]}</span></span></summary>
      <div className="more-in"><FaceCard /><PushCard /><CalendarCard /><GreetPick /><button className="btn" onClick={() => go('sync')}>מצב סנכרון</button><button className="btn danger" onClick={out}>התנתקות</button></div></details>
  </>
}
