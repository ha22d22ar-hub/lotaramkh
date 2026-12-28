import { useEffect, useState } from 'react'
import { ApiError, call, message } from '../lib/api'
import { addDays, fmtDate, today } from '../lib/dates'
import { CLEAR } from '../lib/model'
import { Chips, Err, F, Section, toast, useMeta } from '../ui'
import { PlansScreen } from './Plans'
import { ClearancePeople } from './Settings'

interface Row { id: string; name: string; team: string | null; state: keyof typeof CLEAR | null; level: string; until: string | null; note: string; version: number }

/** מנהל: גם גיליון התוקף והרישיונות, שעבר לכאן מתוכניות 2027 */
export function ClearancesScreen() {
  const m = useMeta(), [tab, setTab] = useState('plan')
  if (m.me.role !== 'manager') return <Clearances />
  return <><Chips label="מה להציג" options={[['plan', 'תוקף סיווג ורישיון נהיגה'], ['state', 'סטטוס סיווג']]} value={tab} onChange={setTab} />{tab === 'plan' ? <PlansScreen only="people" /> : <Clearances />}</>
}
/** נטען מהשרת בכל פתיחה ולא נשמר במכשיר */
function Clearances() {
  const m = useMeta(), [rows, setRows] = useState<Row[]>(), [err, setErr] = useState(''), [f, setF] = useState('')
  const load = () => call<Row[]>('list_clearances', {}).then((x) => { setRows(x); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [])
  if (!rows) return err ? <Err>{err}</Err> : <p className="empty">טוען…</p>
  const soon = (r: Row) => r.state === 'ok' && !!r.until && r.until <= addDays(today(), 60), list = rows.filter((r) => !f || (f === 'soon' ? soon(r) : (r.state ?? 'empty') === f))
  return <><p className="sub">רק מנהלים ומי שנבחר כאן רואים את המסך הזה. כל שינוי נרשם ביומן.</p><Err>{err}</Err>
    <Chips label="סינון" options={[['', `כולם (${rows.length})`], ['empty', 'לא מולא'], ...Object.entries(CLEAR).map(([k, [t]]): [string, string] => [k, t]), ['soon', 'פג בקרוב']]} value={f} onChange={setF} />
    {[...new Set(list.map((r) => r.team))].map((t) => <Section key={t ?? ''} title={t ?? 'בלי צוות'}><div className="sec">{list.filter((r) => r.team === t).map((r) => <One key={r.id + r.version} r={r} soon={soon(r)} reload={load} />)}</div></Section>)}
    {!list.length && <p className="empty">אין חיילים שמתאימים לסינון.</p>}
    {m.me.role === 'manager' && m.settings.clearance_people && <ClearancePeople key={m.settings.clearance_people.version} />}</>
}
function One({ r, soon, reload }: { r: Row; soon: boolean; reload: () => Promise<void> }) {
  const [v, set] = useState({ state: r.state ?? '', level: r.level, until: r.until ?? '', note: r.note }), [err, setErr] = useState(''), [busy, setBusy] = useState(false), old = !!r.until && r.until < today()
  const save = async () => { setBusy(true); setErr(''); try { await call('save_clearance', { p_id: r.id, p_base: r.version, p_row: v }); toast('הסיווג נשמר'); await reload() } catch (e) { setErr(message(e)); if (e instanceof ApiError && e.code === 'CONFLICT') { toast(message(e)); await reload() } } finally { setBusy(false) } }
  return <details className="card pad"><summary><span>{r.name} <span className={'tag ' + (r.state ? CLEAR[r.state][1] : '')}>{r.state ? CLEAR[r.state][0] : 'לא מולא'}</span>{soon && <span className={'tag ' + (old ? 'bad' : 'warn')}>{old ? 'פג תוקף' : 'פג בקרוב'}</span>}<span className="sub"> {[r.level, r.until && `בתוקף עד ${fmtDate(r.until)}`].filter(Boolean).join(' · ')}</span></span></summary>
    <div className="sec" style={{ gap: 14 }}><Chips label="סטטוס" options={Object.entries(CLEAR).map(([k, [t]]) => [k, t])} value={v.state} onChange={(state) => set({ ...v, state })} />
      <div className="two"><F label="רמת סיווג"><input value={v.level} maxLength={60} onChange={(e) => set({ ...v, level: e.target.value })} /></F><F label="בתוקף עד"><input type="date" min="2020-01-01" max="2099-12-31" value={v.until} onChange={(e) => set({ ...v, until: e.target.value })} /></F></div>
      <F label="הערה"><input value={v.note} maxLength={500} onChange={(e) => set({ ...v, note: e.target.value })} /></F>
      <Err>{err}</Err><button className="btn main" disabled={busy || !v.state} onClick={() => void save()}>שמור</button></div></details>
}
