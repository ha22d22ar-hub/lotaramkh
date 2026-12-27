// שרת פיתוח מקומי שמדמה את נקודות הקצה של Supabase שהאפליקציה משתמשת בהן.
// לא מיועד לייצור: אין אימות אמיתי, וקוד הכניסה תמיד 123456.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import { addPhoto, createDb, dropFile, rpc, seed, seePhoto, claimsFor } from './db.mjs'

import pptx from 'pptxgenjs'
import { sendWeek, tick } from '../supabase/functions/jobs/core.ts'
import { finish, startUrl, work } from '../supabase/functions/calendar/core.ts'
import { check, start as challenge } from '../supabase/functions/passkey/core.ts'
import { share, ShareError } from '../supabase/functions/share/core.ts'

const db = await createDb()
await seed(db)
// משתמשי הדוגמה כבר מילאו תאריכים, חוץ ממי שעוד לא נכנס
await db.query(`insert into app.releases (profile_id, day, birthday) select id, '2030-01-01', '2000-06-15' from app.profiles where phone is not null`)
const files = new Map(), signed = new Map(), sign = (path) => { const k = randomUUID(); signed.set(k, path); return k }, refresh = new Map(), links = new Map()
// אותו קוד של הפונקציה jobs, עם מייל והתראות שנשמרים בזיכרון במקום להישלח
const mails = [], pushes = []
const jobs = {
  rpc: (fn, args) => rpc(db, {}, fn, args, 'service_role'), photo: async (p) => files.get(p) ?? jpeg,
  mail: async (m) => { mails.push(m); console.log('מייל אל', m.to, m.subject) }, push: async (sub, payload) => { pushes.push(JSON.parse(payload)); return true },
  newKeys: () => ({ publicKey: 'dev', privateKey: 'dev' }), Pptx: pptx.default ?? pptx,
}
// יומן: Google מדומה בזיכרון, כבוי עד שהבדיקה מפעילה אותו
const calendars = new Map(), cal = {
  rpc: jobs.rpc, client: '', secret: 'dev', self: '',
  fetch: async (u, init = {}) => {
    const x = new URL(u), json = (s, b) => new Response(b === undefined ? null : JSON.stringify(b), { status: s }), [, , , , id, , ev] = x.pathname.split('/').map(decodeURIComponent), body = typeof init.body === 'string' ? JSON.parse(init.body) : {}
    if (x.pathname === '/token') return json(200, { access_token: 'a', refresh_token: 'r', scope: 'https://www.googleapis.com/auth/calendar.app.created https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly' })
    if (x.pathname === '/revoke') return json(200, {})
    if (!id) { const n = randomUUID(); calendars.set(n, new Map()); return json(200, { id: n }) }
    if (x.pathname.endsWith('/calendarList')) return json(200, { items: [{ id: 'me@example.com', primary: true, accessRole: 'owner' }] })
    if (id === 'me@example.com') { const d = new Date().toLocaleDateString('sv', { timeZone: 'Asia/Jerusalem' }); return json(200, { items: [{ status: 'confirmed', summary: 'רופא שיניים', start: { dateTime: d + 'T16:00:00+02:00' }, end: { dateTime: d + 'T17:00:00+02:00' } }] }) }
    const c = calendars.get(id); if (!c) return json(404, {})
    if (init.method === 'DELETE') { ev ? c.delete(ev) : calendars.delete(id); return json(204) }
    if (init.method !== 'GET') c.set(ev ?? body.id, body)
    return json(200, { id })
  },
}
const jpeg = readFileSync(new URL('./sample.jpg', import.meta.url))
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')

