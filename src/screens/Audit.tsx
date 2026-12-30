import { useEffect, useState } from 'react'
import { call, message } from '../lib/api'
import { fmtDate, fmtTime } from '../lib/dates'
import { GUEST_KINDS, countText, FIELDS, GREETS, AVAIL, CLEAR, KINDS, PERMS, place, PRIORITIES, REPEATS, REPORT_TYPES, ROLES, REQ_KINDS, REQ_STATES } from '../lib/model'
import { sync } from '../lib/store'
import { entries, LEVELS, pathName, whoName } from '../lib/library'
import { DAYS, ROTA } from '../lib/routines.ts'
import { EVERY, type Every } from '../lib/cycles'
import { MOVES } from '../lib/metrics.ts'
import type { Acl, AuditRow, Guest, FileVersion, CheckItem, FileRef, ItemState, Count, LogEntry, Kind, Material, Meta } from '../lib/types'
import { Err, F, Pick, toast, useMeta } from '../ui'

const ACTIONS: Record<string, string> = { create: 'יצירה', update: 'עדכון', delete: 'מחיקה', restore: 'שחזור', approve: 'אישור', login: 'כניסה', disable: 'השבתה', enable: 'הפעלה מחדש', disconnect: 'ניתוק מכשירים', invite: 'קישור אישי', face_on: 'הפעלת זיהוי במכשיר', face_off: 'ביטול זיהוי במכשיר', code_set: 'בחירת קוד כניסה', code_reset: 'איפוס קוד כניסה' }
const ENTITIES: Record<string, string> = { ...Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.one])), profiles: 'משתמש', teams: 'צוות', folders: 'תיקייה', musters: 'מסדר', releases: 'שחרור ויום הולדת', cleanings: 'מסדר ניקיון', signouts: 'חתימה על ציוד', events: 'אירוע בלו״ז', clearances: 'סיווג', plans: 'תוכנית 2027', requests: 'בקשה', settings: 'הגדרה', posts: 'תפקיד', cycles: 'פריט בלוח המחזורי' }
export const SETTING_NAMES: Record<string, string> = { taps: 'כיתוב בלחיצות', logo: 'לוגו במסך הטעינה', alerts: 'התראות', tasks: 'תזכורות ועומס במשימות', textile: 'תזכורות תיעוד', inventory: 'בדיקות ציוד', signouts: 'חתימה על ציוד', requests: 'בקשות', stock_list: 'רשימת הציוד של בינוי מבצעי', cleaning: 'הגדרות מסדרים', stock_editors: 'חיילים שעורכים מלאי', task_givers: 'חיילים שנותנים משימות', clearance_people: 'מי רואה סיווגים', tzelem_people: 'מי שולט בספירת צל״ם', sign_desks: 'החתמות נפרדות לצוות', guest_desks: 'החתמת חיילים שלא מהמחלקה', week_plan: 'לו״ז שבועי', report_infra: 'סעיפים: סיור בתשתיות אימון', report_tzelem: 'פריטים: ספירת צל״ם', report_stock: 'פריטים: ספירת מלאי בינוי מבצעי, ציוד קבוע', report_security: 'סעיפים: ניהול אבטחה', app: 'עריכת האפליקציה', library: 'ספריית מסמכים', file_categories: 'קטגוריות מסמכים', weekly: 'סיכום שבועי במייל', daily_template: 'תבנית דוח יומי', weekly_template: 'תבנית סיכום שבועי', presentation_template: 'תבנית מצגת', work_types: 'סוגי עבודה', inventory_categories: 'קטגוריות מלאי', meeting_partners: 'עם מי נפגשים' }

