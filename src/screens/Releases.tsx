import { useEffect, useState } from 'react'
import { call, message } from '../lib/api'
import { daysBetween, today } from '../lib/dates'
import { DraftNote, Err, Section, toast, useDraft } from '../ui'

interface Row { id: string; name: string; team: string | null; day: string | null }
const left = (d: string) => { const n = daysBetween(today(), d); return n > 1 ? `עוד ${n} ימים` : n === 1 ? 'מחר' : n === 0 ? 'היום' : 'כבר עבר' }

export function ReleasesScreen() {
  const [rows, setRows] = useState<Row[]>(), [err, setErr] = useState(''), [n, setN] = useState(0)
  const load = () => call<Row[]>('list_releases', {}).then((x) => { setRows(x); setN((i) => i + 1); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [])
  return rows ? <Form key={n} rows={rows} reload={load} /> : err ? <Err>{err}</Err> : <p className="empty">טוען…</p>
}

function Form({ rows, reload }: { rows: Row[]; reload: () => Promise<void> }) {
  // edits: רק מה ששונה, עם התאריך שהיה על המסך
  const d = useDraft('releases', () => ({ edits: {} as Record<string, { day: string; was: string }> })), { edits } = d.value
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const day = (r: Row) => edits[r.id]?.day ?? r.day ?? '', changed = rows.filter((r) => edits[r.id]), filled = rows.filter(day).length
  const put = (r: Row, v: string) => { const { [r.id]: old, ...rest } = edits, was = old?.was ?? r.day ?? ''; d.set({ edits: v === was ? rest : { ...rest, [r.id]: { day: v, was } } }) }
  const save = async () => {
    setBusy(true); setErr('')
    try { await call('save_releases', { p_rows: changed.map((r) => ({ id: r.id, ...edits[r.id] })) }); d.done(); toast('התאריכים נשמרו'); await reload() } catch (e) { setErr(message(e)) }
    setBusy(false)
  }
  return <><DraftNote d={d} /><p className="sub">מולאו {filled} מתוך {rows.length}. רק מנהלים רואים את התאריכים.</p>
    {[...new Set(rows.map((r) => r.team))].map((t) => <Section key={t ?? ''} title={t ?? 'בלי צוות'}><div className="card">{rows.filter((r) => r.team === t).map((r) => <label key={r.id} className="row"><span className="grow"><b>{r.name}</b><span className="sub">{day(r) ? left(day(r)) : 'לא מולא'}</span></span>
      <input type="date" className="reldate" aria-label={`תאריך שחרור: ${r.name}`} min="2020-01-01" max="2099-12-31" value={day(r)} onChange={(e) => put(r, e.target.value)} /></label>)}</div></Section>)}
    <Err>{err}</Err><button className="btn main" disabled={busy || !changed.length} onClick={() => void save()}>{changed.length ? `שמור (${changed.length})` : 'שמור'}</button></>
}
