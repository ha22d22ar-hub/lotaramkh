import { activityDate } from './model'
import { isTask } from './metrics.ts'
import type { Rec } from './types'

export const ACTIVITIES = {
  meetings: 'פגישות שהתקיימו', reports: 'דוחות', infra: 'סיורים בתשתיות אימון', tzelem: 'ספירות צל״ם', stock: 'ספירות ציוד קבוע', security: 'דוחות אבטחה', tasks_done: 'משימות שהושלמו', tasks_open: 'משימות שנפתחו', docs: 'תיעודים', textile: 'עבודות טקסטיל שהושלמו', moves: 'תנועות מלאי',
} as const
export type Activity = keyof typeof ACTIVITIES
export interface Query { activity: Activity; from: string; to: string; partner?: string; team?: string; who?: string }

const isActivity: Record<Activity, (r: Rec) => boolean> = {
  meetings: (r) => r.kind === 'meeting' && r.status === 'held',
  reports: (r) => r.kind === 'report',
  infra: (r) => r.kind === 'report' && r.data.report_type === 'infra',
  tzelem: (r) => r.kind === 'report' && r.data.report_type === 'tzelem',
  stock: (r) => r.kind === 'report' && r.data.report_type === 'stock',
  security: (r) => r.kind === 'report' && r.data.report_type === 'security',
  tasks_done: (r) => isTask(r) && r.status === 'done',
  tasks_open: (r) => isTask(r),
  docs: (r) => r.kind === 'doc',
  textile: (r) => r.kind === 'textile' && r.status === 'done',
  moves: (r) => r.kind === 'move' && r.status === 'applied',
}
export const dateOf = (a: Activity, r: Rec) => (a === 'tasks_open' ? new Date(r.created_at).toLocaleDateString('sv') : activityDate(r))

export const investigate = (records: Iterable<Rec>, q: Query) =>
  [...records].filter((r) => isActivity[q.activity](r) && dateOf(q.activity, r) >= q.from && dateOf(q.activity, r) <= q.to
    && (!q.partner || q.activity !== 'meetings' || r.data.partner === q.partner)
    && (!q.team || r.team_id === q.team) && (!q.who || r.assignees.includes(q.who) || r.created_by === q.who))
    .sort((a, b) => dateOf(q.activity, b).localeCompare(dateOf(q.activity, a)))

export function countBy(items: Rec[], keys: (r: Rec) => string[]): [string, number][] {
  const m = new Map<string, number>()
  for (const r of items) for (const k of keys(r)) m.set(k, (m.get(k) ?? 0) + 1)
  return [...m]
}
