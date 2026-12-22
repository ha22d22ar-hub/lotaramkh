import { useState, type FormEvent } from 'react'
import { addDays, fmtDate, today, weekStart } from '../lib/dates'
import { diffPatch } from '../lib/merge'
import { access, has, KINDS, PRIORITIES } from '../lib/model'
import { save, useStore } from '../lib/store'
import type { Kind, Patch, Rec, RecordData } from '../lib/types'
import { back, go } from '../nav'
import { Check, Chips, DraftNote, Err, F, Pick, toast, toggle, useDraft, useMeta, useName } from '../ui'

type V = Pick<Rec, 'title' | 'body' | 'status' | 'team_id' | 'on_date' | 'due_date' | 'done_date' | 'assignees' | 'shared_with' | 'sensitive' | 'data'> & { seen: Rec | null }

export function RecordForm({ kind, rec, reportType }: { kind: Kind; rec?: Rec; reportType?: 'daily' | 'weekly' }) {
  const m = useMeta(), name = useName(), { records } = useStore(), me = m.me
  const type = rec?.data.report_type ?? reportType
  const d = useDraft<V>(rec ? 'edit-' + rec.id : `new-${kind}${kind === 'report' ? '-' + type : ''}`, () => rec ? { ...rec, seen: rec } : {
    seen: null, title: '', body: '', status: { task: 'open', doc: 'recorded', textile: 'in_progress', report: 'submitted', meeting: 'planned', inventory: 'active', file: 'active' }[kind],
    team_id: me.team_id, on_date: ['doc', 'report', 'meeting'].includes(kind) ? today() : null, due_date: null, done_date: null,
    assignees: ['doc', 'task'].includes(kind) && me.role !== 'manager' || kind === 'doc' ? [me.id] : [], shared_with: [], sensitive: false,
    data: kind === 'report' ? { report_type: type } : kind === 'task' ? { priority: 'normal' } : {},
  })
  const v = d.value, [err, setErr] = useState('')
  const data = (p: RecordData) => d.set({ data: { ...v.data, ...p } })
  const S = m.settings, admin = has(m, kind), lead = me.role === 'team_lead'
  const list = (k: 'work_types' | 'inventory_categories' | 'meeting_partners') => S[k].value.map((x): [string, string] => [x, x])
  const mode = rec ? access(m, rec) : 'full'
  if (rec && (mode === 'read' || mode === 'progress')) return <Err>אין לך הרשאה לערוך את הפריט הזה.</Err>

  const people = m.people.filter((p) => p.active || v.assignees.includes(p.id))
  const candidates = kind === 'task' && lead ? people.filter((p) => p.team_id === me.team_id || v.assignees.includes(p.id)) : people
  const canAssign = kind !== 'report' && kind !== 'inventory' && kind !== 'file' && (kind !== 'task' || admin || lead)
  const teams = m.teams.filter((t) => t.active || t.id === v.team_id).map((t): [string, string] => [t.id, t.name])
  const sections = [...new Set([...S.weekly_template.value, ...Object.keys(v.data.sections ?? {})])]
  const sameReport = kind === 'report' && [...records.values()].find((r) => r.id !== rec?.id && r.kind === 'report' && r.created_by === me.id && r.data.report_type === type && !!v.on_date
    && (type === 'daily' ? r.on_date === v.on_date : weekStart(r.on_date!) === weekStart(v.on_date)))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const { seen, ...rest } = v
    const title = kind === 'report' ? (type === 'weekly' ? `סיכום שבועי ${short(weekStart(v.on_date!))} עד ${short(addDays(weekStart(v.on_date!), 6))}` : `דוח יומי ${short(v.on_date!)}`) : v.title.trim()
    if (!title) return setErr('חסרה כותרת. כתוב במשפט קצר במה מדובר.')
    if (type === 'weekly' && kind === 'report' && !Object.values(v.data.sections ?? {}).some((x) => x.trim())) return setErr('הסיכום ריק. מלא לפחות סעיף אחד.')
    if (type === 'daily' && kind === 'report' && !v.body.trim()) return setErr('הדוח ריק. כתוב מה נעשה היום.')
    const after: Patch = { title, body: rest.body, status: rest.status, team_id: rest.team_id, on_date: rest.on_date, due_date: rest.due_date, done_date: rest.done_date,
      assignees: rest.assignees, shared_with: rest.shared_with, sensitive: rest.sensitive, data: rest.data }
    if (kind === 'report' && rest.status === 'returned') after.status = 'submitted'
    if (kind === 'task') after.done_date = rest.status === 'done' ? rest.done_date ?? today() : null
    const patch = seen ? diffPatch(seen, after) : { ...after, kind }
    if (seen && !Object.keys(patch).length) { d.done(); return back() }
    const id = seen?.id ?? crypto.randomUUID()
    try { await save(id, patch, seen) } catch { return setErr('לא הצלחנו לשמור במכשיר. בדוק שיש מקום פנוי בטלפון ונסה שוב. הטיוטה שלך לא נמחקה.') }
    d.done()
    toast(navigator.onLine ? 'נשמר' : 'נשמר במכשיר. יישלח כשיחזור החיבור.')
    if (seen) back(); else go('r/' + id, true)
  }

  const status = <Chips label="סטטוס" options={Object.entries(KINDS[kind].statuses).filter(([k]) => !['approved', 'returned'].includes(k))} value={v.status} onChange={(status) => d.set({ status })} />
  const assignees = canAssign && <Chips label={{ task: 'מי מבצע', doc: 'מי ביצע', textile: '', meeting: 'משתתפים', report: '', inventory: '', file: '' }[kind]} options={candidates.map((p) => [p.id, p.full_name])} value={v.assignees} onChange={(x) => d.set({ assignees: toggle(v.assignees, x) })} />
  const pendingRes = lead && kind === 'task' && v.assignees.some((a) => m.people.find((p) => p.id === a)?.role === 'reservist' && !v.shared_with.includes(a))
  const num = (s: string) => (s === '' ? null : Number(s))

  return (
    <form onSubmit={submit} className="sec" style={{ gap: 16 }}>
      <DraftNote d={d} />
      {rec && v.seen && rec.version > v.seen.version && <div className="note">{name(rec.updated_by)} שינה את הפריט מאז שפתחת אותו. אפשר לשמור, ואם שיניתם אותו שדה תתבקש לבחור.</div>}
      {sameReport && <div className="note"><span>כבר הגשת {type === 'daily' ? 'דוח יומי ליום הזה' : 'סיכום לשבוע הזה'}.</span><button type="button" className="btn" onClick={() => go('r/' + sameReport.id)}>פתח את הקיים</button></div>}
      <div className="card pad">
        {kind !== 'report' && <F label={kind === 'inventory' ? 'שם הפריט' : 'כותרת'}><input value={v.title} onChange={(e) => d.set({ title: e.target.value })} autoFocus={!rec} maxLength={200} /></F>}

        {kind === 'task' && <>
          <F label="תיאור"><textarea value={v.body} onChange={(e) => d.set({ body: e.target.value })} /></F>
          {assignees}
          {pendingRes && <p className="sub">מילואימניק יראה את המשימה רק אחרי שמנהל המחלקה יאשר לו צפייה.</p>}
          <div className="two">
            <F label="תאריך יעד"><input type="date" value={v.due_date ?? ''} onChange={(e) => d.set({ due_date: e.target.value || null })} /></F>
            <F label="תאריך התחלה"><input type="date" value={v.on_date ?? ''} onChange={(e) => d.set({ on_date: e.target.value || null })} /></F>
          </div>
          <Chips label="דחיפות" options={Object.entries(PRIORITIES)} value={v.data.priority ?? 'normal'} onChange={(priority) => data({ priority })} />
          {rec && <>{status}<F label="תוצאה"><textarea value={v.data.result ?? ''} onChange={(e) => data({ result: e.target.value })} /></F></>}
          {rec && v.status === 'done' && <F label="תאריך ביצוע"><input type="date" value={v.done_date ?? today()} onChange={(e) => d.set({ done_date: e.target.value || null })} /></F>}
        </>}

        {kind === 'doc' && <>
          <F label="מה נעשה בפועל"><textarea value={v.body} onChange={(e) => d.set({ body: e.target.value })} /></F>
          <Chips label="סוג עבודה" options={list('work_types')} value={v.data.work_type ?? ''} onChange={(work_type) => data({ work_type })} />
          <F label="תאריך"><input type="date" required value={v.on_date ?? ''} onChange={(e) => d.set({ on_date: e.target.value || null })} /></F>
          {assignees}
        </>}

        {kind === 'report' && <>
          <F label={type === 'weekly' ? 'יום כלשהו בשבוע המסוכם' : 'תאריך'} hint={type === 'weekly' && v.on_date ? `שבוע ${fmtDate(weekStart(v.on_date))}` : undefined}>
            <input type="date" required value={v.on_date ?? ''} onChange={(e) => d.set({ on_date: e.target.value || null })} /></F>
          {type === 'daily' ? <F label="מה נעשה היום"><textarea rows={6} value={v.body} onChange={(e) => d.set({ body: e.target.value })} /></F>
            : sections.map((s) => <F key={s} label={s}><textarea value={v.data.sections?.[s] ?? ''} onChange={(e) => data({ sections: { ...v.data.sections, [s]: e.target.value } })} /></F>)}
        </>}

        {kind === 'meeting' && <>
          <Chips label="עם מי" options={list('meeting_partners')} value={v.data.partner ?? ''} onChange={(partner) => data({ partner })} />
          <div className="two">
            <F label="תאריך"><input type="date" required value={v.on_date ?? ''} onChange={(e) => d.set({ on_date: e.target.value || null, ...(!rec && e.target.value && { status: e.target.value < today() ? 'held' : 'planned' }) })} /></F>
            <F label="שעה"><input type="time" value={v.data.time ?? ''} onChange={(e) => data({ time: e.target.value })} /></F>
          </div>
          {status}{assignees}
          <F label="סיכום והחלטות"><textarea value={v.body} onChange={(e) => d.set({ body: e.target.value })} /></F>
        </>}

        {kind === 'inventory' && <>
          <Chips label="קטגוריה" options={list('inventory_categories')} value={v.data.category ?? ''} onChange={(category) => data({ category })} />
          <div className="two">
            <F label="כמות נוכחית"><input type="number" inputMode="decimal" min={0} step="any" required value={v.data.qty ?? ''} onChange={(e) => data({ qty: num(e.target.value) })} /></F>
            <F label="יחידת מידה"><input value={v.data.unit ?? ''} onChange={(e) => data({ unit: e.target.value })} placeholder="יחידות, מטרים, גלילים" /></F>
            <F label="התרעה מתחת לכמות"><input type="number" inputMode="decimal" min={0} step="any" value={v.data.min_qty ?? ''} onChange={(e) => data({ min_qty: num(e.target.value) })} /></F>
            <F label="מיקום"><input value={v.data.location ?? ''} onChange={(e) => data({ location: e.target.value })} /></F>
          </div>
          <F label="הערות"><textarea value={v.body} onChange={(e) => d.set({ body: e.target.value })} /></F>
        </>}

        {kind === 'file' && <>
          <F label="קישור למסמך"><input className="ltr" type="url" value={v.data.url ?? ''} onChange={(e) => data({ url: e.target.value })} placeholder="https://" /></F>
          <F label="תוכן או תקציר"><textarea value={v.body} onChange={(e) => d.set({ body: e.target.value })} /></F>
        </>}

        {admin && teams.length > 0 && <Pick label="צוות אחראי" value={v.team_id ?? ''} onChange={(x) => d.set({ team_id: x || null })} empty="ללא צוות" options={teams} />}
        {(admin || has(m, 'sensitive')) && <details open={v.sensitive || v.shared_with.length > 0}><summary>מי רואה את זה</summary>
          <div className="sec" style={{ gap: 14 }}>
            {has(m, 'sensitive') && <Check label="מידע רגיש: מוסתר ממפקד הצוות ומסגנים ללא הרשאה" checked={v.sensitive} onChange={(sensitive) => d.set({ sensitive })} />}
            {admin && <Chips label="לפתוח לצפייה גם ל" options={people.filter((p) => p.role !== 'manager').map((p) => [p.id, p.full_name])} value={v.shared_with} onChange={(x) => d.set({ shared_with: toggle(v.shared_with, x) })} />}
          </div></details>}
      </div>
      <Err>{err}</Err>
      <button className="btn main big">{kind === 'report' ? 'הגש' : 'שמור'}</button>
    </form>
  )
}
const short = (s: string) => { const [y, mo, d] = s.split('-'); return `${+d}.${+mo}.${y}` }
