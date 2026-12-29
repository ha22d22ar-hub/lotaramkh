import { useState } from 'react'
import { addDays, iso, parse, today, weekStart } from '../lib/dates'
import { metrics, trend, type Span } from '../lib/metrics.ts'
import { useStore } from '../lib/store'
import { range } from '../lib/week.ts'
import { Chips, RecList, Section, useMeta } from '../ui'
import { go } from '../nav'
import { MoveRow } from './Inventory'
import { Runs } from './Plans'

const month = (d: string, n: number): Span => { const x = parse(d), a = new Date(x.getFullYear(), x.getMonth() + n, 1); return { from: iso(a), to: iso(new Date(a.getFullYear(), a.getMonth() + 1, 0)) } }
const week = (d: string, n: number): Span => { const from = addDays(weekStart(d), n * 7); return { from, to: addDays(from, 6) } }

export function MetricsScreen({ query }: { query: URLSearchParams }) {
  const { records } = useStore(), m = useMeta(), now = today()
  const [s, setS] = useState({ by: query.get('by') === 'month' ? 'month' : 'week', n: Math.min(0, Number(query.get('n')) || 0), open: query.get('m') ?? '' })
  const upd = (p: Partial<typeof s>) => { const x = { ...s, ...p }; setS(x); history.replaceState(null, '', `#/metrics?by=${x.by}&n=${x.n}&m=${x.open}`) }
  const span = s.by === 'month' ? month : week, cur = span(now, s.n), list = metrics([...records.values()], cur, span(now, s.n - 1), now), sel = list.find((x) => x.key === s.open)
  const label = s.by === 'month' ? parse(cur.from).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' }) : range(cur)
  return <>
    {m.me.role === 'manager' && <><Runs into="מדד" /><button className="btn" onClick={() => go('plans?t=metrics')}>מדדים חודשיים 2027</button></>}
    <Chips label="תקופה" options={[['week', 'שבועי'], ['month', 'חודשי']]} value={s.by} onChange={(by) => upd({ by, n: 0 })} />
    <div className="pager"><button className="btn" onClick={() => upd({ n: s.n - 1 })}>קודם</button><b>{label}</b><button className="btn" disabled={s.n >= 0} onClick={() => upd({ n: s.n + 1 })}>הבא</button></div>
    {m.me.role !== 'manager' && <p className="sub">המספרים כוללים רק מה שפתוח לך לצפייה.</p>}
    <div className="kpis">{list.map((x) => { const t = trend(x); return <button key={x.key} className="kpi" data-metric={x.key} aria-pressed={x.key === s.open} onClick={() => upd({ open: x.key === s.open ? '' : x.key })}>
      <span>{x.label}</span><b>{x.value === null ? 'אין נתון' : x.value.toLocaleString('he-IL') + (x.unit ?? '')}</b><small className={t.tone}>{t.arrow} {t.text}</small>{x.note && <small>{x.note}</small>}</button> })}</div>
    <p className="sub">{s.n === 0 ? `ההשוואה היא מול ${s.by === 'week' ? 'השבוע' : 'החודש'} הקודם המלא.` : 'ההשוואה היא מול התקופה הקודמת.'}</p>
    {sel && <Section key={sel.key} title={`${sel.label}: מה עומד מאחורי המספר`}>{sel.key === 'moves' ? <div className="card">{sel.items.map((r) => <MoveRow key={r.id} r={r} link />)}{!sel.items.length && <p className="empty">אין תנועות בתקופה.</p>}</div> : <RecList items={sel.items} empty="אין פריטים בתקופה הזו." />}</Section>}
  </>
}
