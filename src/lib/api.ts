import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string, key = import.meta.env.VITE_SUPABASE_KEY as string
export const configured = !!url && !!key

/** ברשת חלשה עדיף להיכשל ולנסות שוב מאשר להיתקע */
const timed: typeof fetch = (input, init) => {
  // העלאת תמונה וקריאת טופס איטיות יותר מקריאה רגילה
  const t = AbortSignal.timeout(/\/(storage|functions)\//.test(String(input)) ? 95_000 : 25_000)
  return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, t]) : t })
}
export const supabase = createClient(url || 'http://localhost', key || 'x', { global: { fetch: timed } })

export class ApiError extends Error {
  constructor(message: string, public code: string) { super(message) }
}
export const OFFLINE = 'אין חיבור לאינטרנט כרגע. נסה שוב כשתהיה קליטה.'
const known = ['AUTH', 'NO_PROFILE', 'DISABLED', 'EXPIRED', 'REVOKED', 'DENIED', 'INVALID', 'CONFLICT', 'GONE']

/** שגיאות שמשמעותן שאין יותר גישה לאפליקציה במכשיר הזה */
export const isLockout = (e: unknown) => e instanceof ApiError && ['NO_PROFILE', 'DISABLED', 'EXPIRED', 'REVOKED', 'AUTH'].includes(e.code)

export async function call<T = null>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  let res
  try { res = await supabase.rpc(fn, args) } catch { throw new ApiError(OFFLINE, 'NETWORK') }
  const { data, error, status } = res
  if (!error) return data as T
  if (error.hint && known.includes(error.hint)) throw new ApiError(error.message, error.hint)
  if (status === 0 || status >= 500 || status === 429 || status === 408) throw new ApiError(status ? 'השרת עמוס כרגע. ננסה שוב אוטומטית.' : OFFLINE, 'NETWORK')
  if (status === 401) throw new ApiError('צריך להתחבר מחדש.', 'AUTH')
  console.error(error)
  throw new ApiError('השמירה נדחתה כי אחד הערכים לא תקין. בדוק את השדות ונסה שוב.', 'REJECTED')
}

export async function userAccess(profile_id: string, action: 'provision' | 'link') {
  const { data, error } = await supabase.functions.invoke('user-access', { body: { profile_id, action } })
  if (!error) return data as { token_hash: string; type: string }
  const body = await (error.context as Response | undefined)?.json?.().catch(() => null)
  throw new ApiError(body?.message ?? 'לא הצלחנו להכין את הכניסה למשתמש. בדוק שיש חיבור ונסה שוב.', body?.hint ?? 'NETWORK')
}

export async function nameLogin(name: string) {
  const { data, error } = await supabase.functions.invoke('name-login', { body: { name } })
  if (!error) return data as { token_hash: string; type: 'magiclink' }
  const body = await (error.context as Response | undefined)?.json?.().catch(() => null)
  throw new ApiError(body?.message ?? OFFLINE, body?.hint ?? 'NETWORK')
}

export interface FormRead {
  title: string | null; description: string | null; quantity: number | null; performers: string[]; work_type: string | null; team: string | null
  start_date: string | null; end_date: string | null; materials: { name: string; quantity: number | null; unit: string | null }[]; notes: string | null; unsure: string[]
}
export async function readForm(image: string): Promise<FormRead> {
  const { data, error } = await supabase.functions.invoke('read-form', { body: { image }, timeout: 90_000 })
  if (!error) return data as FormRead
  const body = await (error.context as Response | undefined)?.json?.().catch(() => null)
  throw new ApiError(body?.message ?? 'אין חיבור לקריאת הטופס. הצילום נשמר, אפשר למלא ידנית.', body?.hint ?? 'NETWORK')
}

/** שליחת הסיכום השבועי עכשיו, דרך אותה פונקציה שהתזמון משתמש בה */
export async function sendWeek(id: string): Promise<void> {
  const { error } = await supabase.functions.invoke('jobs', { body: { id }, timeout: 90_000 })
  if (!error) return
  const body = await (error.context as Response | undefined)?.json?.().catch(() => null)
  throw new ApiError(body?.message ?? 'אין חיבור. הסיכום לא נשלח.', body?.hint ?? 'NETWORK')
}

export const message = (e: unknown) => (e instanceof ApiError ? e.message : 'משהו השתבש. נסה שוב, ואם זה חוזר פנה למנהל המערכת.')

export function deviceName() {
  const ua = navigator.userAgent
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'אנדרואיד' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'מחשב'
  const model = /Android[^;]*; ([^;)]+)/.exec(ua)?.[1]?.replace(/ Build.*/, '')
  const br = /Edg/.test(ua) ? 'Edge' : /Firefox/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'דפדפן'
  return [os, model && model !== 'K' ? model : '', br].filter(Boolean).join(' · ')
}