function session(claims) {
  const exp = Math.floor(Date.now() / 1000) + 3600
  const refresh_token = randomBytes(12).toString('hex')
  refresh.set(refresh_token, claims)
  return { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ ...claims, exp })}.dev`, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token,
    user: { id: claims.sub, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } }
}
const byPhone = async (phone) => (await db.query(`select auth_user_id a, phone from app.profiles where phone = '+' || $1`, [String(phone).replace(/\D/g, '')])).rows[0]

createServer(async (req, res) => {
  const send = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' })
    res.end(body === undefined ? '' : JSON.stringify(body))
  }
  if (req.method === 'OPTIONS') return send(204)
  const chunks = []
  for await (const c of req) chunks.push(c)
  const buf = Buffer.concat(chunks)
  const url = new URL(req.url, 'http://x'), path = url.pathname
  try {
    const token = (req.headers.authorization ?? '').split('.')[1]
    const claims = token && token !== 'service' ? JSON.parse(Buffer.from(token, 'base64url')) : {}
    const s = /^\/storage\/v1\/object\/sign\/library\/(.+)$/.exec(path)
    if (s && req.method === 'POST') return (await seePhoto(db, claims, s[1], 'library')).length ? send(200, { signedURL: `/object/sign/library/${s[1]}?token=${sign(s[1])}` }) : send(400, { statusCode: '404', error: 'not_found', message: 'Object not found' })
    if (s) {
      if (signed.get(url.searchParams.get('token')) !== s[1] || !files.has(s[1])) return send(400, { statusCode: '400', message: 'bad token' })
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'access-control-allow-origin': '*' }); return res.end(files.get(s[1]))
    }
    if (path === '/storage/v1/object/library' && req.method === 'DELETE') {
      const gone = []
      for (const n of JSON.parse(buf).prefixes) if ((await dropFile(db, claims, n)).length) { files.delete(n); gone.push({ name: n }) }
      return send(200, gone)
    }
    const [, bucket, file] = /^\/storage\/v1\/object\/(?:authenticated\/)?(photos|files|library)\/(.+)$/.exec(path) ?? []
    if (file && req.method === 'POST') {
      if (files.has(file)) return send(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' })
      await addPhoto(db, claims, file, bucket, buf.length)
      if (bucket === 'library') { files.set(file, buf); return send(200, { Key: bucket + '/' + file, Id: randomUUID() }) }
      // הבקשה מגיעה כ-multipart, והקובץ הוא החלק האחרון
      const edge = Buffer.from('\r\n--' + /boundary=(.+)$/.exec(req.headers['content-type'])[1]), b = buf.lastIndexOf(edge), a = buf.indexOf('\r\n\r\n', buf.lastIndexOf(edge, b - 1)) + 4
      files.set(file, buf.subarray(a, b))
      return send(200, { Key: bucket + '/' + file, Id: randomUUID() })
    }
    if (file) {
      if (!(await seePhoto(db, claims, file, bucket)).length) return send(400, { statusCode: '404', error: 'not_found', message: 'Object not found' })
      res.writeHead(200, { 'content-type': bucket === 'photos' ? 'image/jpeg' : 'application/octet-stream', 'access-control-allow-origin': '*' })
      return res.end(files.get(file) ?? jpeg)
    }
    const body = buf.length ? JSON.parse(buf) : {}
    if (path === '/functions/v1/read-form') {
      // תשובה קבועה במקום מודל, לבדיקת המסך בלבד
      const c = await rpc(db, claims, 'start_form_read')
      return send(200, { title: 'תיקון תיקי גב', description: 'הוחלפו רצועות ונתפרו קרעים', quantity: 15, performers: ['חייל א'], work_type: 'תיקון', team: null,
        start_date: c.today, end_date: c.today, materials: [{ name: 'חוט ניילון', quantity: 2, unit: 'גלילים' }], notes: 'דחוף', unsure: ['quantity'] })
    }
    if (path === '/functions/v1/share') {
      try {
        return send(200, await share({ admin: jobs.rpc, caller: (fn, a) => rpc(db, claims, fn, a), sign: async (p) => `http://${req.headers.host}/storage/v1/object/sign/library/${p}?token=${sign(p)}`, read: async (p) => files.get(p).toString('base64'), mailReady: () => true, mail: jobs.mail }, body))
      } catch (e) { if (e instanceof ShareError) return send(400, { message: e.message, hint: e.hint }); throw e }
    }
    if (path === '/functions/v1/jobs') {
      const key = req.headers['x-cron-key']
      if (key) return send(200, await tick(jobs, key))
      await sendWeek(jobs, body.id, await rpc(db, claims, 'can_send_week', { p_id: body.id }))
      return send(200, { ok: true })
    }
    if (path === '/functions/v1/calendar') {
      cal.self = `http://${req.headers.host}${path}`
      if (req.method === 'GET') { let n = ''; const r = await finish(cal, url.searchParams, (x) => { n = x }); res.writeHead(302, { location: `http://localhost:${cal.site}/calendar.html#${r}${r === 'ok' ? '=' + encodeURIComponent(n) : ''}` }); return res.end() }
      if (req.headers['x-cron-key']) return send(200, await work(cal, req.headers['x-cron-key']))
      if (body?.sync) { const who = await rpc(db, claims, 'calendar_now', { p_who: body.who ?? null }); if (who) await work(cal, null, who); return send(200, { done: !!who }) }
      return send(200, { url: `http://${req.headers.host}/dev/google?` + new URL(startUrl(cal, await rpc(db, claims, 'calendar_start'))).searchParams })
    }
    if (path === '/dev/google') { res.writeHead(302, { location: `${url.searchParams.get('redirect_uri')}?${new URLSearchParams({ state: url.searchParams.get('state'), code: 'x' })}` }); return res.end() }
    if (path === '/dev/calendar') {
      if (url.searchParams.has('site')) { cal.site = url.searchParams.get('site'); cal.client = 'dev' }
      await work(cal, (await db.query(`select value from app.private where key = 'cron_key'`)).rows[0].value)
      return send(200, [...calendars.values()].map((c) => [...c.values()]))
    }
    if (path === '/dev/owner') { await db.query(`select app.make_owner(id) from app.profiles where full_name = 'מנהל לדוגמה'`); return send(200, {}) }
    if (path === '/dev/outbox') return send(200, { mails, pushes })
    if (path.startsWith('/rest/v1/rpc/') && token === 'service') return send(200, await rpc(db, {}, path.slice(13), body, 'service_role'))
    if (path.startsWith('/rest/v1/rpc/')) return send(200, await rpc(db, claims, path.slice(13), body))
    if (path === '/functions/v1/name-login') {
      const t = await rpc(db, {}, 'name_target', { p_name: body.name ?? '', p_code: body.code ?? null, p_device: body.device ?? null, p_ip: '127.0.0.1', p_invite: body.invite ?? null }, 'service_role')
      if (t.error) return send(403, { message: t.error, hint: 'DENIED' })
      if (t.need_code) return send(200, t)
      const auth = t.auth_user_id ?? randomUUID(), token_hash = randomBytes(16).toString('hex')
      if (!t.auth_user_id) await rpc(db, {}, 'link_auth_user', { p_id: t.id, p_auth: auth }, 'service_role')
      links.set(token_hash, auth)
      return send(200, { token_hash, type: 'magiclink' })
    }
    if (path === '/functions/v1/passkey') {
      const env = { rpc: jobs.rpc, secret: 'dev', origin: req.headers.origin }
      if (body.action === 'start') return send(200, await challenge(env))
      const u = await check(env, body), token_hash = randomBytes(16).toString('hex')
      if (!u) return send(403, { message: 'הזיהוי לא פעיל יותר במכשיר הזה. היכנס עם השם והקוד האישי.', hint: 'DENIED' })
      links.set(token_hash, (await db.query('select auth_user_id a from app.profiles where id = $1', [u.id])).rows[0].a)
      return send(200, { token_hash, type: 'magiclink' })
    }
    if (path === '/functions/v1/user-access') {
      const t = await rpc(db, claims, 'access_target', { p_id: body.profile_id })
      const auth = t.auth_user_id ?? randomUUID()
      await rpc(db, {}, 'link_auth_user', { p_id: t.id, p_auth: auth }, 'service_role')
      if (body.action !== 'link') return send(200, { ok: true })
      const token_hash = randomBytes(16).toString('hex')
      links.set(token_hash, auth)
      return send(200, { token_hash, type: 'magiclink' })
    }
    if (path === '/auth/v1/otp') return (await byPhone(body.phone)) ? send(200, {}) : send(422, { code: 'otp_disabled', message: 'Signups not allowed for otp' })
    if (path === '/auth/v1/verify') {
      if (body.token_hash) {
        const auth = links.get(body.token_hash)
        links.delete(body.token_hash)
        return auth ? send(200, session(claimsFor(auth))) : send(403, { code: 'otp_expired', message: 'expired' })
      }
      const u = await byPhone(body.phone)
      if (!u || body.token !== '123456') return send(403, { code: 'otp_expired', message: 'expired' })
      return send(200, session(claimsFor(u.a, { phone: u.phone.slice(1) })))
    }
    if (path === '/auth/v1/token') {
      const c = refresh.get(body.refresh_token)
      return c ? send(200, session(c)) : send(400, { code: 'refresh_token_not_found', message: 'bad' })
    }
    if (path === '/auth/v1/logout') return send(204)
    send(404, { message: 'not found' })
  } catch (e) {
    send(400, { code: e.code ?? 'X', message: e.message, hint: e.hint ?? null })
  }
}).listen(process.env.PORT ?? 54321, () => console.log('שרת פיתוח פועל  (טלפון 0500000001 עד 0500000006, קוד 123456)'))
