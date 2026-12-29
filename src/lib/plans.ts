import { addDays, daysBetween, today } from './dates'

export interface PlanRow { id: string; sheet: SheetKey; section: string; n: number; title: string; cells: Record<string, string>; version: number }
export type SheetKey = 'projects' | 'tasks' | 'routines' | 'metrics' | 'people' | 'demos'
/** kind: fix לקריאה בלבד, calc מחושב. השאר ממלאים, כמו התאים הצהובים באקסל. */
export interface Col { k: string; label: string; kind: 'fix' | 'calc' | 'text' | 'long' | 'date' | 'num' | 'month'; options?: string[]; get?: (c: Record<string, string>) => string }
const STATUS = ['ירוק', 'צהוב', 'אדום', 'הושלם', 'מוקפא']
const fix = (k: string, label: string): Col => ({ k, label, kind: 'fix' }), c = (k: string, label: string, kind: Col['kind'] = 'text', options?: string[]): Col => ({ k, label, kind, options }), calc = (k: string, label: string, get: Col['get']): Col => ({ k, label, kind: 'calc', get })

const EVERY: Record<string, number> = { 'יומי': 1, 'שבועי': 7, 'דו-שבועי': 14, 'תלת-שבועי': 21, 'חודשי': 30, 'דו-חודשי': 61, 'רבעוני': 91, 'חצי-שנתי': 182 }
export const nextRun = (x: Record<string, string>) => (x.last && EVERY[x.every] ? addDays(x.last, EVERY[x.every]) : '')
/** בשגרה יומית יש יומיים של מרווח, כדי שסוף השבוע לא ייספר כאיחור */
export const runState = (x: Record<string, string>) => { const d = nextRun(x); return !d ? '' : today() > addDays(d, x.every === 'יומי' ? 2 : 0) ? 'באיחור' : 'בזמן' }
const left = (x: Record<string, string>) => { const l = [x.clear_until, x.license_until].filter(Boolean).map((d) => daysBetween(today(), d)); return l.length ? Math.min(...l) : null }
export const expiry = (x: Record<string, string>) => { const d = left(x); return d === null ? '' : d < 0 ? 'פג תוקף' : d <= 30 ? 'פג בתוך 30 יום' : 'תקין' }
export const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
/** מדד שמסמנים בו רק אם הדוח הוגש */
export const isFiled = (x: Record<string, string>) => (x.goal ?? '').startsWith('הוגש')
const year = (x: Record<string, string>) => {
  const v = MONTHS.map((_, i) => x['m' + (i + 1)]).filter(Boolean)
  if (isFiled(x)) return `${v.filter((y) => y === 'הוגש').length} / 12`
  if (!v.length) return ''
  const s = v.reduce((t, y) => t + Number(y), 0); return String(Math.round((x.avg ? s / v.length : s) * 100) / 100)
}

