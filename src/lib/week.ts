// תוכן הסיכום השבועי והמצגת. טהור, משותף לדפדפן ולפונקציה jobs.
import { addDays, weekStart } from './dates.ts'
import { dayOf, isShort, isTask, metrics, MOVES, shortText, type Metric } from './metrics.ts'
import { routineWeek, type RoutineWeek } from './routines.ts'
import type { Rec, SettingsMap } from './types.ts'

export type SlideKey = 'open' | 'metrics' | 'photos' | 'done' | 'problems' | 'moves' | 'routines' | 'plan'
export interface Line { id?: string; title: string; note?: string }
export interface PhotoRef { rec: string; id: string; title: string }
export interface Snapshot {
  from: string; to: string; greeting: string; metrics: Omit<Metric, 'items'>[]
  reports: Line[]; done: Line[]; open: Line[]; shortages: Line[]; moves: Line[]; problems: Line[]; plan: Line[]
  photos: PhotoRef[]; sections: [string, string][]; titles: Record<SlideKey, string>
  /** חסר בסיכומים שנשלחו לפני שנוספו פעולות יומיות */
  routines?: RoutineWeek
}
export const day = (s: string) => { const [, m, d] = s.split('-'); return `${+d}.${+m}` }
export const range = (s: { from: string; to: string }) => `${day(s.from)} עד ${day(s.to)}.${s.to.slice(0, 4)}`

/** כל התמונות של השבוע שאפשר לבחור מהן, חוץ מצילומי מסמכים */
export const weekPhotos = (all: Rec[], from: string, to: string): PhotoRef[] => all.filter((r) => (['textile', 'report'].includes(r.kind) || (isTask(r) && r.status === 'done')) && !r.sensitive && r.status !== 'cancelled')
  .filter((r) => { const d = r.kind !== 'report' ? r.done_date ?? r.on_date! : r.on_date!; return d >= from && d <= to })
  .sort((a, b) => b.created_at.localeCompare(a.created_at))
  // במשימה נכנסות רק תמונות הביצוע, לא מה שצורף כהסבר
  .flatMap((r) => (r.kind === 'task' ? (r.data.log ?? []).flatMap((x) => x.photos ?? []) : r.data.photos ?? []).filter((p) => p.type !== 'doc').map((p) => ({ rec: r.id, id: p.id, title: r.title })))
export const MAX_PHOTOS = 6

