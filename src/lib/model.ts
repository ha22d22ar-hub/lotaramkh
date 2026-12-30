import { PLAN_LABELS } from './plans'
import { clock, today } from './dates'
import { isTask, MOVES } from './metrics.ts'
import type { Acl, Aud, Count, Kind, Meta, Person, Rec, Role } from './types'

export const ROLES: Record<Role, string> = {
  manager: 'מנהל מחלקה', deputy: 'סגן / עוזר מנהל', team_lead: 'מפקד צוות', soldier: 'חייל', reservist: 'מילואימניק',
}
export const KINDS: Record<Kind, { one: string; many: string; add: string; statuses: Record<string, string> }> = {
  task: { one: 'משימה', many: 'משימות', add: 'משימה חדשה', statuses: { open: 'נפתחה', received: 'התקבלה', in_progress: 'בביצוע', waiting_material: 'ממתינה לחומר', waiting_approval: 'ממתינה לאישור', done: 'הושלמה', cancelled: 'בוטלה' } },
  doc: { one: 'תיעוד', many: 'תיעודים', add: 'תיעוד חדש', statuses: { recorded: 'נרשם', approved: 'אושר' } },
  textile: { one: 'תיעוד', many: 'תיעודים', add: 'תיעוד חדש', statuses: { in_progress: 'בביצוע', done: 'הושלם', waiting_material: 'ממתין לחומר', waiting_approval: 'ממתין לאישור', cancelled: 'בוטל' } },
  report: { one: 'דוח', many: 'דוחות', add: 'דוח חדש', statuses: { submitted: 'הוגש', returned: 'הוחזר לתיקון', approved: 'אושר' } },
  meeting: { one: 'פגישה', many: 'פגישות', add: 'פגישה חדשה', statuses: { planned: 'מתוכננת', held: 'התקיימה', cancelled: 'בוטלה' } },
  inventory: { one: 'פריט מלאי', many: 'מלאי', add: 'פריט מלאי חדש', statuses: { ok: 'תקין', repair: 'בתיקון', missing: 'חסר', worn: 'בלאי', retired: 'הוצא משימוש' } },
  move: { one: 'תנועת מלאי', many: 'תנועות מלאי', add: 'תנועה חדשה', statuses: { requested: 'ממתין לאישור', applied: 'בוצע', rejected: 'נדחה' } },
  file: { one: 'מסמך', many: 'מסמכים', add: 'מסמך חדש', statuses: { active: 'פעיל' } },
  routine: { one: 'פעולה חוזרת', many: 'פעולות חוזרות', add: 'פעולה חוזרת חדשה', statuses: { active: 'פעילה', paused: 'מושהית' } },
}
export const KIND_LIST = Object.keys(KINDS) as Kind[]

