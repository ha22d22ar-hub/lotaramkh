import { addDays, fmtDate, today } from '../lib/dates'
import { awaitingAccess, canCreate, has, isLate, isLow, isOpen } from '../lib/model'
import { useStore } from '../lib/store'
import { go } from '../nav'
import { RecList, Section, useMeta } from '../ui'

export function Home() {
  const { records } = useStore(), m = useMeta(), all = [...records.values()], now = today(), me = m.me.id
  const alerts = m.settings.alerts.value
  const byDue = (a: { due_date: string | null }, b: { due_date: string | null }) => (a.due_date ?? '9').localeCompare(b.due_date ?? '9')
  const mine = all.filter((r) => isOpen(r) && r.assignees.includes(me)).sort(byDue)
  const lateMine = mine.filter(isLate)
  const soon = mine.filter((r) => !isLate(r) && (!r.due_date || r.due_date <= now || r.status === 'in_progress'))
  const next = mine.filter((r) => !isLate(r) && !soon.includes(r) && r.due_date! <= addDays(now, alerts.due_soon_days))
  const lateOthers = all.filter((r) => isLate(r) && !r.assignees.includes(me)).sort(byDue)
  const low = all.filter(isLow)
  const meetings = all.filter((r) => r.kind === 'meeting' && r.status === 'planned' && r.on_date! >= now && r.on_date! <= addDays(now, alerts.meetings_ahead_days))
    .sort((a, b) => (a.on_date! + (a.data.time ?? '')).localeCompare(b.on_date! + (b.data.time ?? '')))
  const pastMeetings = all.filter((r) => r.kind === 'meeting' && r.status === 'planned' && r.on_date! < now && (r.created_by === me || has(m, 'meeting')))
  const returned = all.filter((r) => r.kind === 'report' && r.status === 'returned' && r.created_by === me)
  const toApprove = has(m, 'approve') ? all.filter((r) => r.kind === 'report' && r.status === 'submitted') : []
  const access = has(m, 'task') ? all.filter((r) => isOpen(r) && awaitingAccess(m, r).length) : []

  const needsDaily = alerts.daily_report_roles.includes(m.me.role) && alerts.daily_report_days.includes(new Date().getDay())
    && !all.some((r) => r.kind === 'report' && r.data.report_type === 'daily' && r.created_by === me && r.on_date === now)
  const dailyDue = new Date().toTimeString().slice(0, 5) >= alerts.daily_report_time

  return <>
    <p><b>שלום {m.me.full_name.split(' ')[0]}</b> <span className="sub">{new Date().toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' })}</span></p>
    <div className="quick">
      {canCreate(m, 'task') && <button className="btn main" onClick={() => go('new/task')}>משימה חדשה</button>}
      <button className="btn main" onClick={() => go('new/doc')}>תיעוד חדש</button>
      <button className="btn main" onClick={() => go('new/report?type=daily')}>דוח יומי</button>
    </div>
    {needsDaily && <div className={'note' + (dailyDue ? ' bad' : '')}>
      <span><b>הדוח היומי עוד לא מולא.</b> {dailyDue ? `היה צריך להגיש עד ${alerts.daily_report_time}.` : `להגשה עד ${alerts.daily_report_time}.`}</span>
      <button className="btn" onClick={() => go('new/report?type=daily')}>מלא עכשיו</button>
    </div>}
    {returned.length > 0 && <Section title="דוחות שהוחזרו אליך לתיקון"><RecList items={returned} empty="" /></Section>}
    {lateMine.length > 0 && <Section title={`באיחור (${lateMine.length})`}><RecList items={lateMine} empty="" max={5} /></Section>}
    <Section title="המשימות שלי להיום"><RecList items={soon} empty="אין משימות פתוחות להיום." max={8} /></Section>
    {next.length > 0 && <Section title="בימים הקרובים"><RecList items={next} empty="" max={5} /></Section>}
    {toApprove.length > 0 && <Section title={`דוחות שממתינים לאישור (${toApprove.length})`}><RecList items={toApprove} empty="" showKind max={5} /></Section>}
    {access.length > 0 && <Section title="מילואימניקים שממתינים לאישור צפייה"><RecList items={access} empty="" max={5} /></Section>}
    {lateOthers.length > 0 && <Section title={`משימות של אחרים באיחור (${lateOthers.length})`}><RecList items={lateOthers} empty="" max={5} /></Section>}
    {low.length > 0 && <Section title="מלאי מתחת למינימום"><RecList items={low} empty="" max={5} /></Section>}
    {pastMeetings.length > 0 && <Section title="פגישות שעברו: האם התקיימו?"><RecList items={pastMeetings} empty="" max={5} /></Section>}
    <Section title={`פגישות עד ${fmtDate(addDays(now, alerts.meetings_ahead_days))}`}><RecList items={meetings} empty="אין פגישות קרובות." max={5} /></Section>
  </>
}
