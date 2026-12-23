// חיבור ל-Google Calendar בלי תלות בסביבה, כדי ששרת הפיתוח והבדיקות יריצו בדיוק אותו קוד.
export interface Env {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<any>
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  client: string; secret: string
  /** הכתובת של הפונקציה עצמה, כפי שנרשמה ב-Google */
  self: string
}
// הרשאה רק ליומנים שהאפליקציה יצרה. שאר האירועים של המשתמש לא נגישים.
const SCOPE = 'https://www.googleapis.com/auth/calendar.app.created', API = 'https://www.googleapis.com/calendar/v3/calendars'

export const startUrl = (e: Env, state: string) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
  client_id: e.client, redirect_uri: e.self, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent', state })

class Stop extends Error { result: 'retry' | 'lost' | 'gone'; constructor(r: 'retry' | 'lost' | 'gone') { super(r); this.result = r } }

async function token(e: Env, form: Record<string, string>) {
  const r = await e.fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: e.client, client_secret: e.secret, ...form }) }), j = await r.json().catch(() => ({}))
  if (r.ok) return j as { access_token: string; refresh_token?: string; scope?: string }
  console.error('token', r.status, j.error)
  throw new Stop(j.error === 'invalid_grant' ? 'lost' : 'retry')
}
const google = (e: Env, access: string, method: string, url: string, body?: unknown) =>
  e.fetch(url, { method, headers: { Authorization: 'Bearer ' + access, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
const revoke = (e: Env, t: string) => e.fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: t }) }).then((r) => r.body?.cancel(), () => {})

/** חזרה מ-Google. מחזיר את מה שיוצג למשתמש: ok, no (ביטל) או bad. */
export async function finish(e: Env, q: URLSearchParams): Promise<'ok' | 'no' | 'bad'> {
  const who = await e.rpc('calendar_claim', { p_state: q.get('state') ?? '' })
  if (!who) return 'bad'
  if (!q.get('code')) return q.get('error') === 'access_denied' ? 'no' : 'bad'
  const t = await token(e, { grant_type: 'authorization_code', code: q.get('code')!, redirect_uri: e.self })
  if (!t.refresh_token || !t.scope?.split(' ').includes(SCOPE)) return 'no'
  // בחיבור מחדש ממשיכים עם אותו יומן, אם הוא עוד קיים בחשבון הזה
  let id: string | null = null
  if (who.calendar) { const r = await google(e, t.access_token, 'GET', `${API}/${encodeURIComponent(who.calendar)}`); await r.body?.cancel(); if (r.ok) id = who.calendar }
  if (!id) {
    const r = await google(e, t.access_token, 'POST', API, { summary: 'המחלקה', timeZone: 'Asia/Jerusalem' }), j = await r.json().catch(() => ({}))
    if (!r.ok || !j.id) { console.error('calendar', r.status, j.error?.message); await revoke(e, t.refresh_token); return 'bad' }
    id = j.id as string
  }
  await e.rpc('calendar_link', { p_profile: who.profile, p_token: t.refresh_token, p_calendar: id })
  // אם הסנכרון הראשון נכשל, התזמון ישלים אותו
  await work(e, null, who.profile).catch((x) => console.error('first sync', x))
  return 'ok'
}

interface Job { profile: string; token: string; calendar: string; drop: boolean; put: { id: string; hash: string; old: boolean; event: Record<string, unknown> }[]; del: string[] }
export async function work(e: Env, key: string | null, profile: string | null = null) {
  const jobs: Job[] = await e.rpc('calendar_work', { p_key: key, p_ready: !!e.client && !!e.secret, p_profile: profile }), sum = { people: jobs.length, put: 0, del: 0, failed: 0 }
  for (let i = 0; i < jobs.length; i += 5) await Promise.all(jobs.slice(i, i + 5).map(async (j) => {
    const put: { id: string; hash: string }[] = [], del: string[] = []; let result = 'ok'
    try { await one(e, j, put, del); if (j.drop) result = 'gone' } catch (x) { result = x instanceof Stop ? x.result : 'retry'; if (!(x instanceof Stop)) console.error('calendar', x) }
    if (result === 'retry') sum.failed++
    sum.put += put.length; sum.del += del.length
    await e.rpc('calendar_done', { p_profile: j.profile, p_calendar: j.calendar, p_put: put, p_del: del, p_result: result })
  }))
  return sum
}

async function one(e: Env, j: Job, put: { id: string; hash: string }[], del: string[]) {
  const { access_token: a } = await token(e, { grant_type: 'refresh_token', refresh_token: j.token }), cal = `${API}/${encodeURIComponent(j.calendar)}`
  const ask = async (method: string, url: string, body?: unknown) => {
    const r = await google(e, a, method, url, body); await r.body?.cancel()
    if (r.ok || [404, 409, 410].includes(r.status)) return r.status
    console.error('google', method, r.status)
    throw new Stop(r.status === 401 ? 'lost' : 'retry')
  }
  if (j.drop) { await ask('DELETE', cal); await revoke(e, j.token); return }
  for (const x of j.put) {
    const add = () => ask('POST', `${cal}/events`, { ...x.event, id: x.id }), set = () => ask('PUT', `${cal}/events/${x.id}`, { ...x.event, status: 'confirmed' })
    let s = x.old ? await set() : await add()
    // אירוע שנמחק ביומן נוצר שוב, ואירוע שכבר נשלח מתעדכן
    if (x.old && (s === 404 || s === 410)) s = await add()
    else if (!x.old && s === 409) s = await set()
    if (s === 404) throw new Stop('gone')
    if (s >= 400) throw new Stop('retry')
    put.push({ id: x.id, hash: x.hash })
  }
  for (const id of j.del) { await ask('DELETE', `${cal}/events/${id}`); del.push(id) }
}
