import { useEffect, useState } from 'react'
import { fmtDate, fmtTime, today } from '../lib/dates'
import { GUEST_KINDS, access, awaitingAccess, canAdd, canApprove, canDelete, has, isLate, isOpen, KINDS, PRIORITIES, REPEATS, toApprove, unacked, withTeam } from '../lib/model'
import { openFile } from '../lib/photos'
import { save, useStore } from '../lib/store'
import { lateBy } from '../lib/tasks'
import type { LogEntry, Patch, Photo, Rec } from '../lib/types'
import { celebrate } from '../fx'
import { go } from '../nav'
import { PhotoPicker } from '../Photos'
import { Chips, Err, F, Section, Status, toast, toggle, useDraft, useMeta, useName } from '../ui'
import { Ask, PendingNote, RecHistory } from './RecordView'
import { Photos, PhotoView } from './Textile'
import { LinkedFiles } from './Library'

export function TaskView({ r, ack }: { r: Rec; ack: boolean }) {
  const m = useMeta(), name = useName(), { records } = useStore(), me = m.me.id, d = r.data, mode = access(m, r), boss = canApprove(m, r), mine = r.assignees.includes(me), open = isOpen(r)
  const [asking, setAsking] = useState<'' | 'delete' | 'return' | 'cancel'>('')
  const put = async (patch: Patch, msg: string) => { try { await save(r.id, patch, r); toast(navigator.onLine ? msg : msg + '. יישלח כשיחזור החיבור.'); return true } catch { toast('לא הצלחנו לשמור במכשיר. נסה שוב.'); return false } }
  const need = mine && open && !d.acks?.[me], accept = () => put({ ack: true }, 'הקבלה אושרה')
  // הגעה מכפתור "אישור קבלה" שבהתראה
  useEffect(() => { if (ack) { if (need) void accept(); history.replaceState(null, '', '#/r/' + r.id) } }, [])
  const wait = has(m, 'task') ? awaitingAccess(m, r) : [], miss = unacked(r), act = mode !== 'read' && open, list = d.checklist ?? []
  return <>
    <PendingNote id={r.id} />
    {need && <div className="ask"><b>קיבלת משימה חדשה</b><span>{r.title}{r.due_date && `, עד ${fmtDate(r.due_date)} ${d.due_time ?? ''}`}</span><button className="btn main big" onClick={accept}>אישור קבלה</button></div>}
    {open && d.review_note && <div className="note bad"><b>הוחזרה לתיקון:</b> {d.review_note}</div>}
    <div className="card pad">
      <div><h1>{r.title}</h1><p style={{ marginTop: 8 }} className="chips"><Status r={r} />{isLate(r) && <span className="tag late-tag">באיחור {lateBy(r)}</span>}
        {d.priority !== 'normal' && d.priority && <span className={'tag pr-' + d.priority}>{PRIORITIES[d.priority]}</span>}{r.sensitive && <span className="tag bad">מידע רגיש</span>}{r.approved_by && <span className="tag done">אושרה</span>}</p></div>
      <p className="pre">{r.body}</p>
      <dl>
        <dt>גמר ביצוע</dt><dd>{r.due_date ? `${fmtDate(r.due_date)} ${d.due_time ?? ''}` : 'לא נקבע'}</dd>
        {r.on_date && <><dt>התחלה</dt><dd>{fmtDate(r.on_date)}</dd></>}
        {r.done_date && <><dt>בוצע</dt><dd>{fmtDate(r.done_date)} {d.done_time}{d.done_phone && <small className="late"> דווח באיחור. לפי הטלפון בוצע ב-{fmtTime(d.done_phone)}</small>}</dd></>}
        <dt>מבצעים</dt><dd>{d.whole_team && <>{m.teams.find((t) => t.id === r.team_id)?.name ?? 'צוות שלם'}<br /></>}{r.assignees.map((a) => <span key={a} className="who">{name(a)}{d.acks?.[a] ? <small className="new"> ✓ אישר קבלה</small> : open && <small className="late"> עוד לא אישר</small>}</span>)}{d.guests?.map((g) => <span key={g.name} className="who">{g.name}<small className="sub"> {GUEST_KINDS[g.kind]}, לא באפליקציה</small></span>)}</dd>
        {d.repeat && <><dt>חוזרת</dt><dd>{REPEATS[d.repeat]}{d.repeated && ' (המופע הבא כבר נפתח)'}</dd></>}
        {r.approved_by && <><dt>אושר על ידי</dt><dd>{name(r.approved_by)}, {fmtTime(r.approved_at)}</dd></>}
      </dl>
      {!!d.photos?.length && <Photos r={r} />}
      {!!d.files?.length && <div><h2>קבצים</h2>{d.files.map((f) => <button key={f.id} className="link" style={{ display: 'block' }} onClick={() => openFile(r.id, f).catch(() => toast('הקובץ לא זמין כרגע. נסה שוב כשיש חיבור.'))}>{f.name}</button>)}</div>}
      {!!d.links?.length && <div><h2>קשור ל</h2>{d.links.map((id) => { const x = records.get(id); return x ? <button key={id} className="link" style={{ display: 'block' }} onClick={() => go('r/' + id)}>{KINDS[x.kind].one}: {x.title}</button> : <p key={id} className="sub">פריט מקושר שלא פתוח לך</p> })}</div>}
      {list.length > 0 && <fieldset className="f"><legend>סעיפים ({list.filter((c) => c.done).length} מתוך {list.length})</legend>{list.map((c) => <label key={c.id} className="check item"><input type="checkbox" disabled={!act} checked={!!c.done} onChange={(e) => put({ checks: { [c.id]: e.target.checked } }, e.target.checked ? 'הסעיף סומן' : 'הסימון הוסר')} />
        <span>{c.text}{(c.who || c.done) && <small className="sub"> {c.done ? `✓ ${name(c.by)}, ${fmtTime(c.at)}` : name(c.who)}</small>}</span></label>)}</fieldset>}
    </div>
    {wait.length > 0 && <div className="note"><span>{wait.map(name).join(', ')} עוד לא רואה את המשימה. מילואימניק צריך אישור שלך.</span><button className="btn" onClick={() => put({ shared_with: [...r.shared_with, ...wait] }, 'הצפייה אושרה')}>אשר צפייה</button></div>}
    {boss && open && miss.length > 0 && !need && <p className="sub">עוד לא אישרו קבלה: {miss.map(name).join(', ')}. מי שלא יאשר יקבל תזכורת.</p>}
    {!need && canAdd(m, r).length > 0 && <AddMates key={r.assignees.length} r={r} put={put} />}
    {act && !need && <Work key={r.status} r={r} put={put} boss={boss} left={list.filter((c) => !c.done).length} />}
    {boss && toApprove(r) && <div className="card pad"><h2>בדיקת הביצוע</h2><p className="sub">הביצוע והתמונות ביומן למטה.</p><div className="btns"><button className="btn main" onClick={() => put({ approve: true }, 'הביצוע אושר')}>אשר ביצוע</button><button className="btn" onClick={() => setAsking('return')}>החזר עם הערה</button></div></div>}
    {boss && r.approved_by && asking !== 'return' && <button className="btn" onClick={() => setAsking('return')}>פתח מחדש עם הערה</button>}
    {asking === 'return' && <Ask label="מה צריך לתקן?" ok="החזר למבצע" onCancel={() => setAsking('')} onOk={(t) => { setAsking(''); void put({ status: 'in_progress', data: { review_note: t } }, 'המשימה הוחזרה') }} />}

    <LinkedFiles id={r.id} />
    <Section title="יומן ביצוע"><div className="card tl">{[...(d.log ?? [])].reverse().map((e) => <Entry key={e.id} r={r} e={e} />)}{!d.log?.length && <p className="empty">היומן יתמלא אחרי השליחה לשרת.</p>}</div></Section>

    {(mode === 'full' || mode === 'own' || canDelete(m, r)) && <div className="btns">
      {(mode === 'full' || mode === 'own') && <button className="btn" onClick={() => go(`r/${r.id}/edit`)}>{mode === 'own' && !mine && open ? 'שינוי המועד או פרטים' : 'עריכה'}</button>}
      {boss && d.repeat && !d.repeated && <button className="btn" onClick={() => put({ data: { repeat: null } }, 'המשימה לא תיפתח שוב')}>עצור חזרה</button>}
      {(mode === 'full' || mode === 'own') && open && <button className="btn" onClick={() => setAsking('cancel')}>ביטול המשימה</button>}
      {canDelete(m, r) && <button className="btn danger" onClick={() => setAsking('delete')}>מחיקה</button>}</div>}
    {asking === 'cancel' && <div className="note bad"><span>לבטל את "{r.title}"? המבצעים יקבלו הודעה, והמשימה תישאר בהיסטוריה.</span><div className="btns"><button className="btn danger" onClick={() => { setAsking(''); void put({ status: 'cancelled' }, 'המשימה בוטלה') }}>בטל משימה</button><button className="btn" onClick={() => setAsking('')}>השאר</button></div></div>}
    {asking === 'delete' && <div className="note bad"><span>למחוק את "{r.title}"? המחיקה תירשם ביומן הביקורת, והמנהל יוכל לשחזר.</span>
      <div className="btns"><button className="btn danger" onClick={() => { void put({ deleted: true }, 'נמחק'); go('list/task', true) }}>מחק</button><button className="btn" onClick={() => setAsking('')}>השאר</button></div></div>}
    <p className="sub">נפתחה על ידי {name(r.created_by)}, {fmtTime(r.created_at)}.</p>
    {r.version > 0 && <RecHistory id={r.id} />}
  </>
}

