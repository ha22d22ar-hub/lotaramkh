import { useEffect, useState } from 'react'
import { addDays, fmtDate, today, weekStart } from '../lib/dates'
import { awaitingAccess, canApprove, canCreate, has, isCheckDue, isLate, isOpen, toApprove as doneCheck, leads, teamNames, canMessage, GREETS } from '../lib/model'
import { byDue, dueText } from '../lib/tasks'
import { canControl } from './Control'
import { call } from '../lib/api'
import { save, sync, useStore } from '../lib/store'
import { emptyFilter, isStale, select, totals } from '../lib/textile'
import { isShort, isTask } from '../lib/metrics.ts'
import { Clock, GreetPick } from '../Greet'
import { PushCard } from '../Push'
import { MoveRow } from './Inventory'
import { canWeek } from './Week'
import { runs } from '../lib/routines.ts'
import { myRuns } from './Routines'
import { go } from '../nav'
import { RecList, Section, toast, useMeta } from '../ui'

export function Home() {
  const { records } = useStore(), m = useMeta(), all = [...records.values()], now = today(), me = m.me.id
  const alerts = m.settings.alerts.value
  const mine = all.filter((r) => isOpen(r) && r.assignees.includes(me)).sort(byDue)
  const fresh = mine.filter((r) => !r.data.acks?.[me]), checkDone = canControl(m) ? all.filter((r) => doneCheck(r) && canApprove(m, r)) : []
  const lateMine = mine.filter(isLate)
  const soon = mine.filter((r) => !isLate(r) && (!r.due_date || r.due_date <= now || r.status === 'in_progress'))
  const next = mine.filter((r) => !isLate(r) && !soon.includes(r) && r.due_date! <= addDays(now, alerts.due_soon_days))
  const lateOthers = all.filter((r) => isLate(r) && !r.assignees.includes(me)).sort(byDue)
  const low = has(m, 'inventory') || m.me.role === 'team_lead' ? all.filter(isShort) : all.filter((r) => isShort(r) && r.assignees.includes(me))
  const asks = all.filter((r) => r.kind === 'move' && r.status === 'requested' && (has(m, 'move') || leads(m, r.team_id)))
  const checks = all.filter((r) => isCheckDue(r, addDays(now, m.settings.inventory.value.check_days)) && (has(m, 'inventory') || r.assignees.includes(me)))
  const meetings = all.filter((r) => r.kind === 'meeting' && r.status === 'planned' && r.on_date! >= now && r.on_date! <= addDays(now, alerts.meetings_ahead_days))
    .sort((a, b) => (a.on_date! + (a.data.time ?? '')).localeCompare(b.on_date! + (b.data.time ?? '')))
  const pastMeetings = all.filter((r) => r.kind === 'meeting' && r.status === 'planned' && r.on_date! < now && (r.created_by === me || has(m, 'meeting')))
  const returned = all.filter((r) => r.kind === 'report' && r.status === 'returned' && r.created_by === me)
  const team = teamNames(m, m.me), textileTeam = team.includes('טקסטיל')
  const stale = all.filter((r) => isStale(r, m.settings.textile.value.stale_days) && (r.assignees.includes(me) || r.created_by === me))
  const textileApprove = has(m, 'approve') && has(m, 'textile') ? all.filter((r) => r.kind === 'textile' && r.status === 'waiting_approval') : []
  const week = totals(select(all, emptyFilter(), () => ''))
  const toApprove = has(m, 'approve') ? all.filter((r) => r.kind === 'report' && r.status === 'submitted' && !r.data.dept) : []
  const access = has(m, 'task') ? all.filter((r) => isOpen(r) && awaitingAccess(m, r).length) : []

  const needsDaily = alerts.daily_report_people.includes(me) && alerts.daily_report_days.includes(new Date().getDay())
    && !all.some((r) => r.kind === 'report' && r.data.report_type === 'daily' && r.created_by === me && r.on_date === now)
  const clock = new Date().toTimeString().slice(0, 5), dailyDue = clock >= alerts.daily_report_deadline
  const notSent = m.me.role === 'manager' && clock >= alerts.daily_report_deadline && alerts.daily_report_days.includes(new Date().getDay())
    ? alerts.daily_report_people.filter((p) => p !== me && !all.some((r) => r.kind === 'report' && r.data.report_type === 'daily' && r.created_by === p && r.on_date === now)) : []
  const summary = canWeek(m) ? all.find((r) => r.data.dept && !r.data.sent_at && r.on_date! >= weekStart(now)) : undefined

  const duty = myRuns(all, m), todays = has(m, 'task') ? runs(all, now, now, () => '', now, clock) : [], count = (s: string) => todays.filter((x) => x.state === s).length
  const open = all.filter(isOpen), late = open.filter(isLate).length
  const doneWeek = all.filter((r) => isTask(r) && r.status === 'done' && r.done_date! >= weekStart(now)).length
  const pct = doneWeek + open.length ? Math.round((doneWeek / (doneWeek + open.length)) * 100) : 0

  // הקישורים במייל צריכים את כתובת האפליקציה. נרשמת לבד בכניסה הראשונה של מנהל, וניתנת לשינוי בהגדרות.
  const weekly = m.settings.weekly
  useEffect(() => {
    if (m.me.role === 'manager' && !weekly.value.site && location.protocol === 'https:' && navigator.onLine)
      call('save_setting', { p_key: 'weekly', p_base: weekly.version, p_value: { ...weekly.value, site: location.origin + location.pathname } }).then(() => sync(), () => {})
  }, [weekly.version])

  return <>
    <div className="hero">
      <div className="hero-top">
        <div><h2>שלום {m.me.full_name.split(' ')[0]}</h2><p className="say">{GREETS[m.me.greet ?? 'name'].say}</p><Clock /></div>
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
    {!m.me.greet && <GreetPick />}
    {!!m.requests?.wait && <div className="ask"><b>בקשות</b><span>{m.requests.wait === 1 ? 'בקשה אחת מחכה' : `${m.requests.wait} בקשות מחכות`} לתשובה שלך.</span><button className="btn main" onClick={() => go('requests')}>ענה</button></div>}
    {!!m.signouts?.confirm && <div className="ask"><b>החזרת ציוד</b><span>{m.signouts.confirm === 1 ? 'פריט אחד ממתין' : `${m.signouts.confirm} פריטים ממתינים`} לאישור שלך.</span><button className="btn main" onClick={() => go('signouts')}>בדוק ואשר</button></div>}
    {m.me.role !== 'reservist' && <div className="btns"><button className="btn" onClick={() => go('requests?new=cart')}>יציאה לעגלה</button>{m.requests?.drive ? <button className="btn" onClick={() => go('requests?new=card')}>כרטיס נסיעה</button> : <button className="btn" onClick={() => go('requests')}>הבקשות שלי</button>}</div>}
    {m.me.role !== 'reservist' && <button className="btn" onClick={() => go('signouts')}>חתימה על ציוד{m.signouts?.mine ? ` (${m.signouts.mine} ${m.signouts.mine === 1 ? 'חתום' : 'חתומים'} עליך)` : ''}</button>}
    {m.musters?.map((x) => x.mark && !x.sent ? <div key={x.id} className="ask"><b>{x.title}</b><span>היום{x.at && ` בשעה ${x.at}`}. צריך לסמן מי לא הגיע.</span><button className="btn main" onClick={() => go('musters')}>סמן מי לא הגיע</button></div>
      : <div key={x.id} className="note"><span><b>היום יש {x.title}</b>{x.at && ` בשעה ${x.at}`}.{x.mark && ' הדיווח נשלח.'}</span></div>)}
    {duty.map((x) => <div key={x.id} className="ask"><b>{x.state === 'late' ? 'עוד לא אישרת ביצוע' : 'הפעולה שלך להיום'}</b><span>{x.r.title}, {x.state === 'late' ? `היה צריך לבצע עד ${x.r.data.due_time}` : `${x.r.data.start} עד ${x.r.data.due_time}`}</span><button className="btn main" onClick={() => go('r/' + x.id)}>לביצוע ואישור</button></div>)}
    {has(m, 'task') && todays.length > 0 && <Section title="פעולות יומיות"><button className="week" onClick={() => go('routines')}><span><b>{count('done')}</b>בוצעו</span><span><b>{count('open')}</b>ממתינות</span><span><b>{count('late')}</b>עבר הזמן</span></button></Section>}
    {fresh.map((r) => <div key={r.id} className="ask"><b>{r.data.priority === 'urgent' ? 'משימה דחופה' : 'משימה חדשה'}</b><span>{r.title}{r.due_date && `, עד ${dueText(r)}`}</span>
      <div className="btns"><button className="btn main" onClick={() => save(r.id, { ack: true }, r).then(() => toast('הקבלה אושרה'), () => toast('לא הצלחנו לשמור במכשיר. נסה שוב.'))}>אישור קבלה</button><button className="btn" onClick={() => go('r/' + r.id)}>פתח</button></div></div>)}
    <PushCard quiet />
    {canControl(m) && <div className="quick"><button className="btn" onClick={() => go('control')}>שליטה</button><button className="btn" onClick={() => go('gantt')}>גאנט</button><button className="btn" onClick={() => go('people')}>אנשים</button></div>}
    {canMessage(m) && <button className="btn" onClick={() => go('messages/new')}>הודעה לחיילים</button>}
    {checkDone.length > 0 && <Section title={`ביצועים שממתינים לאישורך (${checkDone.length})`}><RecList items={checkDone} empty="" max={5} /></Section>}
    {m.me.role === 'manager' && !alerts.daily_report_people.length && <div className="note"><span>עוד לא נבחר מי אחראי על הדוח היומי.</span><button className="btn" onClick={() => go('settings')}>בחר אחראי</button></div>}
    {notSent.length > 0 && <div className="note bad"><span><b>הדוח היומי לא הוגש:</b> {notSent.map((p) => m.people.find((x) => x.id === p)?.full_name).join(', ')}</span></div>}
    {summary && <div className="note"><span><b>הסיכום השבועי מוכן.</b> אפשר לערוך ולשלוח.</span><button className="btn" onClick={() => go('r/' + summary.id)}>פתח</button></div>}
    {(has(m, 'textile') || textileTeam) && <Section title="טקסטיל השבוע"><button className="week" onClick={() => go('list/textile')}>
      <span><b>{week.made}</b>פריטים יוצרו</span><span><b>{week.fixed}</b>תיקונים</span><span><b>{week.jobs}</b>משימות</span></button></Section>}
    {textileApprove.length > 0 && <Section title={`תיעודי טקסטיל שממתינים לאישור (${textileApprove.length})`}><RecList items={textileApprove} empty="" max={5} /></Section>}
    {stale.length > 0 && <Section title="עבודות שעדיין בביצוע: הושלמו?"><RecList items={stale} empty="" max={5} /></Section>}
    {needsDaily && <div className={'note' + (dailyDue ? ' bad' : '')}>
      <span><b>הדוח היומי עוד לא מולא.</b> {dailyDue ? `היה צריך להגיש עד ${alerts.daily_report_deadline}.` : `להגשה עד ${alerts.daily_report_deadline}.`}</span>
      <button className="btn" onClick={() => go('new/report?type=daily')}>מלא עכשיו</button>
    </div>}
    {returned.length > 0 && <Section title="דוחות שהוחזרו אליך לתיקון"><RecList items={returned} empty="" /></Section>}
    {lateMine.length > 0 && <Section title={`באיחור (${lateMine.length})`}><RecList items={lateMine} empty="" max={5} /></Section>}
    <Section title="המשימות שלי להיום"><RecList items={soon} empty="אין משימות פתוחות להיום." max={8} /></Section>
    {next.length > 0 && <Section title="בימים הקרובים"><RecList items={next} empty="" max={5} /></Section>}
    {toApprove.length > 0 && <Section title={`דוחות שממתינים לאישור (${toApprove.length})`}><RecList items={toApprove} empty="" showKind max={5} /></Section>}
    {access.length > 0 && <Section title="מילואימניקים שממתינים לאישור צפייה"><RecList items={access} empty="" max={5} /></Section>}
    {lateOthers.length > 0 && <Section title={`משימות של אחרים באיחור (${lateOthers.length})`}><RecList items={lateOthers} empty="" max={5} /></Section>}
    {asks.length > 0 && <Section title={`בקשות מלאי לאישור (${asks.length})`}><div className="card">{asks.slice(0, 5).map((r) => <MoveRow key={r.id} r={r} link />)}</div></Section>}
    {low.length > 0 && <Section title={`חוסרים במלאי (${low.length})`}><RecList items={low} empty="" max={3} /><button className="btn" onClick={() => go('shortages')}>רשימת חוסרים והזמנה</button></Section>}
    {checks.length > 0 && <Section title={`בדיקות ציוד קרובות (${checks.length})`}><RecList items={checks} empty="" max={3} /></Section>}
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
