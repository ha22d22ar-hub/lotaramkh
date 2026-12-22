import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, call, message } from '../lib/api'
import { addDays, fmtDate, fmtTime, today } from '../lib/dates'
import { DAYS } from '../lib/routines.ts'
import { sync } from '../lib/store'
import { Check, Chips, Err, F, Pick, Section, toast, toggle, useDraft, useMeta } from '../ui'

interface Who { id: string; name: string; team: string | null; away: boolean }
interface Day { day: string; absent: string[]; names: string[]; total: number; note: string; by: string; sent_at: string }
interface Muster { id: string; title: string; dow: number; at: string | null; remind: string; takers: string[]; report_to: string; active: boolean; version: number; mark: boolean; days: Day[] }

const count = (n: number) => (n === 0 ? 'כולם הגיעו' : n === 1 ? 'אחד לא הגיע' : `${n} לא הגיעו`)
/** המועד האחרון שבו היה מסדר, כולל היום */
const last = (dow: number) => { const d = today(); return addDays(d, -((new Date(d + 'T12:00').getDay() - dow + 7) % 7)) }

export function MustersScreen() {
  const m = useMeta(), boss = m.me.role === 'manager', [d, setD] = useState<{ people: Who[]; musters: Muster[] }>(), [err, setErr] = useState(''), [edit, setEdit] = useState<string>()
  const load = () => call<typeof d>('list_musters', {}).then((x) => { setD(x); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [])
  if (!d) return err ? <Err>{err}</Err> : <p className="empty">טוען…</p>
  const saved = () => { setEdit(undefined); void load() }
  return <><Err>{err}</Err>
    {d.musters.map((x) => <Section key={x.id} title={x.title} action={boss ? <button className="link" onClick={() => setEdit(edit === x.id ? undefined : x.id)}>{edit === x.id ? 'סגור' : 'הגדרות'}</button> : undefined}>
      {edit === x.id ? <Edit x={x} done={saved} /> : <>
        <p className="sub">{x.active ? <>כל יום {DAYS[x.dow]}{x.at && ` בשעה ${x.at}`}. תזכורת ב-{x.remind}. התוצאה נשלחת אל {m.people.find((p) => p.id === x.report_to)?.full_name}.</> : 'המסדר מושהה.'}</p>
        {x.active && x.mark && last(x.dow) >= addDays(today(), -3) && <Mark key={x.version + (x.days[0]?.sent_at ?? '')} x={x} people={d.people} reload={load} />}</>}
      {x.days.length > 0 && <details><summary>מסדרים קודמים</summary><div className="card">{x.days.map((y) => <div key={y.day} className="row"><span className="grow"><b>{fmtDate(y.day)}: {count(y.names.length)}</b><span className="sub">{[y.names.join(', '), y.note, `סימן: ${y.by}`].filter(Boolean).join(' · ')}</span></span></div>)}</div></details>}
    </Section>)}
    {!d.musters.length && <p className="empty">עוד לא הוגדר מסדר.</p>}
    {boss && (edit === 'new' ? <Edit done={saved} /> : <button className="btn" onClick={() => setEdit('new')}>מסדר חדש</button>)}
  </>
}

function Mark({ x, people, reload }: { x: Muster; people: Who[]; reload: () => Promise<void> }) {
  const day = last(x.dow), sent = x.days.find((y) => y.day === day), d = useDraft(`muster-${x.id}-${day}-${sent?.sent_at ?? ''}`, () => ({ absent: sent?.absent ?? [] as string[], note: sent?.note ?? '' })), v = d.value
  const [open, setOpen] = useState(!sent), [err, setErr] = useState(''), [busy, setBusy] = useState(false), teams = [...new Set(people.map((p) => p.team))]
  if (!open && sent) return <div className="card pad"><p><span className={'tag ' + (sent.names.length ? 'bad' : 'ok')}>{count(sent.names.length)}</span></p>{sent.names.length > 0 && <p><b>{sent.names.join(', ')}</b></p>}{sent.note && <p>{sent.note}</p>}
    <p className="sub">{fmtDate(day)}. נשלח על ידי {sent.by}, {fmtTime(sent.sent_at)}</p><button className="btn" onClick={() => setOpen(true)}>תיקון</button></div>
  const send = async () => {
    setBusy(true); setErr('')
    try { await call('mark_muster', { p_id: x.id, p_day: day, p_seen: sent?.sent_at ?? null, p_absent: v.absent, p_note: v.note }); d.done(); toast('הדיווח נשלח'); void sync(); await reload() }
    catch (e) { if (e instanceof ApiError && e.code === 'CONFLICT') { toast(message(e)); await reload() } setErr(message(e)) } finally { setBusy(false) }
  }
  return <div className="card pad"><h2>מי לא הגיע? {fmtDate(day)}</h2><p className="sub">לחץ רק על מי שלא הגיע.</p>
    {teams.map((t) => <Chips key={t ?? ''} label={t ?? 'ללא צוות'} options={people.filter((p) => p.team === t).map((p) => [p.id, p.name + (p.away ? ' (לא זמין)' : '')])} value={v.absent} onChange={(id) => d.set({ absent: toggle(v.absent, id) })} />)}
    <F label="הערה (לא חובה)"><textarea rows={2} maxLength={500} value={v.note} onChange={(e) => d.set({ note: e.target.value })} /></F>
    <Err>{err}</Err><button className="btn main big" disabled={busy} onClick={send}>{busy ? 'שולח…' : `שלח: ${count(v.absent.length)}`}</button></div>
}

function Edit({ x, done }: { x?: Muster; done: () => void }) {
  const m = useMeta(), [id] = useState(() => x?.id ?? crypto.randomUUID()), [v, set] = useState({ title: x?.title ?? '', dow: String(x?.dow ?? 4), at: x?.at ?? '', remind: x?.remind ?? '08:00', takers: x?.takers ?? [] as string[], report_to: x?.report_to ?? '', active: x?.active ?? true }), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const people = m.people.filter((p) => p.active).map((p): [string, string] => [p.id, p.full_name])
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('')
    try { await call('save_muster', { p_id: id, p_base: x?.version ?? 0, p_title: v.title, p_dow: +v.dow, p_at: v.at || null, p_remind: v.remind, p_takers: v.takers, p_report_to: v.report_to || null, p_active: v.active }); toast('המסדר נשמר'); void sync(); done() } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  return <form className="card pad" onSubmit={submit}><F label="שם המסדר"><input value={v.title} maxLength={80} onChange={(e) => set({ ...v, title: e.target.value })} /></F>
    <Pick label="יום" value={v.dow} onChange={(dow) => set({ ...v, dow })} options={DAYS.map((n, i) => [String(i), n])} />
    <div className="two"><F label="שעת המסדר (לא חובה)"><input type="time" value={v.at} onChange={(e) => set({ ...v, at: e.target.value })} /></F><F label="שעת התזכורת"><input type="time" required value={v.remind} onChange={(e) => set({ ...v, remind: e.target.value })} /></F></div>
    <Chips label="מי מסמן מי לא הגיע" options={people} value={v.takers} onChange={(k) => set({ ...v, takers: toggle(v.takers, k) })} />
    <Pick label="למי נשלחת התוצאה" value={v.report_to} onChange={(report_to) => set({ ...v, report_to })} empty="בחר" options={people} />
    <Check label="המסדר פעיל" checked={v.active} onChange={(active) => set({ ...v, active })} />
    <Err>{err}</Err><button className="btn main" disabled={busy}>שמור מסדר</button></form>
}