/** ערך טכני לטקסט קריא */
export function show(m: Meta, field: string, v: unknown, entity: string): string {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return 'ריק'
  if (typeof v === 'boolean') return v ? 'כן' : 'לא'
  const person = (id: unknown) => m.people.find((p) => p.id === id)?.full_name ?? String(id)
  if (['assignees', 'shared_with'].includes(field)) return (v as string[]).map(person).join(', ')
  if (['approved_by', 'created_by'].includes(field)) return person(v)
  if (field === 'data.photos' || field === 'data.deck_photos') return `${(v as unknown[]).length} תמונות`
  if (field === 'data.materials') return (v as Material[]).map((x) => [x.name, x.qty, x.unit].filter(Boolean).join(' ')).join(', ')
  if (field === 'data.acl' || field === 'acl') return entries(v as Acl).map((e) => `${whoName(m, e.who)}: ${LEVELS.find(([l]) => l === e.level)![1]}`).join('\n') || 'רק המנהל ומי שהעלה'
  if (field === 'data.versions') return (v as FileVersion[]).map((x) => `${x.n}. ${x.name}, ${x.who}`).join('\n')
  if (field === 'data.folder' || field === 'parent_id') return pathName(m, String(v)) || 'תיקייה שנמחקה'
  if (field === 'data.days') return (v as number[]).map((d) => DAYS[d]).join(', ')
  if (field === 'data.rota') return ROTA[String(v)] ?? String(v)
  if (field === 'data.roster') return Object.entries(v).map(([d, id]) => `${d.split('-').reverse().join('.')}: ${person(id)}`).join('\n') || 'ריק'
  if (['data.fix_to', 'data.done_by'].includes(field)) return person(v)
  if (field === 'data.log') return (v as LogEntry[]).map((x) => [x.name, x.status && KINDS.task.statuses[x.status], x.approved && 'אישור ביצוע', x.returned && 'החזרה לתיקון', x.due !== undefined && `מועד ${x.due || 'הוסר'}`, x.text, x.photos?.length && `${x.photos.length} תמונות`].filter(Boolean).join(', ')).join('\n')
  if (field === 'data.acks') return Object.keys(v).map(person).join(', ') || 'ריק'
  if (field === 'data.guests') return (v as Guest[]).map((g) => `${g.name} (${GUEST_KINDS[g.kind]})`).join(', ')
  if (field === 'data.checklist') return (v as CheckItem[]).map((x) => (x.ok === false ? 'תקול: ' : x.done ? '✓ ' : '') + x.text + (x.note ? `, ${x.note}` : '')).join('\n')
  if (field === 'data.counts') return (v as Count[]).map((x) => `${x.name}: ${countText(x)}`).join('\n')
  if (field === 'value' && Array.isArray(v) && typeof v[0] === 'object') return (v as Count[]).map((x) => `${x.group ? x.group + ': ' : ''}${x.name}${x.want != null ? ` (${x.want})` : ''}`).join('\n')
  if (field === 'data.files') return (v as FileRef[]).map((x) => x.name).join(', ')
  if (field === 'data.links') return (v as string[]).length === 1 ? 'פריט אחד' : `${(v as string[]).length} פריטים`
  if (field === 'data.repeat') return REPEATS[String(v)] ?? String(v)
  if (field === 'avail') return AVAIL[String(v)] ?? String(v)
  if (field === 'data.holder') return person(v)
  if (field === 'data.type') return MOVES[String(v)] ?? (v === 'fixed' ? 'קבוע' : 'משתנה')
  if (field === 'data.before' || field === 'data.after') { const x = v as ItemState; return [`כמות ${x.qty}`, KINDS.inventory.statuses[x.status ?? ''], place(x)].filter(Boolean).join(', ') }
  if (field === 'data.condition') return KINDS.inventory.statuses[String(v)]
  if (field === 'auth_user_id') return 'חובר'
  if (field === 'cyc_every') return EVERY[v as Every] ?? String(v)
  if (field === 'cyc_first') return fmtDate(String(v))
  if (field === 'team_id') return m.teams.find((t) => t.id === v)?.name ?? String(v)
  if (field === 'kind') return KINDS[v as Kind].one
  if (field === 'status') return KINDS[entity as Kind]?.statuses[String(v)] ?? String(v)
  if (field === 'role') return ROLES[v as keyof typeof ROLES]
  if (field === 'sign_state') return { out: 'חתום', asked: 'ממתין לאישור החזרה', back: 'הוחזר' }[String(v)] ?? String(v)
  if (field === 'req_kind') return REQ_KINDS[v as keyof typeof REQ_KINDS] ?? String(v)
  if (field === 'req_state') return REQ_STATES[v as keyof typeof REQ_STATES]?.[0] ?? String(v)
  if (field === 'req_day' || field === 'ev_day' || field === 'clear_until' || field === 'release_day' || field === 'birthday') return fmtDate(String(v))
  if (field === 'clear_state') return CLEAR[v as keyof typeof CLEAR]?.[0] ?? String(v)
  if (field === 'dow') return DAYS[v as number]
  if (field === 'takers') return (v as string[]).map(person).join(', ')
  if (field === 'report_to') return person(v)
  if (field === 'greet') return GREETS[v as keyof typeof GREETS]?.pick ?? String(v)
  if (field === 'extra_teams') return (v as string[]).map((x) => m.teams.find((t) => t.id === x)?.name ?? x).join(', ')
  if (field === 'perms') return (v as string[]).map((p) => PERMS[p] ?? p).join(', ')
  if (field === 'data.report_type') return REPORT_TYPES[String(v)]
  if (field === 'data.priority') return PRIORITIES[String(v)] ?? String(v)
  if (field.endsWith('_at')) return fmtTime(String(v))
  if (Array.isArray(v)) return v.map((x) => m.people.find((p) => p.id === x)?.full_name ?? x).join(', ')
  if (entity === 'settings' && 'days' in (v as object)) { const c = v as Meta['settings']['cleaning']['value']; return [...Object.entries(c.days).map(([k, x]) => `${DAYS[+k]}: ${x.kind === 'big' ? 'מסדר גדול' : 'מסדר קטן'}, ${{ girls: 'בנות', boys: 'בנים', all: 'כולם' }[x.who]}, ${x.place || 'בלי מקום'}, ${x.remind} עד ${x.due}`), `קטן: ${c.small.join(', ')}`, `גדול: ${c.big.join(', ')}`, `בנות: ${c.girls.map(person).join(', ')}`, `בנים: ${c.boys.map(person).join(', ')}`, `מסמנים: ${c.by.map(person).join(', ')}`].join('\n') }
  if (entity === 'settings' && Object.values(v as object).some((x) => x && typeof x === 'object' && ('am' in x || 'noon' in x || 'eve' in x))) return Object.entries(v as Meta['settings']['week_plan']['value']).map(([k, x]) => `${DAYS[+k]}: ${[...(x.am ?? []), ...(x.noon ?? []), ...(x.eve ?? [])].join(', ')}`).join('\n')
  if (typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k}: ${x && typeof x === 'object' ? JSON.stringify(x) : x}`).join('\n')
  return String(v)
}

/** רישום ישן במבנה לא מוכר מוצג כמו שהוא, ולא מפיל את היומן */
const text = (m: Meta, k: string, v: unknown, entity: string) => { try { return show(m, k, v, entity) ?? String(v) } catch { return typeof v === 'object' ? JSON.stringify(v) : String(v) } }

export function AuditItem({ a, onRestore }: { a: AuditRow; onRestore?: () => void }) {
  const m = useMeta()
  const late = a.client_at && Math.abs(+new Date(a.at) - +new Date(a.client_at)) > 120_000
  return <details className="row" style={{ display: 'block' }}>
    <summary style={{ color: 'inherit' }}><span><b>{a.actor_name}: {ACTIONS[a.action] ?? a.action}, {ENTITIES[a.entity] ?? a.entity} "{SETTING_NAMES[a.label] ?? a.label}"</b>
      <span className="sub">{fmtTime(a.at)}{a.device && ` · ${a.device}`}{late && ` · בוצע בלי רשת ב-${fmtTime(a.client_at)}`}</span></span></summary>
    <dl>{Object.keys(a.new ?? {}).map((k) => <div key={k} style={{ display: 'contents' }}><dt>{FIELDS[k] ?? k}</dt>
      <dd className="pre">{a.old && <><span className="old">{text(m, k, a.old[k], a.entity)}</span>{' ← '}</>}<span className="new">{text(m, k, a.new![k], a.entity)}</span></dd></div>)}</dl>
    {onRestore && a.action === 'delete' && <button className="btn" style={{ marginTop: 12 }} onClick={onRestore}>שחזר את הפריט</button>}
  </details>
}

/** only: יומן של סוג אחד בלבד */
export function Audit({ only = '' }: { only?: string }) {
  const m = useMeta(), empty = { q: '', actor: '', entity: only, action: '', from: '', to: '' }
  const [f, setF] = useState(empty), [rows, setRows] = useState<AuditRow[]>([]), [more, setMore] = useState(false), [err, setErr] = useState(''), [tick, setTick] = useState(0)
  const fetchRows = (before: number | null) => call<AuditRow[]>('search_audit', { p_q: f.q || null, p_actor: f.actor || null, p_entity: f.entity || null, p_action: f.action || null, p_from: f.from || null, p_to: f.to || null, p_before: before })
  useEffect(() => {
    let live = true
    const t = setTimeout(() => fetchRows(null).then((r) => { if (live) { setRows(r); setMore(r.length === 50); setErr('') } }, (e) => live && setErr(message(e))), 300)
    return () => { live = false; clearTimeout(t) }
  }, [f, tick])
  const next = () => fetchRows(rows[rows.length - 1].id).then((r) => { setRows([...rows, ...r]); setMore(r.length === 50) }, (e) => setErr(message(e)))
  const restore = (id: string) => call('restore_record', { p_id: id }).then(() => { toast('הפריט שוחזר'); setTick(tick + 1); void sync() }, (e) => toast(message(e)))
  return <>
    <input type="search" aria-label="חיפוש ביומן" placeholder="חיפוש ביומן" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
    <details><summary>סינון</summary><div className="two">
      <Pick label="מי" value={f.actor} onChange={(actor) => setF({ ...f, actor })} empty="כולם" options={m.people.map((p) => [p.id, p.full_name])} />
      <Pick label="פעולה" value={f.action} onChange={(action) => setF({ ...f, action })} empty="הכול" options={Object.entries(ACTIONS)} />
      {!only && <Pick label="סוג" value={f.entity} onChange={(entity) => setF({ ...f, entity })} empty="הכול" options={Object.entries(ENTITIES)} />}
      <F label="מתאריך"><input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></F>
      <F label="עד תאריך"><input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></F>
    </div></details>
    <Err>{err}</Err>
    <div className="card">{rows.map((a) => <AuditItem key={a.id} a={a} onRestore={m.me.role === 'manager' ? () => restore(a.entity_id) : undefined} />)}
      {!rows.length && !err && <p className="empty">אין רישומים שמתאימים לסינון.</p>}
      {more && <button className="row link" onClick={next}>הצג עוד</button>}</div>
  </>
}
