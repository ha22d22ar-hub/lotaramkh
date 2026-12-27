import { useEffect, useState } from 'react'
import { ApiError, call, message } from '../lib/api'
import { fmtDate, today } from '../lib/dates'
import { PLAN } from '../lib/model'
import { Chips, Err, F, toast } from '../ui'

interface Row { id: string; topic: string; pos: number; title: string; kind: string; cluster: string; priority: string; goal: string; lead: string; step: string; due: string | null; days_plan: number | null; days_done: number | null; status: keyof typeof PLAN; note: string; version: number }
const late = (r: Row) => !!r.due && r.due < today() && r.status !== 'done'

/** נטען מהשרת בכל פתיחה ולא נשמר במכשיר */
export function PlansScreen() {
  const [rows, setRows] = useState<Row[]>(), [err, setErr] = useState(''), [f, setF] = useState(''), [q, setQ] = useState('')
  const load = () => call<Row[]>('list_plans', { p_year: 2027 }).then((x) => { setRows(x); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [])
  if (!rows) return err ? <Err>{err}</Err> : <p className="empty">טוען…</p>
  if (!rows.length) return <p className="empty">עוד לא הוכנסו תוכניות.</p>
  const list = rows.filter((r) => (!f || (f === 'late' ? late(r) : r.status === f)) && [r.title, r.lead, r.goal, r.step, r.note, r.topic].join(' ').includes(q.trim())), narrow = !!f || !!q.trim()
  return <><p className="sub">לחץ על נושא כדי לראות את תתי-הנושאים, ועל תת-נושא כדי לעדכן אותו. המסך פתוח רק למי שהורשה.</p><Err>{err}</Err>
    <input type="search" aria-label="חיפוש בתוכניות" placeholder="חיפוש נושא, מוביל או הערה" value={q} onChange={(e) => setQ(e.target.value)} />
    <Chips label="סינון" options={[['', `הכול (${rows.length})`], ...Object.entries(PLAN).map(([k, [t]]): [string, string] => [k, t]), ['late', 'עבר היעד']]} value={f} onChange={setF} />
    {[...new Set(list.map((r) => r.topic))].map((t) => { const l = list.filter((r) => r.topic === t); return <details key={t + narrow} className="card pad" open={narrow}><summary><span>{t} <span className="tag">{l.length}</span></span></summary>
      <div className="sec">{l.map((r) => <One key={r.id + r.version} r={r} reload={load} />)}</div></details> })}
    {!list.length && <p className="empty">אין נושאים שמתאימים לסינון.</p>}</>
}
function One({ r, reload }: { r: Row; reload: () => Promise<void> }) {
  const [v, set] = useState({ status: r.status as string, lead: r.lead, step: r.step, due: r.due ?? '', days_done: String(r.days_done ?? ''), note: r.note }), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const save = async () => { setBusy(true); setErr(''); try { await call('save_plan', { p_id: r.id, p_base: r.version, p_row: v }); toast('הנושא נשמר'); await reload() } catch (e) { setErr(message(e)); if (e instanceof ApiError && e.code === 'CONFLICT') { toast(message(e)); await reload() } } finally { setBusy(false) } }
  const facts = [['סוג', r.kind], ['אשכול', r.cluster], ['עדיפות', r.priority], ['יעד', r.goal], ['ימים בתכנון', r.days_plan]].filter(([, x]) => x)
  return <details className="plan"><summary><span>{r.title} {r.status !== 'none' && <span className={'tag ' + PLAN[r.status][1]}>{PLAN[r.status][0]}</span>}{late(r) && <span className="tag bad">עבר היעד</span>}<span className="sub"> {[r.lead, r.due && fmtDate(r.due)].filter(Boolean).join(' · ')}</span></span></summary>
    <div className="sec" style={{ gap: 14 }}>{facts.length > 0 && <p className="sub">{facts.map(([k, x]) => `${k}: ${x}`).join(' · ')}</p>}
      <Chips label="סטטוס" options={Object.entries(PLAN).map(([k, [t]]) => [k, t])} value={v.status} onChange={(status) => set({ ...v, status })} />
      <div className="two"><F label="מוביל"><input value={v.lead} maxLength={100} onChange={(e) => set({ ...v, lead: e.target.value })} /></F><F label="תאריך יעד"><input type="date" min="2020-01-01" max="2099-12-31" value={v.due} onChange={(e) => set({ ...v, due: e.target.value })} /></F></div>
      <div className="two"><F label="אבן הדרך הבאה"><input value={v.step} maxLength={300} onChange={(e) => set({ ...v, step: e.target.value })} /></F><F label="ימים בפועל"><input inputMode="numeric" value={v.days_done} maxLength={4} onChange={(e) => set({ ...v, days_done: e.target.value.replace(/\D/g, '') })} /></F></div>
      <F label="מה צריך, חסם או הערה"><textarea value={v.note} maxLength={1000} onChange={(e) => set({ ...v, note: e.target.value })} /></F>
      <Err>{err}</Err><button className="btn main" disabled={busy} onClick={() => void save()}>שמור</button></div></details>
}
