import { useRef, useState, type FormEvent } from 'react'
import { today } from '../lib/dates'
import { diffPatch } from '../lib/merge'
import { access, has, isCount, KINDS, REPORT_TYPES, reportList, teamChoice } from '../lib/model'
import { save, useStore } from '../lib/store'
import type { Count, Kind, Patch, Rec, RecordData, ReportType } from '../lib/types'
import { back, go } from '../nav'
import { PhotoPicker } from '../Photos'
import { useGuests } from '../Guests'
import { ArmsEditor, CountEditor } from './Counts'
import { Check, Chips, DraftNote, Err, F, Pick, toast, toggle, useDraft, useMeta, useName } from '../ui'

type V = Pick<Rec, 'title' | 'body' | 'status' | 'team_id' | 'on_date' | 'due_date' | 'done_date' | 'assignees' | 'shared_with' | 'sensitive' | 'data'> & { id: string; seen: Rec | null }

export function RecordForm({ kind, rec, reportType }: { kind: Kind; rec?: Rec; reportType?: ReportType }) {
  const m = useMeta(), name = useName(), { records } = useStore(), me = m.me
  const type = rec?.data.report_type ?? reportType, counting = isCount(type), arms = type === 'tzelem'
  const building = m.teams.find((t) => t.name === 'בינוי מבצעי')?.id
  // הפריטים שהוגדרו, ואם לא הוגדרו: מהספירה הקודמת, ובציוד קבוע גם מהמלאי. "נספרו" תמיד מתחיל ריק.
  const firstCount = (): Count[] => {
    const all = [...records.values()], last = all.filter((r) => r.kind === 'report' && r.data.report_type === type && r.data.counts?.length).sort((a, b) => b.on_date!.localeCompare(a.on_date!) || b.created_at.localeCompare(a.created_at))[0]?.data.counts ?? []
    if (arms) return last.map((c) => ({ ...c, state: '', note: '' }))
    const blank = (name: string, want: number | null = null): Count => ({ name, want, have: null })
    const set = m.settings.stock_list?.value ?? []
    if (type === 'stock' && set.length) return set.map((c) => ({ ...c, have: null }))
    if (last.length) return last.map(({ note: _, ...c }) => ({ ...c, have: null }))
    const team = building
    const fixed = type === 'stock' ? all.filter((r) => r.kind === 'inventory' && r.data.type === 'fixed' && (!team || r.team_id === team)).sort((a, b) => a.title.localeCompare(b.title, 'he')).map((r) => blank(r.title, r.data.qty ?? null)) : []
    return fixed.length ? fixed : [blank('')]
  }
  const d = useDraft<V>(rec ? 'edit-' + rec.id : `new-${kind}${kind === 'report' ? '-' + type : ''}`, () => rec ? { ...rec, seen: rec } : {
    id: crypto.randomUUID(), seen: null, title: '', body: '', status: { task: 'open', doc: 'recorded', textile: 'in_progress', report: 'submitted', meeting: 'planned', inventory: 'ok', move: 'applied', file: 'active', routine: 'active' }[kind],
    team_id: type === 'stock' && building && has(m, 'report') ? building : me.team_id, on_date: ['doc', 'report', 'meeting'].includes(kind) ? today() : null, due_date: null, done_date: null,
    assignees: kind === 'doc' || kind === 'meeting' ? [me.id] : [], shared_with: [], sensitive: false,
    data: kind === 'report' ? { report_type: type, ...(counting && { counts: firstCount() }) } : {},
  })
  const v = d.value, [err, setErr] = useState('')
  // התמונה נשמרת ברקע, והכתיבה נמשכת בינתיים
  const live = useRef(v.data); live.current = v.data
  const data = (p: RecordData) => { live.current = { ...live.current, ...p }; d.set({ data: live.current }) }
  const guests = useGuests(v.data.guests ?? [], (g) => data({ guests: g }))
  const S = m.settings, admin = has(m, kind)
  const list = (k: 'work_types' | 'meeting_partners') => S[k].value.map((x): [string, string] => [x, x])
  const mode = rec ? access(m, rec) : 'full'
  if (rec && (mode === 'read' || mode === 'progress')) return <Err>אין לך הרשאה לערוך את הפריט הזה.</Err>

  const people = m.people.filter((p) => p.active || v.assignees.includes(p.id))
  const canAssign = kind !== 'report' && kind !== 'inventory'
  const teams = teamChoice(m, admin, v.team_id)
  const sections = [...new Set([...(counting ? ['הערות'] : reportList(m, type)), ...Object.keys(v.data.sections ?? {})])]
  const sameReport = kind === 'report' && [...records.values()].find((r) => r.id !== rec?.id && r.kind === 'report' && r.created_by === me.id && r.data.report_type === type && r.on_date === v.on_date)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const { seen, ...rest } = v
    const title = kind === 'report' ? `${REPORT_TYPES[type!]} ${short(v.on_date!)}` : v.title.trim()
    if (!title) return setErr('חסרה כותרת. כתוב במשפט קצר במה מדובר.')
    const counts = counting ? (v.data.counts ?? []).filter((c) => c.name.trim() || c.holder || c.serial || c.have != null || c.want != null || c.note?.trim()).map((c) => ({ ...c, name: c.name.trim() })) : []
    if (counting && counts.some((c) => !c.name)) return setErr('יש שורה בלי שם פריט. כתוב מה נספר או הסר אותה.')
    if (arms && !counts.some((c) => c.state)) return setErr('הספירה ריקה. סמן סטטוס לפחות בפריט אחד.')
    if (counting && !arms && !counts.some((c) => c.have != null)) return setErr('הספירה ריקה. מלא כמה נספרו לפחות בפריט אחד.')
    if (kind === 'report' && !counting && !v.body.trim() && !Object.values(v.data.sections ?? {}).some((x) => x.trim())) return setErr('הדוח ריק. מלא לפחות סעיף אחד.')
    const after: Patch = { title, body: rest.body, status: rest.status, team_id: rest.team_id, on_date: rest.on_date, due_date: rest.due_date, done_date: rest.done_date,
      assignees: rest.assignees, shared_with: rest.shared_with, sensitive: rest.sensitive, data: counting ? { ...rest.data, counts } : kind === 'meeting' && (guests.all().length || seen?.data.guests) ? { ...rest.data, guests: guests.all() } : rest.data }
    if (kind === 'report' && rest.status === 'returned') after.status = 'submitted'
    const patch = seen ? diffPatch(seen, after) : { ...after, kind }
    if (seen && !Object.keys(patch).length) { d.done(); return back() }
    const id = v.id
    try { await save(id, patch, seen) } catch { return setErr('לא הצלחנו לשמור במכשיר. בדוק שיש מקום פנוי בטלפון ונסה שוב. הטיוטה שלך לא נמחקה.') }
    d.done()
    toast(navigator.onLine ? 'נשמר' : 'נשמר במכשיר. יישלח כשיחזור החיבור.')
    if (seen) back(); else go('r/' + id, true)
  }

  const status = <Chips label="סטטוס" options={Object.entries(KINDS[kind].statuses).filter(([k]) => !['approved', 'returned'].includes(k))} value={v.status} onChange={(status) => d.set({ status })} />
  const assignees = canAssign && <Chips label={{ task: 'מי מבצע', doc: 'מי ביצע', textile: '', meeting: 'משתתפים', report: '', inventory: '', move: '', file: '', routine: '' }[kind]} options={people.map((p) => [p.id, p.full_name])} value={v.assignees} onChange={(x) => d.set({ assignees: toggle(v.assignees, x) })} />

  return (
    <form onSubmit={submit} className="sec" style={{ gap: 16 }}>
      <DraftNote d={d} />
      {rec && v.seen && rec.version > v.seen.version && <div className="note">{name(rec.updated_by)} שינה את הפריט מאז שפתחת אותו. אפשר לשמור, ואם שיניתם אותו שדה תתבקש לבחור.</div>}
      {sameReport && <div className="note"><span>כבר הגשת {REPORT_TYPES[type!]} לתאריך הזה.</span><button type="button" className="btn" onClick={() => go('r/' + sameReport.id)}>פתח את הקיים</button></div>}
      <div className="card pad">
        {kind !== 'report' && <F label="כותרת"><input value={v.title} onChange={(e) => d.set({ title: e.target.value })} autoFocus={!rec} maxLength={200} /></F>}

        {kind === 'doc' && <>
          <F label="מה נעשה בפועל"><textarea value={v.body} onChange={(e) => d.set({ body: e.target.value })} /></F>
          <Chips label="סוג עבודה" options={list('work_types')} value={v.data.work_type ?? ''} onChange={(work_type) => data({ work_type })} />
          <F label="תאריך"><input type="date" required value={v.on_date ?? ''} onChange={(e) => d.set({ on_date: e.target.value || null })} /></F>
          {assignees}
        </>}

        {kind === 'report' && <>
          <F label="תאריך">
            <input type="date" required value={v.on_date ?? ''} onChange={(e) => d.set({ on_date: e.target.value || null })} /></F>
          {v.seen?.body && <F label="תוכן"><textarea value={v.body} onChange={(e) => d.set({ body: e.target.value })} /></F>}
          {arms && <ArmsEditor list={v.data.counts ?? []} onChange={(counts) => data({ counts })} />}
          {counting && !arms && <CountEditor list={v.data.counts ?? []} onChange={(counts) => data({ counts })} />}
          {sections.map((s) => <F key={s} label={s}><textarea value={v.data.sections?.[s] ?? ''} onChange={(e) => data({ sections: { ...v.data.sections, [s]: e.target.value } })} /></F>)}
          <PhotoPicker rec={v.id} data={v.data} onData={data} label="תמונות מהשטח" />
        </>}

        {kind === 'meeting' && <>
          <Chips label="עם מי" options={list('meeting_partners')} value={v.data.partner ?? ''} onChange={(partner) => data({ partner })} />
          <div className="two">
            <F label="תאריך"><input type="date" required value={v.on_date ?? ''} onChange={(e) => d.set({ on_date: e.target.value || null, ...(!rec && e.target.value && { status: e.target.value < today() ? 'held' : 'planned' }) })} /></F>
            <F label="שעה"><input type="time" value={v.data.time ?? ''} onChange={(e) => data({ time: e.target.value })} /></F>
          </div>
          {status}{assignees}{guests.el}
          <F label="סיכום והחלטות"><textarea value={v.body} onChange={(e) => d.set({ body: e.target.value })} /></F>
        </>}

        {teams.length > 0 && <Pick label="צוות אחראי" value={v.team_id ?? ''} onChange={(x) => d.set({ team_id: x || null })} empty={admin ? 'ללא צוות' : undefined} options={teams} />}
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
