import { useEffect, useRef, useState, type FormEvent } from 'react'
import { call, message } from '../lib/api'
import { addDays, clock, fmtDate, fmtTime, PRESETS, preset, today, weekStart, type Preset } from '../lib/dates'
import { exportSheets, date, num, text } from '../lib/inventory'
import { diffPatch } from '../lib/merge'
import { has, KINDS } from '../lib/model'
import { DAY, DAYS, dutyOn, isRun, nextDays, pct, ROTA, routineWeek, runs, STATE, type RunState } from '../lib/routines.ts'
import { save, useStore } from '../lib/store'
import type { DayItem, Meta, Patch, Photo, Rec, RecordData } from '../lib/types'
import { celebrate } from '../fx'
import { back, go } from '../nav'
import { PhotoPicker } from '../Photos'
import { Check, Chips, DraftNote, Err, F, Pick, Section, toast, toggle, useDraft, useMeta, useName } from '../ui'
import { PrintPage } from './Inventory'
import { Runs } from './Plans'
import { PendingNote, RecHistory } from './RecordView'
import { PhotoView } from './Textile'

const short = (d: string) => { const [, m, x] = d.split('-'); return `${+x}.${+m}` }
const Tag = ({ s }: { s: RunState }) => <span className={'tag run-' + s}>{STATE[s]}</span>
const send = async (r: Rec, patch: Patch, msg: string) => { try { await save(r.id, patch, r); toast(navigator.onLine ? msg : msg + '. יישלח כשיחזור החיבור.') } catch { toast('לא הצלחנו לשמור במכשיר. נסה שוב.') } }

export function RunRow({ x, day }: { x: ReturnType<typeof runs>[number]; day?: boolean }) {
  return <button className="row" onClick={() => go('r/' + x.id)}><span className="grow"><b>{x.r.title}</b><span className="sub">{[day && fmtDate(x.day), x.who, x.time ? `בשעה ${x.time}` : `${x.r.data.start} עד ${x.r.data.due_time}`].filter(Boolean).join(' · ')}{!!x.faults && <> · <span className="late">{x.faults === 1 ? 'תקלה אחת' : `${x.faults} תקלות`}</span></>}</span></span><Tag s={x.state} /></button>
}
export const myRuns = (all: Iterable<Rec>, m: Meta) => runs(all, today(), today(), () => '', today(), clock()).filter((x) => x.r.assignees.includes(m.me.id) && x.state !== 'done')

/** הדוח היומי: דוח אבטחה, צל״ם, מסדרים ובדיקות. היום מגיע עם הסנכרון, יום שעבר נטען מהשרת. */
function DayReport({ day }: { day: string }) {
  const m = useMeta(), now = today(), mine = m.day?.day === day ? m.day.items : undefined, [got, setGot] = useState<DayItem[]>(), [err, setErr] = useState('')
  useEffect(() => { if (!mine) call<DayItem[]>('day_report', { p_day: day }).then(setGot, (e) => setErr(message(e))) }, [day, !mine])
  const items = mine ?? got, to = (d: string) => go('routines?d=' + d, true), label = { done: 'נעשה', part: 'נעשה חלקית', missed: day === now ? 'עוד לא נעשה' : 'לא נעשה' }, cls = { done: 'ok', part: 'warn', missed: 'bad' }
  return <><div className="pager"><button className="btn" onClick={() => to(addDays(day, -1))}>הקודם</button><b>{day === now ? 'היום' : fmtDate(day)}</b><button className="btn" disabled={day >= now} onClick={() => to(addDays(day, 1))}>הבא</button></div>
    <Err>{err}</Err>
    {!items ? !err && <p className="empty">טוען…</p> : <><div className="hero"><div className="hero-top"><div><h2>{items.filter((x) => x.state === 'done').length} מתוך {items.length}</h2><p>{day === now ? 'נעשו היום' : 'נעשו'}</p></div></div></div>
      <div className="card">{items.map((x, i) => <button key={i} className="row" onClick={() => go(x.url)}><span className="grow"><b>{x.title}</b><span className="sub">{[x.who && (x.state === 'missed' ? `אחראי: ${x.who}` : x.who), x.at && fmtTime(x.at), x.info].filter(Boolean).join(' · ')}</span></span><span className={'tag ' + cls[x.state]}>{label[x.state]}</span></button>)}</div>
      <p className="sub">בכל יום ב-22:00 הדוח נשלח כהתראה לכל המנהלים.</p></>}</>
}

