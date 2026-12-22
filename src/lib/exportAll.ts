import { DAYS, runs } from './routines.ts'
import { date, exportSheets, num, stockSheets, text, type Sheet } from './inventory'
import { clock, today } from './dates'
import { isTask } from './metrics.ts'
import { KINDS, PRIORITIES, REPORT_TYPES } from './model'
import { cur, pathName } from './library'
import { runSheet, weekSheet } from '../screens/Routines'
import type { Meta, Rec } from './types'
import type { Snapshot } from './week.ts'

export const MODULES: [string, string][] = [['task', 'משימות'], ['routine', 'פעולות יומיות'], ['inventory', 'מלאי ותנועות'], ['textile', 'טקסטיל'], ['report', 'דוחות וסיכומים'], ['doc', 'תיעודי ביצוע'], ['meeting', 'פגישות'], ['file', 'רשימת המסמכים']]
const st = (r: Rec) => text(KINDS[r.kind].statuses[r.status])

/** גיליונות של מודול שלם, רק ממה שפתוח למשתמש */
export function sheetsOf(k: string, all: Rec[], m: Meta, name: (id: string) => string): Sheet[] {
  const of = (kind: string) => all.filter((r) => r.kind === kind).sort((a, b) => (b.on_date ?? b.due_date ?? b.created_at).localeCompare(a.on_date ?? a.due_date ?? a.created_at)), who = (r: Rec) => text(r.assignees.map(name).join(', ')), team = (r: Rec) => text(m.teams.find((t) => t.id === r.team_id)?.name)
  switch (k) {
    case 'task': return [['משימות', [['משימה', 30], ['תיאור', 40], ['סטטוס', 14], ['דחיפות', 10], ['מבצעים', 24], ['צוות', 16], ['נפתחה', 13], ['יעד', 13], ['שעת יעד', 10], ['בוצעה', 13], ['תוצאה', 30], ['סעיפים', 34], ['אישר', 18]],
      of('task').filter(isTask).map((r) => [text(r.title), text(r.body), st(r), text(PRIORITIES[r.data.priority ?? 'normal']), who(r), team(r), date(r.created_at), date(r.due_date), text(r.data.due_time), date(r.done_date), text(r.data.result), text(r.data.checklist?.map((c) => (c.done ? '✓ ' : '') + c.text).join('\n')), text(r.approved_by && name(r.approved_by))])]]
    case 'routine': return [['הגדרות', [['פעולה', 28], ['תיאור', 36], ['ימים', 28], ['שעה', 10], ['לא יאוחר מ', 12], ['אחראים', 28], ['רשימת בדיקה', 36], ['מצב', 12]], of('routine').map((r) => [text(r.title), text(r.body), text(r.data.days!.map((d) => DAYS[d]).join(', ')), text(r.data.start), text(r.data.due_time), who(r), text(r.data.checklist?.map((c) => c.text).join('\n')), st(r)])],
      runSheet(runs(all, '0', '9', name, today(), clock()).reverse())]
    case 'inventory': return stockSheets(of('inventory'), of('move'), name)
    case 'textile': return [['טקסטיל', [['עבודה', 30], ['תיאור', 40], ['סוג', 14], ['כמות', 10], ['סטטוס', 14], ['מבצעים', 24], ['צוות', 16], ['התחלה', 13], ['סיום', 13], ['חומרים', 34], ['הערות', 30]],
      of('textile').map((r) => [text(r.title), text(r.body), text(r.data.work_type), num(r.data.qty), st(r), who(r), team(r), date(r.on_date), date(r.done_date), text(r.data.materials?.map((x) => [x.name, x.qty, x.unit].filter(Boolean).join(' ')).join('\n')), text(r.data.notes)])]]
    case 'report': return [reportSheet(of('report'), name)]
    case 'doc': return [['תיעודים', [['כותרת', 30], ['מה נעשה', 50], ['סוג עבודה', 16], ['תאריך', 13], ['מבצעים', 24], ['צוות', 16], ['סטטוס', 12]], of('doc').map((r) => [text(r.title), text(r.body), text(r.data.work_type), date(r.on_date), who(r), team(r), st(r)])]]
    case 'meeting': return [['פגישות', [['נושא', 30], ['עם מי', 20], ['תאריך', 13], ['שעה', 10], ['משתתפים', 24], ['סטטוס', 12], ['סיכום והחלטות', 50]], of('meeting').map((r) => [text(r.title), text(r.data.partner), date(r.on_date), text(r.data.time), who(r), st(r), text(r.body)])]]
    default: return [['מסמכים', [['שם', 32], ['תיאור', 36], ['קטגוריה', 16], ['תיקייה', 24], ['תגיות', 24], ['סוג', 10], ['גודל (KB)', 12], ['גרסה', 8], ['העלה', 20], ['תאריך', 13]],
      of('file').map((r) => { const v = cur(r); return [text(r.title), text(r.body), text(r.data.category), text(pathName(m, r.data.folder)), text(r.data.tags?.join(', ')), text(v?.ext ?? 'קישור'), num(v && Math.round(v.size / 1024)), num(v?.n), text(v?.who ?? name(r.created_by)), date(v?.at ?? r.created_at)] })]]
  }
}
/** שורה לכל סעיף בדוח */
export const reportSheet = (list: Rec[], name: (id: string) => string): Sheet => ['דוחות', [['תאריך', 13], ['סוג', 14], ['כותרת', 28], ['מגיש', 20], ['סטטוס', 12], ['סעיף', 24], ['תוכן', 60]],
  list.flatMap((r) => { const s = [...(r.body ? [['תוכן', r.body]] : []), ...Object.entries(r.data.sections ?? {}).filter(([, t]) => t.trim())]; return (s.length ? s : [['', '']]).map(([k, t]) => [date(r.on_date), text(REPORT_TYPES[r.data.report_type!]), text(r.title), text(name(r.created_by)), st(r), text(k), text(t)]) })]

export const exportModule = (k: string, all: Rec[], m: Meta, name: (id: string) => string) => exportSheets(`${MODULES.find(([x]) => x === k)![1]} ${today()}.xlsx`, sheetsOf(k, all, m, name))
export const exportEverything = (all: Rec[], m: Meta, name: (id: string) => string) => exportSheets(`כל הנתונים ${today()}.xlsx`, MODULES.flatMap(([k]) => sheetsOf(k, all, m, name)))

export function exportWeek(s: Snapshot) {
  const lines: [string, Snapshot['done']][] = [['דוחות', s.reports], ['הושלמו', s.done], ['עוברות לשבוע הבא', s.open], ['חוסרים', s.shortages], ['תקלות ובעיות', s.problems], ['תנועות מלאי', s.moves], ['תוכנית', s.plan]]
  return exportSheets(`סיכום שבוע ${s.from}.xlsx`, [['מדדים', [['מדד', 32], ['ערך', 12], ['שבוע קודם', 12], ['הערה', 32]], s.metrics.map((x) => [text(x.label), num(x.value), num(x.prev), text(x.note)])],
    ['פירוט', [['נושא', 22], ['פריט', 44], ['פרטים', 40]], [...s.sections.map(([k, t]) => [text(k), text(t), null]), ...lines.flatMap(([k, l]) => l.map((x) => [text(k), text(x.title), text(x.note)]))]],
    ...(s.routines?.rows.length ? [weekSheet(s.routines, s.from)] : [])])
}
