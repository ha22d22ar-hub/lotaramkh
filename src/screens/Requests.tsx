import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, call, message } from '../lib/api'
import { fmtDate, fmtTime, today } from '../lib/dates'
import { REQ_KINDS, REQ_STATES } from '../lib/model'
import { sync } from '../lib/store'
import { go, useRoute } from '../nav'
import { DraftNote, Err, F, Section, toast, useDraft, useMeta } from '../ui'

type Kind = keyof typeof REQ_KINDS
export interface Req { id: string; kind: Kind; by: string; name: string; day: string; at: string; place: string; note: string; state: keyof typeof REQ_STATES; answer: string; asked_at: string; done_by: string | null; done_at: string | null; live: boolean; can: boolean }

export function RequestsScreen() {
  const m = useMeta(), q = useRoute().query.get('new') as Kind | null, [d, setD] = useState<Req[]>(), [err, setErr] = useState('')
  const load = () => call<Req[]>('list_requests', {}).then((x) => { setD(x); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [])
  if (q && (q === 'cart' || m.requests?.drive)) return <New key={q} kind={q} done={() => { void load(); go('requests') }} />
  if (!d) return err ? <Err>{err}</Err> : <p className="empty">טוען…</p>
  const wait = d.filter((r) => r.can && r.state === 'asked'), mine = d.filter((r) => r.by === m.me.id && !wait.includes(r)), rest = d.filter((r) => r.by !== m.me.id && !wait.includes(r))
  const cards = (l: Req[]) => l.map((r) => <ReqCard key={r.id} r={r} reload={load} />)
  return <><Err>{err}</Err>
    <button className="btn main big" onClick={() => go('requests?new=cart')}>בקשה ליציאה לעגלה</button>
    {m.requests?.drive && <button className="btn main big" onClick={() => go('requests?new=card')}>בקשת כרטיס נסיעה</button>}
    {wait.length > 0 && <Section title="מחכות לתשובה שלך">{cards(wait)}</Section>}
    <Section title="הבקשות שלי">{cards(mine.slice(0, 10))}{!mine.length && <p className="empty">עוד לא שלחת בקשות.</p>}</Section>
    {rest.length > 0 && <Section title={m.me.role === 'manager' ? 'כל הבקשות' : 'הבקשות של הצוות'}>{cards(rest)}</Section>}
  </>
}

export function ReqCard({ r, reload }: { r: Req; reload: () => Promise<void> }) {
  const m = useMeta(), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [no, setNo] = useState(false), [why, setWhy] = useState(''), mine = r.by === m.me.id
  const send = async (state: Req['state'], msg: string) => {
    setBusy(true); setErr('')
    try { await call('answer_request', { p_id: r.id, p_from: r.state, p_state: state, p_answer: state === 'denied' ? why : '' }); setNo(false); toast(msg); void sync(); await reload() }
    catch (e) { if (e instanceof ApiError && e.code === 'CONFLICT') await reload(); setErr(message(e)) } finally { setBusy(false) }
  }
  const [label, tone] = !r.live && r.state === 'asked' ? ['לא נענתה', ''] : REQ_STATES[r.state]
  return <div className="card pad"><div className="run-item"><span><b>{mine ? '' : r.name + ': '}{REQ_KINDS[r.kind]}</b><span className="sub"> {r.day === today() ? 'היום' : fmtDate(r.day)} בשעה {r.at}</span></span><span className={'tag ' + tone}>{label}</span></div>
    {r.place && <p>לאן: {r.place}</p>}{r.note && <p>{r.note}</p>}
    {r.done_by && r.state !== 'canceled' && <p className="sub">ענה: {r.done_by}, {fmtTime(r.done_at!)}{r.answer && `. ${r.answer}`}</p>}
    <Err>{err}</Err>
    {r.can && no ? <><F label="סיבה (לא חובה)"><input value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} /></F><div className="btns"><button className="btn main" disabled={busy} onClick={() => send('denied', 'הבקשה נדחתה')}>שלח דחייה</button><button className="btn" onClick={() => setNo(false)}>חזרה</button></div></>
      : r.can && r.state === 'asked' ? <div className="btns"><button className="btn main" disabled={busy} onClick={() => send('approved', 'הבקשה אושרה')}>אשר</button><button className="btn" disabled={busy} onClick={() => setNo(true)}>דחה</button></div>
      : r.can && <button className="link" disabled={busy} onClick={() => (r.state === 'approved' ? setNo(true) : void send('approved', 'הבקשה אושרה'))}>{r.state === 'approved' ? 'שנה לדחייה' : 'שנה לאישור'}</button>}
    {mine && r.live && (r.state === 'asked' || r.state === 'approved') && <button className="link" disabled={busy} onClick={() => send('canceled', 'הבקשה בוטלה')}>בטל בקשה</button>}</div>
}

function New({ kind, done }: { kind: Kind; done: () => void }) {
  const { people, settings } = useMeta(), dr = useDraft('request-' + kind, () => ({ id: crypto.randomUUID() as string, day: today(), at: kind === 'cart' ? new Date().toTimeString().slice(0, 5) : '', place: '', note: '' })), v = dr.value, [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const to = (settings.requests?.value.report_to ?? []).map((x) => people.find((p) => p.id === x)?.full_name).filter(Boolean)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('')
    if (kind === 'card' && v.place.trim().length < 2) return setErr('כתוב לאן נוסעים.')
    if (!v.at) return setErr('בחר שעת יציאה.')
    setBusy(true)
    try { await call('ask_request', { p_id: v.id, p_kind: kind, p_day: v.day, p_at: v.at, p_place: v.place, p_note: v.note }); dr.done(); toast('הבקשה נשלחה'); void sync(); done() } catch (x) { setErr(message(x)) } finally { setBusy(false) }
  }
  return <form className="sec" onSubmit={submit}><DraftNote d={dr} /><div className="card pad"><h2>{kind === 'cart' ? 'בקשה ליציאה לעגלה' : 'בקשת כרטיס נסיעה'}</h2>
    {kind === 'card' && <><F label="לאן נוסעים"><input value={v.place} maxLength={100} onChange={(e) => dr.set({ place: e.target.value })} /></F><F label="תאריך"><input type="date" min={today()} value={v.day} onChange={(e) => dr.set({ day: e.target.value })} /></F></>}
    <F label="שעת יציאה"><input type="time" value={v.at} onChange={(e) => dr.set({ at: e.target.value })} /></F>
    <F label={kind === 'card' ? 'מטרת הנסיעה (לא חובה)' : 'הערה (לא חובה)'}><textarea rows={2} maxLength={300} value={v.note} onChange={(e) => dr.set({ note: e.target.value })} /></F>
    <p className="sub">הבקשה תישלח אל {to.length ? to.join(', ') : 'מנהלי המחלקה'}. אפשר לצאת רק אחרי אישור.</p></div>
    <Err>{err}</Err><button className="btn main big" disabled={busy}>{busy ? 'שולח…' : 'שלח בקשה'}</button><button type="button" className="btn" onClick={() => go('requests')}>ביטול</button></form>
}