export function RoutinesScreen({ query }: { query: URLSearchParams }) {
  const { records } = useStore(), m = useMeta(), name = useName(), boss = has(m, 'task'), v = query.get('v') ?? 'today', now = today(), list = [...records.values()].filter((r) => r.kind === 'routine').sort((a, b) => (a.data.start ?? '').localeCompare(b.data.start ?? ''))
  const todays = runs(records.values(), now, now, name, now, clock()), done = todays.filter((x) => x.state === 'done').length
  return <>
    <Chips label="" options={[['today', 'היום'], ['week', 'השבוע'], ['history', 'היסטוריה'], ...(boss ? [['set', 'הגדרות'] as [string, string]] : [])]} value={v} onChange={(x) => go(x === 'today' ? 'routines' : 'routines?v=' + x, true)} />
    {v === 'today' && m.me.role === 'manager' && <><DayReport key={query.get('d')} day={query.get('d') ?? now} />{!query.get('d') && <Runs into="יומי" />}</>}
    {v === 'today' && m.me.role !== 'manager' && <>{todays.length > 0 && <div className="hero"><div className="hero-top"><div><h2>{done} מתוך {todays.length}</h2><p>בוצעו היום</p></div></div></div>}
      <div className="card">{todays.map((x) => <RunRow key={x.id} x={x} />)}{!todays.length && <p className="empty">{list.length || !boss ? 'אין פעולות יומיות להיום.' : 'עוד לא הוגדרו פעולות חוזרות.'}</p>}</div>
      {boss && !list.length && <button className="btn main big" onClick={() => go('new/routine')}>הגדר פעולה חוזרת</button>}</>}
    {v === 'week' && <WeekGrid key={query.get('d')} from={weekStart(query.get('d') ?? now)} />}
    {v === 'history' && <RunHistory start={query.get('r') ?? ''} />}
    {v === 'set' && boss && <><button className="btn main big" onClick={() => go('new/routine')}>פעולה חוזרת חדשה</button>
      <div className="card">{list.map((r) => <button key={r.id} className="row" onClick={() => go('r/' + r.id)}><span className="grow"><b>{r.title}</b><span className="sub">{dayNames(r)}, {r.data.start} · {r.assignees.map(name).join(', ')}</span></span>{r.status === 'paused' && <span className="tag">מושהית</span>}</button>)}{!list.length && <p className="empty">עוד לא הוגדרו פעולות חוזרות. לדוגמה: בדיקת מצלמות כל בוקר.</p>}</div></>}
  </>
}
const dayNames = (r: Rec) => r.data.days!.length === 7 ? 'כל יום' : r.data.days!.map((d) => DAY[d]).join(' ')