function AddMates({ r, put }: { r: Rec; put: (p: Patch, m: string) => Promise<boolean> }) {
  const m = useMeta(), [on, set] = useState<string[]>([])
  return <details className="card pad"><summary>הוספת חיילים למשימה</summary><div className="sec" style={{ gap: 14 }}>
    <Chips label="את מי לצרף" options={canAdd(m, r).map((p) => [p.id, withTeam(m, p)])} value={on} onChange={(x) => set(toggle(on, x))} />
    <button className="btn main" disabled={!on.length} onClick={() => void put({ assignees: [...r.assignees, ...on] }, on.length === 1 ? 'החייל צורף למשימה' : 'החיילים צורפו למשימה')}>צרף למשימה</button><p className="sub">מי שמצורף מקבל התראה. אפשר לצרף חיילים מכל הצוותים. להוריד מישהו יכול רק מפקד.</p></div></details>
}

const NEXT: [string, string][] = [['in_progress', 'התחלתי'], ['waiting_material', 'ממתין לחומר'], ['waiting_approval', 'ממתין לאישור']]
function Work({ r, put, boss, left }: { r: Rec; put: (p: Patch, m: string) => Promise<boolean>; boss: boolean; left: number }) {
  const m = useMeta(), d = useDraft('progress-' + r.id, () => ({ text: '', photos: [] as Photo[] })), v = d.value, [err, setErr] = useState('')
  const has = !!v.text.trim() || v.photos.length > 0, needPhoto = r.data.need_photo && !boss && !v.photos.length && !(r.data.log ?? []).some((x) => x.photos?.length)
  const send = async (status: string | null, msg: string) => {
    if (status === 'done' && needPhoto) return setErr('חסרה תמונת סיום. צלם את מה שבוצע ולחץ שוב.')
    if (status) d.done(); else d.reset()
    const ok = await put({ ...(status && status !== r.status && { status }), ...(status === 'done' && { done_date: today(), ...(v.text.trim() && { data: { result: v.text.trim() } }) }), ...(has && { log_add: [{ id: crypto.randomUUID(), text: v.text.trim(), photos: v.photos }] }) }, msg)
    // השמירה נכשלה: מה שנכתב וצולם חוזר לטופס
    if (!ok) { d.reset(); d.set(v) } else if (status === 'done') celebrate()
  }
  return <div className="card pad"><h2>{r.assignees.includes(m.me.id) ? 'עדכון הביצוע' : 'הערה למשימה'}</h2>
    <div className="btns">{NEXT.filter(([k]) => k !== r.status).map(([k, t]) => <button key={k} className="btn" onClick={() => send(k, 'עודכן: ' + KINDS.task.statuses[k])}>{t}</button>)}</div>
    <F label="מה בוצע?"><textarea value={v.text} onChange={(e) => d.set({ text: e.target.value })} /></F>
    <PhotoPicker rec={r.id} data={{ photos: v.photos }} onData={(x) => { d.set({ photos: x.photos ?? [] }); setErr('') }} live={!!r.data.need_photo && !boss} label={r.data.need_photo ? 'תמונות (חובה בסיום)' : 'תמונות'} />
    {left > 0 && <p className="sub">{left === 1 ? 'נשאר סעיף אחד לא מסומן.' : `נשארו ${left} סעיפים לא מסומנים.`}</p>}
    <Err>{err}</Err>
    <button className="btn main big" onClick={() => send('done', 'המשימה הושלמה')}>הושלמה</button>
    {has && <button className="btn" onClick={() => send(null, 'ההערה נשמרה ביומן')}>שמור הערה בלי לסיים</button>}</div>
}

function Entry({ r, e }: { r: Rec; e: LogEntry }) {
  const what = [e.returned ? 'החזיר לתיקון' : e.approved ? 'אישר את הביצוע' : e.status ? KINDS.task.statuses[e.status] : '', e.due !== undefined && (e.due ? `המועד עודכן ל-${e.due.split(' ')[0].split('-').reverse().join('.')} ${e.due.split(' ')[1] ?? ''}` : 'המועד הוסר')].filter(Boolean).join(', ')
  return <div className={'tl-e ' + (e.returned ? 'returned' : e.approved ? 'done' : e.status ?? '')}><b>{[what, e.text && !what && 'הערה', !what && !e.text && 'תמונה'].filter(Boolean).join('')}</b><span className="sub">{e.name}, {fmtTime(e.at)}{e.phone && ` (בטלפון נרשם ${fmtTime(e.phone)})`}</span>
    {e.text && <p className="pre">{e.text}</p>}{!!e.photos?.length && <div className="photos">{e.photos.map((p) => <PhotoView key={p.id} rec={r.id} id={p.id} label="" />)}</div>}</div>
}
