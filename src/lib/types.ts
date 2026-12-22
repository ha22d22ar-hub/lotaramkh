export type Role = 'manager' | 'deputy' | 'team_lead' | 'soldier' | 'reservist'
export type Kind = 'task' | 'doc' | 'textile' | 'report' | 'meeting' | 'inventory' | 'move' | 'file'

export interface Person {
  id: string; full_name: string; role: Role; team_id: string | null; active: boolean
  phone?: string; email?: string | null
}
export interface User extends Person {
  phone: string; access_until: string | null; perms: string[]; version: number
  last_seen?: string | null; device?: string | null; open_sessions?: number
}
export interface Team { id: string; name: string; active: boolean; version: number }

export interface Photo { id: string; type: 'doc' | 'product' }
export interface Material { name: string; qty: number | null; unit: string; item?: string }
export interface ItemState { qty: number; repair: number; status?: string; min_qty?: number | null; holder?: string | null; store?: string | null; shelf?: string | null; cabinet?: string | null }
export interface RecordData {
  // מלאי: type הוא סוג הציוד. בתנועה: type הוא סוג התנועה, והמצב לפני ואחרי נקבע בשרת.
  type?: string; sku?: string; store?: string | null; shelf?: string | null; cabinet?: string | null; holder?: string | null; repair?: number; last_check?: string | null; next_check?: string | null
  item?: string; condition?: string; opening?: boolean; before?: ItemState; after?: ItemState
  // סיכום שבועי מחלקתי
  dept?: boolean; greeting?: string; titles?: Partial<SettingsMap['presentation_template']>; deck_photos?: string[]; sent_at?: string; sent_to?: string[]; snapshot?: unknown
  photos?: Photo[]; thumb?: string; materials?: Material[]; notes?: string; exception?: boolean
  priority?: string; result?: string; work_type?: string; report_type?: 'daily' | 'weekly'
  sections?: Record<string, string>; partner?: string; time?: string
  category?: string; qty?: number | null; min_qty?: number | null; unit?: string
  url?: string; review_note?: string
}
export interface Rec {
  id: string; kind: Kind; title: string; body: string; status: string; team_id: string | null
  on_date: string | null; due_date: string | null; done_date: string | null
  assignees: string[]; shared_with: string[]; sensitive: boolean; data: RecordData
  approved_by: string | null; approved_at: string | null
  created_by: string; created_at: string; updated_by: string; updated_at: string; version: number
}
export type Patch = Partial<Pick<Rec, 'kind' | 'title' | 'body' | 'status' | 'team_id' | 'on_date' | 'due_date' | 'done_date'
  | 'assignees' | 'shared_with' | 'sensitive' | 'data'>> & { deleted?: true; approve?: true }

export interface SettingsMap {
  alerts: { daily_report_time: string; daily_report_deadline: string; daily_report_days: number[]; daily_report_people: string[]; due_soon_days: number; meetings_ahead_days: number }
  textile: { stale_days: number }
  inventory: { check_days: number }
  weekly: { day: number; prepare: string; time: string; send: boolean; deck: boolean; greeting: string; site: string }
  daily_template: string[]; weekly_template: string[]
  presentation_template: Record<'open' | 'metrics' | 'photos' | 'done' | 'problems' | 'moves' | 'plan', string>
  work_types: string[]; inventory_categories: string[]; meeting_partners: string[]
}
export type Settings = { [K in keyof SettingsMap]: { value: SettingsMap[K]; version: number } }
export interface Meta { me: User; people: Person[]; teams: Team[]; settings: Settings }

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