function useWeekData(from: string) { const { records } = useStore(), name = useName(); return routineWeek(records.values(), from, name, today(), clock()) }
function Grid({ from, link }: { from: string; link?: boolean }) {
  const w = useWeekData(from)
  return <>{w.rows.map((r, i) => <div key={i} className="card pad"><div className="line"><b className="grow">{r.name}</b>{r.pct !== null && <b className="pct">{pct(r)}</b>}</div>
    <div className="run-week">{r.cells.map((c, d) => { const body = <><small>{DAY[d]} {short(addDays(from, d))}</small>{c && <><b>{STATE[c.state]}</b>{c.time && <span>{c.time}</span>}<span>{c.who.split(' ')[0]}</span>{!!c.faults && <span>תקלות: {c.faults}</span>}</>}</>; return c && link ? <button key={d} className={'run-' + c.state} aria-label={`${DAYS[d]}: ${STATE[c.state]}, ${c.who} ${c.time ?? ''}`} onClick={() => go('r/' + c.id)}>{body}</button> : <div key={d} className={c ? 'run-' + c.state : ''}>{body}</div> })}</div></div>)}
    {w.people.some((p) => p.total) && <Section title="ביצוע לפי אחראי"><div className="card">{w.people.filter((p) => p.total).map((p) => <div key={p.name} className="row"><span className="grow"><b>{p.name}</b><span className="sub">{p.done} מתוך {p.total}</span><span className="bar"><i style={{ width: `${p.pct}%` }} /></span></span><b className="pct">{pct(p)}</b></div>)}</div></Section>}
    {!w.rows.length && <div className="card"><p className="empty">לא היו פעולות יומיות בשבוע הזה.</p></div>}</>
}
function WeekGrid({ from }: { from: string }) {
  const w = useWeekData(from), to = (d: string) => go('routines?v=week&d=' + d, true)
  return <><div className="pager"><button className="btn" onClick={() => to(addDays(from, -7))}>הקודם</button><b>{short(from)} עד {short(addDays(from, 6))}</b><button className="btn" disabled={from >= weekStart(today())} onClick={() => to(addDays(from, 7))}>הבא</button></div>
    {w.total.pct !== null && <div className="hero"><div className="hero-top"><div><h2>{pct(w.total)}</h2><p>{w.total.done} מתוך {w.total.total} פעולות בוצעו</p></div></div></div>}
    <Grid from={from} link />
    {w.rows.length > 0 && <div className="btns"><button className="btn" onClick={() => go('print/routines?d=' + from)}>PDF או הדפסה</button><button className="btn" onClick={() => exportSheets(`פעולות יומיות שבוע ${from}.xlsx`, [weekSheet(w, from)]).catch(() => toast('הייצוא נכשל. נסה שוב.'))}>Excel</button></div>}</>
}
export const weekSheet = (w: ReturnType<typeof routineWeek>, from: string): Parameters<typeof exportSheets>[1][number] => ['פעולות יומיות', [['פעולה', 28], ...DAYS.map((d, i): [string, number] => [`${d} ${short(addDays(from, i))}`, 20]), ['אחוז ביצוע', 12]],
  w.rows.map((r) => [text(r.name), ...r.cells.map((c) => text(c && [STATE[c.state], c.time, c.who, c.faults && `תקלות: ${c.faults}`].filter(Boolean).join(', '))), num(r.pct)])]
export function RoutinesPrint({ from }: { from: string }) { return <PrintPage title="דוח פעולות יומיות" sub={`${short(from)} עד ${short(addDays(from, 6))}.${from.slice(0, 4)}`}><Grid from={from} /></PrintPage> }

export const runSheet = (list: ReturnType<typeof runs>): Parameters<typeof exportSheets>[1][number] => ['ביצועים', [['תאריך', 13], ['פעולה', 28], ['מצב', 12], ['אחראי', 20], ['שעת אישור', 12], ['תקלות', 10], ['הערות ותקלות', 50]],
  list.map((x) => [date(x.day), text(x.r.title), text(STATE[x.state]), text(x.who), text(x.time), num(x.faults), text([...(x.r.data.checklist ?? []).filter((c) => c.ok === false).map((c) => `${c.text}: ${c.note ?? 'תקול'}`), ...(x.r.data.log ?? []).map((l) => l.text)].filter(Boolean).join('\n'))])]
