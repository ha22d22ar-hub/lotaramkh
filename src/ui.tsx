import { useEffect, useRef, useState, type ReactNode } from 'react'
import { fmtDate } from './lib/dates'
import { crew, activityDate, isLate, KINDS, place, PRIORITIES, REPORT_TYPES } from './lib/model'
import { available, isShort, MOVES, shortText } from './lib/metrics.ts'
import { clearDraft, readDraft, useStore, writeDraft } from './lib/store'
import type { Meta, Rec } from './lib/types'
import { go } from './nav'

export const useMeta = (): Meta => useStore().meta!
export function useName() {
  const { people } = useMeta()
  return (id: string | null | undefined) => people.find((p) => p.id === id)?.full_name ?? 'משתמש לא ידוע'
}

export function F({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="f"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}
export function Chips({ label, options, value, onChange }: { label: string; options: [string, string][]; value: string | string[]; onChange: (v: string) => void }) {
  return (
    <fieldset className="f"><legend>{label}</legend>
      <div className="chips">
        {options.map(([v, t]) => <button type="button" key={v} className="chip" aria-pressed={Array.isArray(value) ? value.includes(v) : value === v} onClick={() => onChange(v)}>{t}</button>)}
      </div>
    </fieldset>
  )
}
export const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{label}</label>
}
export function Pick({ label, options, value, onChange, empty }: { label: string; options: [string, string][]; value: string; onChange: (v: string) => void; empty?: string }) {
  // ערך ישן שכבר הוסר מהרשימה בהגדרות עדיין מוצג
  const all = value && !options.some(([v]) => v === value) ? [...options, [value, value] as [string, string]] : options
  return (
    <F label={label}><select value={value} onChange={(e) => onChange(e.target.value)}>
      {empty !== undefined && <option value="">{empty}</option>}
      {all.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select></F>
  )
}
export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="sec"><header><h2>{title}</h2>{action}</header>{children}</section>
}
export const Status = ({ r }: { r: Rec }) => r.kind === 'file' || r.kind === 'move' && r.status === 'applied' || r.kind === 'inventory' && r.status === 'ok' ? null : <span className={'tag ' + r.status}>{KINDS[r.kind].statuses[r.status]}</span>

export function RecRow({ r, showKind }: { r: Rec; showKind?: boolean }) {
  const { pending } = useStore(), { teams } = useMeta(), name = useName(), p = pending.get(r.id)
  const date = r.kind === 'task' ? r.done_date ?? r.due_date : r.kind === 'textile' ? activityDate(r) : r.on_date
  const sub = [
    showKind && (r.kind === 'move' ? MOVES[r.data.type!] : r.kind === 'report' ? REPORT_TYPES[r.data.report_type!] : KINDS[r.kind].one),
    r.kind === 'file' ? [r.data.category, r.data.ext?.toUpperCase()].filter(Boolean).join(' · ') : r.kind === 'routine' ? `${r.data.start} · ${r.assignees.map(name).join(', ')}` : r.kind === 'inventory' ? `${available(r)} ${r.data.unit ?? ''}` : r.kind === 'report' || r.kind === 'move' ? name(r.created_by) : crew(r, name),
    r.kind === 'task' && r.data.whole_team && 'כל הצוות', r.kind === 'textile' && r.data.qty != null && `${r.data.qty} פריטים`, r.data.partner, r.data.time, r.kind === 'inventory' && [r.data.sku, place(r.data) || teams.find((t) => t.id === r.team_id)?.name].filter(Boolean).join(' · '), r.kind === 'report' && r.data.dept && (r.data.sent_at ? 'נשלח' : 'עוד לא נשלח'),
  ].filter(Boolean).join(' · ')
  return (
    <button className="row" onClick={() => go('r/' + (r.kind === 'move' ? r.data.item : r.id))}>
      {['textile', 'inventory'].includes(r.kind) && (r.data.thumb ? <img className="thumb" src={r.data.thumb} alt="" /> : <span className="thumb" />)}
      <span className="grow"><b>{r.title}</b>
        <span className="sub">{sub}{date && <>{sub && ' · '}<span className={isLate(r) ? 'late' : ''}>{isLate(r) ? 'באיחור, יעד ' : ''}{fmtDate(date)}{r.kind === 'task' && !r.done_date && r.data.due_time ? ' ' + r.data.due_time : ''}</span></>}</span>
      </span>
      {r.kind === 'task' && ['urgent', 'high'].includes(r.data.priority!) && !['done', 'cancelled'].includes(r.status) && <span className={'tag pr-' + r.data.priority}>{PRIORITIES[r.data.priority!]}</span>}
      {isShort(r) && r.status === 'ok' && <span className="tag bad">{shortText(r).split(' מתוך')[0]}</span>}
      {p ? <span className={'tag ' + (p.state === 'pending' ? 'wait' : 'bad')}>{p.state === 'pending' ? 'טרם סונכרן' : 'דורש טיפול'}</span> : <Status r={r} />}
    </button>
  )
}
export function RecList({ items, empty, showKind, max = 50 }: { items: Rec[]; empty: string; showKind?: boolean; max?: number }) {
  const [n, setN] = useState(max)
  return (
    <div className="card">
      {items.slice(0, n).map((r) => <RecRow key={r.id} r={r} showKind={showKind} />)}
      {!items.length && <p className="empty">{empty}</p>}
      {items.length > n && <button className="row link" onClick={() => setN(n + 50)}>הצג עוד ({items.length - n})</button>}
    </div>
  )
}

/** טופס עם שמירת טיוטה אוטומטית במכשיר */
export function useDraft<T>(key: string, initial: () => T) {
  const [{ value, restored }, setS] = useState(() => { const d = readDraft<T>(key); return { value: d ?? initial(), restored: !!d } })
  const live = useRef(true)
  const set = (v: Partial<T>) => setS((s) => {
    const value = { ...s.value, ...v }
    if (live.current) writeDraft(key, value)
    return { ...s, value }
  })
  return {
    value, restored, set,
    done: () => { live.current = false; clearDraft(key) },
    reset: () => { live.current = true; clearDraft(key); setS({ value: initial(), restored: false }) },
  }
}
export const DraftNote = ({ d }: { d: { restored: boolean; reset: () => void } }) =>
  d.restored ? <div className="note">המשכנו מהטיוטה ששמרנו לך. <button type="button" className="link" onClick={d.reset}>התחל מחדש</button></div> : null

let show: (t: { text: string }) => void = () => {}
let until = 0
export const toast = (t: string) => { until = Date.now() + 3500; show({ text: t }) }
/** התראה שנכנסה: מחכה שהודעה שכבר מוצגת תסיים, כדי לא למחוק אישור שמירה */
export const toastLater = (t: string) => { setTimeout(() => toast(t), Math.max(0, until - Date.now())) }
export function Toast() {
  const [t, set] = useState<{ text: string } | null>(null)
  useEffect(() => { show = set }, [])
  useEffect(() => { if (t) { const x = setTimeout(() => set(null), 3500); return () => clearTimeout(x) } }, [t])
  return <div role="status">{t && <div className="toast">{t.text}</div>}</div>
}
export const Err = ({ children }: { children?: ReactNode }) => (children ? <div className="note bad" role="alert">{children}</div> : null)
