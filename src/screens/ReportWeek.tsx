import { useState } from 'react'
import { addDays, fmtDate, today, weekStart } from '../lib/dates'
import { missing, REPORTS } from '../lib/model'
import { useStore } from '../lib/store'
import { countBy } from '../lib/history'
import { RecList, Section, useName } from '../ui'

export function ReportWeekScreen({ query }: { query: URLSearchParams }) {
  const d = query.get('d') ?? '', [from, setFrom] = useState(weekStart(/^\d{4}-\d\d-\d\d$/.test(d) ? d : today())), name = useName(), { records } = useStore(), to = addDays(from, 6)
  const all = [...records.values()].filter((r) => r.kind === 'report' && r.data.report_type! in REPORTS && !!r.on_date && r.on_date >= from && r.on_date <= to).sort((a, b) => b.on_date!.localeCompare(a.on_date!))
  const none = Object.entries(REPORTS).filter(([k]) => !all.some((r) => r.data.report_type === k)), short = all.filter((r) => r.data.counts?.some((c) => missing(c) > 0)), wait = all.filter((r) => r.status === 'submitted')
  return <>
    <div className="btns"><button className="btn" onClick={() => setFrom(addDays(from, -7))}>שבוע קודם</button><button className="btn" disabled={addDays(from, 7) > today()} onClick={() => setFrom(addDays(from, 7))}>שבוע הבא</button></div>
    <div className="card pad" aria-live="polite"><p className="sub">{fmtDate(from)} עד {fmtDate(to)}</p><div><span className="big-num">{all.length}</span> <b>דוחות הוגשו</b></div>
      {all.length > 0 && <p>לפי אדם: {countBy(all, (r) => [name(r.created_by)]).map(([n, x]) => `${n} (${x})`).join(', ')}</p>}
      {wait.length > 0 && <p>ממתינים לאישור: {wait.length}</p>}{short.length > 0 && <p><b>דוחות עם חוסרים: {short.length}</b></p>}
      {none.length > 0 && <p><b>לא הוגשו:</b> {none.map(([, t]) => t).join(', ')}</p>}</div>
    {Object.entries(REPORTS).map(([k, t]) => { const l = all.filter((r) => r.data.report_type === k); return l.length > 0 && <Section key={k} title={`${t} (${l.length})`}><RecList items={l} empty="" /></Section> })}
  </>
}
