import { useEffect, useState } from 'react'
import { call, message } from '../lib/api'
import { daysBetween, today } from '../lib/dates'
import { DraftNote, Err, Section, toast, useDraft } from '../ui'

interface Row { id: string; name: string; team: string | null; day: string | null; birthday?: string | null }
interface Change { day?: string; was?: string; bday?: string; bwas?: string }
const left = (d: string) => { const n = daysBetween(today(), d); return n > 1 ? `עוד ${n} ימים` : n === 1 ? 'מחר' : n === 0 ? 'היום' : 'כבר עבר' }

export function ReleasesScreen() {
  const [rows, setRows] = useState<Row[]>(), [err, setErr] = useState(''), [n, setN] = useState(0)
  const load = () => call<Row[]>('list_releases', {}).then((x) => { setRows(x); setN((i) => i + 1); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [])
  return rows ? <Form key={n} rows={rows} reload={load} /> : err ? <Err>{err}</Err> : <p className="empty">טוען…</p>
}

function Form({ rows, reload }: { rows: Row[]; reload: () => Promise<void> }) {
  // edits: רק מה ששונה, עם התאריך שהיה על המסך
  const d = useDraft('releases', () => ({ edits: {} as Record<string, Change> })), { edits } = d.value
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const day = (r: Row) => edits[r.id]?.day ?? r.day ?? '', born = (r: Row) => edits[r.id]?.bday ?? r.birthday ?? '', changed = rows.filter((r) => edits[r.id])
  const put = (r: Row, k: 'day' | 'bday', v: string) => {
    const w = k === 'day' ? 'was' : 'bwas', { [r.id]: old = {}, ...rest } = edits, { [k]: _, [w]: seen, ...other } = old, was = seen ?? (k === 'day' ? r.day : r.birthday) ?? '', next: Change = v === was ? other : { ...other, [k]: v, [w]: was }
    d.set({ edits: Object.keys(next).length ? { ...rest, [r.id]: next } : rest })
  }
  const save = async () => {
    setBusy(true); setErr('')
    try { await call('save_releases', { p_rows: changed.map((r) => ({ id: r.id, ...edits[r.id] })) }); d.done(); toast('התאריכים נשמרו'); await reload() } catch (e) { setErr(message(e)) }
    setBusy(false)
  }
  return <><DraftNote d={d} /><p className="sub">שחרור: מולאו {rows.filter(day).length} מתוך {rows.length}. יום הולדת: {rows.filter(born).length} מתוך {rows.length}. רק מנהלים רואים את התאריכים, ומנהל המחלקה מקבל תזכורת שבוע לפני.</p>
    {[...new Set(rows.map((r) => r.team))].map((t) => <Section key={t ?? ''} title={t ?? 'בלי צוות'}><div className="card">{rows.filter((r) => r.team === t).map((r) => <div key={r.id} className="row dates"><span className="grow"><b>{r.name}</b><span className="sub">{day(r) ? `שחרור: ${left(day(r))}` : 'תאריך שחרור לא מולא'}</span></span>
      <div className="two"><label>שחרור<input type="date" aria-label={`תאריך שחרור: ${r.name}`} min="2020-01-01" max="2099-12-31" value={day(r)} onChange={(e) => put(r, 'day', e.target.value)} /></label>
        <label>תאריך לידה<input type="date" aria-label={`תאריך לידה: ${r.name}`} min="1930-01-01" value={born(r)} onChange={(e) => put(r, 'bday', e.target.value)} /></label></div></div>)}</div></Section>)}
    <Err>{err}</Err><button className="btn main" disabled={busy || !changed.length} onClick={() => void save()}>{changed.length ? `שמור (${changed.length})` : 'שמור'}</button></>
}