/** מה שהמנהל יכול לאשר לסגן */
export const PERMS: Record<string, string> = {
  task: 'ניהול משימות ופעולות יומיות', doc: 'ניהול תיעודים', report: 'ניהול דוחות', meeting: 'ניהול פגישות', inventory: 'ניהול מלאי', file: 'ניהול מסמכים',
  approve: 'אישור דוחות ותיעודים', sensitive: 'צפייה במידע רגיש', users: 'ניהול משתמשים', settings: 'שינוי הגדרות', audit: 'יומן ביקורת',
}
export const FIELDS: Record<string, string> = {
  title: 'כותרת', body: 'תיאור', status: 'סטטוס', team_id: 'צוות', on_date: 'תאריך', due_date: 'תאריך יעד', done_date: 'תאריך ביצוע',
  assignees: 'אנשים', shared_with: 'פתוח לצפייה', sensitive: 'מידע רגיש', kind: 'סוג', approved_by: 'אושר על ידי', approved_at: 'מועד אישור',
  deleted_at: 'נמחק', created_by: 'נוצר על ידי',
  'data.priority': 'דחיפות', 'data.result': 'תוצאה', 'data.work_type': 'סוג עבודה', 'data.report_type': 'סוג דוח', 'data.sections': 'תוכן הדוח', 'data.counts': 'ספירה',
  'data.partner': 'עם מי', 'data.time': 'שעה', 'data.guests': 'אנשים שלא באפליקציה', 'data.category': 'קטגוריה', 'data.qty': 'כמות', 'data.min_qty': 'כמות מינימום', 'data.unit': 'יחידה',
  'data.type': 'סוג', 'data.sku': 'מק"ט או מספר סידורי', 'data.store': 'מחסן', 'data.shelf': 'מדף', 'data.cabinet': 'ארון', 'data.holder': 'מחזיק', 'data.repair': 'כמות בתיקון', 'data.last_check': 'בדיקה אחרונה', 'data.next_check': 'בדיקה הבאה',
  'data.item': 'פריט', 'data.before': 'לפני', 'data.after': 'אחרי', 'data.condition': 'מצב', 'data.opening': 'פתיחה', 'data.greeting': 'ברכה', 'data.titles': 'כותרות במצגת', 'data.deck_photos': 'תמונות במצגת', 'data.sent_at': 'נשלח', 'data.sent_to': 'נשלח אל', 'data.dept': 'סיכום מחלקתי', 'data.url': 'קישור', 'data.review_note': 'הערת מנהל',
  'data.due_time': 'שעת יעד', 'data.done_time': 'שעת סיום', 'data.whole_team': 'לכל הצוות', 'data.need_photo': 'חובה תמונת סיום', 'data.checklist': 'רשימת בדיקה', 'data.links': 'פריטים מקושרים', 'data.files': 'קבצים', 'data.repeat': 'חזרה', 'data.repeat_day': 'יום בחודש', 'data.repeated': 'נפתח המופע הבא', 'data.series': 'סדרה', 'data.folder': 'תיקייה', 'data.tags': 'תגיות', 'data.week': 'שבוע', 'data.acl': 'הרשאות', 'data.ver': 'גרסה', 'data.ext': 'סוג קובץ', 'data.upload': 'גרסה חדשה', 'data.revert': 'חזרה לגרסה', 'data.purged': 'נמחק סופית', parent_id: 'תיקיית אם', acl: 'הרשאות',
  'data.days': 'ימים', 'data.start': 'שעת ביצוע', 'data.rota': 'אחראי', 'data.roster': 'החלפות', 'data.fix_to': 'מטפל בתקלות', 'data.routine': 'פעולה חוזרת', 'data.missed': 'לא בוצע', 'data.faults': 'תקלות', 'data.done_by': 'ביצע', 'data.fault': 'תקלה', 'data.from': 'דווח מתוך', 'data.log': 'תיעוד', 'data.acks': 'אישרו קבלה',
  job: 'תפקיד בפועל', name_login: 'כניסה עם שם פרטי', extra_teams: 'צוותים נוספים', greet: 'ברכה במסך הבית', signed: 'ציוד', req_kind: 'סוג הבקשה', req_state: 'מצב הבקשה', req_day: 'תאריך', release_day: 'תאריך שחרור', birthday: 'תאריך לידה', clean_missed: 'לא נעשה', req_at: 'שעה', req_place: 'לאן', sign_state: 'מצב הציוד', dow: 'יום בשבוע', remind: 'שעת התזכורת', takers: 'מי מסמן נוכחות', report_to: 'למי נשלחת התוצאה', absent: 'לא הגיעו', total: 'סך הכול', avail: 'זמינות', avail_until: 'עד תאריך', avail_note: 'הערת זמינות',
  'data.photos': 'תמונות', 'data.fault_report': 'דיווח תקלה', 'data.materials': 'חומרים', 'data.notes': 'הערות', 'data.exception': 'סגירה חריגה',
  ev_title: 'אירוע', ev_day: 'תאריך', ev_time: 'שעה', ev_place: 'מקום', ...PLAN_LABELS, clear_state: 'סטטוס סיווג', clear_level: 'רמת סיווג', clear_until: 'בתוקף עד',
  full_name: 'שם מלא', role: 'תפקיד', phone: 'טלפון', email: 'מייל', active: 'פעיל', access_until: 'סיום גישה', perms: 'הרשאות',
  owner: 'בעלים', head: 'מנהל המחלקה הראשי', sessions_revoked_at: 'ניתוק מכשירים', auth_user_id: 'חשבון כניסה', name: 'שם', value: 'ערך', key: 'הגדרה', device: 'מכשיר',
  post_holder: 'מחזיק התפקיד', cyc_every: 'תדירות', cyc_first: 'תאריך יעד ראשון', cyc_owner: 'אחראי', cyc_ok: 'מאשר', cyc_warn: 'התראות לאחראי, ימים לפני', cyc_warn_ok: 'התראות למאשר, ימים לפני', cyc_secret: 'גישה מוגבלת', cyc_see: 'תפקידים נוספים שרואים',
}
export const REPORTS = { infra: 'סיור בתשתיות אימון', tzelem: 'דוח ספירת צל״ם', stock: 'דוח ספירת מלאי בינוי מבצעי, ציוד קבוע', security: 'דוח ניהול אבטחה' } as const
export type NewReport = keyof typeof REPORTS
/** הדוחות של כל צוות, במסך של החיילים. צוות שלא מופיע כאן לא רואה כפתורי דוחות. */
const TEAM_REPORTS: Record<string, NewReport[]> = { 'בינוי מבצעי': ['infra', 'stock'] }
export const soldierReports = (m: Meta): [NewReport, string][] => {
  const team = teamNames(m, m.me), short = { infra: 'סיור בתשתיות', stock: 'ספירת מלאי', tzelem: 'ספירת צל״ם', security: 'ניהול אבטחה' }
  return [...Object.entries(TEAM_REPORTS).filter(([t]) => team.includes(t)).flatMap(([, l]) => l), ...(m.settings.tzelem_people?.value.includes(m.me.id) ? ['tzelem' as const] : [])].map((k) => [k, short[k]])
}
export const REPORT_HINTS: Record<NewReport, string> = { infra: 'איפה היית, מה תקין ומה צריך לתקן', tzelem: 'כמה צריך להיות וכמה נספרו', stock: 'ספירת המלאי הקבוע של בינוי מבצעי', security: 'מי אחראי, מצב האבטחה וחריגים' }
/** כולל הסוגים שהוחלפו, להצגת רשומות ויומן */
export const REPORT_TYPES: Record<string, string> = { ...REPORTS, daily: 'דוח יומי', weekly: 'סיכום שבועי' }
export const isCount = (t?: string) => t === 'tzelem' || t === 'stock'
export const reportList = (m: Meta, t?: string): string[] => (m.settings as unknown as Record<string, { value: string[] } | undefined>)['report_' + t]?.value ?? []
/** כמה חסר בשורת ספירה. עודף לא מקזז חוסר של פריט אחר. */
export const missing = (c: Count) => (c.want != null && c.have != null ? Math.max(0, c.want - c.have) : 0)
/** הסטטוסים מהגיליון של המחלקה */
export const ARM_STATES = ['בפנים', 'בחוץ', 'באפסון']
export const armTotals = (l: Count[]): [string, number][] => [...new Set([...ARM_STATES, ...l.map((c) => c.state ?? '')])].map((s): [string, number] => [s || 'לא סומן', l.filter((c) => (c.state ?? '') === s).length]).filter(([s, n]) => n || s === 'בפנים' || s === 'בחוץ')
export const countText = (c: Count) => c.state !== undefined ? [c.holder && `חתום: ${c.holder}`, c.serial && `מס״ד ${c.serial}`, c.state || 'לא סומן', c.note].filter(Boolean).join(', ') : [c.want != null && `צריך ${c.want}`, c.have != null ? `נספרו ${c.have}` : 'לא נספר', missing(c) > 0 && `חסר ${missing(c)}`, c.note].filter(Boolean).join(', ')
/** תוכן הדוח כזוגות כותרת ותוכן, לייצוא */
export const reportParts = (r: Rec): [string, string][] => [...(r.body ? [['תוכן', r.body] as [string, string]] : []), ...(r.data.counts ?? []).map((c): [string, string] => [c.name, countText(c)]), ...Object.entries(r.data.sections ?? {}).filter(([, t]) => t.trim())]
export const PRIORITIES: Record<string, string> = { normal: 'רגילה', high: 'גבוהה', urgent: 'דחופה' }
export const REPEATS: Record<string, string> = { daily: 'כל יום', workdays: 'ימים א׳ עד ה׳', weekly: 'כל שבוע', monthly: 'כל חודש' }
export const AVAIL: Record<string, string> = { available: 'זמין', partial: 'זמין חלקית', away: 'לא זמין' }

