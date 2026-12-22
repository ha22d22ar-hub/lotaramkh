import { useState } from 'react'
import { ApiError, call, message } from '../lib/api'
import { fmtDate, fmtTime, today } from '../lib/dates'
import { access, awaitingAccess, canDelete, has, PRIORITIES, REPORT_TYPES } from '../lib/model'
import { save, useStore } from '../lib/store'
import type { AuditRow, Patch, Rec } from '../lib/types'
import { celebrate } from '../fx'
import { go } from '../nav'
import { Err, F, Section, Status, toast, useDraft, useMeta, useName } from '../ui'
import { isComplete } from '../lib/textile'
import { Photos } from './Textile'
import { AuditItem } from './Audit'

export function RecordView({ r }: { r: Rec }) {
  const m = useMeta(), name = useName(), { pending } = useStore(), p = pending.get(r.id), mode = access(m, r), d = r.data
  const [asking, setAsking] = useState<'' | 'delete' | 'return'>('')
  const put = async (patch: Patch, msg: string) => {
    try { await save(r.id, patch, r); toast(navigator.onLine ? msg : msg + '. יישלח כשיחזור החיבור.') } catch { toast('לא הצלחנו לשמור במכשיר. נסה שוב.') }
  }
  const order = [...m.settings[d.report_type === 'daily' ? 'daily_template' : 'weekly_template'].value]
  const waiting = has(m, r.kind) ? awaitingAccess(m, r) : []
  const facts: [string, React.ReactNode][] = ([
    ['סוג', r.kind === 'report' && REPORT_TYPES[d.report_type!]],
    ['כמות', r.kind === 'textile' && d.qty], ['עם מי', d.partner], ['סוג עבודה', d.work_type], 
   
    [r.kind === 'task' || r.kind === 'textile' ? 'התחלה' : 'תאריך', r.on_date && [fmtDate(r.on_date), d.time].filter(Boolean).join(' ')],
    ['יעד', r.due_date && fmtDate(r.due_date)], [r.kind === 'textile' ? 'סיום' : 'בוצע', r.done_date && fmtDate(r.done_date)],
    [r.kind === 'meeting' ? 'משתתפים' : 'ביצוע', r.assignees.map(name).join(', ')], ['צוות', m.teams.find((t) => t.id === r.team_id)?.name],
    ['הערות', d.notes], ['סגירה', d.exception && 'חריגה, באישור מנהל'], ['דחיפות', d.priority === 'high' && PRIORITIES.high], ['אושר על ידי', r.approved_by && `${name(r.approved_by)}, ${fmtTime(r.approved_at)}`],
    ['פתוח לצפייה גם ל', r.shared_with.length && has(m, r.kind) ? r.shared_with.map(name).join(', ') : ''],
  ] as [string, React.ReactNode][]).filter(([, v]) => v !== undefined && v !== null && v !== false && v !== '' && v !== 0)
  const safeUrl = d.url && /^https?:\/\//i.test(d.url) ? d.url : null

  return <>
    {p && <div className={'note' + (p.state === 'pending' ? '' : ' bad')}>
      {p.state === 'pending' ? 'השינויים שמורים במכשיר ועוד לא נשלחו.' : <><span>{p.state === 'conflict' ? 'מישהו אחר שינה את הפריט במקביל. צריך לבחור מה נשאר.' : p.error}</span><button className="btn" onClick={() => go('sync')}>טפל עכשיו</button></>}
    </div>}
    {r.status === 'returned' && d.review_note && <div className="note bad"><b>הוחזר לתיקון:</b> {d.review_note}</div>}
    <div className="card pad">
      <div><h1>{r.title}</h1><p style={{ marginTop: 8 }} className="chips"><Status r={r} />{r.sensitive && <span className="tag bad">מידע רגיש</span>}</p></div>
      {r.body && <p className="pre">{r.body}</p>}
      {Object.entries(d.sections ?? {}).filter(([, t]) => t.trim()).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b)).map(([k, t]) => <div key={k}><h2>{k}</h2><p className="pre">{t}</p></div>)}
      {d.url && (safeUrl ? <a href={safeUrl} target="_blank" rel="noreferrer noopener" className="ltr">{safeUrl}</a> : <span className="ltr">{d.url}</span>)}
      {d.result && <div><h2>תוצאה</h2><p className="pre">{d.result}</p></div>}
      {!!d.photos?.length && <Photos r={r} />}
      {!!d.materials?.length && <div><h2>חומרים שנצרכו</h2>{d.materials.map((x, i) => <p key={i}>{x.item ? <button className="link" onClick={() => go('r/' + x.item)}>{x.name}</button> : x.name} {x.qty} {x.unit}</p>)}</div>}
      <dl>{facts.map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    </div>

    {r.kind === 'textile' && <>
      {has(m, 'approve') && has(m, 'textile') && !r.approved_by && ['waiting_approval', 'done'].includes(r.status) && (isComplete(r) || d.exception
        ? <button className="btn main big" onClick={() => put({ approve: true, status: 'done' }, 'הביצוע אושר')}>אשר ביצוע</button>
        : <div className="note bad"><span>חסרה כמות או תמונה.</span><div className="btns"><button className="btn" onClick={() => put({ approve: true, status: 'done', data: { exception: true } }, 'אושר כחריג')}>אשר כחריג</button>
          <button className="btn" onClick={() => put({ status: 'in_progress' }, 'הוחזר לביצוע')}>החזר לביצוע</button></div></div>)}
      <div className="btns"><button className="btn" onClick={() => go('new/textile?copy=' + r.id)}>שכפל למשימה חוזרת</button><button className="btn" onClick={() => go('print?id=' + r.id)}>ייצוא ל-PDF</button></div></>}
    {waiting.length > 0 && <div className="note"><span>{waiting.map(name).join(', ')} עוד לא רואה את הפריט. מילואימניק צריך אישור שלך.</span>
      <button className="btn" onClick={() => put({ shared_with: [...r.shared_with, ...waiting] }, 'הצפייה אושרה')}>אשר צפייה</button></div>}
    {r.kind === 'task' && mode !== 'read' && !['done', 'cancelled'].includes(r.status) && <Progress r={r} put={put} />}
    {r.kind === 'meeting' && r.status === 'planned' && mode === 'full' && r.on_date! <= today() && <div className="btns">
      <button className="btn main" onClick={() => put({ status: 'held' }, 'נרשם שהפגישה התקיימה')}>התקיימה</button>
      <button className="btn" onClick={() => put({ status: 'cancelled' }, 'נרשם שהפגישה בוטלה')}>לא התקיימה</button></div>}
    {(r.kind === 'report' && r.status === 'submitted' || r.kind === 'doc' && r.status === 'recorded') && has(m, 'approve') && has(m, r.kind) && <div className="btns">
      <button className="btn main" onClick={() => put({ status: 'approved' }, 'אושר')}>אשר</button>
      {r.kind === 'report' && <button className="btn" onClick={() => setAsking('return')}>החזר לתיקון</button>}</div>}
    {asking === 'return' && <Ask label="מה צריך לתקן?" ok="החזר" onCancel={() => setAsking('')} onOk={(t) => { setAsking(''); void put({ status: 'returned', data: { review_note: t } }, 'הוחזר לתיקון') }} />}

    {(mode === 'full' || mode === 'own' || canDelete(m, r)) && <div className="btns">
      {(mode === 'full' || mode === 'own') && <button className="btn" onClick={() => go(`r/${r.id}/edit`)}>עריכה</button>}
      {canDelete(m, r) && <button className="btn danger" onClick={() => setAsking('delete')}>מחיקה</button>}</div>}
    {asking === 'delete' && <div className="note bad"><span>למחוק את "{r.title}"? המחיקה תירשם ביומן הביקורת, והמנהל יוכל לשחזר.</span>
      <div className="btns"><button className="btn danger" onClick={() => { void put({ deleted: true }, 'נמחק'); go('list/' + r.kind, true) }}>מחק</button><button className="btn" onClick={() => setAsking('')}>השאר</button></div></div>}

    <p className="sub">נוצר על ידי {name(r.created_by)}, {fmtTime(r.created_at)}. עודכן על ידי {name(r.updated_by)}, {fmtTime(r.updated_at)}.</p>
    {r.version > 0 && <RecHistory id={r.id} />}
  </>
}

