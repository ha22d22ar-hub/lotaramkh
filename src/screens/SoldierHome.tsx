import { useState } from 'react'
import { celebrate } from '../fx'
import { isShort } from '../lib/metrics'
import { GreetPick } from '../Greet'
import { addDays, parse, today } from '../lib/dates'
import { appCfg, desks, GREETS, guestDesks, isLate, isOpen, seesClearance, soldierReports, stockEditor, taskGiver, teamNames } from '../lib/model'
import { addPhoto } from '../lib/photos'
import { save, useStore } from '../lib/store'
import { byDue, dueText } from '../lib/tasks'
import type { FileRef, Patch, Photo, Rec } from '../lib/types'
import { isStale } from '../lib/textile'
import { go } from '../nav'
import { PhotoPicker } from '../Photos'
import { VoicePicker } from '../Voice'
import { PushCard } from '../Push'
import { DraftNote, Err, F, RecList, Section, toast, useDraft, useMeta } from '../ui'
import { KIND, WHO } from './Cleaning'
import { ICONS } from './Menu'
import { myRuns } from './Routines'

const svg = (d: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
const FRESH = 10 * 60_000, CAMERA = 'M4 8h4l2-3h4l2 3h4v11H4zM12 10a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7', TASK = 'M4 6h9M4 12h7M4 18h7M18 12v8M14 16h8', WARN = 'M12 4l9 16H3zM12 10v4M12 17v.5'
const send = async (r: Rec, patch: Patch, msg: string) => { try { await save(r.id, patch, r); toast(navigator.onLine ? msg : msg + '. יישלח כשיחזור החיבור.'); return true } catch { toast('לא הצלחנו לשמור במכשיר. נסה שוב.'); return false } }

/** מסך הבית של חייל: רק מה שקשור אליו */
export function SoldierHome() {
  const { records } = useStore(), m = useMeta(), all = [...records.values()], now = today(), me = m.me.id, a = appCfg(m), team = teamNames(m, m.me)
  const mine = all.filter((r) => isOpen(r) && !r.data.routine && r.assignees.includes(me)).sort(byDue)
  const isToday = (r: Rec) => !r.due_date || r.due_date <= now || r.status === 'in_progress' || !r.data.acks?.[me]
  const jobs = mine.filter(isToday), next = mine.filter((r) => !isToday(r)), duty = myRuns(all, m)
  const done = all.filter((r) => r.kind === 'task' && r.status === 'done' && r.done_date === now && r.assignees.includes(me))
  const c = m.settings.cleaning?.value, day = c && m.cleaning?.day === now ? c.days[parse(now).getDay()] : undefined
  // כשרשימת הבנים או הבנות עוד ריקה אי אפשר לדעת של מי המסדר, ולכן הוא מוצג לכולם
  const clean = day && m.cleaning && (m.cleaning.mark || day.who === 'all' || !c![day.who].length || c![day.who].includes(me)) ? day : undefined
  const meetings = all.filter((r) => r.kind === 'meeting' && r.status === 'planned' && r.on_date! >= now && r.on_date! <= addDays(now, m.settings.alerts.value.meetings_ahead_days)).sort((x, y) => (x.on_date! + (x.data.time ?? '')).localeCompare(y.on_date! + (y.data.time ?? '')))
  const returned = all.filter((r) => r.kind === 'report' && r.status === 'returned' && r.created_by === me)
  const stale = all.filter((r) => isStale(r, m.settings.textile.value.stale_days) && (r.assignees.includes(me) || r.created_by === me))
  const editor = stockEditor(m, m.me.team_id), low = editor ? all.filter((r) => isShort(r) && r.team_id === m.me.team_id) : []
  const n = jobs.length + duty.length + (clean && !m.cleaning?.done ? 1 : 0) + (m.musters?.filter((x) => !x.sent).length ?? 0)

  const textile = team.includes('טקסטיל')
  const links: [string, string, string, number?][] = [
    ...soldierReports(m).map(([k, t]): [string, string, string] => [k === 'tzelem' ? k : 'new/report?type=' + k, t, '']),
    ...desks(m).map((t): [string, string, string] => ['desk?t=' + t.id, 'החתמות ' + t.name, ICONS.signouts]), ...guestDesks(m).map((t): [string, string, string] => ['guests?t=' + t.id, 'החתמות חוץ, ' + t.name, ICONS.signouts]),
    ...(taskGiver(m) ? [['new/task', 'משימה לחיילי הצוות', TASK]] as [string, string, string][] : []),
    ...(editor ? [['list/inventory', 'מלאי', '']] as [string, string, string][] : []), ...(seesClearance(m) ? [['clearances', 'סטטוס סיווגים', '']] as [string, string, string][] : []),
    ['schedule', 'הלו״ז שלי', ''], ['signouts', 'הציוד שלי', '', m.signouts?.mine], ['messages/new', 'הודעה למפקדים', ''], ['fault', 'יש תקלה או חסר', WARN],
  ]
  return <>
    <div className="hero"><div><h2>שלום {m.me.full_name.split(' ')[0]}</h2><p className="say">{GREETS[m.me.greet ?? 'name'].say}</p>
      <p style={{ marginTop: 4 }}>{[team, n ? (n === 1 ? 'דבר אחד מחכה לך' : `${n} דברים מחכים לך`) : 'אין כלום פתוח להיום'].filter(Boolean).join(', ')}</p></div></div>
    {a.banner && <div className="note"><span style={{ whiteSpace: 'pre-line' }}>{a.banner}</span></div>}
    {!m.me.greet && <GreetPick />}
    {!!m.signouts?.confirm && <div className="ask"><b>החזרת ציוד</b><span>{m.signouts.confirm === 1 ? 'פריט אחד ממתין' : `${m.signouts.confirm} פריטים ממתינים`} לאישור שלך.</span><button className="btn main" onClick={() => go('signouts')}>בדוק ואשר</button></div>}
    {!!m.signouts?.desk && desks(m).length > 0 && <div className="ask"><b>החזרת ציוד, {desks(m)[0].name}</b><span>{m.signouts.desk === 1 ? 'פריט אחד ממתין' : `${m.signouts.desk} פריטים ממתינים`} לאישור שלך.</span><button className="btn main" onClick={() => go('desk?t=' + desks(m)[0].id)}>בדוק ואשר</button></div>}
    <Section title="מה עליי היום">
      {duty.map((x) => <Job key={x.id} r={x.r} late={x.state === 'late'} when={x.state === 'late' ? `היה צריך לבצע עד ${x.r.data.due_time}` : `בין ${x.r.data.start} ל־${x.r.data.due_time}`} />)}
      {jobs.map((r) => <Job key={r.id} r={r} late={isLate(r)} when={r.due_date ? `${isLate(r) ? 'באיחור, היה עד' : 'עד'} ${r.due_date === now ? ['היום', r.data.due_time].filter(Boolean).join(' בשעה ') : dueText(r)}` : 'בלי תאריך יעד'} />)}
      {clean && <button className="card pad job" onClick={() => go('musters')}><b>היום {KIND[clean.kind]}</b><span className="sub">{[WHO[clean.who], clean.place].filter(Boolean).join(', ')}. {m.cleaning!.done ? 'נעשה.' : m.cleaning!.mark ? `צריך לסמן שנעשה עד ${clean.due}.` : `לסיים עד ${clean.due}.`}</span></button>}
      {m.musters?.map((x) => x.mark && !x.sent ? <button key={x.id} className="card pad job" onClick={() => go('musters')}><b>{x.title}</b><span className="sub">היום{x.at && ` בשעה ${x.at}`}. צריך לסמן מי לא הגיע.</span></button>
        : <div key={x.id} className="card pad job"><b>היום יש {x.title}</b><span className="sub">{x.at && `בשעה ${x.at}. `}{x.mark && 'הדיווח נשלח.'}</span></div>)}
      {done.map((r) => <Done key={r.id} r={r} />)}
      {!n && !done.length && <div className="card pad job"><b>אין לך משימות להיום</b><span className="sub">משימה חדשה תופיע כאן ותגיע כהתראה.</span></div>}
    </Section>
    {returned.length > 0 && <Section title="דוחות שהוחזרו אליך לתיקון"><RecList items={returned} empty="" /></Section>}
    {stale.length > 0 && <Section title="עבודות שעדיין בביצוע: הושלמו?"><RecList items={stale} empty="" max={5} /></Section>}
    <PushCard quiet />
    <div className="menu mine">
      {textile && <button className="btn main wide" onClick={() => go('new/textile')}>{svg(ICONS['list/textile'])}תיעוד עבודת טקסטיל</button>}
      {links.filter(([k]) => !a.who[k]).map(([to, t, i, k]) => <button key={to} className="btn" onClick={() => go(to)}>{svg(i || ICONS[to])}{a.names[to] || t}{!!k && <i aria-label={`${k} חתומים עליך`}>{k}</i>}</button>)}
    </div>
    {next.length > 0 && <Section title="בימים הקרובים"><RecList items={next} empty="" max={5} /></Section>}
    {meetings.length > 0 && <Section title="הפגישות שלי"><RecList items={meetings} empty="" max={5} /></Section>}
    {low.length > 0 && <Section title={`חוסרים במלאי של הצוות (${low.length})`}><RecList items={low} empty="" max={3} /><button className="btn" onClick={() => go('shortages')}>רשימת חוסרים והזמנה</button></Section>}
  </>
}

/** משימה או פעולה יומית, עם סיום בלחיצה אחת. מה שיש בו רשימת סעיפים נפתח למילוי. */
function Job({ r, when, late }: { r: Rec; when: string; late: boolean }) {
  const m = useMeta(), run = !!r.data.routine, d = useDraft('home-' + r.id, () => ({ photos: [] as Photo[] })), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const photos = d.value.photos, list = r.data.checklist ?? [], open = run ? list.length > 0 : list.some((c) => !c.done), fresh = !run && !r.data.acks?.[m.me.id]
  const need = r.data.need_photo && !photos.length && !(r.data.log ?? []).some((x) => x.photos?.length)
  const take = async (f?: File) => {
    if (!f) return
    if (r.data.need_photo && f.lastModified < Date.now() - FRESH) return setErr('זו תמונה ישנה. צריך לצלם עכשיו.')
    setBusy(true); setErr('')
    try { d.set({ photos: [...photos, (await addPhoto(f, 'product')).photo] }) } catch (e) { console.error(e); setErr('לא הצלחנו לפתוח את התמונה. נסה לצלם שוב.') } finally { setBusy(false) }
  }
  const finish = async () => {
    if (need) return setErr('חסרה תמונה. צלם את מה שבוצע ולחץ שוב.')
    const id = crypto.randomUUID()
    if (await send(r, run ? { run: { id, items: {}, note: '', fault: '', photos } } : { status: 'done', done_date: today(), ...(photos.length && { log_add: [{ id, text: '', photos }] }) }, 'כל הכבוד, נרשם שבוצע')) { d.done(); celebrate() }
  }
  return <div className="card pad job"><button className="link title" onClick={() => go('r/' + r.id)}>{r.title}</button>
    <span className={'sub' + (late ? ' late' : '')}>{r.data.priority === 'urgent' && 'דחוף. '}{when}</span>
    {r.data.review_note && <span className="late">הוחזרה לתיקון: {r.data.review_note}</span>}
    <Err>{err}</Err>
    {open ? <button className="btn main" onClick={() => go('r/' + r.id)}>{run ? 'לביצוע ואישור' : 'פתח וסמן סעיפים'}</button>
      : <div className="btns"><button className="btn main" disabled={busy} onClick={finish}>ביצעתי</button>
        <label className="btn file cam" title="צילום">{svg(CAMERA)}{photos.length > 0 && <i>{photos.length}</i>}<input type="file" accept="image/*" aria-label={`צלם תמונה: ${r.title}`} capture={r.data.need_photo ? 'environment' : undefined} disabled={busy || photos.length >= 8} onChange={(e) => { void take(e.target.files?.[0]); e.target.value = '' }} /></label></div>}
    {fresh && <button className="btn" onClick={() => send(r, { ack: true }, 'הקבלה אושרה')}>קיבלתי, אבצע בהמשך</button>}</div>
}

function Done({ r }: { r: Rec }) {
  const { pending } = useStore(), wait = pending.has(r.id)
  return <div className="note ok"><b>{r.title}: בוצע</b><span>{wait ? 'שמור בטלפון, ויישלח כשתהיה קליטה.' : r.approved_by ? 'הביצוע אושר.' : 'העדכון נשלח.'}</span>
    <div className="btns"><button className="btn" onClick={() => go('r/' + r.id)}>פרטים</button>{!r.data.routine && !r.approved_by && <button className="btn" onClick={() => send(r, { status: 'in_progress' }, 'המשימה נפתחה שוב')}>ביטול, עוד לא בוצע</button>}</div></div>
}

/** דיווח קצר: תמונה ומשפט אחד, שמגיע למפקד הצוות ולמנהל המחלקה */
export function FaultForm() {
  const m = useMeta(), d = useDraft('fault', () => ({ id: crypto.randomUUID(), text: '', photos: [] as Photo[], thumb: '', voice: undefined as FileRef | undefined })), v = d.value, [err, setErr] = useState(''), [rec, setRec] = useState(false)
  const submit = async () => {
    const text = v.text.trim() || (v.voice ? 'הדיווח בהקלטה' : ''); if (!text) return setErr('כתוב במשפט אחד מה התקלה או מה חסר, או הקלט.')
    try { await save(v.id, { kind: 'doc', title: 'תקלה או חסר: ' + text.split('\n')[0].slice(0, 60), body: text, status: 'recorded', team_id: m.me.team_id, on_date: today(), assignees: [m.me.id], data: { fault_report: true, photos: v.photos, ...(v.voice && { files: [v.voice] }), ...(v.thumb && { thumb: v.thumb }) } }, null) } catch { return setErr('לא הצלחנו לשמור במכשיר. נסה שוב.') }
    d.done(); toast(navigator.onLine ? 'הדיווח נשלח למפקדים' : 'נשמר במכשיר. יישלח כשיחזור החיבור.'); go('', true)
  }
  return <><DraftNote d={d} /><form className="card pad" onSubmit={(e) => { e.preventDefault(); void submit() }}>
    <F label="מה התקלה או מה חסר?" hint="משפט אחד מספיק. כדאי לכתוב גם איפה."><textarea rows={3} maxLength={1000} value={v.text} onChange={(e) => { d.set({ text: e.target.value }); setErr('') }} /></F>
    <VoicePicker rec={v.id} value={v.voice} onChange={(voice) => { d.set({ voice }); setErr('') }} onBusy={setRec} />
    <PhotoPicker rec={v.id} data={{ photos: v.photos, thumb: v.thumb }} onData={(p) => d.set({ photos: p.photos ?? [], ...(p.thumb !== undefined && { thumb: p.thumb }) })} label="תמונה" max={4} />
    <Err>{err}</Err><button className="btn main big" disabled={rec}>שלח למפקדים</button></form></>
}