/** מטמון ישן במכשיר עוד לא מכיל את ההגדרה, עד הסנכרון הראשון */
export const appCfg = (m: Meta) => m.settings.app?.value ?? { title: '', banner: '', names: {}, who: {}, order: [] }
export const roleName = (p: Person) => (p.owner ? 'בעלים' : ROLES[p.role])
export const REQ_KINDS = { cart: 'יציאה לעגלה', card: 'כרטיס נסיעה' } as const
export const REQ_STATES = { asked: ['ממתין לתשובה', 'warn'], approved: ['אושר', 'ok'], denied: ['נדחה', 'bad'], canceled: ['בוטל', ''] } as const

/** שייך לצוות, גם כמפקד שזה צוות נוסף שלו. מראה של app.mine בשרת. */
export const inTeam = (p: Person, t: string | null) => !!t && (p.team_id === t || !!p.extra_teams?.includes(t))
export const GREETS = { king: { pick: 'מלך', say: 'מה קורה יא מלך?' }, princess: { pick: 'מלכה', say: 'מה קורה מלכה?' }, name: { pick: 'רק בשם', say: 'מה קורה?' } }
export const CLEAR = { none: ['אין סיווג', ''], process: ['בתהליך', 'warn'], ok: ['מאושר', 'ok'], denied: ['לא אושר', 'bad'] } as const
export const seesClearance = (m: Meta) => m.me.role === 'manager' || (m.me.role !== 'reservist' && !!m.settings.clearance_people?.value.includes(m.me.id))
/** למי חייל יכול לכתוב: מפקדי הצוות שלו ומנהלי המחלקה */
/** צוותים עם החתמות נפרדות שהמשתמש מחתים בהם */
/** החתמת חיילים שלא מהמחלקה: מנהלים, מפקד הצוות ומי שנבחר */
export const guestDesks = (m: Meta) => m.teams.filter((t) => { const l = m.settings.guest_desks?.value[t.id]; return t.active && l && m.me.role !== 'reservist' && (m.me.role === 'manager' || (m.me.role === 'team_lead' && leads(m, t.id)) || l.includes(m.me.id)) })
export const desks = (m: Meta) => m.teams.filter((t) => { const l = m.settings.sign_desks?.value[t.id]; return t.active && l && m.me.role !== 'reservist' && (m.me.role === 'manager' || l.includes(m.me.id)) })
export const leads = (m: Meta, t: string | null) => m.me.role === 'team_lead' && inTeam(m.me, t)
/** הצוותים שמותר לבחור לפריט. ריק כשאין בחירה. */
export const teamChoice = (m: Meta, admin: boolean, now: string | null) => admin || (m.me.role === 'team_lead' && !!m.me.extra_teams?.length) ? m.teams.filter((t) => (t.active && (admin || inTeam(m.me, t.id))) || t.id === now).map((t): [string, string] => [t.id, t.name]) : []
export const teamNames = (m: Meta, p: Person) => m.teams.filter((t) => inTeam(p, t.id)).sort((a, b) => +(b.id === p.team_id) - +(a.id === p.team_id)).map((t) => t.name).join(', ')

