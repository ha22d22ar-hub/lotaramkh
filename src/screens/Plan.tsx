import { addDays, today, weekStart } from '../lib/dates'
import { crew, PRIORITIES } from '../lib/model'
import { useStore } from '../lib/store'
import { dayName, exportPlan, plan, short, statusText } from '../lib/tasks'
import type { Rec } from '../lib/types'
import { range } from '../lib/week.ts'
import { go } from '../nav'
import { Pick, toast, useMeta, useName } from '../ui'
import { PrintPage } from './Inventory'

/** תוכנית עבודה שבועית, תמיד מתוך המשימות עצמן */
export function PlanPrint({ query }: { query: URLSearchParams }) {
  const m = useMeta(), name = useName(), { records } = useStore(), from = weekStart(query.get('from') || today()), team = query.get('team') ?? '', who = query.get('who') ?? ''
  const p = plan([...records.values()], from, team, who), teamName = (id: string | null) => m.teams.find((t) => t.id === id)?.name ?? '', to = (x: Record<string, string>) => go(`print/plan?${new URLSearchParams({ from, team, who, ...x })}`, true)
  const rows = [...p.before, ...p.days.flatMap((d) => d.items), ...p.running]
  const line = (r: Rec) => <tr key={r.id}><td>{r.data.due_time ?? ''}</td><td><b>{r.title}</b><br />{r.body}</td><td>{r.data.whole_team ? [teamName(r.team_id), ...(r.data.guests ?? []).map((g) => g.name)].join(', ') : crew(r, name)}</td><td>{PRIORITIES[r.data.priority ?? 'normal']}</td><td>{statusText(r)}</td></tr>
  const block = (title: string, items: Rec[]) => <section key={title} className="day"><h2>{title}</h2>{items.length ? <table className="list plan"><thead><tr><th>שעה</th><th>משימה</th><th>מבצעים</th><th>דחיפות</th><th>סטטוס</th></tr></thead><tbody>{items.map(line)}</tbody></table> : <p className="sub">אין משימות.</p>}</section>
  return <PrintPage title={['תוכנית עבודה שבועית', teamName(team), who && name(who)].filter(Boolean).join(', ')} sub={range({ from, to: p.to })}>
    <div className="noprint sec" style={{ gap: 12 }}><div className="pager"><button className="btn" onClick={() => to({ from: addDays(from, -7) })}>שבוע קודם</button><b>{range({ from, to: p.to })}</b><button className="btn" onClick={() => to({ from: addDays(from, 7) })}>שבוע הבא</button></div>
      <div className="two">{m.teams.length > 1 && <Pick label="צוות" value={team} onChange={(x) => to({ team: x })} empty="כל הצוותים" options={m.teams.map((t) => [t.id, t.name])} />}<Pick label="מבצע" value={who} onChange={(x) => to({ who: x })} empty="כולם" options={m.people.filter((x) => x.active).map((x) => [x.id, x.full_name])} /></div>
      <button className="btn" onClick={() => exportPlan(rows, name, teamName, `תוכנית עבודה ${from}.xlsx`).catch(() => toast('הייצוא נכשל. נסה שוב.'))}>ייצוא ל-Excel</button></div>
    {p.before.length > 0 && block('נשאר משבועות קודמים', p.before)}
    {p.days.filter((d, i) => i < 5 || d.items.length).map((d) => block(`${dayName(d.day)} ${short(d.day)}`, d.items))}
    {p.running.length > 0 && block('עבודות נמשכות וללא מועד', p.running)}
  </PrintPage>
}