export function buildWeek(rec: Rec, records: Rec[], name: (id: string) => string, titles: SettingsMap['presentation_template'], today: string): Snapshot {
  const from = weekStart(rec.on_date!), to = addDays(from, 6), all = records.filter((r) => r.id !== rec.id), inWeek = (d: string | null) => !!d && d >= from && d <= to
  // מידע רגיש נספר במדדים, אבל תוכנו לא יוצא למייל או למצגת
  const open_ = all.filter((r) => !r.sensitive), who = (r: Rec) => r.assignees.map(name).join(', ')
  const line = (r: Rec, note = ''): Line => ({ id: r.id, title: r.title, note })
  const text = (r: Rec, k: RegExp) => Object.entries(r.data.sections ?? {}).filter(([s, t]) => k.test(s) && t.trim()).map(([, t]) => t.trim())
  const reports = open_.filter((r) => r.kind === 'report' && inWeek(r.on_date)).sort((a, b) => a.on_date!.localeCompare(b.on_date!)), daily = reports.filter((r) => r.data.report_type === 'daily')
  const sections = Object.entries(rec.data.sections ?? {}).filter(([, t]) => t.trim()) as [string, string][]
  const mine = (k: RegExp) => sections.filter(([s]) => k.test(s)).flatMap(([, t]) => t.split('\n')).map((t) => t.trim()).filter(Boolean).map((title): Line => ({ title }))
  const PLAN = /תוכנית|מתוכנן/, BAD = /תקל|חוסר|חסר|בעי|לא הושלם|לא בוצע/
  const shortages = open_.filter(isShort).map((r) => line(r, shortText(r))), lastPlans = daily.filter((r) => text(r, PLAN).length), lastDay = lastPlans.at(-1)?.on_date
  const photos = weekPhotos(all, from, to)
  return {
    from, to, greeting: rec.data.greeting ?? '', sections, titles: { ...titles, ...rec.data.titles },
    metrics: metrics(all, { from, to }, { from: addDays(from, -7), to: addDays(from, -1) }, today).map(({ items: _, ...m }) => m),
    reports: reports.map((r) => line(r, name(r.created_by))),
    done: open_.filter((r) => (isTask(r) || r.kind === 'textile') && r.status === 'done' && inWeek(r.done_date)).map((r) => line(r, [r.kind === 'textile' && r.data.qty && `${r.data.qty} פריטים`, who(r)].filter(Boolean).join(', '))),
    open: open_.filter((r) => isTask(r) && !['done', 'cancelled'].includes(r.status)).sort((a, b) => (a.due_date ?? '9').localeCompare(b.due_date ?? '9'))
      .map((r) => line(r, [r.due_date && (r.due_date < today ? `באיחור מ-${day(r.due_date)}` : `יעד ${day(r.due_date)}`), who(r)].filter(Boolean).join(', '))),
    shortages, problems: [...mine(BAD), ...daily.flatMap((r) => text(r, BAD).map((title) => ({ id: r.id, title, note: day(r.on_date!) })))],
    moves: open_.filter((r) => r.kind === 'move' && r.status === 'applied' && !r.data.opening && inWeek(r.on_date)).sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((r) => ({ id: r.data.item, title: `${MOVES[r.data.type!]}: ${r.title}`, note: [moved(r), name(r.created_by), day(r.on_date ?? dayOf(r.created_at))].filter(Boolean).join(', ') })),
    plan: [...mine(PLAN), ...lastPlans.filter((r) => r.on_date === lastDay).flatMap((r) => text(r, PLAN).map((title) => ({ id: r.id, title, note: name(r.created_by) })))],
    routines: routineWeek(open_, from, name, today),
    photos: rec.data.deck_photos ? rec.data.deck_photos.flatMap((id) => photos.filter((p) => p.id === id)) : photos.slice(0, MAX_PHOTOS),
  }
}
/** השינוי בכמות, למשל "40 ← 30" */
export const moved = (r: Rec) => { const { before: b, after: a } = r.data; return b && a && b.qty !== a.qty ? `מ-${b.qty} ל-${a.qty}` : ['out', 'repair_out', 'repair_in'].includes(r.data.type!) && r.data.qty ? `כמות ${r.data.qty}` : '' }

export type Slide = { key: SlideKey; title: string } & ({ type: 'cover'; sub: string } | { type: 'metrics'; metrics: Snapshot['metrics'] } | { type: 'photos'; photos: PhotoRef[] } | { type: 'routines'; from: string; rows: RoutineWeek['rows']; people: RoutineWeek['people'] } | { type: 'list'; lines: Line[]; more: number })
const PER = 8, ROWS = 6
export function slides(s: Snapshot): Slide[] {
  const list = (key: SlideKey, lines: Line[], none: string): Slide => ({ key, title: s.titles[key], type: 'list', lines: lines.length ? lines.slice(0, PER) : [{ title: none }], more: Math.max(0, lines.length - PER) })
  return [
    { key: 'open', title: s.titles.open, type: 'cover', sub: range(s) },
    { key: 'metrics', title: s.titles.metrics, type: 'metrics', metrics: s.metrics },
    ...(s.photos.length ? [{ key: 'photos' as const, title: s.titles.photos, type: 'photos' as const, photos: s.photos }] : []),
    list('done', s.done, 'לא נסגרו משימות השבוע'),
    list('problems', [...s.shortages, ...s.problems], 'לא דווחו חוסרים או בעיות'),
    ...(s.moves.length ? [list('moves', s.moves, '')] : []),
    ...Array.from({ length: Math.ceil((s.routines?.rows.length ?? 0) / ROWS) }, (_, i, a = s.routines!): Slide => ({ key: 'routines', title: s.titles.routines ?? 'פעולות יומיות', type: 'routines', from: s.from, rows: a.rows.slice(i * ROWS, (i + 1) * ROWS), people: (i + 1) * ROWS >= a.rows.length ? a.people : [] })),
    list('plan', [...s.plan, ...s.open], 'לא הוזנה תוכנית'),
  ]
}
