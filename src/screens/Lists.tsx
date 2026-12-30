import { CycleReports } from './Cycles'
import { useState } from 'react'
import { soldierReports, canCreate, isLate, isOpen, KIND_LIST, KINDS, activityDate, matches, roleName, REPORT_HINTS, REPORT_TYPES, REPORTS, type NewReport } from '../lib/model'
import { signOut, useStore } from '../lib/store'
import { GreetPick } from '../Greet'
import { PushCard } from '../Push'
import { FaceCard } from '../Face'
import { fmtDate, today } from '../lib/dates'
import { canControl } from './Control'
import { MonthTabs } from './Counts'
import { Monthly, Runs } from './Plans'
import { ReportWeek } from './ReportWeek'
import { setTheme, theme, type Theme } from '../theme'
import { BUILD, checkUpdate } from '../update'
import type { Kind } from '../lib/types'
import { go } from '../nav'
import { Chips, F, Pick, RecList, Section, useMeta, useName } from '../ui'

export function KindList({ kind, initial, day: from }: { kind: Kind; initial?: string | null; day?: string | null }) {
  const { records } = useStore(), m = useMeta(), name = useName()
  const [q, setQ] = useState(''), [status, setStatus] = useState(initial ?? (kind === 'task' ? 'active' : '')), [team, setTeam] = useState(''), [period, setPeriod] = useState(''), [type, setType] = useState(''), [day, setDay] = useState('')
  const range = day ? { from: day, to: day } : period ? { from: period + '-01', to: period + '-31' } : null, report = kind === 'report'
  const st = Object.entries(KINDS[kind].statuses)
  const items = [...records.values()].filter((r) => r.kind === kind && !r.data.routine && (!team || r.team_id === team) && matches(r, q, name)
    && (!range || (r.on_date! >= range.from && r.on_date! <= range.to)) && (!report || !type || r.data.report_type === type)
    && (!status || (status === 'active' ? isOpen(r) : status === 'late' ? isLate(r) : status === 'today' ? isOpen(r) && r.due_date === today() : status === 'mine' ? isOpen(r) && r.assignees.includes(m.me.id) : r.status === status)))
    .sort((a, b) => kind === 'inventory' || kind === 'file' ? a.title.localeCompare(b.title, 'he')
      : kind === 'task' && ['active', 'mine', 'today', 'late'].includes(status) ? (a.due_date ?? '9').localeCompare(b.due_date ?? '9') : activityDate(b).localeCompare(activityDate(a)))
  return <>
    {kind === 'report' && m.cycles && !from && <CycleReports />}
    {kind === 'report'
      ? <div className="reports">{(m.me.role === 'soldier' ? soldierReports(m) : Object.entries(REPORTS)).map(([k, t]) => <button key={k} className="btn main" onClick={() => go(k === 'tzelem' ? k : 'new/report?type=' + k)}>{t}</button>)}</div>
      : canCreate(m, kind) && <button className="btn main big" onClick={() => go('new/' + kind)}>{KINDS[kind].add}</button>}
    {report && m.me.role === 'manager' && <><Runs into="דוח" /><Monthly filed /><ReportWeek day={from} /></>}
    {kind === 'task' && m.me.role !== 'soldier' && <div className="btns">{canControl(m) && <button className="btn" onClick={() => go('control')}>שליטה</button>}<button className="btn" onClick={() => go('print/plan')}>תוכנית שבועית</button><button className="btn" onClick={() => go('routines')}>פעולות יומיות</button></div>}
    <input type="search" aria-label="חיפוש ברשימה" placeholder="חיפוש ברשימה" value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="two">
      {st.length > 1 && <Pick label="סטטוס" value={status} onChange={setStatus} empty="הכול" options={[...(kind === 'task' ? [['active', 'כל הפתוחות'], ['mine', 'שלי'], ['today', 'להיום'], ['late', 'באיחור']] as [string, string][] : []), ...st]} />}
      {m.teams.length > 1 && m.me.role !== 'soldier' && <Pick label="צוות" value={team} onChange={setTeam} empty="כל הצוותים" options={m.teams.map((t) => [t.id, t.name])} />}
    </div>
    {report && <div className="two">
      <Pick label="סוג דוח" value={type} onChange={setType} empty="כל הדוחות" options={Object.entries(REPORTS)} />
      <F label="תאריך מסוים"><input type="date" value={day} onChange={(e) => { setDay(e.target.value); setPeriod('') }} /></F></div>}
    {report && <MonthTabs all value={period} onChange={(p) => { setPeriod(p); setDay('') }} />}
    {report && <p aria-live="polite"><b>{items.length} דוחות</b>{type && `, ${REPORT_TYPES[type]}`}{day && ` מ-${fmtDate(day)}`}</p>}
    <RecList items={items} empty={`אין כאן ${KINDS[kind].many}.`} showKind={report} />
  </>
}

