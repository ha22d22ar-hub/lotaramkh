// חיבור ל-Google Calendar בלי תלות בסביבה, כדי ששרת הפיתוח והבדיקות יריצו בדיוק אותו קוד.
export interface Env {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<any>
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  client: string; secret: string
  /** הכתובת של הפונקציה עצמה, כפי שנרשמה ב-Google */
  self: string
}
// כתיבה רק ליומן שהאפליקציה יצרה, וקריאה בלבד של אירועים. את היומן של המשתמש אי אפשר לשנות.
const SCOPE = 'https://www.googleapis.com/auth/calendar.app.created', READ = 'https://www.googleapis.com/auth/calendar.events.readonly', LIST = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly', API = 'https://www.googleapis.com/calendar/v3/calendars'

export const startUrl = (e: Env, state: string) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
  client_id: e.client, redirect_uri: e.self, response_type: 'code', scope: [SCOPE, READ, LIST].join(' '), access_type: 'offline', prompt: 'select_account consent', state })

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
export async function finish(e: Env, q: URLSearchParams, seen?: (name: string) => void): Promise<'ok' | 'no' | 'bad'> {
  const who = await e.rpc('calendar_claim', { p_state: q.get('state') ?? '' })
  if (!who) return 'bad'
  seen?.(who.name ?? '')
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
  await e.rpc('calendar_link', { p_profile: who.profile, p_token: t.refresh_token, p_calendar: id, p_reads: t.scope.split(' ').includes(READ), p_account: (await calendars(e, t.access_token).catch(() => null))?.find((c) => c.primary)?.id ?? null })
  // אם הסנכרון הראשון נכשל, התזמון ישלים אותו
  await work(e, null, who.profile).catch((x) => console.error('first sync', x))
  return 'ok'
}

interface Job { profile: string; token: string; calendar: string; drop: boolean; pull?: boolean; put: { id: string; hash: string; old: boolean; event: Record<string, unknown> }[]; del: string[] }
export async function work(e: Env, key: string | null, profile: string | null = null) {
  const jobs: Job[] = await e.rpc('calendar_work', { p_key: key, p_ready: !!e.client && !!e.secret, p_profile: profile }), sum = { people: jobs.length, put: 0, del: 0, failed: 0 }
  for (let i = 0; i < jobs.length; i += 5) await Promise.all(jobs.slice(i, i + 5).map(async (j) => {
    const put: { id: string; hash: string }[] = [], del: string[] = []; let result = 'ok', busy: Busy[] | null = null
    try { busy = await one(e, j, put, del); if (j.drop) result = 'gone' } catch (x) { result = x instanceof Stop ? x.result : 'retry'; if (!(x instanceof Stop)) console.error('calendar', x) }
    if (result === 'retry') sum.failed++
    sum.put += put.length; sum.del += del.length
    await e.rpc('calendar_done', { p_profile: j.profile, p_calendar: j.calendar, p_put: put, p_del: del, p_result: result, p_busy: busy })
  }))
  return sum
}

