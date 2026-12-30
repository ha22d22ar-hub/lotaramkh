import { DAYS } from './routines.ts'
import { parse } from './dates'
import type { AuditRow, FileRef } from './types'

export type Every = 'week' | 'week2' | 'week3' | 'month' | 'month2' | 'quarter' | 'half'
export const EVERY: Record<Every, string> = { week: 'שבועי', week2: 'אחת לשבועיים', week3: 'אחת לשלושה שבועות', month: 'חודשי', month2: 'אחת לחודשיים', quarter: 'רבעוני', half: 'חצי שנתי' }
export const CYCLE_KINDS = { report: 'דוח', talk: 'שיחה', task: 'משימה' } as const
export interface Cycle {
  id: string; title: string; kind: keyof typeof CYCLE_KINDS; owner_post: string; ok_post: string | null; help_post: string | null; help_text: string
  every: Every; first_on: string | null; due_time: string | null; warn_owner: number[]; warn_ok: number[]; warn_at: string
  auto: string | null; secret: boolean; see_posts: string[]; note: string; active: boolean; version: number
  own: boolean; ok: boolean; help: boolean; open: boolean; owner_text: string; ok_text: string | null; help_name: string | null
}
export interface Run {
  id: string; cycle: string; due: string; slot: string; state: 'open' | 'sent' | 'done'; late: boolean; why: string | null; version: number
  sent_at: string | null; ok_at: string | null; help_at: string | null; sent_by: string | null; ok_by: string | null; help_by: string | null; rec: string | null
  sent_note?: string; ok_note?: string; back_note?: string; files?: FileRef[]
}
export interface Post { id: string; key: string | null; name: string; holder: string | null; team_id: string | null; version: number; who: string; open: number; terms: { who: string; from: string; to: string | null }[] }
export interface Board { admin: boolean; all: boolean; cycles: Cycle[]; runs: Run[]; posts: Post[] }
export interface AmmoRow { name: string; want: number | null; have: number | null; note?: string }
export interface Stock {
  at: string; teams: { team: string; items: number; qty: number; repair: number; counted: number; diff: number; signed: number }[]
  diff: { id: string; title: string; book: number; have: number; unit: string; on: string }[]
  fixed: { on: string; items: number; short: { title: string; book: number; have: number }[] } | null
}
export interface RunPage {
  denied?: string; admin: boolean; cycle: Cycle; run: Run; late_text: string | null; history: Run[]
  log?: { at: string; by: string; post: string; action: string; note: string }[]
  stock?: Stock; since?: string | null; changes?: { at: string; by: string; name: string; old: AuditRow['old']; new: AuditRow['new'] }[] | null; sheet?: AmmoRow[]
}

/** אותו תפקיד אחראי ומאשר: אין הגשה נפרדת, רק אישור ביצוע */
export const isSelf = (c: Cycle) => c.owner_post === c.ok_post
export const LOG: Record<string, string> = { send: 'הגשה או סימון ביצוע', ok: 'אישור', back: 'החזרה לתיקון', help: 'סימון טיפול', view: 'צפייה', edit: 'עריכה', move: 'הזזת מועד', blocked: 'ניסיון שנחסם' }
export function stateOf(c: Cycle, r: Run): [string, string] {
  if (r.state === 'done') return [c.ok_post ? 'אושר' : 'בוצע', 'ok']
  if (r.late) return ['באיחור', 'red']
  return r.state === 'sent' ? [c.kind === 'report' ? 'הוגש, ממתין לאישור' : 'בוצע, ממתין לאישור', 'warn'] : [c.kind === 'report' && !isSelf(c) ? 'טרם הוגש' : 'טרם בוצע', '']
}
/** יום היעד במילים, לפי התאריך הראשון והתדירות */
export function dayText(c: Pick<Cycle, 'every' | 'first_on' | 'due_time'>) {
  if (!c.first_on) return 'עוד לא נקבע'
  const d = parse(c.first_on)
  return (c.every.startsWith('week') ? 'יום ' + DAYS[d.getDay()] : `ב־${d.getDate()} לחודש`) + (c.due_time ? `, עד ${c.due_time.slice(0, 5)}` : '')
}
export const warnText = (l: number[]) => l.map((n) => (n === 0 ? 'ביום עצמו' : n === 1 ? 'יום לפני' : n === 2 ? 'יומיים לפני' : n === 7 ? 'שבוע לפני' : n === 14 ? 'שבועיים לפני' : `${n} ימים לפני`)).join(', ')