export const SHEETS: Record<SheetKey, { name: string; title: string; unit?: string; hint: (n: number) => string; cols: Col[] }> = {
  projects: { name: 'פרויקטים', title: 'פרויקט', unit: 'פרויקטים', hint: () => 'כל פרויקט בשורה אחת. לחיצה על פרויקט פותחת את כל העמודות לעדכון.', cols: [fix('kind', 'סוג'), fix('cluster', 'אשכול'), fix('priority', 'עדיפות'), c('lead', 'מוביל'), c('step', 'אבן הדרך הבאה'), c('due', 'תאריך יעד', 'date'), c('days_plan', 'ימים תכנון', 'num'), c('days_done', 'ימים בפועל', 'num'), c('status', 'סטטוס', 'text', STATUS), c('need', 'מה צריך / חסם', 'long')] },
  tasks: { name: 'משימות - מפה פרויקטאלית', title: 'משימה', unit: 'משימות', hint: (n) => `כל ${n} המשימות במפה. מעדכנים לפני סטטוס המפה התלת-שבועי.`, cols: [fix('area', 'תחום'), fix('kind', 'סוג'), fix('priority', 'עדיפות'), fix('urgent', 'דחיפות'), c('commander', 'מפקד פרויקט'), c('lead', 'מוביל פרויקט'), c('tp', 'ת״פ המוביל'), c('goal', 'יעד 2027', 'long'), c('due', 'תאריך יעד', 'date'), c('status', 'סטטוס', 'text', ['טרם התחיל', ...STATUS]), c('need', 'הערות / חסם', 'long')] },
  routines: { name: 'שגרות', title: 'שגרה', hint: () => 'אחרי כל ביצוע מעדכנים רק "בוצע לאחרונה". המועד הבא והמצב מחושבים לבד. מה שכבר מוגש באפליקציה מתעדכן לבד.', cols: [c('into', 'נכנס ל', 'text', ['דוח', 'מדד']), fix('every', 'תדירות'), c('owner', 'אחראי'), c('last', 'בוצע לאחרונה', 'date'), calc('next', 'מועד הבא', nextRun), calc('state', 'מצב', runState), c('note', 'הערות', 'long')] },
  metrics: { name: 'מדדים', title: 'מדד', hint: () => 'ממלאים בסוף כל חודש.', cols: [fix('goal', 'יעד'), ...MONTHS.map((x, i) => c('m' + (i + 1), x, 'month')), calc('year', 'שנתי', year)] },
  people: { name: 'סיווגים ורשיונות', title: 'שם', hint: () => 'ממלאים תאריכי תוקף ומצב טופס ניגוד עניינים. מצב התוקף מחושב לבד.', cols: [fix('cluster', 'אשכול'), c('clear_until', 'תוקף סיווג', 'date'), c('license_until', 'תוקף רישיון נהיגה', 'date'), calc('left', 'ימים לפקיעה', (x) => String(left(x) ?? '')), calc('state', 'מצב', expiry), c('coi', 'הצהרה על ניגוד עניינים', 'text', ['נחתם', 'לא נחתם', 'בטיפול']), c('coi_at', 'תאריך חתימה', 'date')] },
  demos: { name: 'דמצים', title: 'פריט', hint: () => '', cols: [c('topic', 'נושא'), c('status', 'סטטוס')] },
}
export const colValue = (x: Col, r: PlanRow) => (x.get ? x.get(r.cells) : r.cells[x.k] ?? '')
export const isDate = (x: Col) => x.kind === 'date' || x.k === 'next'
export const pastDue = (r: PlanRow) => (r.sheet === 'projects' || r.sheet === 'tasks') && !!r.cells.due && r.cells.due < today() && r.cells.status !== 'הושלם'
export const PLAN_LABELS = Object.fromEntries(Object.values(SHEETS).flatMap((s) => s.cols.filter((x) => !['fix', 'calc'].includes(x.kind)).map((x) => ['plan_' + x.k, x.label])))

/** גיליון "סיכום": אותם מדדים ואותם חישובים כמו באקסל */
export function summary(rows: PlanRow[]): [string, string, string | number][] {
  const of = (k: SheetKey) => rows.filter((r) => r.sheet === k), p = of('projects'), t = of('tasks'), s = of('routines'), h = of('people'), st = (l: PlanRow[], v: string) => l.filter((r) => r.cells.status === v).length, sum = (k: string) => p.reduce((a, r) => a + Number(r.cells[k] || 0), 0)
  return [['פרויקטים', 'פרויקטים במעקב', p.length], ['פרויקטים', 'באדום', st(p, 'אדום')], ['פרויקטים', 'בצהוב', st(p, 'צהוב')], ['פרויקטים', 'הושלמו', st(p, 'הושלם')], ['פרויקטים', 'אבני דרך שמועדן עבר', p.filter(pastDue).length], ['פרויקטים', 'ימים: בפועל מתוך התכנון', `${sum('days_done')} / ${sum('days_plan')}`],
    ['מפה פרויקטאלית', 'משימות במפה', t.length], ['מפה פרויקטאלית', 'משימות באדום', st(t, 'אדום')], ['מפה פרויקטאלית', 'משימות שהושלמו', st(t, 'הושלם')], ['מפה פרויקטאלית', 'משימות בלי מוביל', t.filter((r) => !r.cells.lead).length],
    ['שגרות', 'שגרות באיחור', s.filter((r) => runState(r.cells) === 'באיחור').length], ['אנשים', 'סיווגים ורשיונות שפג תוקפם', h.filter((r) => expiry(r.cells) === 'פג תוקף').length], ['אנשים', 'יפוגו בתוך 30 יום', h.filter((r) => expiry(r.cells) === 'פג בתוך 30 יום').length], ['אנשים', 'הצהרות ניגוד עניינים שטרם נחתמו', h.filter((r) => ['לא נחתם', 'בטיפול'].includes(r.cells.coi)).length]]
}