function Ask({ label, ok, onOk, onCancel }: { label: string; ok: string; onOk: (t: string) => void; onCancel: () => void }) {
  const [t, setT] = useState('')
  return <div className="card pad"><F label={label}><textarea value={t} onChange={(e) => setT(e.target.value)} autoFocus /></F>
    <div className="btns"><button className="btn main" disabled={!t.trim()} onClick={() => onOk(t.trim())}>{ok}</button><button className="btn" onClick={onCancel}>ביטול</button></div></div>
}

function Progress({ r, put }: { r: Rec; put: (p: Patch, m: string) => void }) {
  const d = useDraft('progress-' + r.id, () => ({ result: r.data.result ?? '' }))
  const send = (status: string, msg: string) => {
    d.done()
    if (status === 'done') celebrate()
    put({ ...(status !== r.status && { status }), ...(status === 'done' && { done_date: today() }), ...(d.value.result !== (r.data.result ?? '') && { data: { result: d.value.result } }) }, msg)
  }
  return <div className="card pad">
    <F label="מה התוצאה?"><textarea value={d.value.result} onChange={(e) => d.set({ result: e.target.value })} /></F>
    <button className="btn main big" onClick={() => send('done', 'המשימה הושלמה')}>הושלמה</button>
    <div className="btns">
      {r.status !== 'in_progress' && <button className="btn" onClick={() => send('in_progress', 'סומנה בביצוע')}>בביצוע</button>}
      {r.status !== 'waiting' && <button className="btn" onClick={() => send('waiting', 'סומנה כממתינה')}>ממתינה למשהו</button>}
    </div></div>
}

export function RecHistory({ id }: { id: string }) {
  const [rows, setRows] = useState<AuditRow[]>(), [err, setErr] = useState('')
  const load = (open: boolean) => { if (open) call<AuditRow[]>('record_history', { p_id: id }).then((x) => { setRows(x); setErr('') }, (e) => setErr(e instanceof ApiError && e.code === 'NETWORK' ? 'ההיסטוריה זמינה רק עם חיבור לאינטרנט.' : message(e))) }
  return <details onToggle={(e) => load(e.currentTarget.open)}><summary>היסטוריית שינויים</summary>
    <Err>{err}</Err>{rows && <Section title=""><div className="card">{rows.map((a) => <AuditItem key={a.id} a={a} />)}</div></Section>}</details>
}