function RunHistory({ start }: { start: string }) {
  const { records } = useStore(), name = useName(), m = useMeta(), [id, setId] = useState(start), [period, setPeriod] = useState<Preset | ''>('החודש'), [range, setRange] = useState(preset('החודש')), [who, setWho] = useState(''), [state, setState] = useState(''), [n, setN] = useState(50)
  const titles = new Map<string, string>(); for (const r of records.values()) if (isRun(r) && !titles.has(r.data.routine!)) titles.set(r.data.routine!, records.get(r.data.routine!)?.title ?? r.title)
  const base = runs(records.values(), range.from, range.to, name, today(), clock()).filter((x) => (!id || x.routine === id) && (!who || x.person === who)), list = base.filter((x) => !state || x.state === state).reverse(), done = base.filter((x) => x.state === 'done').length, total = base.filter((x) => x.state !== 'open').length
  return <><div className="card pad"><div className="filters two-col"><Pick label="פעולה" value={id} onChange={setId} empty="כל הפעולות" options={[...titles]} />
    <Pick label="תקופה" value={period} onChange={(p) => { setPeriod(p as Preset); if (p) setRange(preset(p as Preset)) }} empty="תאריכים לבחירה" options={PRESETS.map((p) => [p, p])} />
    <F label="מתאריך"><input type="date" value={range.from} max={range.to} onChange={(e) => { setPeriod(''); setRange({ ...range, from: e.target.value || range.from }) }} /></F><F label="עד תאריך"><input type="date" value={range.to} onChange={(e) => { setPeriod(''); setRange({ ...range, to: e.target.value || range.to }) }} /></F>
    <Pick label="אחראי" value={who} onChange={setWho} empty="כולם" options={m.people.map((p) => [p.id, p.full_name])} /><Pick label="מצב" value={state} onChange={setState} empty="הכול" options={[['done', 'בוצע'], ['missed', 'לא בוצע']]} /></div>
    {total > 0 && <p aria-live="polite"><span className="big-num">{Math.round((done / total) * 100)}%</span> <b>{done} מתוך {total} בוצעו</b></p>}</div>
    <div className="card">{list.slice(0, n).map((x) => <RunRow key={x.id} x={x} day />)}{!list.length && <p className="empty">אין ביצועים בתקופה הזו.</p>}{list.length > n && <button className="row link" onClick={() => setN(n + 50)}>הצג עוד ({list.length - n})</button>}</div>
    {list.length > 0 && <button className="btn" onClick={() => exportSheets('היסטוריית פעולות יומיות.xlsx', [runSheet(list)]).catch(() => toast('הייצוא נכשל. נסה שוב.'))}>ייצוא ל-Excel</button>}</>
}

// ───────────── המשימה היומית ─────────────