interface Busy { title: string; day: string; from: string | null; to: string | null; busy: boolean }
interface GCal { id: string; primary?: boolean; selected?: boolean; hidden?: boolean; accessRole?: string }
interface GEvent { iCalUID?: string; status?: string; summary?: string; start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string }; transparency?: string; eventType?: string; attendees?: { self?: boolean; responseStatus?: string }[] }
const BACK = 7, AHEAD = 90, next = (d: string, n = 1) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
/** אירוע אחד לשורה בכל יום שהוא נוגע בו */
export function split(x: GEvent): Busy[] {
  if (x.status === 'cancelled' || x.eventType === 'workingLocation' || !x.start || !x.end || x.attendees?.some((a) => a.self && a.responseStatus === 'declined')) return []
  const base = { title: x.summary ?? '', busy: x.transparency !== 'transparent' }, out: Busy[] = []
  if (x.start.date) { for (let d = x.start.date, i = 0; d < x.end.date! && i < BACK + AHEAD; d = next(d), i++) out.push({ ...base, day: d, from: null, to: null }); return out }
  const [a, b] = [x.start.dateTime!, x.end.dateTime!].map((s) => [s.slice(0, 10), s.slice(11, 16)])
  if (a[0] === b[0]) return [{ ...base, day: a[0], from: a[1], to: b[1] > a[1] ? b[1] : null }]
  for (let d = a[0], i = 0; d <= b[0] && i < BACK + AHEAD; d = next(d), i++) if (d !== b[0] || b[1] !== '00:00') out.push({ ...base, day: d, from: d === a[0] ? a[1] : d === b[0] ? '00:00' : null, to: d === b[0] ? b[1] : null })
  return out
}
/** היומנים של המשתמש, או null כשלא אושרה הרשאה לראות אותם */
async function calendars(e: Env, a: string): Promise<GCal[] | null> {
  const r = await google(e, a, 'GET', 'https://www.googleapis.com/calendar/v3/users/me/calendarList?' + new URLSearchParams({ maxResults: '250', fields: 'items(id,primary,selected,hidden,accessRole)' }))
  if (r.ok) return (await r.json()).items ?? []
  await r.body?.cancel(); if (r.status === 403) return null
  console.error('google list', r.status); throw new Stop(r.status === 401 ? 'lost' : 'retry')
}
const mine = (c: GCal) => !!c.primary || c.accessRole === 'owner' || c.accessRole === 'writer'
/** היומנים שהמשתמש עורך ואלה שמוצגים אצלו, בלי חגים וימי הולדת ובלי היומן שהאפליקציה יצרה. ביומן שרק משותף לצפייה האירועים לא נחשבים "תפוס". */
async function pull(e: Env, a: string, own: string): Promise<Busy[]> {
  const list = (await calendars(e, a))?.filter((c) => c.primary || ((c.selected || mine(c)) && !c.hidden && c.id !== own && !/#(holiday|contacts|weeknum)@|^addressbook#/.test(c.id))).sort((x, y) => +!!y.primary - +!!x.primary).slice(0, 20) ?? [{ id: 'primary', primary: true }]
  const seen = new Set<string>(), out: Busy[] = []
  // אותה פגישה יכולה להופיע בכמה יומנים
  for (const { c, items } of await Promise.all(list.map(async (c: GCal) => ({ c, items: await read(e, a, c) })))) for (const x of items) {
    const k = x.iCalUID && `${x.iCalUID} ${x.start?.dateTime ?? x.start?.date}`; if (k && seen.has(k)) continue
    if (k) seen.add(k)
    for (const y of split(x)) out.push(mine(c) ? y : { ...y, busy: false })
  }
  return out.sort((x, y) => (x.day + (x.from ?? '') + x.title < y.day + (y.from ?? '') + y.title ? -1 : 1))
}
/** יומן אחד, משבוע אחורה ועד שלושה חודשים קדימה, לפי שעון ישראל */
async function read(e: Env, a: string, c: GCal): Promise<GEvent[]> {
  const from = next(new Date().toISOString().slice(0, 10), -BACK), to = next(from, BACK + AHEAD), out: GEvent[] = []
  for (let page = '', i = 0; i < 5; i++) {
    const r = await google(e, a, 'GET', `${API}/${encodeURIComponent(c.id)}/events?` + new URLSearchParams({ singleEvents: 'true', orderBy: 'startTime', maxResults: '1000', timeZone: 'Asia/Jerusalem', timeMin: from + 'T00:00:00Z', timeMax: to + 'T00:00:00Z',
      fields: 'nextPageToken,items(iCalUID,status,summary,start,end,transparency,eventType,attendees(self,responseStatus))', ...(page && { pageToken: page }) }))
    if (!r.ok) { await r.body?.cancel(); console.error('google pull', r.status); if (!c.primary && [403, 404].includes(r.status)) return []
      throw new Stop(r.status === 401 ? 'lost' : 'retry') }
    const j = await r.json(); out.push(...(j.items ?? []))
    if (!(page = j.nextPageToken ?? '')) break
  }
  return out
}

async function one(e: Env, j: Job, put: { id: string; hash: string }[], del: string[]): Promise<Busy[] | null> {
  const { access_token: a } = await token(e, { grant_type: 'refresh_token', refresh_token: j.token }), cal = `${API}/${encodeURIComponent(j.calendar)}`
  const ask = async (method: string, url: string, body?: unknown) => {
    const r = await google(e, a, method, url, body); await r.body?.cancel()
    if (r.ok || [404, 409, 410].includes(r.status)) return r.status
    console.error('google', method, r.status)
    throw new Stop(r.status === 401 ? 'lost' : 'retry')
  }
  if (j.drop) { await ask('DELETE', cal); await revoke(e, j.token); return null }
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
  return j.pull ? pull(e, a, j.calendar) : null
}