export const has = (m: Meta, perm: string) => m.me.role === 'manager' || (m.me.role === 'deputy' && m.me.perms.includes(perm === 'move' ? 'inventory' : perm === 'routine' ? 'task' : perm === 'textile' ? 'doc' : perm))
/** חייל שמנהל בחר לערוך את המלאי של הצוות שלו. מראה של app.stock_editor בשרת. */
export const stockEditor = (m: Meta, t: string | null) => m.me.role === 'soldier' && !!t && t === m.me.team_id && !!m.settings.stock_editors?.value.includes(m.me.id)
/** חייל שמנהל בחר לתת משימות לחיילים אחרים. מראה של app.task_giver בשרת. */
export const taskGiver = (m: Meta) => m.me.role === 'soldier' && !!m.me.team_id && !!m.settings.task_givers?.value.includes(m.me.id)
export const canCreate = (m: Meta, k: Kind) => k === 'routine' ? has(m, 'task') : k === 'file' ? m.me.role !== 'reservist' || m.folders.some((f) => f.edit) : k !== 'move' &&
  (has(m, k) || m.me.role === 'team_lead' || (k === 'inventory' && stockEditor(m, m.me.team_id)) || k === 'doc' || k === 'textile' || k === 'report' || (k === 'task' && m.me.role !== 'reservist'))

