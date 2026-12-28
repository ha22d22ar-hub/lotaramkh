import { PRODUCE, REPAIR } from './metrics.ts'
import { addDays, iso, parse, preset, today, weekStart, type Preset } from './dates'
import { activityDate, matches } from './model'
import type { Rec } from './types'

// נספרים רק ייצור ותיקון. שאר סוגי העבודה (גזירה, תפירה) הם שלבים, וספירתם הייתה מכפילה פריטים.

/** כל התיעודים. הסוג doc נשאר לדיווחי תקלות של חיילים. */
export const isDoc = (r: Rec) => r.kind === 'textile' || r.kind === 'doc'

export interface Filter { period: string; from: string; to: string; who: string; team: string; type: string; status: string; q: string }
export const emptyFilter = (): Filter => ({ period: 'השבוע', ...preset('השבוע'), who: '', team: '', type: '', status: '', q: '' })
export const toQuery = (f: Filter) => new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString()
export function fromQuery(q: URLSearchParams): Filter {
  const f = { ...emptyFilter(), ...(q.size ? { period: '' } : {}), ...Object.fromEntries(q) } as Filter
  return f.period ? { ...f, ...preset(f.period as Preset) } : f
}
export const select = (records: Iterable<Rec>, f: Filter, name: (id: string) => string) =>
  [...records].filter((r) => isDoc(r) && activityDate(r) >= f.from && activityDate(r) <= f.to && (!f.who || r.assignees.includes(f.who))
    && (!f.team || r.team_id === f.team) && (!f.type || r.data.work_type === f.type) && (!f.status || r.status === f.status) && matches(r, f.q, name))
    .sort((a, b) => activityDate(b).localeCompare(activityDate(a)) || b.created_at.localeCompare(a.created_at))

export interface Totals { made: number; fixed: number; jobs: number; done: number }
/** הכמויות נספרות רק מתיעודים שהושלמו */
export function totals(items: Rec[]): Totals {
  const t = { made: 0, fixed: 0, jobs: 0, done: 0 }
  for (const r of items) {
    if (r.status === 'cancelled' || r.kind === 'doc') continue
    t.jobs++
    if (r.status !== 'done') continue
    t.done++
    if (r.data.work_type === PRODUCE) t.made += r.data.qty ?? 0
    if (r.data.work_type === REPAIR) t.fixed += r.data.qty ?? 0
  }
  return t
}
const short = (s: string) => { const d = parse(s); return `${d.getDate()}.${d.getMonth() + 1}` }
const month = (s: string) => s.slice(0, 7) + '-01'
export type Unit = 'day' | 'week' | 'month'
export const unitFor = (f: Filter): Unit => { const n = (+parse(f.to) - +parse(f.from)) / 864e5; return n <= 13 ? 'day' : n <= 100 ? 'week' : 'month' }
export function buckets(items: Rec[], f: Filter, unit: Unit) {
  const start = (s: string) => (unit === 'day' ? s : unit === 'week' ? weekStart(s) : month(s))
  const next = (s: string) => (unit === 'day' ? addDays(s, 1) : unit === 'week' ? addDays(s, 7) : (() => { const d = parse(s); return iso(new Date(d.getFullYear(), d.getMonth() + 1, 1)) })())
  const out: ({ key: string; label: string; long: string } & Totals)[] = []
  for (let k = start(f.from); k <= f.to && out.length < 60; k = next(k)) {
    out.push({ key: k, ...totals(items.filter((r) => start(activityDate(r)) === k)),
      label: unit === 'month' ? parse(k).toLocaleDateString('he-IL', { month: 'short' }) : short(k),
      long: unit === 'month' ? parse(k).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' }) : unit === 'week' ? `שבוע ${short(k)} עד ${short(addDays(k, 6))}` : parse(k).toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric' }) })
  }
  return out
}
export const byPerson = (items: Rec[], name: (id: string) => string) =>
  [...new Set(items.flatMap((r) => r.assignees))].map((id) => ({ key: id, long: name(id), ...totals(items.filter((r) => r.assignees.includes(id))) })).sort((a, b) => b.made + b.fixed - a.made - a.fixed)

export const isStale = (r: Rec, days: number) => r.kind === 'textile' && r.status === 'in_progress' && r.on_date! <= addDays(today(), -days)
/** כמות ותמונה הן חובה רק בצוות הטקסטיל. מראה של app.textile_complete בשרת. */
export const isComplete = (r: Pick<Rec, 'data' | 'team_id'>, teams: { id: string; name: string }[]) => !teams.find((t) => t.id === r.team_id)?.name.includes('טקסטיל') || ((r.data.qty ?? 0) > 0 && !!r.data.photos?.length)

export async function exportExcel(items: Rec[], name: (id: string) => string, team: (id: string | null) => string, status: (r: Rec) => string, file: string) {
  const { default: write } = await import('write-excel-file/browser')
  const head = (t: string) => ({ value: t, fontWeight: 'bold' as const, backgroundColor: '#C8102E', textColor: '#FFFFFF' })
  const date = (s: string | null) => (s ? { value: new Date(s + 'T00:00:00Z'), type: Date, format: 'dd/mm/yyyy' } : null)
  const text = (s?: string | null) => (s ? { value: s, type: String, wrap: true } : null)
  const rows = items.map((r) => [text(r.title), text(r.body), text(r.data.work_type), r.data.qty != null ? { value: r.data.qty, type: Number } : null, text(r.assignees.map(name).join(', ')), text(team(r.team_id)),
    date(r.on_date), date(r.done_date), text(status(r)), text((r.data.materials ?? []).map((m) => [m.name, m.qty, m.unit].filter(Boolean).join(' ')).join(', ')), text(r.data.notes),
    text(r.approved_by && name(r.approved_by)), date(r.approved_at && iso(new Date(r.approved_at))), { value: r.data.photos?.length ?? 0, type: Number }])
  const t = totals(items), sum = (l: string, v: number) => [{ value: l, fontWeight: 'bold' as const }, { value: v, type: Number }]
  await write([
    { sheet: 'תיעודים', rightToLeft: true, stickyRowsCount: 1, columns: [28, 40, 12, 10, 24, 18, 13, 13, 14, 28, 28, 18, 13, 10].map((width) => ({ width })),
      data: [['כותרת', 'תיאור הביצוע', 'סוג עבודה', 'כמות', 'מבצעים', 'צוות', 'התחלה', 'סיום', 'סטטוס', 'חומרים', 'הערות', 'אושר על ידי', 'תאריך אישור', 'תמונות'].map(head), ...rows] },
    { sheet: 'סיכום', rightToLeft: true, columns: [{ width: 28 }, { width: 14 }],
      data: [[head('סיכום'), head('')], sum('פריטים שיוצרו', t.made), sum('תיקונים', t.fixed), sum('משימות', t.jobs), sum('מתוכן הושלמו', t.done)] },
  ] as never).toFile(file)
}