type Item = { ok?: boolean; note: string; photos: Photo[] }
export function RunView({ r }: { r: Rec }) {
  const m = useMeta(), name = useName(), { records } = useStore(), d = r.data, now = today(), boss = has(m, 'task'), mine = r.assignees.includes(m.me.id), def = records.get(d.routine!)
  const [x] = runs([r], '0', '9', name, now, clock()), open = !['done', 'cancelled'].includes(r.status) && r.due_date === now, items = d.checklist ?? []
  return <><PendingNote id={r.id} />
    <div className="card pad"><div><h1>{r.title}</h1><p className="chips" style={{ marginTop: 8 }}>{x ? <Tag s={x.state} /> : <span className="tag">לא נדרש היום</span>}{!!d.faults && <span className="tag bad">{d.faults === 1 ? 'תקלה אחת' : `${d.faults} תקלות`}</span>}</p></div>
      {r.body && <p className="pre">{r.body}</p>}
      <dl><dt>יום</dt><dd>{fmtDate(r.due_date)}</dd><dt>לבצע</dt><dd>{d.start} עד {d.due_time}</dd><dt>אחראי</dt><dd>{r.assignees.map(name).join(', ')}</dd>{r.status === 'done' && <><dt>ביצע</dt><dd>{name(d.done_by)}, {r.done_date !== r.due_date && fmtDate(r.done_date) + ' '}בשעה {d.done_time}{d.done_phone && <small className="late"> דווח באיחור. לפי הטלפון בוצע ב-{fmtTime(d.done_phone)}</small>}</dd></>}</dl></div>
    {open && (mine || boss) && <Work key={r.id} r={r} mine={mine} />}
    {r.status === 'done' && <>{items.length > 0 && <Section title="רשימת הבדיקה"><div className="card">{items.map((c) => <div key={c.id} className="row"><span className="grow"><b>{c.text}</b>{c.note && <span className="sub">{c.note}</span>}{!!c.photos?.length && <span className="photos">{c.photos.map((p) => <PhotoView key={p.id} rec={r.id} id={p.id} label="" />)}</span>}</span><span className={'tag ' + (c.ok ? 'done' : 'bad')}>{c.ok ? 'תקין' : 'תקול'}</span></div>)}</div></Section>}
      {d.log?.filter((l) => l.text || l.photos?.length).map((l) => <div key={l.id} className="card pad"><h2>הערות</h2>{l.text && <p className="pre">{l.text}</p>}{!!l.photos?.length && <div className="photos">{l.photos.map((p) => <PhotoView key={p.id} rec={r.id} id={p.id} label="" />)}</div>}</div>)}
      {!!d.links?.length && <Section title="משימות טיפול שנפתחו"><div className="card">{d.links.map((id) => { const t = records.get(id); return t ? <button key={id} className="row" onClick={() => go('r/' + id)}><span className="grow"><b>{t.title}</b><span className="sub">{t.assignees.map(name).join(', ')}</span></span><span className={'tag ' + t.status}>{KINDS.task.statuses[t.status]}</span></button> : <p key={id} className="empty">משימת טיפול שלא פתוחה לך</p> })}</div></Section>}</>}
    {boss && open && def && <Swap def={def} day={now} now={r.assignees[0]} />}
    <div className="btns"><button className="btn" onClick={() => go('routines?v=history&r=' + d.routine)}>היסטוריית הביצוע</button>{boss && def && <button className="btn" onClick={() => go('r/' + def.id)}>הגדרת הפעולה</button>}</div>
    {r.version > 0 && <RecHistory id={r.id} />}</>
}
function Work({ r, mine }: { r: Rec; mine: boolean }) {
  const list = r.data.checklist ?? [], d = useDraft('run-' + r.id, () => ({ items: {} as Record<string, Item>, note: '', fault: '', photos: [] as Photo[], broken: false })), v = d.value, live = useRef(v.items), [err, setErr] = useState(''); live.current = v.items
  const set = (id: string, p: Partial<Item>) => { const o = live.current[id] ?? { note: '', photos: [] }; live.current = { ...live.current, [id]: { ...o, ...p } }; d.set({ items: live.current }); setErr('') }
  const left = list.filter((c) => v.items[c.id]?.ok === undefined).length, bad = list.filter((c) => v.items[c.id]?.ok === false).length
  const done = async () => {
    if (left) return setErr(left === 1 ? 'נשאר סעיף אחד לא מסומן.' : `נשארו ${left} סעיפים לא מסומנים.`)
    const fault = v.broken ? v.fault.trim() : ''
    if (v.broken && !fault) return setErr('כתוב מה התקלה, או בטל את הסימון.')
    const items = Object.fromEntries(list.map((c) => { const { ok, note, photos } = v.items[c.id]; return [c.id, ok ? { ok } : { ok, note: note.trim(), photos }] }))
    if (r.data.need_photo && !v.photos.length && !Object.values(items).some((x) => x.photos?.length)) return setErr('חסרה תמונה. צלם ולחץ שוב.')
    try { await save(r.id, { run: { id: crypto.randomUUID(), items, note: v.note.trim(), fault, photos: v.photos } }, r) } catch { return setErr('לא הצלחנו לשמור במכשיר. נסה שוב.') }
    d.done(); celebrate(); toast(navigator.onLine ? 'הביצוע אושר והמנהל קיבל הודעה' : 'נשמר במכשיר. יישלח כשיחזור החיבור.')
  }
  return <>
    {list.length > 0 && <Section title={`רשימת בדיקה (${list.length - left} מתוך ${list.length})`} action={left > 0 ? <button className="link" onClick={() => { const all = { ...live.current }; for (const c of list) if (all[c.id]?.ok === undefined) all[c.id] = { note: all[c.id]?.note ?? '', photos: all[c.id]?.photos ?? [], ok: true }; live.current = all; d.set({ items: all }); setErr('') }}>{left < list.length ? 'כל השאר תקין' : 'הכול תקין'}</button> : undefined}>
      <div className="card">{list.map((c) => { const x = v.items[c.id]; return <div key={c.id} className="run-item"><b>{c.text}</b><div className="ok-bad" role="group" aria-label={c.text}><button type="button" className="chip" aria-pressed={x?.ok === true} onClick={() => set(c.id, { ok: true })}>תקין</button><button type="button" className="chip fault" aria-pressed={x?.ok === false} onClick={() => set(c.id, { ok: false })}>תקול</button></div>
        {x?.ok === false && <div className="sec more"><F label="מה התקלה?"><input value={x.note} maxLength={500} onChange={(e) => set(c.id, { note: e.target.value })} /></F><PhotoPicker rec={r.id} data={{ photos: x.photos }} onData={(p) => set(c.id, { photos: p.photos ?? [] })} live={!!r.data.need_photo} label="תמונה של התקלה" max={4} /></div>}</div> })}</div></Section>}
    <div className="card pad"><F label="הערות"><textarea value={v.note} onChange={(e) => d.set({ note: e.target.value })} /></F>
      <Check label={list.length ? 'יש תקלה נוספת שלא ברשימה' : 'נמצאה תקלה'} checked={v.broken} onChange={(broken) => d.set({ broken })} />{v.broken && <F label="מה התקלה?" hint="תיפתח משימת טיפול נפרדת"><textarea value={v.fault} onChange={(e) => d.set({ fault: e.target.value })} /></F>}
      <PhotoPicker rec={r.id} data={{ photos: v.photos }} onData={(p) => { d.set({ photos: p.photos ?? [] }); setErr('') }} live={!!r.data.need_photo} label={r.data.need_photo ? 'תמונה (חובה)' : 'תמונה'} />
      {bad > 0 && <p className="sub">{bad === 1 ? 'תיפתח משימת טיפול לתקלה אחת.' : `ייפתחו משימות טיפול ל-${bad} תקלות.`}</p>}{!mine && <p className="sub">האחראי היום הוא מישהו אחר. האישור יירשם על שמך.</p>}
      <Err>{err}</Err><button className="btn main big" onClick={done}>ביצעתי</button></div></>
}
function Swap({ def, day, now }: { def: Rec; day: string; now: string }) {
  const m = useMeta()
  return <div className="card pad"><Pick label="מחליף להיום" value={now} onChange={(id) => { if (id) void send(def, { data: { roster: { ...def.data.roster, [day]: id } } }, 'האחראי להיום הוחלף') }} options={m.people.filter((p) => p.active).map((p) => [p.id, p.full_name])} /></div>
}