export function Add() {
  const m = useMeta()
  const items: [string, string, string][] = KIND_LIST.filter((k) => k !== 'doc' && canCreate(m, k)).flatMap((k): [string, string, string][] =>
    k === 'report' ? (Object.keys(REPORTS) as NewReport[]).map((t) => ['new/report?type=' + t, REPORTS[t], REPORT_HINTS[t]])
      : [['new/' + k, KINDS[k].one, { task: 'משהו שצריך לבצע', doc: '', textile: 'משהו שכבר בוצע, עם תמונה וכמות אם יש', meeting: 'פגישה שתהיה או שהייתה', inventory: 'ציוד או חומר, עם תמונה וכמות', move: '', file: 'מצגת, מסמך, תמונה, סרטון או קישור', routine: 'פעולה שנפתחת לבד בכל יום, עם אחראי ורשימת בדיקה' }[k]!]])
  return <div className="card">{items.map(([to, t, s]) => <button key={to} className="row" onClick={() => go(to)}><span className="grow"><b>{t}</b><span className="sub">{s}</span></span></button>)}</div>
}

function Version() {
  const [t, setT] = useState('')
  const run = async () => { setT('בודק…'); try { setT(await checkUpdate() ? 'נמצאה גרסה חדשה. המסך ייטען מחדש עוד רגע.' : 'הגרסה שלך היא האחרונה.') } catch { setT('לא הצלחנו לבדוק. נסה שוב כשיש חיבור.') } }
  return <div className="card pad"><p>גרסה מ־<bdi>{BUILD}</bdi></p><button className="btn" onClick={() => void run()}>בדוק אם יש עדכון</button>{t && <p role="status">{t}</p>}</div>
}

function ColorPick() {
  const [v, set] = useState(theme)
  return <div className="card pad"><Chips label="צבע האפליקציה" options={[['red', 'אדום'], ['black', 'שחור']]} value={v} onChange={(x) => { setTheme(x as Theme); set(x as Theme) }} /><p className="sub">הבחירה היא רק במכשיר הזה.</p></div>
}
export function Account() {
  const m = useMeta(), { pending } = useStore()
  const out = async () => {
    if (!pending.size) { if (confirm('להתנתק מהמכשיר הזה?')) await signOut(); return }
    if (confirm(`יש ${pending.size} שינויים שעוד לא נשלחו. הם יישארו במכשיר ויישלחו כשתתחבר שוב עם אותו משתמש. להתנתק?`)) await signOut()
  }
  return <><div className="card pad"><h2>{m.me.full_name}</h2><p className="sub">{roleName(m.me)}</p></div>
    {m.me.role === 'soldier' && <Section title="מה שעשיתי"><div className="btns"><button className="btn" onClick={() => go('list/report')}>הדוחות שלי</button><button className="btn" onClick={() => go('list/doc?period=השנה')}>התיעודים שלי</button></div></Section>}
    <ColorPick /><FaceCard /><PushCard /><GreetPick /><button className="btn" onClick={() => go('sync')}>מצב סנכרון</button><Version /><button className="btn danger" onClick={out}>התנתקות</button></>
}
