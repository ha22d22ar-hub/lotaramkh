// חישובי הפעולות היומיות. טהור, משותף לדפדפן ולפונקציה jobs.
import { addDays, parse, weekStart } from './dates.ts'
import type { Meta, Rec } from './types.ts'

export const DAY = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳']
export const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']
export const ROTA: Record<string, string> = { fixed: 'אחראי קבוע', day: 'מתחלף בכל יום ביצוע', week: 'מתחלף בכל שבוע' }
export const isRun = (r: Rec) => r.kind === 'task' && !!r.data.routine
export type RunState = 'done' | 'missed' | 'late' | 'open'
export const STATE: Record<RunState, string> = { done: 'בוצע', missed: 'לא בוצע', late: 'עבר הזמן', open: 'ממתין' }
/** null כשהפעולה של אותו יום בוטלה ולא נספרת */
export function runState(r: Rec, today: string, clock = '00:00'): RunState | null {
  if (r.status === 'done') return 'done'
  if (r.status === 'cancelled') return r.data.missed ? 'missed' : null
  return r.due_date! < today ? 'missed' : r.due_date === today && clock >= (r.data.due_time ?? '24') ? 'late' : 'open'
}
/** מי אחראי ביום מסוים. מראה של app.duty בשרת. */
export function dutyOn(m: Meta, r: Rec, d: string): string | undefined {
  const person = (id?: string) => m.people.find((p) => p.id === id && p.active), swap = person(r.data.roster?.[d])
  if (swap) return swap.id
  let k = 0
  if (r.data.rota === 'week') k = Math.round((+parse(weekStart(d)) - +parse(weekStart(r.on_date!))) / 6048e5)
  if (r.data.rota === 'day') for (let x = r.on_date!; x < d; x = addDays(x, 1)) if (r.data.days!.includes(parse(x).getDay())) k++
  const order = r.assignees.map((_, i) => person(r.assignees[(k + i) % r.assignees.length])).filter((p) => !!p)
  return (r.data.rota === 'fixed' ? order[0] : order.find((p) => p.avail !== 'away' || (p.avail_until && p.avail_until < d)) ?? order[0])?.id
}
export const nextDays = (r: Rec, from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i)).filter((d) => r.data.days!.includes(parse(d).getDay()) && d >= r.on_date!)

export interface Cell { state: RunState; who: string; time?: string; faults?: number; id: string }
export interface Score { name: string; done: number; total: number; pct: number | null }
export interface RoutineWeek { rows: (Score & { cells: (Cell | null)[] })[]; people: Score[]; total: Score }
const score = (name: string, xs: { state: RunState }[]): Score => { const done = xs.filter((x) => x.state === 'done').length, total = xs.filter((x) => x.state !== 'open').length; return { name, done, total, pct: total ? Math.round((done / total) * 100) : null } }

/** כל הביצועים בטווח, עם המצב של כל אחד */
export function runs(all: Iterable<Rec>, from: string, to: string, name: (id: string) => string, today: string, clock?: string) {
  return [...all].filter((r) => isRun(r) && r.due_date! >= from && r.due_date! <= to).flatMap((r) => {
    const state = runState(r, today, clock)
    return state ? [{ r, state, id: r.id, day: r.due_date!, routine: r.data.routine!, person: r.data.done_by ?? r.assignees[0], who: name(r.data.done_by ?? r.assignees[0]), time: r.data.done_time, faults: r.data.faults }] : []
  }).sort((a, b) => a.day.localeCompare(b.day) || (a.r.data.start ?? '').localeCompare(b.r.data.start ?? ''))
}
export function routineWeek(all: Iterable<Rec>, from: string, name: (id: string) => string, today: string, clock?: string): RoutineWeek {
  const list = runs(all, from, addDays(from, 6), name, today, clock), by = <K extends 'routine' | 'person'>(k: K) => [...new Set(list.map((x) => x[k]))].map((id) => list.filter((x) => x[k] === id))
  return {
    rows: by('routine').map((xs) => ({ ...score(xs.at(-1)!.r.title, xs), cells: Array.from({ length: 7 }, (_, i) => { const x = xs.find((y) => y.day === addDays(from, i)); return x ? { state: x.state, who: x.who, time: x.time, faults: x.faults, id: x.id } : null }) })),
    people: by('person').map((xs) => score(xs[0].who, xs)).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1)), total: score('', list),
  }
}
export const pct = (s: Score) => (s.pct === null ? '' : `${s.pct}%`)
