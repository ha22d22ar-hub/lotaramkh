// חישוב המדדים. קובץ טהור שרץ גם בדפדפן וגם בפונקציה jobs, כדי שהמסך, המייל והמצגת יציגו אותם מספרים.
import type { Rec } from './types.ts'

export const PRODUCE = 'ייצור', REPAIR = 'תיקון'
const zone = new Intl.DateTimeFormat('sv', { timeZone: 'Asia/Jerusalem' })
export const dayOf = (ts: string) => zone.format(new Date(ts))
/** משימה רגילה, בלי הפעולות היומיות שנמדדות בנפרד */
export const isTask = (r: Rec) => r.kind === 'task' && !r.data.routine
export interface Span { from: string; to: string }
const within = (d: string | null | undefined, s: Span) => !!d && d >= s.from && d <= s.to

export const MOVES: Record<string, string> = {
  in: 'כניסה למלאי', out: 'יציאה לשימוש', back: 'החזרה משימוש', transfer: 'העברת מיקום', repair_out: 'הוצאה לתיקון', repair_in: 'החזרה מתיקון', scrap: 'גריעה', count: 'עדכון ספירה', service: 'בדיקה או טיפול', state: 'עדכון מצב',
}
export const available = (r: Pick<Rec, 'data'>) => (r.data.qty ?? 0) - (r.data.repair ?? 0)
/** מתחת לסף, חסר או לא תקין. זהה ל-app.is_short בשרת. */
export const isShort = (r: Rec) => r.kind === 'inventory' && (['missing', 'repair', 'worn'].includes(r.status)
  || (r.status !== 'retired' && r.data.type === 'consumable' && r.data.min_qty != null && available(r) < r.data.min_qty))
export const shortText = (r: Rec) => (r.status === 'missing' ? 'חסר' : r.status === 'repair' ? 'בתיקון' : r.status === 'worn' ? 'בלאי' : `נשארו ${available(r)} מתוך מינימום ${r.data.min_qty}`)

/** הפריטים כפי שהיו בסוף התקופה, לפי המצב ששמור בתנועה הראשונה שאחריה */
function stockAt(all: Rec[], to: string, today: string) {
  const items = all.filter((r) => r.kind === 'inventory')
  if (to >= today) return items
  const next = new Map<string, Rec>()
  for (const m of all) if (m.kind === 'move' && m.data.before && dayOf(m.created_at) > to) {
    const cur = next.get(m.data.item!)
    if (!cur || m.created_at < cur.created_at) next.set(m.data.item!, m)
  }
  return items.filter((r) => dayOf(r.created_at) <= to).map((r) => {
    const b = next.get(r.id)?.data.before
    return b ? { ...r, status: b.status!, data: { ...r.data, qty: b.qty, repair: b.repair, min_qty: b.min_qty } } : r
  })
}

/** בזמן: עד תאריך היעד, ואם נקבעה שעה, עד השעה הזו */
export const onTime = (r: Rec) => r.status === 'done' && (r.done_date! < r.due_date! || (r.done_date === r.due_date && !(r.data.due_time && r.data.done_time && r.data.done_time > r.data.due_time)))
/** משימות שהגיע מועדן בתקופה, ולפיהן נמדדת עמידה בזמנים */
export const dueIn = (all: Rec[], s: Span, today: string) => all.filter((r) => isTask(r) && r.status !== 'cancelled' && within(r.due_date, s) && (r.status === 'done' || r.due_date! < today))
export interface Metric { key: string; label: string; value: number | null; prev: number | null; unit?: string; good?: 'up' | 'down'; items: Rec[]; note?: string }
type Calc = { value: number | null; items: Rec[]; note?: string }
const DEFS: { key: string; label: string; unit?: string; good?: 'up' | 'down'; calc: (all: Rec[], s: Span, today: string) => Calc }[] = [
  ...([['made', 'פריטים שיוצרו בטקסטיל', PRODUCE], ['fixed', 'תיקונים שבוצעו', REPAIR]] as const).map(([key, label, type]) => ({ key, label, good: 'up' as const, calc: (all: Rec[], s: Span) => {
    const items = all.filter((r) => r.kind === 'textile' && r.status === 'done' && r.data.work_type === type && within(r.done_date ?? r.on_date, s))
    return { value: items.reduce((n, r) => n + (r.data.qty ?? 0), 0), items }
  } })),
  { key: 'opened', label: 'משימות שנפתחו', calc: (all, s) => count(all.filter((r) => isTask(r) && within(dayOf(r.created_at), s))) },
  { key: 'closed', label: 'משימות שנסגרו', good: 'up', calc: (all, s) => count(all.filter((r) => isTask(r) && r.status === 'done' && within(r.done_date, s))) },
  { key: 'late', label: 'משימות באיחור', good: 'down', calc: (all, s, today) => {
    const at = s.to < today ? s.to : today
    return count(all.filter((r) => isTask(r) && r.status !== 'cancelled' && !!r.due_date && r.due_date < at && dayOf(r.created_at) <= at && (r.status !== 'done' || r.done_date! > at)))
  } },
  { key: 'ontime', label: 'עמידה בזמנים', unit: '%', good: 'up', calc: (all, s, today) => {
    const items = dueIn(all, s, today)
    return { value: items.length ? Math.round((items.filter(onTime).length / items.length) * 100) : null, items }
  } },
  { key: 'meetings', label: 'פגישות', calc: (all, s) => {
    const items = all.filter((r) => r.kind === 'meeting' && r.status === 'held' && within(r.on_date, s)), by = new Map<string, number>()
    for (const r of items) by.set(r.data.partner || 'אחר', (by.get(r.data.partner || 'אחר') ?? 0) + 1)
    return { value: items.length, items, note: [...by].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ') }
  } },
  { key: 'moves', label: 'תנועות מלאי', calc: (all, s) => count(all.filter((r) => r.kind === 'move' && r.status === 'applied' && !r.data.opening && within(r.on_date, s))) },
  { key: 'short', label: 'חוסרים פתוחים', good: 'down', calc: (all, s, today) => count(stockAt(all, s.to, today).filter(isShort)) },
]
const count = (items: Rec[]): Calc => ({ value: items.length, items })
export const metrics = (all: Rec[], now: Span, before: Span, today: string): Metric[] =>
  DEFS.map(({ calc, ...d }) => ({ ...d, ...calc(all, now, today), prev: calc(all, before, today).value }))

export const trend = (m: Pick<Metric, 'value' | 'prev' | 'good' | 'unit'>) => {
  if (m.value === null || m.prev === null) return { arrow: '', text: 'אין נתון להשוואה', tone: '' }
  const d = m.value - m.prev
  if (!d) return { arrow: '=', text: 'ללא שינוי', tone: '' }
  return { arrow: d > 0 ? '▲' : '▼', text: `${Math.abs(d)}${m.unit === '%' ? ' נקודות' : ''} ${d > 0 ? 'יותר' : 'פחות'}`, tone: !m.good ? '' : (d > 0) === (m.good === 'up') ? 'good' : 'bad' }
}
