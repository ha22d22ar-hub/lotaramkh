export type Role = 'manager' | 'deputy' | 'team_lead' | 'soldier' | 'reservist'
export type Avail = 'available' | 'partial' | 'away'
export type Kind = 'task' | 'doc' | 'textile' | 'report' | 'meeting' | 'inventory' | 'move' | 'file' | 'routine'

export interface Person {
  id: string; full_name: string; role: Role; team_id: string | null; active: boolean
  /** צוותים נוספים שבאחריות מפקד */
  extra_teams?: string[]
  owner?: boolean
  phone?: string; email?: string | null
  job: string; avail: Avail; avail_until: string | null; avail_note?: string; access_until?: string | null
}
export interface User extends Person {
  phone?: string; access_until: string | null; perms: string[]; version: number; name_login: boolean
  /** נכנס בשם פרטי ועוד לא בחר קוד אישי */
  greet?: 'king' | 'princess' | 'name' | null
  /** תאריכים שהמשתמש עוד צריך למלא על עצמו */
  need_dates?: { birthday: boolean; release: 'must' | 'ask' | null } | null
  needs_code?: boolean; has_code?: boolean; invited_until?: string | null
  last_seen?: string | null; device?: string | null; open_sessions?: number
}
export interface Team { id: string; name: string; active: boolean; version: number }

/** rec: הפריט שבו הקובץ נשמר, כשהוא הועתק ממשימה חוזרת */
export interface Photo { id: string; type: 'doc' | 'product'; rec?: string }
export interface FileRef { id: string; name: string; size: number; rec?: string; }
/** מי שלא באפליקציה: שם בלבד */
export interface Guest { name: string; kind: 'soldier' | 'reservist' }
export interface CheckItem { id: string; text: string; who?: string; done?: boolean; by?: string; at?: string; ok?: boolean; note?: string; photos?: Photo[] }
/** מי נכלל: כולם (חוץ ממילואימניקים), צוותים, או אנשים בשמם */
export interface Aud { all: boolean; teams: string[]; people: string[] }
export type Acl = Record<'see' | 'edit' | 'get', Aud>
export interface Folder { id: string; name: string; parent_id: string | null; team_id: string | null; version: number; edit: boolean; get: boolean; acl?: Acl | null; eff?: Acl }
export interface FileVersion { id: string; n: number; name: string; ext: string; size: number; orig?: number; note?: string; by: string; who: string; at: string }
export interface Upload { id: string; name: string; ext: string; size: number; orig: number; note?: string; text?: string }
export interface Notice { id: number; title: string; body: string; url: string; at: string; read: boolean }
/** אישור ביצוע של פעולה יומית */
export interface Run { id: string; items: Record<string, { ok?: boolean; note?: string; photos?: Photo[] }>; note: string; fault: string; photos: Photo[] }
/** שורה ביומן המשימה. נכתבת בשרת, עם שם ומועד. */
export interface LogEntry { id: string; by?: string; name: string; at: string; phone?: string; text?: string; photos?: Photo[]; status?: string; due?: string; approved?: boolean; returned?: boolean }
export interface Material { name: string; qty: number | null; unit: string; item?: string }
export interface ItemState { qty: number; repair: number; status?: string; min_qty?: number | null; holder?: string | null; store?: string | null; shelf?: string | null; cabinet?: string | null }
export interface RecordData {
  // מלאי: type הוא סוג הציוד. בתנועה: type הוא סוג התנועה, והמצב לפני ואחרי נקבע בשרת.
  type?: string; sku?: string; store?: string | null; shelf?: string | null; cabinet?: string | null; holder?: string | null; repair?: number; last_check?: string | null; next_check?: string | null
  item?: string; condition?: string; opening?: boolean; before?: ItemState; after?: ItemState
  // סיכום שבועי מחלקתי
  dept?: boolean; greeting?: string; titles?: Partial<SettingsMap['presentation_template']>; deck_photos?: string[]; sent_at?: string; sent_to?: string[]; snapshot?: unknown
  fault_report?: boolean; photos?: Photo[]; thumb?: string; materials?: Material[]; notes?: string; exception?: boolean
  priority?: string; result?: string; work_type?: string; report_type?: ReportType; counts?: Count[]
  sections?: Record<string, string>; partner?: string; time?: string
  category?: string; qty?: number | null; min_qty?: number | null; unit?: string
  url?: string; review_note?: string | null
  guests?: Guest[]
  // ספרייה
  folder?: string | null; tags?: string[]; week?: string | null; acl?: Acl | null; versions?: FileVersion[]; cur?: string; ver?: number; ext?: string; upload?: Upload; revert?: string
  // פעולה חוזרת, והמשימה היומית שנפתחת ממנה
  days?: number[]; start?: string; rota?: string; roster?: Record<string, string>; fix_to?: string | null; routine?: string; missed?: boolean; faults?: number; done_by?: string; fault?: string; from?: string[]
  // משימה
  due_time?: string | null; done_time?: string; done_phone?: string; whole_team?: boolean; need_photo?: boolean; checklist?: CheckItem[]; links?: string[]; files?: FileRef[]
  repeat?: string | null; repeated?: boolean; series?: string; repeat_day?: number; log?: LogEntry[]; acks?: Record<string, string>
}
export interface Rec {
  id: string; kind: Kind; title: string; body: string; status: string; team_id: string | null
  on_date: string | null; due_date: string | null; done_date: string | null
  assignees: string[]; shared_with: string[]; sensitive: boolean; data: RecordData
  approved_by: string | null; approved_at: string | null
  created_by: string; created_at: string; updated_by: string; updated_at: string; version: number
}
export type Patch = Partial<Pick<Rec, 'kind' | 'title' | 'body' | 'status' | 'team_id' | 'on_date' | 'due_date' | 'done_date'
  | 'assignees' | 'shared_with' | 'sensitive' | 'data'>> & { deleted?: true; approve?: true } & Extras
