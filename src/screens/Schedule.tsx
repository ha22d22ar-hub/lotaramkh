import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, call, message } from '../lib/api'
import { addDays, daysBetween, today, weekStart } from '../lib/dates'
import { canCreate, isOpen, KINDS, leads } from '../lib/model'
import { useStore } from '../lib/store'
import type { Rec } from '../lib/types'
import { go } from '../nav'
import { Chips, DraftNote, Err, F, Pick, Section, toast, useDraft, useMeta } from '../ui'

interface Ev { id: string; who: string; name: string; kind: 'meeting' | 'task' | 'other'; title: string; day: string; from: string | null; to: string | null; place: string; note: string; version: number; by: string | null; edit: boolean }
const EV_KINDS = { meeting: 'פגישה', task: 'משימה', other: 'אחר' } as const
const long = (d: string) => new Date(d + 'T12:00').toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric' }), short = (d: string) => `${+d.slice(8)}.${+d.slice(5, 7)}`

/** למשימה יש שעת יעד, לפגישה שעת התחלה */
const hour = (r: Rec) => (r.kind === 'task' ? r.data.due_time : r.data.time)

/** לו״ז אישי. מפקד ומנהל רואים וממלאים גם לאנשים שלהם. משימות ופגישות מהאפליקציה מוצגות לצד האירועים. */
export function ScheduleScreen({ query }: { query: URLSearchParams }) {
  const m = useMeta(), { records, lastSync } = useStore(), boss = m.me.role === 'manager', meet = canCreate(m, 'meeting')
  const mates = m.people.filter((p) => p.active && p.id !== m.me.id && (boss || leads(m, p.team_id)))
  const [who, setWho] = useState(() => { const w = query.get('who'); return w && mates.some((p) => p.id === w) ? w : m.me.id }), [from, setFrom] = useState(() => { const d = query.get('d') ?? ''; return weekStart(/^20\d\d-\d\d-\d\d$/.test(d) ? d : today()) })
  const [rows, setRows] = useState<Ev[]>(), [err, setErr] = useState(''), [form, setForm] = useState<Ev | 'new'>(), to = addDays(from, 6)
  const load = () => call<Ev[]>('list_events', { p_from: from, p_to: to }).then((x) => { setRows(x); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [from, lastSync])
  if (form) return <EventForm ev={form === 'new' ? undefined : form} who={who === 'all' ? m.me.id : who} meet={meet} people={[{ id: m.me.id, full_name: 'אני' }, ...mates]} day={daysBetween(from, today()) >= 0 && today() <= to ? today() : from} close={(again) => { setForm(undefined); if (again) void load() }} />
  const has = (id: string) => who === 'all' || id === who, mine = (r: Rec) => (who === 'all' ? r.assignees.some((a) => a === m.me.id || mates.some((p) => p.id === a)) : r.assignees.includes(who)) || (r.kind === 'meeting' && r.created_by === m.me.id && who !== 'all' ? who === m.me.id : r.kind === 'meeting' && who === 'all')
  const recs = [...records.values()].filter((r) => mine(r) && ((r.kind === 'task' && isOpen(r)) || (r.kind === 'meeting' && r.status !== 'cancelled')))
  const names = (r: Rec) => [...r.assignees.map((a) => (a === m.me.id ? 'אני' : m.people.find((p) => p.id === a)?.full_name)), ...(r.data.guests ?? []).map((g) => g.name)].filter(Boolean).join(', ')
  return <>{mates.length > 0 && <Pick label="הלו״ז של" value={who} onChange={setWho} options={[[m.me.id, 'שלי'], ...mates.map((p): [string, string] => [p.id, p.full_name]), ['all', boss ? 'כל המחלקה' : 'כל הצוות']]} />}
    <div className="btns">{meet && <button className="btn main" onClick={() => go('new/meeting')}>פגישה חדשה</button>}<button className={'btn' + (meet ? '' : ' main')} onClick={() => setForm('new')}>אירוע חדש</button></div>
    <div className="pager"><button className="btn" onClick={() => setFrom(addDays(from, -7))}>שבוע קודם</button><b>{short(from)} עד {short(to)}</b><button className="btn" onClick={() => setFrom(addDays(from, 7))}>שבוע הבא</button></div>
    <Err>{err}</Err>{!rows && !err && <p className="empty">טוען…</p>}
    {rows && Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((day) => {
      const list = [...rows.filter((e) => e.day === day && has(e.who)).map((e) => ({ at: e.from ?? '', el: <button key={e.id} className="row" disabled={!e.edit} onClick={() => setForm(e)}><span className="grow"><b>{e.from && <><bdi>{e.from}{e.to && `-${e.to}`}</bdi>{' '}</>}{e.title}</b><span className="sub">{[who === 'all' && (e.who === m.me.id ? 'אני' : e.name), e.place, e.note, e.by && `הוסיף: ${e.by}`].filter(Boolean).join(' · ')}</span></span><span className="tag">{EV_KINDS[e.kind]}</span></button> })),
        ...recs.filter((r) => (r.kind === 'task' ? r.due_date : r.on_date) === day).map((r) => ({ at: hour(r) ?? '', el: <button key={r.id} className="row" onClick={() => go('r/' + r.id)}><span className="grow"><b>{hour(r) && <><bdi>{hour(r)}</bdi>{' '}</>}{r.title}</b><span className="sub">{[who === 'all' && names(r), r.kind === 'task' && 'לביצוע עד היום הזה'].filter(Boolean).join(' · ')}</span></span><span className="tag">{KINDS[r.kind].one}</span></button> }))].sort((a, b) => a.at.localeCompare(b.at))
      return <Section key={day} title={long(day) + (day === today() ? ' (היום)' : '')}><div className="card">{list.map((x) => x.el)}{!list.length && <p className="empty">אין אירועים.</p>}</div></Section> })}
  </>
}

function EventForm({ ev, who, meet, people, day, close }: { ev?: Ev; who: string; meet: boolean; people: { id: string; full_name: string }[]; day: string; close: (again: boolean) => void }) {
  const d = useDraft(ev ? 'event-' + ev.id : 'event-new-' + who, () => ({ id: ev?.id ?? (crypto.randomUUID() as string), base: ev?.version ?? 0, who: ev?.who ?? who, kind: (ev?.kind ?? (meet ? 'other' : 'meeting')) as keyof typeof EV_KINDS, title: ev?.title ?? '', day: ev?.day ?? day, from: ev?.from ?? '', to: ev?.to ?? '', place: ev?.place ?? '', note: ev?.note ?? '' })), v = d.value, [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const send = async (event: object | null, msg: string) => {
    setBusy(true); setErr('')
    try { await call('save_event', { p_id: v.id, p_base: v.base, p_event: event }); d.done(); toast(msg); close(true) } catch (e) { setErr(message(e)); if (e instanceof ApiError && (e.code === 'CONFLICT' || e.code === 'GONE')) { d.done(); toast(message(e)); close(true) } } finally { setBusy(false) }
  }
  const submit = (e: FormEvent) => { e.preventDefault(); if (!v.title.trim()) return setErr('כתוב מה האירוע.'); if (!v.day) return setErr('בחר תאריך.'); if (v.to && (!v.from || v.to <= v.from)) return setErr('שעת הסיום צריכה להיות אחרי שעת ההתחלה.'); const { id: _, base: __, ...x } = v; void send(x, 'הלו״ז עודכן') }
  return <form className="sec" onSubmit={submit}><DraftNote d={d} /><div className="card pad">
    {ev ? people.length > 1 && <p><b>{people.find((p) => p.id === v.who)?.full_name ?? ev.name}</b></p> : people.length > 1 && <Pick label="בלו״ז של מי" value={v.who} onChange={(x) => d.set({ who: x })} options={people.map((p) => [p.id, p.full_name])} />}
    <Chips label="סוג" options={Object.entries(EV_KINDS).filter(([k]) => !meet || k !== 'meeting' || v.kind === 'meeting')} value={v.kind} onChange={(x) => d.set({ kind: x as keyof typeof EV_KINDS })} />
    <F label="מה האירוע?"><input value={v.title} maxLength={200} onChange={(e) => d.set({ title: e.target.value })} /></F>
    <F label="תאריך"><input type="date" min="2020-01-01" max="2099-12-31" value={v.day} onChange={(e) => d.set({ day: e.target.value })} /></F>
    <div className="two"><F label="משעה (לא חובה)"><input type="time" value={v.from} onChange={(e) => d.set({ from: e.target.value })} /></F><F label="עד שעה (לא חובה)"><input type="time" value={v.to} onChange={(e) => d.set({ to: e.target.value })} /></F></div>
    <F label="מקום (לא חובה)"><input value={v.place} maxLength={200} onChange={(e) => d.set({ place: e.target.value })} /></F>
    <F label="הערה (לא חובה)"><textarea rows={2} maxLength={1000} value={v.note} onChange={(e) => d.set({ note: e.target.value })} /></F></div>
    <Err>{err}</Err><button className="btn main big" disabled={busy}>שמור</button>
    <div className="btns"><button type="button" className="btn" onClick={() => close(false)}>חזרה ללו״ז</button>{ev && <button type="button" className="btn danger" disabled={busy} onClick={() => { if (confirm('לבטל את האירוע?')) void send(null, 'האירוע בוטל') }}>בטל אירוע</button>}</div></form>
}