const inAud = (m: Meta, a?: Aud) => !!a && (a.people.includes(m.me.id) || (m.me.role !== 'reservist' && (a.all || a.teams.some((t) => inTeam(m.me, t)))))
/** עריכה או הורדה של מסמך. מראה של app.file_can בשרת. */
export function fileCan(m: Meta, r: Rec, what: 'edit' | 'get' | 'delete'): boolean {
  if (m.me.role === 'manager' || r.created_by === m.me.id) return true
  let acl: Acl | null | undefined = r.data.acl
  if (r.sensitive && !has(m, 'sensitive')) return what === 'get' ? !!acl && [...acl.get.people, ...acl.edit.people].includes(m.me.id) : what === 'edit' && !!acl?.edit.people.includes(m.me.id)
  if (has(m, 'file') || (leads(m, r.team_id))) return true
  if (what === 'delete') return false
  const f = m.folders.find((x) => x.id === r.data.folder)
  return acl ? inAud(m, acl.edit) || (what === 'get' && inAud(m, acl.get)) : !!f && (what === 'edit' ? f.edit : f.get)
}
/** שולט בדוח ספירת צל״ם. מראה של app.runs_tzelem בשרת. */
export const runsTzelem = (m: Meta, r: Rec) => r.kind === 'report' && r.data.report_type === 'tzelem' && m.me.role !== 'reservist' && !!m.settings.tzelem_people?.value.includes(m.me.id)
export const approvesReport = (m: Meta, r: Rec) => (has(m, 'approve') && has(m, r.kind)) || runsTzelem(m, r)
/** מראה של כללי השרת, כדי לא להציג כפתורים שייכשלו. ההכרעה תמיד בשרת. */
export function access(m: Meta, r: Rec): 'full' | 'own' | 'progress' | 'read' {
  if (r.kind === 'file') return fileCan(m, r, 'edit') ? 'full' : 'read'
  if (runsTzelem(m, r)) return 'full'
  if (r.kind === 'task' ? r.approved_by && !canApprove(m, r) : (r.status === 'approved' || (r.kind === 'textile' && r.approved_by)) && !has(m, 'approve')) return 'read'
  if (has(m, r.kind) || leads(m, r.team_id) || ((r.kind === 'inventory' || r.kind === 'move') && stockEditor(m, r.team_id))) return 'full'
  if (r.created_by === m.me.id && ['task', 'doc', 'report', 'textile'].includes(r.kind)) return 'own'
  if (r.kind === 'textile' && r.assignees.includes(m.me.id)) return 'own'
  if (r.kind === 'task' && r.assignees.includes(m.me.id)) return 'progress'
  return 'read'
}
/** אישור ביצוע של משימה: מנהל, סגן מורשה, או המפקד שפתח אותה */
export const canApprove = (m: Meta, r: Rec) => has(m, 'task') || (r.created_by === m.me.id && leads(m, r.team_id))
export const canDelete = (m: Meta, r: Rec) => r.kind === 'file' ? fileCan(m, r, 'delete') :
  has(m, r.kind) || runsTzelem(m, r) || (r.kind === 'task' && r.created_by === m.me.id && leads(m, r.team_id))