/** תוספות של מבצע משימה: לא דורסות דבר, ולכן לא מתנגשות */
export interface Extras { ack?: true; log_add?: { id: string; text: string; photos: Photo[] }[]; checks?: Record<string, boolean>; run?: Run }

/** daily ו-weekly הוחלפו, ונשארו רק כדי להציג רשומות ישנות */
export type ReportType = 'infra' | 'tzelem' | 'stock' | 'security' | 'daily' | 'weekly'
/** שורת ספירה: want כמה צריך להיות, have כמה נספרו */
export interface Count { name: string; want: number | null; have: number | null; note?: string; group?: string
  /** צל״ם: שם חתום, מס״ד וסטטוס, במקום כמויות */
  holder?: string; serial?: string; state?: string }

export interface SettingsMap {
  alerts: { daily_report_time: string; daily_report_deadline: string; daily_report_days: number[]; daily_report_people: string[]; due_soon_days: number; meetings_ahead_days: number }
  tasks: { morning: string; ack_hours: number; max_per_day: number }
  textile: { stale_days: number }
  library: { max_mb: number }
  inventory: { check_days: number }
  /** מי מקבל כל חתימה והחזרה. ריק: כל המנהלים */
  signouts: { report_to: string[] }
  /** drivers: מי מבקש כרטיס נסיעה חוץ ממפקדים. report_to: מי מקבל את הבקשות, ריק: כל המנהלים */
  requests: { drivers: string[]; report_to: string[] }
  /** עריכת מסך הבית, לבעלים בלבד. המפתח הוא כתובת המסך; who: ממי ומעלה רואים, חסר: כולם */
  app: { title: string; banner: string; names: Record<string, string>; who: Record<string, 'lead' | 'manager' | 'owner'>; order: string[] }
  weekly: { day: number; prepare: string; time: string; send: boolean; deck: boolean; greeting: string; site: string }
  daily_template: string[]; weekly_template: string[]
  /** סעיפי הטופס, ובספירות: הפריטים שסופרים */
  cleaning: { small: string[]; big: string[]; days: Record<string, CleanDay>; girls: string[]; boys: string[]; by: string[]; report_to: string | null; from: string | null }
  week_plan: Record<string, { am?: string[]; noon?: string[]; eve?: string[] }>
  /** מי שרואה ומעדכן סיווגים, חוץ ממנהלים */
  clearance_people: string[]
  /** מי שרואה את כל ספירות הצל״ם וממלא */
  tzelem_people: string[]
  /** החתמות נפרדות: צוות, ומי מחתים בו */
  sign_desks: Record<string, string[]>
  guest_desks: Record<string, string[]>
  /** תמונת מסך הטעינה, כ-data URL. ריק: אין */
  logo: string
  /** כיתוב או צליל אחרי עשר לחיצות ברצף על מילה */
  taps: { word: string; text?: string; sound?: 'bark' }[]
  /** חיילים שעורכים את המלאי של הצוות שלהם */
  stock_editors: string[]
  /** חיילים שנותנים משימות לחיילים אחרים */
  task_givers: string[]
  /** מי שומע צליל כשהבעלים שולח פקודה והאפליקציה פתוחה */
  /** הציוד הקבוע שסופרים, עם הכמות שצריכה להיות */
  stock_list: { name: string; want: number | null; group?: string }[]
  report_infra: string[]; report_tzelem: string[]; report_stock: string[]; report_security: string[]
  presentation_template: Record<'open' | 'metrics' | 'photos' | 'done' | 'problems' | 'moves' | 'routines' | 'plan', string>
  work_types: string[]; inventory_categories: string[]; file_categories: string[]; meeting_partners: string[]
}
export interface CleanDay { kind: 'small' | 'big'; who: 'girls' | 'boys' | 'all'; place: string; remind: string; due: string }
export type Settings = { [K in keyof SettingsMap]: { value: SettingsMap[K]; version: number } }
/** שורה בדוח היומי. part: המסדר נעשה, אבל לא הכול. */
export interface DayItem { title: string; state: 'done' | 'part' | 'missed'; who: string | null; info: string | null; at: string | null; url: string }
export interface Meta { me: User; /** קיים רק אצל שני המשתתפים */ dm?: { name: string; unread: number; last: number | null; seen: number | null }; /** הדוח של היום, למנהלים */ day?: { day: string; items: DayItem[] } | null; people: Person[]; teams: Team[]; settings: Settings; folders: Folder[]; inbox: Notice[]; /** מנהל המחלקה */ head?: string | null; cleaning?: { day: string; mark: boolean; done: { items: { t: string; ok: boolean }[]; note: string; by: string; at: string } | null } | null; signouts?: { mine: number; confirm: number; desk?: number }; requests?: { drive: boolean; wait: number }; musters?: { id: string; title: string; at: string | null; mark: boolean; sent: boolean }[]; /** רק למי שיש לו תפקיד במערך המחזורי */ cycles?: { all: boolean; admin: boolean; ok: boolean; wait: number; mine: number; red: { url: string; title: string; text: string }[]; empty: string[] } | null }

/** שינוי מקומי שטרם אושר על ידי השרת */
export interface Pending {
  id: string; kind: Kind; title: string; base: number; patch: Patch
  /** הערכים שהמשתמש ראה בשדות ששינה, להשוואה בעת התנגשות */
  orig: Partial<Rec> | null
  op: string; ops: string[]; at: string
  state: 'pending' | 'conflict' | 'error'
  error?: string; server?: Rec; by?: string
}
export interface AuditRow {
  id: number; at: string; client_at: string | null; actor_id: string | null; actor_name: string; device: string | null
  action: string; entity: string; entity_id: string; label: string
  old: Record<string, unknown> | null; new: Record<string, unknown> | null
}
