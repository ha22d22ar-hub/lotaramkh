import { useState } from 'react'
import { canCreate, has, isLate, isOpen, KIND_LIST, KINDS, activityDate, matches, ROLES } from '../lib/model'
import { signOut, useStore } from '../lib/store'
import type { Kind } from '../lib/types'
import { go } from '../nav'
import { Pick, RecList, useMeta, useName } from '../ui'

export function KindList({ kind, initial }: { kind: Kind; initial?: string | null }) {
  const { records } = useStore(), m = useMeta(), name = useName()
  const [q, setQ] = useState(''), [status, setStatus] = useState(initial ?? (kind === 'task' ? 'active' : '')), [team, setTeam] = useState('')
  const st = Object.entries(KINDS[kind].statuses)
  const items = [...records.values()].filter((r) => r.kind === kind && (!team || r.team_id === team) && matches(r, q, name)
    && (!status || (status === 'active' ? isOpen(r) : status === 'late' ? isLate(r) : r.status === status)))
    .sort((a, b) => kind === 'inventory' || kind === 'file' ? a.title.localeCompare(b.title, 'he')
      : kind === 'task' && status === 'active' ? (a.due_date ?? '9').localeCompare(b.due_date ?? '9') : activityDate(b).localeCompare(activityDate(a)))
  return <>
    {kind === 'report'
      ? <div className="btns"><button className="btn main" onClick={() => go('new/report?type=daily')}>דוח יומי</button><button className="btn main" onClick={() => go('new/report?type=weekly')}>סיכום שבועי</button></div>
      : canCreate(m, kind) && <button className="btn main big" onClick={() => go('new/' + kind)}>{KINDS[kind].add}</button>}
    <input type="search" aria-label="חיפוש ברשימה" placeholder="חיפוש ברשימה" value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="two">
      {st.length > 1 && <Pick label="סטטוס" value={status} onChange={setStatus} empty="הכול" options={[...(kind === 'task' ? [['active', 'פתוחות'], ['late', 'באיחור']] as [string, string][] : []), ...st.filter(([k]) => k !== 'open')]} />}
      {m.teams.length > 1 && m.me.role !== 'soldier' && <Pick label="צוות" value={team} onChange={setTeam} empty="כל הצוותים" options={m.teams.map((t) => [t.id, t.name])} />}
    </div>
    <RecList items={items} empty={`אין כאן ${KINDS[kind].many}.`} showKind={kind === 'report'} />
  </>
}

export function Add() {
  const m = useMeta()
  const items: [string, string, string][] = KIND_LIST.filter((k) => canCreate(m, k)).flatMap((k): [string, string, string][] =>
    k === 'report' ? [['new/report?type=daily', 'דוח יומי', 'מה נעשה היום'], ['new/report?type=weekly', 'סיכום שבועי', 'לפי התבנית שהמנהל הגדיר']]
      : [['new/' + k, KINDS[k].one, { task: 'משהו שצריך לבצע', doc: 'משהו שכבר בוצע', textile: 'עבודה של מחלקת טקסטיל, עם כמות ותמונה', meeting: 'פגישה שתהיה או שהייתה', inventory: 'ציוד או חומר למעקב', file: 'קישור או תוכן לשמירה' }[k]!]])
  return <div className="card">{items.map(([to, t, s]) => <button key={to} className="row" onClick={() => go(to)}><span className="grow"><b>{t}</b><span className="sub">{s}</span></span></button>)}</div>
}

export function More() {
  const m = useMeta(), { pending } = useStore()
  const links: [string, string][] = [
    ...KIND_LIST.filter((k) => k !== 'task').map((k): [string, string] => ['list/' + k, KINDS[k].many]),
    ['history', 'היסטוריה וחקירה לאחור'],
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
    <p className="sub">מחובר בתור {m.me.full_name}, {ROLES[m.me.role]}</p>
    <button className="btn danger" onClick={out}>התנתקות</button>
  </>
}
