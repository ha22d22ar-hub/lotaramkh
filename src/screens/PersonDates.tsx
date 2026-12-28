import { useEffect, useState } from 'react'
import { call, message } from '../lib/api'
import { daysBetween, iso, parse, today } from '../lib/dates'
import { DraftNote, Err, F, Section, toast, useDraft, useMeta } from '../ui'

/** תאריכי שחרור ולידה. רק מנהלים מקבלים אותם מהשרת, והם לא נשמרים במכשיר. */
export interface Dates { id: string; day: string | null; birthday: string | null }
const show = (d: string, year = true) => parse(d).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', ...(year && { year: 'numeric' }) })
const left = (d: string) => { const n = daysBetween(today(), d); return n > 1 ? `עוד ${n} ימים` : n === 1 ? 'מחר' : n === 0 ? 'היום' : 'כבר עבר' }
/** יום ההולדת הקרוב. מי שנולד ב-29 בפברואר חוגג ב-28 בשנה רגילה, כמו בתזכורת מהשרת. */
export const nextBirthday = (b: string) => {
  const [, m, d] = b.split('-').map(Number), y = parse(today()).getFullYear(), at = (n: number) => iso(new Date(n, m - 1, Math.min(d, new Date(n, m, 0).getDate())))
  return at(y) >= today() ? at(y) : at(y + 1)
}

export function useDates() {
  const boss = useMeta().me.role === 'manager', [rows, setRows] = useState<Map<string, Dates>>(), [err, setErr] = useState('')
  const load = () => call<Dates[]>('list_releases', {}).then((x) => { setRows(new Map(x.map((r) => [r.id, r]))); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { if (boss) void load() }, [boss])
  return { boss, rows, err, load }
}
export function DatesLine({ d }: { d?: Dates }) {
  if (!d) return null
  return <><span className="sub">{d.day ? `שחרור: ${show(d.day)} (${left(d.day)})` : 'שחרור: חסר'}</span><span className="sub">{d.birthday ? `יום הולדת: ${show(d.birthday, false)} (${left(nextBirthday(d.birthday))})` : 'יום הולדת: חסר'}</span></>
}

/** התאריכים בכרטיס האישי, עם עריכה */
export function DatesCard({ id }: { id: string }) {
  const { boss, rows, err, load } = useDates(), d = rows?.get(id)
  if (!boss || (rows && !d)) return null
  return <Section title="שחרור ויום הולדת"><div className="card pad">{d ? <Form key={`${d.day}${d.birthday}`} d={d} reload={load} /> : err ? <Err>{err}</Err> : <p className="sub">טוען…</p>}</div></Section>
}
function Form({ d, reload }: { d: Dates; reload: () => Promise<void> }) {
  // was: מה שהיה על המסך כשהתחילו לערוך, כדי לא לדרוס שינוי של מנהל אחר
  const f = useDraft('dates-' + d.id, () => ({ day: d.day ?? '', bday: d.birthday ?? '', was: d.day ?? '', bwas: d.birthday ?? '' })), v = f.value, [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const day = v.day !== v.was, bday = v.bday !== v.bwas
  const save = async () => {
    setBusy(true); setErr('')
    try { await call('save_releases', { p_rows: [{ id: d.id, ...(day && { day: v.day, was: v.was }), ...(bday && { bday: v.bday, bwas: v.bwas }) }] }); f.done(); toast('התאריכים נשמרו'); await reload() } catch (e) { setErr(message(e)) }
    setBusy(false)
  }
  return <><DraftNote d={f} /><DatesLine d={d} />
    <div className="two"><F label="תאריך שחרור"><input type="date" min="2020-01-01" max="2099-12-31" value={v.day} onChange={(e) => f.set({ day: e.target.value })} /></F>
      <F label="תאריך לידה"><input type="date" min="1930-01-01" value={v.bday} onChange={(e) => f.set({ bday: e.target.value })} /></F></div>
    <p className="sub">רק מנהלים רואים את התאריכים. מנהל המחלקה מקבל תזכורת שבוע לפני.</p>
    <Err>{err}</Err><button className="btn main" disabled={busy || !(day || bday)} onClick={() => void save()}>שמור תאריכים</button></>
}