// ───────────── ההגדרה ─────────────

export function RoutineView({ r }: { r: Rec }) {
  const m = useMeta(), name = useName(), d = r.data, boss = has(m, 'task'), now = today(), days = nextDays(r, now, 14)
  return <><PendingNote id={r.id} />
    <div className="card pad"><div><h1>{r.title}</h1>{r.status === 'paused' && <p style={{ marginTop: 8 }}><span className="tag">מושהית</span></p>}</div>{r.body && <p className="pre">{r.body}</p>}
      <dl><dt>ימים</dt><dd>{d.days!.length === 7 ? 'כל יום' : d.days!.map((x) => DAYS[x]).join(', ')}</dd><dt>שעות</dt><dd>{d.start}, ולא יאוחר מ-{d.due_time}</dd><dt>אחראי</dt><dd>{r.assignees.map(name).join(', ')}{r.assignees.length > 1 && <><br /><small>{ROTA[d.rota!]}</small></>}</dd><dt>טיפול בתקלות</dt><dd>{d.fix_to ? name(d.fix_to) : 'מי שהגדיר את הפעולה'}</dd>{d.need_photo && <><dt>תמונה</dt><dd>חובה</dd></>}</dl>
      {!!d.checklist?.length && <div><h2>רשימת בדיקה</h2><ol className="pre">{d.checklist.map((c) => <li key={c.id}>{c.text}</li>)}</ol></div>}</div>
    {r.status === 'active' && days.length > 0 && <Section title="תורנות לשבועיים הקרובים"><div className="card">{days.map((x) => { const duty = dutyOn(m, r, x) ?? '', swapped = !!d.roster?.[x]; return <div key={x} className="row"><span className="grow"><b>{fmtDate(x)}</b>{swapped && <span className="sub">הוחלף</span>}</span>
      {boss ? <select aria-label={'אחראי ' + fmtDate(x)} style={{ width: 'auto', maxWidth: '55%' }} value={duty} onChange={(e) => void send(r, { data: { roster: { ...d.roster, [x]: e.target.value } } }, 'התורנות עודכנה')}>{m.people.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select> : name(duty)}</div> })}</div></Section>}
    <div className="btns"><button className="btn" onClick={() => go('routines?v=history&r=' + r.id)}>היסטוריית הביצוע</button>{boss && <><button className="btn" onClick={() => go(`r/${r.id}/edit`)}>עריכה</button><button className="btn" onClick={() => void send(r, { status: r.status === 'active' ? 'paused' : 'active' }, r.status === 'active' ? 'הפעולה הושהתה' : 'הפעולה הופעלה')}>{r.status === 'active' ? 'השהה' : 'הפעל'}</button>
      <button className="btn danger" onClick={() => { if (confirm(`למחוק את "${r.title}"? הפעולה לא תיפתח יותר. היסטוריית הביצועים נשמרת.`)) { void send(r, { deleted: true }, 'נמחק'); go('routines?v=set', true) } }}>מחיקה</button></>}</div>
    {r.version > 0 && <RecHistory id={r.id} />}</>
}

type V = Pick<Rec, 'title' | 'body' | 'assignees' | 'on_date' | 'data'> & { id: string; seen: Rec | null }
export function RoutineForm({ rec }: { rec?: Rec }) {
  const m = useMeta(), name = useName(), d = useDraft<V>(rec ? 'edit-' + rec.id : 'new-routine', () => rec ? { ...rec, seen: rec } : { id: crypto.randomUUID(), seen: null, title: '', body: '', assignees: [], on_date: today(), data: { days: [0, 1, 2, 3, 4], start: '08:00', due_time: '10:00', rota: 'day', checklist: [] } })
  const v = d.value, x = v.data, [item, setItem] = useState(''), [err, setErr] = useState(''), data = (p: RecordData) => d.set({ data: { ...x, ...p } }), list = x.checklist ?? []
  if (!has(m, 'task')) return <Err>רק מנהל יכול להגדיר פעולה חוזרת.</Err>
  const split = (t: string) => t.split('\n').map((s) => s.trim()).filter(Boolean).map((s) => ({ id: crypto.randomUUID(), text: s })), people = m.people.filter((p) => p.active || v.assignees.includes(p.id))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!v.title.trim()) return setErr('חסר שם לפעולה.')
    if (!x.days?.length) return setErr('בחר באילו ימים הפעולה מתבצעת.')
    if (!x.start || !x.due_time || x.due_time <= x.start) return setErr('השעה האחרונה לביצוע צריכה להיות אחרי שעת הביצוע.')
    if (!v.assignees.length) return setErr('בחר מי אחראי על הפעולה.')
    const { days, start, due_time, need_photo, fix_to } = x, after: Patch = { title: v.title.trim(), body: v.body.trim(), assignees: v.assignees, on_date: v.on_date ?? today(), data: { days, start, due_time, need_photo: !!need_photo, fix_to: fix_to || null, rota: v.assignees.length > 1 ? (x.rota === 'fixed' ? 'day' : x.rota) : 'fixed', checklist: [...list, ...split(item)].filter((c) => c.text.trim()) } }
    const patch = v.seen ? diffPatch(v.seen, after) : { ...after, kind: 'routine' as const, status: 'active', team_id: null }
    if (v.seen && !Object.keys(patch).length) { d.done(); return back() }
    try { await save(v.id, patch, v.seen) } catch { return setErr('לא הצלחנו לשמור במכשיר. הטיוטה שלך לא נמחקה.') }
    d.done(); toast(navigator.onLine ? 'הפעולה נשמרה' : 'נשמר במכשיר. יישלח כשיחזור החיבור.'); if (v.seen) back(); else go('r/' + v.id, true)
  }
  return <form className="sec" style={{ gap: 16 }} onSubmit={submit}><DraftNote d={d} /><div className="card pad">
    <F label="שם הפעולה"><input value={v.title} maxLength={200} autoFocus={!rec} placeholder="לדוגמה: בדיקת מצלמות המתחם" onChange={(e) => d.set({ title: e.target.value })} /></F>
    <F label="מה צריך לעשות?"><textarea value={v.body} onChange={(e) => d.set({ body: e.target.value })} /></F>
    <Chips label="באילו ימים" options={DAYS.map((t, i) => [String(i), t])} value={(x.days ?? []).map(String)} onChange={(k) => data({ days: toggle((x.days ?? []).map(String), k).map(Number).sort() })} />
    <div className="two"><F label="שעת ביצוע" hint="אז נשלחת ההתראה לאחראי"><input type="time" value={x.start ?? ''} onChange={(e) => data({ start: e.target.value })} /></F><F label="לא יאוחר מ" hint="אם לא אושר, תזכורת לאחראי והתראה למנהל"><input type="time" value={x.due_time ?? ''} onChange={(e) => data({ due_time: e.target.value })} /></F></div>
    <Chips label="מי אחראי" options={people.map((p) => { const i = v.assignees.indexOf(p.id); return [p.id, v.assignees.length > 1 && i >= 0 ? `${i + 1}. ${p.full_name}` : p.full_name] })} value={v.assignees} onChange={(id) => d.set({ assignees: toggle(v.assignees, id) })} />
    {v.assignees.length > 1 && <><Chips label="תורנות" options={[['day', ROTA.day], ['week', ROTA.week]]} value={x.rota === 'week' ? 'week' : 'day'} onChange={(rota) => data({ rota })} /><p className="sub">הסדר: {v.assignees.map(name).join(', ')}. מי שמסומן כלא זמין מדולג. אפשר להחליף ליום מסוים אחרי השמירה.</p></>}
    <fieldset className="f"><legend>רשימת בדיקה</legend>{list.map((c) => <div key={c.id} className="line"><input aria-label="סעיף" value={c.text} maxLength={200} onChange={(e) => data({ checklist: list.map((y) => (y.id === c.id ? { ...y, text: e.target.value } : y)) })} /><button type="button" className="link" aria-label={'הסר את ' + c.text} onClick={() => data({ checklist: list.filter((y) => y.id !== c.id) })}>הסר</button></div>)}
      <textarea aria-label="סעיפים חדשים" placeholder={'מצלמת שער ראשי\nמצלמת חניון'} value={item} style={{ minHeight: 80 }} onChange={(e) => setItem(e.target.value)} /><small>כל שורה היא סעיף. אפשר להדביק רשימה שלמה.</small><button type="button" className="btn" disabled={!item.trim()} onClick={() => { data({ checklist: [...list, ...split(item)] }); setItem('') }}>הוסף לרשימה</button></fieldset>
    <Pick label="מי מטפל בתקלות" value={x.fix_to ?? ''} onChange={(fix_to) => data({ fix_to })} empty="אני" options={people.map((p) => [p.id, p.full_name])} />
    <Check label="חובה לצרף תמונה" checked={!!x.need_photo} onChange={(need_photo) => data({ need_photo })} />
    <F label="מתחיל בתאריך"><input type="date" required value={v.on_date ?? ''} onChange={(e) => d.set({ on_date: e.target.value })} /></F></div>
    <Err>{err}</Err><button className="btn main big">שמור</button></form>
}