/** כל החיילים, קודם מהצוות של המשתמש */
export const soldiers = (m: Meta) => m.people.filter((p) => p.active && p.role === 'soldier').sort((a, b) => +(b.team_id === m.me.team_id) - +(a.team_id === m.me.team_id) || (a.team_id ?? '').localeCompare(b.team_id ?? ''))
/** שם החייל, ולמי שמצוות אחר גם שם הצוות */
export const withTeam = (m: Meta, p: Person) => [p.full_name, p.team_id !== m.me.team_id && m.teams.find((t) => t.id === p.team_id)?.name].filter(Boolean).join(', ')
/** חיילים שחייל יכול לצרף למשימה שהוא נמצא בה. הסרה נשארת אצל המפקדים. */
export const canAdd = (m: Meta, r: Rec) => m.me.role !== 'soldier' || !isOpen(r) || r.sensitive || !!r.data.routine || !r.assignees.includes(m.me.id) ? []
  : soldiers(m).filter((p) => !r.assignees.includes(p.id))
export const unacked = (r: Rec) => (isOpen(r) ? r.assignees.filter((a) => !r.data.acks?.[a]) : [])
/** הושלמה ומחכה לעין של מי שפתח אותה. משימה שאדם רשם לעצמו לא צריכה אישור. */
export const toApprove = (r: Rec) => isTask(r) && r.status === 'done' && !r.approved_by && !(r.assignees.length === 1 && r.assignees[0] === r.created_by)
export const isOpen = (r: Rec) => isTask(r) && !['done', 'cancelled'].includes(r.status)
export const isLate = (r: Rec) => isOpen(r) && !!r.due_date && (r.due_date < today() || (r.due_date === today() && !!r.data.due_time && r.data.due_time <= clock()))
/** ציוד קבוע שמועד הבדיקה שלו הגיע או מתקרב */
export const isCheckDue = (r: Rec, until: string) => r.kind === 'inventory' && r.status !== 'retired' && !!r.data.next_check && r.data.next_check <= until
export const place = (d: { store?: string | null; shelf?: string | null; cabinet?: string | null }) => [d.store, d.shelf && `מדף ${d.shelf}`, d.cabinet && `ארון ${d.cabinet}`].filter(Boolean).join(', ')
/** מילואימניק ששויך על ידי מפקד וטרם קיבל אישור צפייה ממנהל */
export const awaitingAccess = (m: Meta, r: Rec) =>
  r.assignees.filter((a) => m.people.find((p) => p.id === a)?.role === 'reservist' && !r.shared_with.includes(a) && r.created_by !== a)

/** התאריך שלפיו פריט נספר בהיסטוריה */
export const activityDate = (r: Rec) => (r.kind === 'task' || (r.kind === 'textile' && r.status === 'done') ? r.done_date ?? r.on_date : r.on_date) ?? iso(r.created_at)
const iso = (ts: string) => new Date(ts).toLocaleDateString('sv')

export const GUEST_KINDS = { soldier: 'חייל', reservist: 'מילואימניק' }
/** כל מי שמשתתף, כולל מי שלא באפליקציה */
export const crew = (r: Rec, name: (id: string) => string) => [...r.assignees.map(name), ...(r.data.guests ?? []).map((g) => g.name)].join(', ')

export function matches(r: Rec, q: string, name: (id: string) => string) {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const d = r.data
  const hay = [r.title, r.body, d.result, ...(d.log ?? []).map((x) => x.text), ...(d.checklist ?? []).map((x) => x.text), d.work_type, d.partner, d.category, d.sku, ...(d.tags ?? []), d.versions?.find((x) => x.id === d.cur)?.name, place(d), r.kind === 'inventory' && KINDS.inventory.statuses[r.status], r.kind === 'move' && MOVES[d.type!], d.notes, ...(d.materials ?? []).map((x) => x.name), ...Object.values(d.sections ?? {}), ...(d.counts ?? []).flatMap((c) => [c.name, c.note, c.holder, c.serial]), r.kind === 'report' && REPORT_TYPES[d.report_type!], crew(r, name), name(r.created_by)]
    .join(' ').toLowerCase()
  return words.every((w) => hay.includes(w))
}
