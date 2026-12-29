import { useRef, useState, type FormEvent } from 'react'
import { message, readForm } from '../lib/api'
import { today } from '../lib/dates'
import { diffPatch } from '../lib/merge'
import { access, has, KINDS, leads, teamChoice } from '../lib/model'
import { addPhoto, thumbAfter, toBase64 } from '../lib/photos'
import { save, useStore } from '../lib/store'
import { isComplete } from '../lib/textile'
import type { Material, Patch, Photo, Rec, RecordData } from '../lib/types'
import { back, go } from '../nav'
import { Check, Chips, DraftNote, Err, F, Pick, toast, toggle, useDraft, useMeta } from '../ui'
import { PhotoView } from './Textile'

type V = Pick<Rec, 'title' | 'body' | 'status' | 'team_id' | 'on_date' | 'done_date' | 'assignees' | 'shared_with' | 'sensitive' | 'data'> & { id: string; seen: Rec | null; unsure: string[]; read: boolean }
const UNSURE: Record<string, string> = { title: 'כותרת', description: 'תיאור', quantity: 'כמות', performers: 'מבצעים', work_type: 'סוג עבודה', team: 'צוות', start_date: 'התחלה', end_date: 'סיום', materials: 'חומרים', notes: 'הערות' }
const norm = (s: string) => s.replace(/["'׳״.\-]/g, '').replace(/\s+/g, ' ').trim()

export function TextileForm({ rec, copy, scan }: { rec?: Rec; copy?: Rec; scan?: boolean }) {
  const m = useMeta(), me = m.me, { records } = useStore(), src = rec ?? copy
  const d = useDraft<V>(rec ? 'edit-' + rec.id : copy ? 'textile-copy-' + copy.id : 'new-textile', () => {
    const { photos: _p, thumb: _t, qty: _q, exception: _e, ...kept } = src?.data ?? {}
    if (rec) return { ...rec, seen: rec, unsure: [], read: false }
    const base = { id: crypto.randomUUID(), seen: null, status: 'done', on_date: today(), done_date: null, shared_with: [], sensitive: false, unsure: [], read: false }
    return copy ? { ...base, title: copy.title, body: copy.body, team_id: copy.team_id, assignees: copy.assignees, data: kept } : { ...base, title: '', body: '', team_id: m.teams.find((t) => leads(m, t.id) && t.name.includes('טקסטיל'))?.id ?? me.team_id, assignees: [me.id], data: {} }
  })
  const v = d.value, [err, setErr] = useState(''), [stuck, setStuck] = useState(false), [busy, setBusy] = useState('')
  const latest = useRef(v); latest.current = v
  const data = (p: RecordData) => { latest.current = { ...latest.current, data: { ...latest.current.data, ...p } }; d.set({ data: latest.current.data }) }
  const admin = has(m, 'textile'), approver = has(m, 'approve'), teams = teamChoice(m, admin, v.team_id)
  if (rec && access(m, rec) === 'read') return <Err>התיעוד אושר ונעול, או שאין לך הרשאה לערוך אותו.</Err>
  const people = m.people.filter((p) => p.active || v.assignees.includes(p.id)), photos = v.data.photos ?? [], materials = v.data.materials ?? []
  const stock = [...records.values()].filter((r) => r.kind === 'inventory')

  const take = async (files: FileList | null, type: Photo['type'], read = false) => {
    if (!files?.length) return
    setErr(''); setBusy(read ? 'קורא את הטופס…' : 'שומר תמונה…')
    try {
      for (const file of [...files].slice(0, 12 - photos.length)) {
        const { photo, thumb, blob } = await addPhoto(file, type), cur = latest.current.data
        // התמונה הממוזערת ברשימה היא של התוצר אם יש, אחרת של המסמך
        const better = !cur.thumb || (type === 'product' && !cur.photos?.some((p) => p.type === 'product'))
        data({ photos: [...(cur.photos ?? []), photo], ...(better && { thumb }) })
        if (read) await fill(blob)
      }
    } catch (e) { console.error(e); setErr('לא הצלחנו לפתוח את התמונה. נסה לצלם שוב.') } finally { setBusy('') }
  }
  const drop = async (id: string) => {
    const cur = latest.current.data.photos ?? [], rest = cur.filter((x) => x.id !== id)
    setBusy('מסיר תמונה…'); const t = await thumbAfter(v.id, cur, rest, latest.current.data.thumb)
    setBusy(''); data({ photos: rest, ...t })
  }
  const fill = async (blob: Blob) => {
    try {
      const r = await readForm(await toBase64(blob)), cur = latest.current
      const found = r.performers.map((n) => ({ n, p: people.find((p) => norm(p.full_name) === norm(n)) ?? people.find((p) => norm(p.full_name).includes(norm(n))) }))
      const lost = found.filter((x) => !x.p).map((x) => x.n), notes = [r.notes, lost.length && `מבצעים שלא זוהו במערכת: ${lost.join(', ')}`].filter(Boolean).join('\n')
      const isDay = (s: string | null) => (s && /^\d{4}-\d\d-\d\d$/.test(s) ? s : null)
      const next = { title: r.title ?? cur.title, body: r.description ?? cur.body, on_date: isDay(r.start_date) ?? cur.on_date, done_date: isDay(r.end_date) ?? cur.done_date,
        team_id: m.teams.find((t) => t.name === r.team)?.id ?? cur.team_id, assignees: found.some((x) => x.p) ? [...new Set(found.flatMap((x) => (x.p ? [x.p.id] : [])))] : cur.assignees,
        unsure: [...r.unsure, ...(lost.length ? ['performers'] : [])], read: true,
        data: { ...cur.data, ...(r.quantity != null && { qty: r.quantity }), ...(r.work_type && { work_type: r.work_type }), ...(notes && { notes }),
          ...(r.materials.length && { materials: r.materials.map((x) => ({ name: x.name, qty: x.quantity, unit: x.unit ?? '', item: stock.find((s) => norm(s.title) === norm(x.name))?.id })) }) } }
      latest.current = { ...cur, ...next }; d.set(next)
    } catch (e) { setErr(message(e)) }
  }

  const store = async (status: string, exception = false) => {
    if (!v.title.trim()) return setErr('חסרה כותרת המשימה.')
    if (!v.body.trim()) return setErr('חסר תיאור הביצוע. כתוב מה נעשה בפועל.')
    const after: Patch = { title: v.title.trim(), body: v.body.trim(), status, team_id: v.team_id, on_date: v.on_date ?? today(), done_date: status === 'done' ? v.done_date ?? today() : v.done_date,
      assignees: v.assignees, shared_with: v.shared_with, sensitive: v.sensitive, data: { ...v.data, materials: materials.filter((x) => x.name.trim()), ...(exception && { exception: true }) } }
    const patch = v.seen ? diffPatch(v.seen, after) : { ...after, kind: 'textile' as const }
    if (exception) patch.approve = true
    if (v.seen && !Object.keys(patch).length) { d.done(); return back() }
    try { await save(v.id, patch, v.seen) } catch { return setErr('לא הצלחנו לשמור במכשיר. בדוק שיש מקום פנוי בטלפון ונסה שוב. הטיוטה שלך לא נמחקה.') }
    d.done()
    toast(navigator.onLine ? 'התיעוד נשמר' : 'נשמר במכשיר. יישלח כשיחזור החיבור.')
    if (v.seen) back(); else go('r/' + v.id, true)
  }
  const submit = (e: FormEvent) => {
    e.preventDefault(); setErr('')
    if (v.status === 'done' && !isComplete(v, m.teams) && !v.data.exception) return setStuck(true)
    setStuck(false); void store(v.status)
  }
  const setMat = (i: number, p: Partial<Material>) => data({ materials: materials.map((x, j) => (j === i ? { ...x, ...p } : x)) })
  // פונקציה ולא רכיב, כדי ששדה הקובץ לא יוחלף בזמן שהמצלמה פתוחה
  const shot = ({ label, type, read, main }: { label: string; type: Photo['type']; read?: boolean; main?: boolean }) =>
    <label className={'btn file' + (main ? ' main big' : '')}>{label}<input type="file" accept="image/*" multiple={!read} disabled={!!busy} onChange={(e) => { void take(e.target.files, type, read); e.target.value = '' }} /></label>

  const qty = <F label={isComplete({ data: {}, team_id: v.team_id }, m.teams) ? 'כמות פריטים (לא חובה)' : 'כמות פריטים'}><input type="number" inputMode="numeric" min={0} step="any" value={v.data.qty ?? ''} onChange={(e) => data({ qty: e.target.value === '' ? null : Number(e.target.value) })} /></F>
  const date = <F label="תאריך התחלה"><input type="date" required value={v.on_date ?? ''} onChange={(e) => d.set({ on_date: e.target.value || null })} /></F>
  const main = <>
    <F label="כותרת המשימה"><input value={v.title} maxLength={200} onChange={(e) => d.set({ title: e.target.value })} /></F>
    <F label="מה נעשה בפועל"><textarea value={v.body} onChange={(e) => d.set({ body: e.target.value })} /></F>
    <Chips label="סוג עבודה" options={m.settings.work_types.value.map((x) => [x, x])} value={v.data.work_type ?? ''} onChange={(work_type) => data({ work_type })} />
  </>
  const pics = <fieldset className="f"><legend>תמונות</legend>
    {photos.length > 0 && <div className="photos">{photos.map((p) => <div key={p.id}><PhotoView rec={v.id} id={p.id} label={p.type === 'doc' ? 'מסמך' : 'תוצר'} />
      <button type="button" className="link" disabled={!!busy} onClick={() => void drop(p.id)}>הסר</button></div>)}</div>}
    <div className="btns">{shot({ label: 'תמונת המשימה', type: 'product' })}{shot({ label: 'תמונת מסמך', type: 'doc' })}</div></fieldset>
  const rest = <>
    <Chips label="מי ביצע" options={people.map((p) => [p.id, p.full_name])} value={v.assignees} onChange={(x) => d.set({ assignees: toggle(v.assignees, x) })} />
    {teams.length ? <Pick label="צוות אחראי" value={v.team_id ?? ''} onChange={(x) => d.set({ team_id: x || null })} empty={admin ? 'ללא צוות' : undefined} options={teams} />
      : <p className="sub">צוות אחראי: {m.teams.find((t) => t.id === v.team_id)?.name ?? 'ללא צוות'}</p>}
    <div className="two">{!copy && date}<F label="תאריך סיום"><input type="date" min={v.on_date ?? undefined} value={v.done_date ?? (v.status === 'done' ? today() : '')} onChange={(e) => d.set({ done_date: e.target.value || null })} /></F></div>
    <fieldset className="f"><legend>חומרים שנצרכו</legend>
      {materials.map((x, i) => <div key={i} className="mat">
        {stock.length > 0 && <select aria-label="פריט מהמלאי" value={x.item ?? ''} onChange={(e) => { const s = stock.find((r) => r.id === e.target.value); setMat(i, s ? { item: s.id, name: s.title, unit: s.data.unit ?? x.unit } : { item: undefined }) }}><option value="">לא מהמלאי</option>{stock.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</select>}
        {!x.item && <input aria-label="שם החומר" placeholder="שם החומר" value={x.name} onChange={(e) => setMat(i, { name: e.target.value })} />}
        <input aria-label="כמות חומר" placeholder="כמות" type="number" min={0} step="any" value={x.qty ?? ''} onChange={(e) => setMat(i, { qty: e.target.value === '' ? null : +e.target.value })} />
        <input aria-label="יחידה" placeholder="יחידה" value={x.unit} onChange={(e) => setMat(i, { unit: e.target.value })} />
        <button type="button" className="link" onClick={() => data({ materials: materials.filter((_, j) => j !== i) })}>הסר</button></div>)}
      <button type="button" className="btn" onClick={() => data({ materials: [...materials, { name: '', qty: null, unit: '' }] })}>הוסף חומר</button></fieldset>
    <F label="הערות"><textarea value={v.data.notes ?? ''} onChange={(e) => data({ notes: e.target.value })} /></F>
    {has(m, 'sensitive') && <Check label="מידע רגיש" checked={v.sensitive} onChange={(sensitive) => d.set({ sensitive })} />}
  </>
  const canFinish = v.status === 'done'
  return (
    <form onSubmit={submit} className="sec" style={{ gap: 16 }}>
      <DraftNote d={d} />
      {rec && v.seen && rec.version > v.seen.version && <div className="note">מישהו שינה את התיעוד מאז שפתחת אותו. אפשר לשמור, ואם שיניתם אותו שדה תתבקש לבחור.</div>}
      {!src && <div className={scan ? 'card pad' : ''}>{shot({ label: busy || 'צילום טופס ומילוי אוטומטי', type: 'doc', read: true, main: scan })}<p className="sub" style={{ marginTop: 6 }}>הצילום נשלח לקריאה בשירות AI חיצוני. אל תצלם מידע מסווג.</p></div>}
      {v.read && <div className="note ok"><b>הטופס נקרא. עבור על השדות לפני השמירה.</b>{v.unsure.length > 0 && <span>כדאי לבדוק במיוחד: {[...new Set(v.unsure)].map((x) => UNSURE[x] ?? x).join(', ')}</span>}</div>}
      {copy && <div className="note ok"><b>{copy.title}</b><span>כל הפרטים הועתקו. עדכן תאריך וכמות, וצרף תמונה.</span></div>}
      <div className="card pad">
        {!copy && main}{copy && date}{qty}{pics}
        {copy ? <details><summary>שאר הפרטים שהועתקו</summary><div className="sec" style={{ gap: 14 }}>{main}{rest}</div></details>
          : <details open={v.read || !!rec}><summary>עוד פרטים: מבצעים, תאריכים, חומרים</summary><div className="sec" style={{ gap: 14 }}>{rest}</div></details>}
        <Chips label="סטטוס" options={Object.entries(KINDS.textile.statuses)} value={v.status} onChange={(status) => { setStuck(false); d.set({ status }) }} />
      </div>
      {busy && <p className="sub" role="status">{busy}</p>}
      <Err>{err}</Err>
      {stuck && canFinish && !isComplete(v, m.teams) && <div className="note bad" role="alert"><b>כדי לסגור כהושלם חסרה {[!(v.data.qty! > 0) && 'כמות', !photos.length && 'תמונה'].filter(Boolean).join(' וגם ')}.</b>
        <div className="btns">{approver ? <button type="button" className="btn" onClick={() => store('done', true)}>אשר סגירה חריגה</button> : <button type="button" className="btn" onClick={() => store('waiting_approval')}>שלח לאישור מנהל</button>}
          <button type="button" className="btn" onClick={() => store('in_progress')}>שמור בביצוע</button></div></div>}
      <button className="btn main big" disabled={!!busy}>שמור תיעוד</button>
    </form>
  )
}
