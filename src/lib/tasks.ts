import { addDays, clock, daysBetween, parse, today } from './dates'
import { dueIn, onTime, type Span } from './metrics.ts'
import { exportSheets } from './inventory'
import { isLate, isOpen, KINDS, PRIORITIES } from './model'
import type { Meta, Person, Rec } from './types'

export const dueText = (r: Rec) => (r.due_date ? [short(r.due_date), r.data.due_time].filter(Boolean).join(' ') : '')
export const short = (d: string) => { const [, m, x] = d.split('-'); return `${+x}.${+m}` }
export const byDue = (a: Rec, b: Rec) => ((a.due_date ?? '9') + (a.data.due_time ?? '~')).localeCompare((b.due_date ?? '9') + (b.data.due_time ?? '~')) || rank(b) - rank(a)
const rank = (r: Rec) => ({ urgent: 2, high: 1 }[r.data.priority!] ?? 0)
export const team = (m: Meta, id: string) => m.people.filter((p) => p.active && p.team_id === id)

/** הזמינות היום. אחרי תאריך הסיום האדם חוזר להיות זמין לבד. */
export const availOn = (p: Person, day = today()) => (p.avail !== 'available' && (!p.avail_until || p.avail_until >= day) ? p.avail : 'available')

/** הימים שהמשימה תופסת. בלי תאריך התחלה היא נספרת ביום היעד בלבד, ואיחור נמשך עד היום. */
export function span(r: Rec): { from: string; to: string; lateTo?: string } | null {
  if (!r.due_date) return null
  const to = r.status === 'done' && r.done_date && r.done_date < r.due_date ? r.done_date : r.due_date, start = r.on_date && r.on_date <= to ? r.on_date : to, now = today()
  return { from: start, to, ...(isLate(r) && now > to && { lateTo: now }) }
}
export const onDay = (r: Rec, day: string) => { const s = isOpen(r) && span(r); return !!s && day >= s.from && day <= (s.lateTo ?? s.to) }
export const load = (all: Rec[], who: string, day: string) => all.filter((r) => r.kind === 'task' && r.assignees.includes(who) && onDay(r, day))
export interface Over { who: string; day: string; n: number }
export const overloads = (all: Rec[], who: string[], days: string[], max: number): Over[] => {
  const now = today(), open = all.filter((r) => isOpen(r) && r.due_date)
  return who.flatMap((w) => days.filter((d) => d >= now).map((day) => ({ who: w, day, n: load(open, w, day).length })).filter((x) => x.n > max))
}

export type Tone = 'open' | 'received' | 'in_progress' | 'waiting' | 'done' | 'late'
export const tone = (r: Rec): Tone => (isLate(r) ? 'late' : r.status.startsWith('waiting') ? 'waiting' : r.status as Tone)
export const TONES: Record<Tone, string> = { open: 'נפתחה', received: 'התקבלה', in_progress: 'בביצוע', waiting: 'ממתינה', done: 'הושלמה', late: 'באיחור' }
export const mark = (r: Rec) => ({ urgent: '‼', high: '!' }[r.data.priority!] ?? '')

export interface Perf { done: number; due: number; ontime: number; pct: number | null; open: number; late: number }
export function perf(items: Rec[], s: Span): Perf {
  const due = dueIn(items, s, today()), ok = due.filter(onTime).length, open = items.filter(isOpen)
  return { done: items.filter((r) => r.kind === 'task' && r.status === 'done' && r.done_date! >= s.from && r.done_date! <= s.to).length, due: due.length, ontime: ok, pct: due.length ? Math.round((ok / due.length) * 100) : null, open: open.length, late: open.filter(isLate).length }
}

/** מה נכנס לתוכנית העבודה של השבוע, לפי יום היעד */
export function plan(all: Rec[], from: string, teamId = '', who = '') {
  const to = addDays(from, 6), items = all.filter((r) => r.kind === 'task' && r.status !== 'cancelled' && (!teamId || r.team_id === teamId) && (!who || r.assignees.includes(who)))
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((day) => ({ day, items: items.filter((r) => r.due_date === day).sort(byDue) }))
  return { to, days, before: items.filter((r) => isOpen(r) && !!r.due_date && r.due_date < from).sort(byDue), running: items.filter((r) => isOpen(r) && (r.due_date ? r.due_date > to && !!r.on_date && r.on_date <= to : true)).sort(byDue) }
}
export const dayName = (d: string) => parse(d).toLocaleDateString('he-IL', { weekday: 'long' })
export const statusText = (r: Rec) => (isLate(r) ? 'באיחור, ' : '') + KINDS.task.statuses[r.status]

const cell = (s?: string | null) => (s ? { value: String(s), type: String, wrap: true } : null)
const date = (s?: string | null) => (s ? { value: new Date(s + 'T00:00:00Z'), type: Date, format: 'dd/mm/yyyy' } : null)
export function exportPlan(rows: Rec[], name: (id: string) => string, teamName: (id: string | null) => string, file: string) {
  return exportSheets(file, [['תוכנית עבודה', [['יום', 12], ['תאריך יעד', 13], ['שעה', 9], ['משימה', 32], ['מה לעשות', 44], ['מבצעים', 28], ['צוות', 18], ['דחיפות', 11], ['סטטוס', 20], ['בוצע', 13]],
    rows.map((r) => [cell(r.due_date && dayName(r.due_date)), date(r.due_date), cell(r.data.due_time), cell(r.title), cell(r.body), cell(r.assignees.map(name).join(', ')), cell(teamName(r.team_id)), cell(PRIORITIES[r.data.priority ?? 'normal']), cell(statusText(r)), date(r.done_date)])]])
}

/** התאריכים המהירים בטופס */
export const quickDates = (): [string, string][] => { const now = today(), dow = parse(now).getDay(); return [['היום', now], ['מחר', addDays(now, 1)], [dow < 4 ? 'יום חמישי' : 'יום חמישי הבא', addDays(now, dow < 4 ? 4 - dow : 11 - dow)], ['בעוד שבוע', addDays(now, 7)]] }
export const lateBy = (r: Rec) => { const n = daysBetween(r.due_date!, today()); return n ? (n === 1 ? 'יום אחד' : `${n} ימים`) : `מאז ${r.data.due_time ?? clock()}` }
