import { useState } from 'react'
import { canCreate, has, isLate, isOpen, KIND_LIST, KINDS, activityDate, matches, ROLES, canMessage } from '../lib/model'
import { signOut, useStore } from '../lib/store'
import { GreetPick } from '../Greet'
import { PushCard } from '../Push'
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

export function More() {
  const m = useMeta(), { pending } = useStore()
  const links: [string, string][] = [
    ...(canControl(m) ? [['control', 'שליטה במשימות']] as [string, string][] : []), ['messages', 'הודעות'], ...(m.me.role !== 'reservist' ? [['signouts', 'חתימה על ציוד']] as [string, string][] : []), ['list/file', 'ספריית מסמכים'], ['routines', 'פעולות יומיות'], ...(m.me.role === 'manager' || m.musters?.some((x) => x.mark) ? [['musters', 'מסדרים']] as [string, string][] : []), ['gantt', 'גאנט'], ['print/plan', 'תוכנית עבודה שבועית'], ['people', 'אנשים'], ['metrics', 'מדדים'], ...KIND_LIST.filter((k) => !['task', 'move', 'file', 'routine'].includes(k)).map((k): [string, string] => ['list/' + k, KINDS[k].many]),
    ['shortages', 'חוסרים'], ['history', 'היסטוריה וחקירה לאחור'], ['export', 'ייצוא נתונים'],
    ...(m.me.role === 'manager' ? [['safe', 'כספת סיסמאות'], ['library/log', 'יומן ייצוא']] as [string, string][] : []),
    ...(has(m, 'users') ? [['users', 'משתמשים']] as [string, string][] : []),
    ...(has(m, 'audit') ? [['audit', 'יומן ביקורת']] as [string, string][] : []),
    ...(has(m, 'settings') ? [['settings', 'הגדרות']] as [string, string][] : []),
    ['sync', 'מצב סנכרון'],
  ]
  const out = async () => {
    if (!pending.size) { if (confirm('להתנתק מהמכשיר הזה?')) await signOut(); return }
    if (confirm(`יש ${pending.size} שינויים שעוד לא נשלחו. הם יישארו במכשיר ויישלחו כשתתחבר שוב עם אותו משתמש. להתנתק?`)) await signOut()
  }
  return <>
    <div className="card">{links.map(([to, t]) => <button key={to} className="row" onClick={() => go(to)}><b>{t}</b></button>)}</div>
    <PushCard />
    <GreetPick />
    <p className="sub">מחובר בתור {m.me.full_name}, {ROLES[m.me.role]}</p>
    <button className="btn danger" onClick={out}>התנתקות</button>
  </>
}
