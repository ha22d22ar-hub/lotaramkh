import { useEffect, useState } from 'react'
import { addDays, fmtDate, today, weekStart } from '../lib/dates'
import { awaitingAccess, canCreate, has, isLate, isLow, isOpen } from '../lib/model'
import { useStore } from '../lib/store'
import { emptyFilter, isStale, select, totals } from '../lib/textile'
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
  const team = m.teams.find((t) => t.id === m.me.team_id)?.name ?? '', textileTeam = team.includes('טקסטיל')
  const stale = all.filter((r) => isStale(r, m.settings.textile.value.stale_days) && (r.assignees.includes(me) || r.created_by === me))
  const textileApprove = has(m, 'approve') && has(m, 'textile') ? all.filter((r) => r.kind === 'textile' && r.status === 'waiting_approval') : []
  const week = totals(select(all, emptyFilter(), () => ''))
  const toApprove = has(m, 'approve') ? all.filter((r) => r.kind === 'report' && r.status === 'submitted') : []
  const access = has(m, 'task') ? all.filter((r) => isOpen(r) && awaitingAccess(m, r).length) : []

  const needsDaily = alerts.daily_report_roles.includes(m.me.role) && alerts.daily_report_days.includes(new Date().getDay())
    && !all.some((r) => r.kind === 'report' && r.data.report_type === 'daily' && r.created_by === me && r.on_date === now)
  const dailyDue = new Date().toTimeString().slice(0, 5) >= alerts.daily_report_time

  const open = all.filter(isOpen), late = open.filter(isLate).length
  const doneWeek = all.filter((r) => r.kind === 'task' && r.status === 'done' && r.done_date! >= weekStart(now)).length
  const pct = doneWeek + open.length ? Math.round((doneWeek / (doneWeek + open.length)) * 100) : 0

  return <>
    <div className="hero">
      <div className="hero-top">
        <div><h2>שלום {m.me.full_name.split(' ')[0]}</h2><p>{new Date().toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' })}</p></div>
        <div className="ring" role="img" aria-label={`הושלמו ${pct} אחוז מהמשימות השבוע`}>
          <svg viewBox="0 0 104 104"><circle cx="52" cy="52" r="46" /><circle className="val" cx="52" cy="52" r="46" pathLength={100} strokeDasharray="100 100" strokeDashoffset={100 - pct} opacity={pct ? 1 : 0} /></svg>{pct}%</div>
      </div>
      <div className="tiles">
        <button className="tile" onClick={() => go('list/task?s=done')}><b><Count n={doneWeek} /></b>הושלמו השבוע</button>
        <button className="tile" onClick={() => go('list/task')}><b><Count n={open.length} /></b>פתוחות</button>
        <button className={'tile' + (late ? ' hot' : '')} onClick={() => go('list/task?s=late')}><b><Count n={late} /></b>באיחור</button>
      </div>
    </div>
    <div className="quick">
      {canCreate(m, 'task') && <button className="btn main" onClick={() => go('new/task')}>משימה חדשה</button>}
      <button className="btn main" onClick={() => go(textileTeam ? 'new/textile' : 'new/doc')}>תיעוד חדש</button>
      <button className="btn main" onClick={() => go('new/report?type=daily')}>דוח יומי</button>
    </div>
    {(has(m, 'textile') || textileTeam) && <Section title="טקסטיל השבוע"><button className="week" onClick={() => go('list/textile')}>
      <span><b>{week.made}</b>פריטים יוצרו</span><span><b>{week.fixed}</b>תיקונים</span><span><b>{week.jobs}</b>משימות</span></button></Section>}
    {textileApprove.length > 0 && <Section title={`תיעודי טקסטיל שממתינים לאישור (${textileApprove.length})`}><RecList items={textileApprove} empty="" max={5} /></Section>}
    {stale.length > 0 && <Section title="עבודות שעדיין בביצוע: הושלמו?"><RecList items={stale} empty="" max={5} /></Section>}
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

/** מספר שרץ עד הערך */
function Count({ n }: { n: number }) {
  const [v, set] = useState(0)
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return set(n)
    const t0 = performance.now()
    let id = requestAnimationFrame(function f(t) { const k = Math.min(1, Math.max(0, t - t0) / 700); set(Math.round(n * (1 - (1 - k) ** 3))); if (k < 1) id = requestAnimationFrame(f) })
    return () => cancelAnimationFrame(id)
  }, [n])
  return <>{v}</>
}
