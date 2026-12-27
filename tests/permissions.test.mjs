import { beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import pptx from 'pptxgenjs'
import { metrics } from '../src/lib/metrics.ts'
import { sendWeek } from '../supabase/functions/jobs/core.ts'
import { b64, check, start as challenge } from '../supabase/functions/passkey/core.ts'
import { finish, split, startUrl, work } from '../supabase/functions/calendar/core.ts'
import { addPhoto, claimsFor, createDb, dropFile, rpc, seed, seePhoto } from '../dev/db.mjs'

let db, s, U
const pull = (u) => rpc(db, U[u].claims, 'sync_pull', { p_cursor: 0, p_meta: '' })
const titles = async (u) => (await pull(u)).records.map((r) => r.title)
const save = (u, id, base, patch, op = randomUUID(), ops = []) =>
  rpc(db, U[u].claims, 'save_record', { p_id: id, p_base: base, p_patch: patch, p_op: op, p_ops: ops, p_client_at: null })
const create = async (u, patch) => (await save(u, randomUUID(), 0, patch.kind === 'task' ? { body: 'תיאור', assignees: [U[u].id], ...patch } : patch)).record
const saveUser = (u, id, base, patch) => rpc(db, U[u].claims, 'save_user', { p_id: id, p_base: base, p_patch: patch })
const audit = (u, a = {}) => rpc(db, U[u].claims, 'search_audit', { p_q: null, p_actor: null, p_entity: null, p_action: null, p_from: null, p_to: null, p_before: null, ...a })
const code = (p) => p.then(() => 'OK', (e) => e.hint ?? e.message)

beforeAll(async () => { db = await createDb(); s = await seed(db); U = s.users })

describe('צפייה', () => {
  test('חייל רואה רק את שלו', async () => {
    const own = ['כיסוי לציוד קשר', 'החלפת רוכסנים', 'תפירת כיסים לאפודים', ...Array(4).fill('ייצור נרתיקים')]
    expect((await titles('soldier')).sort()).toEqual(['גזירת בד לנרתיקים', 'תיקון 12 אפודים', 'תיקון תיקי נשיאה', ...own].sort())
    expect((await titles('soldier2')).sort()).toEqual(['דיסק חיתוך 115', 'דיסק חיתוך 115', 'ספירת ציוד בסדנה']) // אחראי על הדיסקים, ורואה גם את תנועת הפתיחה
    expect((await pull('soldier2')).meta.people.some((p) => p.phone && p.id !== U.soldier2.id)).toBe(false)
  })
  test('מפקד רואה את הצוות אבל לא מידע רגיש או צוות אחר', async () => {
    const t = await titles('lead')
    expect(t).toContain('חוט ניילון שחור')
    expect(t).not.toContain('מסמך רגיש לדוגמה')
    expect(t).not.toContain('ספירת ציוד בסדנה')
  })
  test('מפקד של שני צוותים: רואה ומנהל את שניהם, ורק אותם', async () => {
    const teams = (await pull('manager')).meta.teams, shop = teams.find((t) => t.name === 'צוות סדנה').id, row = async () => (await rpc(db, U.manager.claims, 'list_users', {})).find((x) => x.id === U.lead.id)
    let l = await row()
    expect(await code(create('lead', { kind: 'task', title: 'לסדנה', team_id: shop, assignees: [U.soldier2.id] }))).toBe('DENIED')
    await saveUser('manager', U.lead.id, l.version, { extra_teams: [shop] })
    expect(await titles('lead')).toContain('ספירת ציוד בסדנה')
    expect((await create('lead', { kind: 'task', title: 'לסדנה', team_id: shop, assignees: [U.soldier2.id] })).team_id).toBe(shop)
    expect(await code(create('lead', { kind: 'task', title: 'בלי צוות', team_id: null, assignees: [U.manager.id] }))).toBe('DENIED')
    // החייל בצוות הנוסף רואה את המפקד, וצוות שלם כולל אותו
    expect((await pull('soldier2')).meta.people.find((x) => x.id === U.lead.id).extra_teams).toEqual([shop])
    expect((await create('manager', { kind: 'task', title: 'לכולם', team_id: shop, data: { whole_team: true } })).assignees).toContain(U.lead.id)
    // שינוי תפקיד מוריד את הצוותים הנוספים
    l = await row(); await saveUser('manager', U.lead.id, l.version, { role: 'soldier' }); expect((await row()).extra_teams).toEqual([])
    expect(await titles('lead')).not.toContain('ספירת ציוד בסדנה')
    l = await row(); await saveUser('manager', U.lead.id, l.version, { role: 'team_lead' }); expect(await titles('lead')).not.toContain('ספירת ציוד בסדנה')
  })
  test('סגן רואה רק מודולים מאושרים', async () => {
    const kinds = new Set((await pull('deputy')).records.map((r) => r.kind))
    expect(kinds.has('task')).toBe(true)
    expect(kinds.has('inventory')).toBe(false)
  })
  test('מילואימניק: רק מה שמנהל אישר, גם אם מפקד שייך אותו', async () => {
    expect(await titles('reservist')).toEqual(['הדרכת מכונת תפירה'])
    const t = await create('lead', { kind: 'task', title: 'ממתין לאישור', assignees: [U.reservist.id] })
    expect(await titles('reservist')).not.toContain('ממתין לאישור')
    await save('manager', t.id, t.version, { shared_with: [U.reservist.id] })
    expect(await titles('reservist')).toContain('ממתין לאישור')
    const now = (await save('manager', t.id, t.version + 1, { assignees: [] })).record
    expect(now.shared_with).toEqual([])
    expect(await titles('reservist')).not.toContain('ממתין לאישור')
  })
  test('שליפה לפי מזהה והיסטוריה לא עוקפות הרשאה', async () => {
    expect(await rpc(db, U.soldier.claims, 'fetch_records', { p_ids: [s.recs.secret.id] })).toEqual([])
    expect(await code(rpc(db, U.soldier.claims, 'record_history', { p_id: s.recs.secret.id }))).toBe('DENIED')
  })
  test('אין גישה ישירה לטבלאות או לפונקציות פנימיות', async () => {
    for (const q of ['select * from app.records', 'select app.me()', `select public.link_auth_user('${U.soldier.id}','${U.soldier.auth}')`])
      await expect(db.transaction(async (tx) => { await tx.exec('set local role authenticated'); await tx.query(q) })).rejects.toThrow(/permission denied/)
  })
  test('אנונימי לא יכול להריץ כלום', async () => {
    await expect(rpc(db, {}, 'sync_pull', { p_cursor: 0, p_meta: '' }, 'anon')).rejects.toThrow(/permission denied/)
  })
})

describe('עריכה', () => {
  test('חייל מעדכן התקדמות בלבד במשימה שקיבל', async () => {
    const t = await create('manager', { kind: 'task', title: 'בדיקה', assignees: [U.soldier.id], team_id: s.teams.textile })
    expect(await code(save('soldier', t.id, 1, { title: 'אחר' }))).toBe('DENIED')
    expect(await code(save('soldier', t.id, 1, { data: { priority: 'x' } }))).toBe('DENIED')
    expect(await code(save('soldier', t.id, 1, { status: 'cancelled' }))).toBe('DENIED')
    expect(await code(save('soldier', t.id, 1, { deleted: true }))).toBe('DENIED')
    const r = (await save('soldier', t.id, 1, { status: 'done', data: { result: 'בוצע' } })).record
    expect(r.done_date).toBe(s.today)
  })
  test('חייל לא יכול להעלות הרשאות ביצירה', async () => {
    const t = await create('soldier', { kind: 'task', title: 'שלי', assignees: [U.soldier2.id], team_id: s.teams.workshop })
    expect(t.assignees).toEqual([U.soldier.id])
    expect(t.team_id).toBe(s.teams.textile)
    expect(await code(save('soldier', randomUUID(), 0, { kind: 'doc', title: 'x', on_date: s.today, shared_with: [U.soldier2.id] }))).toBe('DENIED')
    expect(await code(save('soldier', randomUUID(), 0, { kind: 'doc', title: 'x', on_date: s.today, status: 'approved' }))).toBe('DENIED')
    expect(await code(save('soldier', randomUUID(), 0, { kind: 'inventory', title: 'x' }))).toBe('DENIED')
  })
  test('מפקד מוגבל לצוות שלו', async () => {
    expect(await code(create('lead', { kind: 'task', title: 'x', assignees: [U.soldier.id] }))).toBe('OK')
    expect(await code(create('lead', { kind: 'task', title: 'x', assignees: [U.soldier2.id] }))).toBe('DENIED')
    expect(await code(create('lead', { kind: 'task', title: 'x', team_id: s.teams.workshop }))).toBe('DENIED')
  })
  test('דוח מאושר ננעל', async () => {
    const r = await create('soldier', { kind: 'report', title: 'יומי', on_date: s.today, data: { report_type: 'daily' } })
    const a = (await save('manager', r.id, 1, { status: 'approved' })).record
    expect(a.approved_by).toBe(U.manager.id)
    expect(await code(save('soldier', r.id, 2, { body: 'שינוי' }))).toBe('DENIED')
  })
  test('עריכה במקביל מזוהה ולא דורסת', async () => {
    const t = await create('manager', { kind: 'task', title: 'מקור' })
    await save('deputy', t.id, 1, { title: 'של הסגנית' })
    const c = await save('manager', t.id, 1, { title: 'של המנהל' })
    expect(c.conflict.title).toBe('של הסגנית')
    expect(c.by).toBe('סגנית לדוגמה')
    expect((await rpc(db, U.manager.claims, 'fetch_records', { p_ids: [t.id] }))[0].title).toBe('של הסגנית')
  })
  test('שליחה חוזרת אחרי תשובה שאבדה לא יוצרת כפילות או התנגשות עצמית', async () => {
    const id = randomUUID(), op = randomUUID()
    await save('manager', id, 0, { kind: 'task', title: 'א', body: 'x', assignees: [U.manager.id] }, op)
    expect((await save('manager', id, 0, { kind: 'task', title: 'א', body: 'x', assignees: [U.manager.id] }, op)).record.version).toBe(1)
    expect((await save('manager', id, 0, { kind: 'task', title: 'ב', body: 'x', assignees: [U.manager.id] }, randomUUID(), [op])).record.title).toBe('ב')
  })
})

describe('טקסטיל', () => {
  const base = () => ({ kind: 'textile', title: 'תפירה', body: 'נתפר', on_date: s.today, assignees: [U.soldier.id] })
  test('אי אפשר לסגור בלי כמות ותמונה שהגיעה לשרת', async () => {
    const id = randomUUID(), photo = randomUUID(), photos = [{ id: photo, type: 'product' }]
    const t = (await save('soldier', id, 0, { ...base(), status: 'in_progress', data: { photos } })).record
    expect(await code(save('soldier', id, 1, { status: 'done', data: { qty: 5 } }))).toBe('INVALID')
    await addPhoto(db, U.soldier.claims, `${id}/${photo}.jpg`)
    expect(await code(save('soldier', id, 1, { status: 'done' }))).toBe('INVALID')
    const done = (await save('soldier', id, 1, { status: 'done', data: { qty: 5 } })).record
    expect([t.version, done.done_date, done.approved_by]).toEqual([1, s.today, null])
    expect(await code(save('soldier', id, 2, { data: { photos: [] } }))).toBe('INVALID')
  })
  test('חריג ואישור: מנהל בלבד, ואחר כך נעול', async () => {
    const t = await create('soldier', { ...base(), status: 'waiting_approval' })
    expect(await code(save('soldier', t.id, 1, { status: 'done', data: { exception: true } }))).toBe('DENIED')
    expect(await code(save('soldier', t.id, 1, { approve: true }))).toBe('DENIED')
    expect(await code(save('manager', t.id, 1, { approve: true }))).toBe('INVALID')
    const a = (await save('manager', t.id, 1, { approve: true, data: { exception: true } })).record
    expect([a.status, a.approved_by]).toEqual(['done', U.manager.id])
    expect(await code(save('soldier', t.id, 2, { body: 'אחר' }))).toBe('DENIED')
  })
  test('תיאור חובה', async () => expect(await code(create('soldier', { ...base(), body: ' ' }))).toBe('INVALID'))
  test('תמונה נגישה רק למי שרואה את הפריט', async () => {
    const r = s.recs.vests, name = `${r.id}/${r.data.photos[0].id}.jpg`
    expect((await seePhoto(db, U.soldier.claims, name)).length).toBe(1)
    expect((await seePhoto(db, U.lead.claims, name)).length).toBe(1)
    expect((await seePhoto(db, U.soldier2.claims, name)).length).toBe(0)
    await expect(addPhoto(db, U.soldier2.claims, `${r.id}/${randomUUID()}.jpg`)).rejects.toThrow(/row-level security/)
    await expect(addPhoto(db, U.soldier.claims, '../x.jpg')).rejects.toThrow(/row-level security/)
  })
  test('מכסת קריאות טופס', async () => {
    for (let i = 0; i < 40; i++) await rpc(db, U.lead.claims, 'start_form_read')
    expect(await code(rpc(db, U.lead.claims, 'start_form_read'))).toBe('INVALID')
  })
})

describe('מלאי', () => {
  const item = async (id) => (await rpc(db, U.manager.claims, 'fetch_records', { p_ids: [id] }))[0]
  const move = (u, it, data, body = 'בדיקה', id = randomUUID()) => save(u, id, 0, { kind: 'move', title: 'x', body, on_date: s.today, data: { item: it.id, ...data } })
  test('פריט חדש דורש תמונה וסוג ציוד, ונפתח בתנועת פתיחה', async () => {
    expect(await code(create('manager', { kind: 'inventory', title: 'בלי תמונה', data: { type: 'fixed', qty: 1 } }))).toBe('INVALID')
    const m = (await pull('manager')).records.find((r) => r.kind === 'move' && r.data.item === s.recs.discs.id)
    expect([m.data.before.qty, m.data.after.qty, m.data.opening, m.created_by]).toEqual([0, 40, true, U.manager.id])
  })
  test('כמות משתנה רק בתנועה, עם ערך קודם וחדש', async () => {
    const d = s.recs.discs
    expect(await code(save('manager', d.id, 1, { data: { qty: 99 } }))).toBe('INVALID')
    const m = (await move('manager', d, { type: 'out', qty: 10 })).record
    expect([m.status, m.data.before.qty, m.data.after.qty]).toEqual(['applied', 40, 30])
    expect((await item(d.id)).data.qty).toBe(30)
    expect(await code(move('manager', d, { type: 'out', qty: 31 }))).toBe('INVALID')
    expect(await code(move('manager', d, { type: 'out', qty: -3 }))).toBe('INVALID')
    expect(await code(move('manager', d, { type: 'out', qty: 1 }, ' '))).toBe('INVALID')
    expect(await code(save('manager', m.id, 1, { status: 'rejected' }))).toBe('DENIED')
    expect((await audit('manager', { p_q: 'דיסק' })).some((a) => a.old?.['data.qty'] === 40 && a.new['data.qty'] === 30 && a.actor_id === U.manager.id)).toBe(true)
  })
  test('שליחה חוזרת של אותה תנועה לא נספרת פעמיים', async () => {
    const id = randomUUID(), op = randomUUID(), p = { kind: 'move', body: 'קנייה', on_date: s.today, data: { item: s.recs.discs.id, type: 'in', qty: 5 } }
    await save('manager', id, 0, p, op); await save('manager', id, 0, p, op); await save('manager', id, 0, p, randomUUID(), [op]).catch(() => {})
    expect((await item(s.recs.discs.id)).data.qty).toBe(35)
  })
  test('מי שלא מורשה רק מבקש, ומורשה מאשר', async () => {
    const d = s.recs.discs
    const m = (await move('soldier2', d, { type: 'out', qty: 25 })).record
    expect(m.status).toBe('requested')
    expect((await item(d.id)).data.qty).toBe(35)
    expect(await code(save('soldier2', m.id, 1, { status: 'applied' }))).toBe('DENIED')
    expect(await code(save('soldier2', d.id, (await item(d.id)).version, { status: 'worn' }))).toBe('DENIED')
    expect(await code(move('soldier', d, { type: 'out', qty: 1 }))).toBe('GONE')
    expect((await save('manager', m.id, 1, { status: 'applied' })).record.approved_by).toBe(U.manager.id)
    expect((await item(d.id)).data.qty).toBe(10)
    const { rows } = await db.query(`select profile_id p from app.notices where url = $1 and title like 'חוסר%'`, ['r/' + d.id])
    expect(rows.map((r) => r.p).sort()).toEqual([U.manager.id, U.soldier2.id].sort())
  })
  test('ציוד קבוע: מי מחזיק, תיקון, בדיקה וגריעה', async () => {
    const x = s.recs.machine
    expect(await code(move('lead', x, { type: 'out' }))).toBe('INVALID')
    await move('lead', x, { type: 'out', holder: U.soldier.id })
    expect((await rpc(db, U.soldier.claims, 'fetch_records', { p_ids: [x.id] }))[0].data.holder).toBe(U.soldier.id)
    await move('lead', x, { type: 'back' })
    expect(await rpc(db, U.soldier.claims, 'fetch_records', { p_ids: [x.id] })).toEqual([])
    await move('lead', x, { type: 'repair_out', qty: 1 })
    expect((await item(x.id)).status).toBe('repair')
    await move('lead', x, { type: 'repair_in', qty: 1 })
    await move('lead', x, { type: 'service', next_check: '2030-01-01' })
    expect([(await item(x.id)).status, (await item(x.id)).data.last_check, (await item(x.id)).data.next_check]).toEqual(['ok', s.today, '2030-01-01'])
    await move('lead', x, { type: 'scrap', qty: 1 })
    expect((await item(x.id)).status).toBe('retired')
    expect(await code(move('lead', x, { type: 'in', qty: 1 }))).toBe('INVALID')
  })
  test('פריט עם תנועות לא נמחק, שינוי מצב נרשם כתנועה', async () => {
    expect(await code(save('manager', s.recs.discs.id, (await item(s.recs.discs.id)).version, { deleted: true }))).toBe('INVALID')
    const v = (await save('manager', s.recs.pail.id, 1, { status: 'worn' })).record.version
    const m = (await pull('manager')).records.find((r) => r.kind === 'move' && r.data.type === 'state')
    expect([m.data.before.status, m.data.after.status]).toEqual(['ok', 'worn'])
    expect(await code(save('manager', s.recs.pail.id, v, { deleted: true }))).toBe('INVALID')
    expect(await code(save('manager', s.recs.thread.id, 1, { deleted: true }))).toBe('OK')
    await rpc(db, U.manager.claims, 'restore_record', { p_id: s.recs.thread.id })
    expect((await pull('manager')).records.filter((r) => r.data.item === s.recs.thread.id).length).toBe(1)
  })
  test('שינוי צפייה בפריט חל גם על התנועות', async () => {
    const t = await item(s.recs.thread.id)
    await save('manager', t.id, t.version, { shared_with: [U.soldier2.id] })
    expect((await pull('soldier2')).records.some((r) => r.kind === 'move' && r.data.item === t.id)).toBe(true)
  })
})

describe('דוחות וסיכום שבועי', () => {
  const setting = (key, value) => db.query(`update app.settings set value = value || $2::jsonb where key = $1`, [key, JSON.stringify(value)])
  const at = async (t) => { await db.query(`select app.tick($1::timestamp)`, [t]); return (await db.query(`select key, profile_id p from app.notices where key ~ '^(daily|week)' order by id`)).rows }
  const thu = '2031-01-09', out = []
  const env = { rpc: (f, a) => rpc(db, {}, f, a, 'service_role'), photo: async () => readFileSync(new URL('../dev/sample.jpg', import.meta.url)), mail: async (m) => { out.push(m) }, push: async () => true, newKeys: () => ({ publicKey: 'a', privateKey: 'b' }), Pptx: pptx }
  test('אין יותר תזכורת יומית וסיכום אוטומטי, גם אם נשאר אחראי בהגדרות', async () => {
    await setting('alerts', { daily_report_people: [U.soldier.id, U.lead.id] })
    for (const t of ['12:30', '15:05', '16:31', '19:05']) expect(await at(thu + ' ' + t)).toEqual([])
    expect((await db.query(`select count(*)::int n from app.records where data->'dept' = 'true'`)).rows[0].n).toBe(0)
  })
  test('ארבעת הדוחות: כל חייל מגיש, מנהל מאשר, וסוג לא מוכר נדחה', async () => {
    const counts = [{ name: 'משקפת', want: 10, have: 8 }]
    for (const t of ['infra', 'tzelem', 'stock', 'security']) {
      const r = await create('soldier', { kind: 'report', title: t, on_date: s.today, data: { report_type: t, counts } })
      expect([r.status, r.data.report_type, r.data.counts]).toEqual(['submitted', t, counts])
      expect((await pull('soldier2')).records.some((x) => x.id === r.id)).toBe(false)
      await save('manager', r.id, r.version, { status: 'approved' }); expect((await pull('soldier')).records.find((x) => x.id === r.id).status).toBe('approved')
      expect((await pull('soldier')).meta.settings['report_' + t].value).toBeInstanceOf(Array)
    }
    expect(await code(create('soldier', { kind: 'report', title: 'x', on_date: s.today, data: { report_type: 'other' } }))).not.toBe('OK')
  })
  test('כל פעולה בדוח מגיעה למנהל המחלקה עם שם, תאריך ושעה', async () => {
    const got = async () => (await db.query(`select profile_id p, title, body, url from app.notices where key like 'report:%' order by id desc limit 1`)).rows[0], n = async () => (await db.query(`select count(*)::int n from app.notices where key like 'report:%'`)).rows[0].n
    const ver = async (id) => (await db.query('select version v from app.records where id = $1', [id])).rows[0].v
    const r = await create('soldier', { kind: 'report', title: 'דוח בדיקה', on_date: s.today, data: { report_type: 'infra' } })
    const name = (await db.query('select full_name f from app.profiles where id = $1', [U.soldier.id])).rows[0].f, stamp = (await db.query(`select to_char(now() at time zone 'Asia/Jerusalem','DD.MM.YYYY') d`)).rows[0].d
    let x = await got(); expect(x).toMatchObject({ p: U.manager.id, title: 'דוח הוגש: דוח בדיקה', url: 'r/' + r.id }); expect(x.body.startsWith(`${name}, ${stamp} בשעה `)).toBe(true); expect(x.body).toMatch(/\d\d:\d\d/)
    await save('soldier', r.id, await ver(r.id), { data: { sections: { א: 'ב' } } }); expect((await got()).title).toBe('דוח נערך: דוח בדיקה')
    await save('deputy', r.id, await ver(r.id), { status: 'returned', data: { review_note: 'חסר' } }); expect((await got()).title).toBe('דוח הוחזר לתיקון: דוח בדיקה')
    await save('soldier', r.id, await ver(r.id), { status: 'submitted' }); expect((await got()).title).toBe('דוח הוגש שוב: דוח בדיקה')
    await save('deputy', r.id, await ver(r.id), { status: 'approved' }); expect((await got()).title).toBe('דוח אושר: דוח בדיקה')
    const c = await n(); await save('manager', r.id, await ver(r.id), { deleted: true }); expect(await n()).toBe(c) // על פעולה של עצמו אין התראה
    const log = await rpc(db, U.manager.claims, 'search_audit', { p_q: null, p_actor: null, p_entity: 'report', p_action: null, p_from: null, p_to: null, p_before: null }); expect(log[0]).toMatchObject({ action: 'delete', entity_id: r.id })
    await create('soldier', { kind: 'doc', title: 'לא דוח', on_date: s.today }); expect(await n()).toBe(c)
  })
  test('המייל כולל מדדים, קישורים ומצגת, בלי תוכן רגיש', async () => {
    out.length = 0
    await setting('weekly', { site: 'https://app.example/' })
    const t = await create('manager', { kind: 'task', title: 'סוד <b>כמוס</b>', sensitive: true, due_date: s.today })
    await create('manager', { kind: 'task', title: 'גלוי <script>', due_date: s.today })
    const id = await rpc(db, U.manager.claims, 'open_week', { p_day: s.today })
    expect(await rpc(db, U.manager.claims, 'open_week', { p_day: s.today })).toBe(id)
    await sendWeek(env, id, U.manager.id)
    const m = out[0]
    expect(m.html).toContain(`https://app.example/#/r/${s.recs.daily.id}`)
    expect(m.html).toContain('גלוי &lt;script&gt;')
    expect(m.html).not.toContain('כמוס'); expect(m.html).not.toContain(t.id)
    expect(Buffer.from(m.attachment.base64, 'base64').subarray(0, 2).toString()).toBe('PK')
    const snap = (await rpc(db, U.manager.claims, 'fetch_records', { p_ids: [id] }))[0].data.snapshot
    const v = Object.fromEntries(snap.metrics.map((x) => [x.key, x.value]))
    expect([v.made, v.fixed]).toEqual([24, 7])
    expect(v.moves).toBe((await pull('manager')).records.filter((r) => r.kind === 'move' && r.status === 'applied' && !r.data.opening).length)
    expect(snap.shortages.some((x) => x.id === s.recs.discs.id)).toBe(true)
  })
  test('כישלון שליחה נרשם והמנהל מקבל הודעה', async () => {
    const id = await rpc(db, U.manager.claims, 'open_week', { p_day: s.day(-7) })
    await expect(sendWeek({ ...env, mail: async () => { throw new Error('נפל') } }, id, null)).rejects.toThrow('נפל')
    expect((await db.query(`select 1 from app.notices where key like 'weekfail:%'`)).rows.length).toBe(1)
    expect((await rpc(db, U.manager.claims, 'fetch_records', { p_ids: [id] }))[0].data.sent_at).toBeUndefined()
  })
  test('הסיכום המחלקתי סגור למי שלא מורשה, ואי אפשר לזייף שליחה', async () => {
    for (const u of ['deputy', 'lead', 'soldier']) expect(await code(rpc(db, U[u].claims, 'open_week', { p_day: s.today }))).toBe('DENIED')
    const id = await rpc(db, U.manager.claims, 'open_week', { p_day: s.today })
    expect(await code(rpc(db, U.deputy.claims, 'can_send_week', { p_id: id }))).toBe('DENIED')
    const r = await create('lead', { kind: 'report', title: 'x', on_date: s.today, data: { report_type: 'weekly', dept: true, sent_at: 'x', snapshot: {} } })
    expect([r.data.dept, r.data.sent_at, r.data.snapshot]).toEqual([undefined, undefined, undefined])
    for (const f of ['claim_jobs', 'week_data', 'set_vapid']) await expect(rpc(db, U.manager.claims, f, {})).rejects.toThrow()
    expect(await code(rpc(db, {}, 'claim_jobs', { p_key: 'x' }, 'service_role'))).toBe('DENIED')
  })
  test('התראות נשלחות רק למכשירים מחוברים של משתמש פעיל, ולכתובות מוכרות בלבד', async () => {
    const sub = (e) => ({ p_sub: { endpoint: e, keys: { p256dh: 'a', auth: 'b' } } })
    expect(await code(rpc(db, U.lead.claims, 'save_push', sub('https://evil.example/x')))).toBe('INVALID')
    expect(await code(rpc(db, U.lead.claims, 'save_push', sub('https://evil.example/googleapis.com/')))).toBe('INVALID')
    await rpc(db, U.lead.claims, 'save_push', sub('https://fcm.googleapis.com/fcm/send/1'))
    await rpc(db, U.soldier.claims, 'save_push', sub('https://web.push.apple.com/2'))
    await db.query(`update app.sessions set revoked_at = now() where profile_id = $1`, [U.soldier.id])
    await db.query(`insert into app.notices (key, profile_id, title) values ('t1', $1, 'למפקד'), ('t2', $2, 'לחייל')`, [U.lead.id, U.soldier.id])
    const key = (await db.query(`select value v from app.private where key = 'cron_key'`)).rows[0].v
    const j = await rpc(db, {}, 'claim_jobs', { p_key: key }, 'service_role')
    expect(j.push.filter((x) => ['למפקד', 'לחייל'].includes(x.title)).map((x) => x.title)).toEqual(['למפקד'])
    expect((await rpc(db, {}, 'claim_jobs', { p_key: key }, 'service_role')).push).toEqual([])
    await db.query(`update app.sessions set revoked_at = null where profile_id = $1`, [U.soldier.id])
  })
})

describe('משימות', () => {
  let T
  const by = (id) => rpc(db, U.manager.claims, 'fetch_records', { p_ids: [id] }).then((r) => r[0])
  const notes = async (re) => (await db.query(`select key, profile_id p, title, body, ack from app.notices where key ~ $1 order by id`, [re])).rows
  const tick = (t) => db.query(`select app.tick($1::timestamp)`, [t])
  const photo = async (u, rec) => { const id = randomUUID(); await addPhoto(db, U[u].claims, `${rec}/${id}.jpg`); return { id, type: 'product' } }
  beforeAll(async () => {
    T = randomUUID()
    await rpc(db, U.manager.claims, 'save_team', { p_id: T, p_base: 0, p_name: 'צוות בינוי', p_active: true })
    for (const [i, k] of ['b1', 'b2'].entries()) {
      const id = randomUUID(), auth = randomUUID()
      await saveUser('manager', id, 0, { full_name: 'בנאי ' + (i + 1), role: 'soldier', team_id: T, phone: '053000000' + i, job: 'בינוי' })
      await db.query('update app.profiles set auth_user_id = $2 where id = $1', [id, auth])
      U[k] = { id, auth, claims: claimsFor(auth) }
      await rpc(db, U[k].claims, 'start_session', { p_device: 'x' })
    }
  })
  test('חובה תיאור ומבצע', async () => {
    expect(await code(save('manager', randomUUID(), 0, { kind: 'task', title: 'x', assignees: [U.b1.id] }))).toBe('INVALID')
    expect(await code(save('manager', randomUUID(), 0, { kind: 'task', title: 'x', body: 'y' }))).toBe('INVALID')
    expect(await code(save('manager', randomUUID(), 0, { kind: 'task', title: 'x', body: 'y', data: { whole_team: true } }))).toBe('INVALID')
  })
  let t
  test('משימה לצוות מגיעה רק לאנשי הצוות, עם התראה לאישור', async () => {
    t = await create('manager', { kind: 'task', title: 'לצבוע גשר', team_id: T, assignees: [U.soldier.id], due_date: s.today, data: { whole_team: true, need_photo: true, due_time: '23:58', priority: 'urgent', log: [{ x: 1 }], acks: { a: 1 }, checklist: [{ id: 'c1', text: 'לנקות', done: true }, { id: 'c2', text: 'לצבוע' }] } })
    expect(t.assignees.sort()).toEqual([U.b1.id, U.b2.id].sort())
    expect([t.data.acks, t.data.log.length, t.data.log[0].status, t.data.checklist[0].done]).toEqual([{}, 1, 'open', undefined])
    const n = await notes('^tasknew:' + t.id)
    expect(n.map((x) => x.p).sort()).toEqual([U.b1.id, U.b2.id].sort())
    expect(n[0]).toMatchObject({ ack: true, title: 'משימה דחופה: לצבוע גשר' })
    expect(await titles('b1')).toContain('לצבוע גשר')
    for (const u of ['soldier', 'soldier2', 'lead', 'reservist']) expect(await titles(u)).not.toContain('לצבוע גשר')
  })
  test('שניים מאשרים קבלה ומסמנים במקביל בלי התנגשות', async () => {
    await save('b1', t.id, 1, { ack: true })
    await save('b2', t.id, 1, { ack: true })
    await save('b1', t.id, 1, { checks: { c1: true } })
    const n = { id: randomUUID(), text: 'התחלנו מהצד הצפוני' }
    await save('b2', t.id, 1, { log_add: [n] }); await save('b2', t.id, 1, { log_add: [n] })
    t = await by(t.id)
    expect(Object.keys(t.data.acks).sort()).toEqual([U.b1.id, U.b2.id].sort())
    expect(t.status).toBe('received')
    expect(t.data.checklist[0]).toMatchObject({ done: true, by: U.b1.id })
    expect(t.data.log.filter((x) => x.text).map((x) => [x.name, x.text])).toEqual([['בנאי 2', n.text]])
    expect(await code(save('soldier', t.id, t.version, { ack: true }))).toBe('GONE')
  })
  test('מבצע לא יכול לשנות מועד, לזייף יומן או לאשר לעצמו', async () => {
    for (const p of [{ due_date: s.day(5) }, { data: { need_photo: false } }, { status: 'cancelled' }, { status: 'open' }, { data: { checklist: [] } }, { data: { whole_team: false } }]) expect(await code(save('b1', t.id, t.version, p))).toBe('DENIED')
    const r = (await save('b1', t.id, t.version, { data: { log: [], acks: {} } })).record
    expect(r.data.log.length).toBe(t.data.log.length); t = r
  })
  test('סגירה דורשת תמונה, המנהל מחזיר ואז מאשר, והכול ביומן', async () => {
    expect(await code(save('b1', t.id, t.version, { status: 'done', log_add: [{ id: randomUUID(), text: 'גמרנו', photos: [{ id: randomUUID() }] }] }))).toBe('INVALID')
    const ph = await photo('b1', t.id)
    t = (await save('b1', t.id, t.version, { status: 'done', done_date: s.day(-9), data: { result: 'גמרנו' }, log_add: [{ id: randomUUID(), text: 'גמרנו', photos: [ph] }] })).record
    expect([t.done_date, t.approved_by, t.data.log.at(-1).photos]).toEqual([s.today, null, [ph]])
    expect((await notes('^taskdone:' + t.id)).map((x) => [x.p, x.title])).toEqual([[U.manager.id, 'הושלמה: לצבוע גשר']])
    expect(await code(save('b1', t.id, t.version, { approve: true }))).toBe('DENIED')
    t = (await save('manager', t.id, t.version, { status: 'in_progress', data: { review_note: 'חסרה שכבה שנייה' } })).record
    expect(t.data.log.at(-1)).toMatchObject({ returned: true, text: 'חסרה שכבה שנייה', name: 'מנהל לדוגמה' })
    expect((await notes('^taskback:' + t.id)).length).toBe(2)
    expect(await code(save('b1', t.id, t.version, { data: { review_note: null } }))).toBe('DENIED')
    t = (await save('b1', t.id, t.version, { status: 'done' })).record
    expect(t.data.review_note).toBeUndefined()
    t = (await save('manager', t.id, t.version, { approve: true })).record
    expect([t.approved_by, t.data.log.at(-1).approved]).toEqual([U.manager.id, true])
    expect(await code(save('b1', t.id, t.version, { status: 'in_progress' }))).toBe('DENIED')
    const h = await rpc(db, U.manager.claims, 'record_history', { p_id: t.id })
    expect(h.find((x) => x.new['data.log']?.[0]?.text === 'גמרנו').new['data.log'].length).toBe(1)
  })
  test('מי שמצטרף לצוות מקבל את המשימה הפתוחה, ומי שעוזב יורד ממנה', async () => {
    const x = await create('manager', { kind: 'task', title: 'לבנות מדרגות', team_id: T, data: { whole_team: true } })
    await saveUser('manager', U.b2.id, 1, { team_id: s.teams.workshop })
    await tick(s.today + ' 06:00')
    expect((await by(x.id)).assignees).toEqual([U.b1.id])
    expect(await titles('b2')).not.toContain('לבנות מדרגות')
    await saveUser('manager', U.b2.id, 2, { team_id: T })
    await tick(s.today + ' 06:00')
    expect((await notes('^tasknew:' + x.id)).filter((n) => n.p === U.b2.id).length).toBe(2)
  })
  test('שינוי מועד מגיע למבצעים, ולא למי ששינה', async () => {
    const x = await create('manager', { kind: 'task', title: 'מועד', assignees: [U.b1.id, U.manager.id], due_date: '2032-05-10' })
    await save('manager', x.id, 1, { due_date: '2032-05-12' })
    expect(await notes('^taskdue:' + x.id)).toMatchObject([{ p: U.b1.id, body: 'עד 12.5' }])
    expect((await by(x.id)).data.log.at(-1).due).toBe('2032-05-12')
  })
  test('תזכורות: לפני, ביום, מתקרב איחור ובאיחור, כל אחת פעם אחת', async () => {
    const x = await create('lead', { kind: 'task', title: 'תזכורות', assignees: [U.soldier.id], due_date: '2032-06-10', data: { due_time: '16:00' } })
    const seen = async (at) => { await tick(at); await tick(at); return (await notes('^task(pre|day|near|late|lateb):' + x.id)).map((n) => n.key.split(':')[0]) }
    expect(await seen('2032-06-08 10:00')).toEqual([])
    expect(await seen('2032-06-09 07:00')).toEqual([])
    expect(await seen('2032-06-09 08:00')).toEqual(['taskpre'])
    expect(await seen('2032-06-10 08:00')).toEqual(['taskpre'])
    expect(await seen('2032-06-10 12:05')).toEqual(['taskpre', 'taskday'])
    expect(await seen('2032-06-10 14:05')).toEqual(['taskpre', 'taskday', 'tasknear'])
    expect((await seen('2032-06-10 16:01')).slice(3)).toEqual(['tasklate', 'tasklateb', 'tasklateb'])
    expect((await notes('^tasklateb:' + x.id)).map((n) => n.p).sort()).toEqual([U.lead.id, U.manager.id].sort())
    const am = (await notes('^morning:2032-06-10:' + U.soldier.id)); expect(am.length).toBe(1); expect(am[0].body).toContain('תזכורות')
    expect((await notes('^morning:2032-06-10:' + U.manager.id))[0].body).toContain('בכל המחלקה')
  })
  test('קבלה שלא אושרה: תזכורת למבצע והתראה למנהל', async () => {
    const x = await create('manager', { kind: 'task', title: 'בלי אישור', assignees: [U.b1.id, U.b2.id] })
    await save('b2', x.id, 1, { ack: true })
    await tick(s.day(1) + ' 08:00'); expect(await notes('^taskackb?:' + x.id)).toEqual([])
    await tick(s.day(1) + ' 12:00')
    expect(await notes('^taskack:' + x.id)).toMatchObject([{ p: U.b1.id, ack: true }])
    expect(await notes('^taskackb:' + x.id)).toMatchObject([{ p: U.manager.id, body: 'בנאי 1' }])
  })
  test('משימה חוזרת נפתחת לבד, נקייה, פעם אחת, וממשיכה', async () => {
    const id = randomUUID(), ph = await photo('manager', id)
    await save('manager', id, 0, { kind: 'task', title: 'ניקוי חודשי', body: 'x', assignees: [U.b1.id], due_date: '2033-01-31', data: { repeat: 'monthly', photos: [ph], checklist: [{ id: 'a', text: 'רצפה' }] } })
    await save('b1', id, 1, { checks: { a: true } }); await save('b1', id, 2, { status: 'done', data: { result: 'ok' } })
    const all = async () => (await db.query(`select id, due_date::text due, status, data from app.records where title = 'ניקוי חודשי' order by due_date`)).rows
    await tick('2033-02-27 09:00'); expect((await all()).length).toBe(1)
    await tick('2033-02-28 07:00'); expect((await all()).length).toBe(1)
    await tick('2033-02-28 08:00'); await tick('2033-02-28 08:05')
    let r = await all(); expect(r.map((x) => x.due)).toEqual(['2033-01-31', '2033-02-28'])
    expect(r[1]).toMatchObject({ status: 'open', data: { series: id, acks: {}, checklist: [{ id: 'a', text: 'רצפה' }], photos: [{ id: ph.id, rec: id }] } })
    expect([r[1].data.result, r[1].data.checklist[0].done]).toEqual([undefined, undefined])
    expect((await notes('^tasknew:' + r[1].id)).length).toBe(1)
    await tick('2033-05-01 08:00'); expect((await all()).map((x) => x.due).slice(2)).toEqual(['2033-04-30'])
    // מי שקיבל רק מופע מאוחר רואה את התמונה שצורפה למקור
    const last = (await all()).at(-1)
    await save('manager', last.id, 1, { assignees: [U.b2.id], data: { repeat: null } })
    expect((await seePhoto(db, U.b2.claims, `${id}/${ph.id}.jpg`)).length).toBe(1)
    expect((await seePhoto(db, U.soldier2.claims, `${id}/${ph.id}.jpg`)).length).toBe(0)
    await tick('2033-07-01 08:00'); expect((await all()).length).toBe(3)
  })
  test('מילואימניק לא מקבל התראה עד שמנהל מאשר', async () => {
    const x = await create('lead', { kind: 'task', title: 'למילואימניק', assignees: [U.reservist.id] })
    expect(await notes('^tasknew:' + x.id)).toEqual([])
    await save('manager', x.id, 1, { shared_with: [U.reservist.id] })
    expect((await notes('^tasknew:' + x.id)).map((n) => n.p)).toEqual([U.reservist.id])
  })
  test('משימה רגישה לא חושפת תוכן בהתראה', async () => {
    const x = await create('manager', { kind: 'task', title: 'סודי מאוד', body: 'פרטים', assignees: [U.b1.id], sensitive: true })
    expect((await notes('^tasknew:' + x.id))[0]).toMatchObject({ title: 'משימה חדשה: משימה רגישה', body: '' })
  })
  test('מפקד מאשר רק את מה שהוא פתח', async () => {
    const a = await create('lead', { kind: 'task', title: 'של המפקד', assignees: [U.soldier.id] }), b = await create('manager', { kind: 'task', title: 'של המנהל', assignees: [U.soldier.id], team_id: s.teams.textile })
    for (const x of [a, b]) await save('soldier', x.id, 1, { status: 'done' })
    expect(await code(save('lead', a.id, 2, { approve: true }))).toBe('OK')
    expect(await code(save('lead', b.id, 2, { approve: true }))).toBe('DENIED')
  })
  test('זמינות: עצמי, מפקד לצוות שלו ומנהל', async () => {
    const set = (u, id, st = 'away') => code(rpc(db, U[u].claims, 'set_availability', { p_id: id, p_state: st, p_until: s.day(3), p_note: 'חופשה' }))
    expect(await set('b1', U.b1.id)).toBe('OK'); expect(await set('b1', U.b2.id)).toBe('DENIED')
    expect(await set('lead', U.soldier.id)).toBe('OK'); expect(await set('lead', U.b1.id)).toBe('DENIED')
    const b1 = (u) => pull(u).then((x) => x.meta.people.find((p) => p.id === U.b1.id))
    expect(await b1('manager')).toMatchObject({ avail: 'away', avail_note: 'חופשה', job: 'בינוי' })
    expect((await b1('b2')).avail_note).toBeUndefined()
    await set('manager', U.b1.id, 'available'); expect((await b1('manager')).avail_until).toBe(null)
  })
})

describe('מדדים', () => {
  const T = '2031-03-12', now = { from: '2031-03-09', to: '2031-03-15' }, before = { from: '2031-03-02', to: '2031-03-08' }
  const task = (x) => ({ kind: 'task', status: 'open', data: {}, created_at: '2031-02-01T10:00:00Z', due_date: null, done_date: null, ...x })
  const get = (all) => Object.fromEntries(metrics(all, now, before, T).map((m) => [m.key, [m.value, m.prev]]))
  test('איחור ועמידה בזמנים מול השבוע הקודם', () => {
    const m = get([task({ due_date: '2031-03-10', status: 'done', done_date: '2031-03-10' }), task({ due_date: '2031-03-10', status: 'done', done_date: '2031-03-11' }), task({ due_date: '2031-03-05' }), task({ due_date: '2031-03-14' }), task({ due_date: '2031-03-01', status: 'cancelled' })])
    expect(m.ontime).toEqual([50, 0]); expect(m.late).toEqual([1, 1]); expect(m.closed).toEqual([2, 0])
  })
  test('חוסרים בתקופה קודמת משוחזרים מהתנועות', () => {
    const item = { id: 'i', kind: 'inventory', status: 'ok', created_at: '2031-01-01T00:00:00Z', data: { type: 'consumable', qty: 2, min_qty: 5 } }
    const mv = { kind: 'move', status: 'applied', on_date: '2031-03-10', created_at: '2031-03-10T09:00:00Z', data: { item: 'i', type: 'out', before: { qty: 9, repair: 0, status: 'ok', min_qty: 5 } } }
    expect(get([item, mv]).short).toEqual([1, 0])
  })
  test('שעות הלילה נספרות לפי שעון ישראל', () => expect(get([task({ created_at: '2031-03-08T22:30:00Z' })]).opened).toEqual([1, 0]))
})

describe('משתמשים', () => {
  test('השבתה מנתקת מיד, והתיעודים נשמרים עם השם', async () => {
    const id = randomUUID(), auth = randomUUID()
    await saveUser('manager', id, 0, { full_name: 'זמני', role: 'soldier', team_id: s.teams.textile, phone: '052-7654321' })
    await rpc(db, {}, 'link_auth_user', { p_id: id, p_auth: auth }, 'service_role')
    U.temp = { id, claims: claimsFor(auth) }
    await rpc(db, U.temp.claims, 'start_session', { p_device: 'x' })
    await create('temp', { kind: 'doc', title: 'תיעוד של זמני', on_date: s.today })
    await saveUser('manager', id, 1, { active: false })
    expect(await code(pull('temp'))).toBe('DISABLED')
    const m = await pull('manager')
    expect(m.records.find((r) => r.title === 'תיעוד של זמני').created_by).toBe(id)
    expect(m.meta.people.find((p) => p.id === id).full_name).toBe('זמני')
    await saveUser('manager', id, 2, { active: true })
    expect(await code(pull('temp'))).toBe('REVOKED')
  })
  test('ניתוק מכשיר, כולל מכשיר שלא נרשם', async () => {
    const old = claimsFor(U.soldier2.auth, { amr: [{ method: 'otp', timestamp: 1000 }] })
    await rpc(db, U.manager.claims, 'disconnect_user', { p_id: U.soldier2.id })
    expect(await code(pull('soldier2'))).toBe('REVOKED')
    expect(await code(rpc(db, old, 'start_session', { p_device: 'x' }))).toBe('REVOKED')
    U.soldier2.claims = claimsFor(U.soldier2.auth)
    await rpc(db, U.soldier2.claims, 'start_session', { p_device: 'x' })
    expect(await code(pull('soldier2'))).toBe('OK')
  })
  test('גישת מילואימניק פגה אוטומטית', async () => {
    const v = (await db.query('select version v from app.profiles where id=$1', [U.reservist.id])).rows[0].v
    await saveUser('manager', U.reservist.id, v, { access_until: s.day(-1) })
    expect(await code(pull('reservist'))).toBe('EXPIRED')
    expect(await code(saveUser('manager', randomUUID(), 0, { full_name: 'ללא סיום', role: 'reservist', phone: '0531112222' }))).toBe('INVALID')
  })
  test('אין הרחבת הרשאות ואין השבתה של המנהל האחרון', async () => {
    expect(await code(saveUser('soldier', U.soldier.id, 1, { role: 'manager' }))).toBe('DENIED')
    expect(await code(saveUser('deputy', U.soldier.id, 1, { full_name: 'אחר' }))).toBe('DENIED')
    await saveUser('manager', U.deputy.id, 1, { perms: ['task', 'users'] })
    expect(await code(saveUser('deputy', U.deputy.id, 2, { perms: ['settings'] }))).toBe('DENIED')
    expect(await code(rpc(db, U.deputy.claims, 'access_target', { p_id: U.manager.id }))).toBe('DENIED')
    expect(await code(saveUser('manager', U.manager.id, 1, { active: false }))).toBe('INVALID')
  })
})

describe('כניסה עם שם פרטי', () => {
  const target = (n, c = null, d = null, ip = null) => rpc(db, {}, 'name_target', { p_name: n, p_code: c, p_device: d, p_ip: ip }, 'service_role'), byLink = (i, d = null) => rpc(db, {}, 'name_target', { p_name: '', p_invite: i, p_device: d }, 'service_role'), invite = (u, id) => rpc(db, U[u].claims, 'make_invite', { p_id: id })
  test('רק מי שסומן, ורק בשם הפרטי', async () => {
    const id = randomUUID()
    await saveUser('manager', id, 0, { full_name: 'בדיקה כהן', role: 'soldier', name_login: true })
    expect((await target(' בדיקה ')).id).toBe(id); expect((await byLink(await invite('manager', id))).id).toBe(id)
    for (const n of ['כהן', 'בדיקה כהן', '', '%', 'מנהל', 'חייל']) expect((await target(n)).error).toMatch('לא מוכר')
    expect(await code(saveUser('manager', randomUUID(), 0, { full_name: 'בדיקה לוי', role: 'soldier', name_login: true }))).toBe('INVALID')
    expect(await code(saveUser('manager', randomUUID(), 0, { full_name: 'בלי טלפון', role: 'soldier' }))).toBe('INVALID')
    await saveUser('manager', id, 1, { active: false })
    expect((await target('בדיקה')).id).toBeUndefined()
  })
  test('בכניסה הראשונה בוחרים קוד, ומאז השם לבדו לא מספיק', async () => {
    const id = randomUUID(), auth = randomUUID(), a = claimsFor(auth), b = claimsFor(auth), set = (c, x) => rpc(db, c, 'set_login_code', { p_code: x }), me = async (c) => (await rpc(db, c, 'sync_pull', { p_cursor: 0, p_meta: '' })).meta.me
    await saveUser('manager', id, 0, { full_name: 'קודן', role: 'soldier', name_login: true }); await rpc(db, {}, 'link_auth_user', { p_id: id, p_auth: auth }, 'service_role')
    for (const c of [a, b]) await rpc(db, c, 'start_session', { p_device: 'x' })
    // בלי קוד השרת לא מוסר ולא מקבל כלום
    for (const [f, x] of [['sync_pull', { p_cursor: 0, p_meta: '' }], ['visible_index', {}], ['list_messages', { p_before: null }], ['list_signouts', {}], ['save_record', { p_id: randomUUID(), p_base: 0, p_patch: { kind: 'doc', title: 'x' }, p_op: randomUUID(), p_ops: [], p_client_at: null }]]) expect(await code(rpc(db, a, f, x))).toBe('NO_CODE')
    expect((await pull('soldier')).meta.me.needs_code).toBe(false)
    for (const x of ['12345', 'abcdef', '111111', '123456', null]) expect(await code(set(a, x))).toBe('INVALID')
    await set(a, '482913'); expect((await me(a)).needs_code).toBe(false); expect(await code(me(b))).toBe('REVOKED'); expect(await code(set(a, '777123'))).toBe('INVALID')
    expect(await target('קודן')).toEqual({ need_code: true }); expect((await target('קודן', '000001')).error).toMatch('שגוי'); expect((await target('קודן', '482913')).id).toBe(id)
    const mine = 'המכשיר שלי ' + randomUUID(); expect((await target('קודן', '482913', mine)).id).toBe(id)
    for (let i = 0; i < 5; i++) await target('קודן', '000001')
    expect((await target('קודן', '482913')).error).toMatch('יותר מדי'); expect((await target('קודן', '482913', randomUUID())).error).toMatch('יותר מדי')
    expect((await target('קודן', '482913', mine)).id).toBe(id) // המכשיר המוכר לא ננעל בגלל אחרים
    for (let i = 0; i < 5; i++) await target('קודן', '000001', mine)
    expect((await target('קודן', '482913', mine)).error).toMatch('יותר מדי')
    for (const u of ['soldier', 'lead']) expect(await code(rpc(db, U[u].claims, 'reset_login_code', { p_id: id }))).toBe('DENIED')
    expect(JSON.stringify((await audit('manager', { p_q: 'קודן' })))).not.toContain('$2')
    await rpc(db, U.manager.claims, 'reset_login_code', { p_id: id }); expect(await code(me(a))).toBe('REVOKED'); expect((await target('קודן')).id).toBe(id)
    expect((await db.query(`select profile_id p, title from app.notices where key like $1`, ['first:' + id + '%'])).rows).toEqual([{ p: (await db.query('select app.manager() m')).rows[0].m, title: 'כניסה ראשונה: קודן' }])
  })
  test('קישור אישי: רק ממי שמותר לו, מוחלף, פג ונמחק אחרי בחירת קוד', async () => {
    const id = randomUUID(), auth = randomUUID(), a = claimsFor(auth)
    await saveUser('manager', id, 0, { full_name: 'קישורית', role: 'manager', name_login: true }); await rpc(db, {}, 'link_auth_user', { p_id: id, p_auth: auth }, 'service_role')
    for (const u of ['soldier', 'lead', 'deputy']) expect(await code(invite(u, id))).toBe('DENIED')
    expect(await code(invite('manager', U.soldier.id))).toBe('INVALID')
    expect((await target('קישורית')).id).toBe(id)
    const x = await invite('manager', id), y = await invite('manager', id)
    expect((await byLink(x)).error).toMatch('כבר נוצל'); expect((await byLink(y)).id).toBe(id); expect((await byLink('')).error).toMatch('כבר נוצל')
    expect(JSON.stringify((await db.query('select * from app.invites')).rows)).not.toContain(y)
    await db.query(`update app.invites set until = now() - interval '1 minute'`); expect((await byLink(y)).error).toMatch('פג')
    const z = (await db.query('select * from app.first_links()')).rows; expect(z.map((r) => r.name)).toEqual(['קישורית'])
    const tok = z[0].link.split('?i=')[1]; expect((await byLink(tok)).id).toBe(id)
    for (const c of [U.manager.claims, a]) expect(await code(rpc(db, c, 'name_target', { p_name: 'קישורית' }))).not.toBe('OK')
    await rpc(db, a, 'start_session', { p_device: 'x' }); await rpc(db, a, 'set_login_code', { p_code: '739104' })
    expect((await byLink(tok)).error).toMatch('כבר נוצל'); expect(await code(invite('manager', id))).toBe('INVALID')
    expect((await db.query('select * from app.first_links()')).rows).toEqual([])
  })
  test('ניסיונות מחיבור אחד לא נועלים את השאר', async () => {
    const id = randomUUID(), auth = randomUUID(), a = claimsFor(auth), dev = randomUUID()
    await saveUser('manager', id, 0, { full_name: 'נעולה', role: 'soldier', name_login: true }); await rpc(db, {}, 'link_auth_user', { p_id: id, p_auth: auth }, 'service_role')
    await byLink(await invite('manager', id), dev); await rpc(db, a, 'start_session', { p_device: 'x' }); await rpc(db, a, 'set_login_code', { p_code: '739104' })
    for (let i = 0; i < 25; i++) await target('זר' + i, null, null, '10.0.0.1')
    expect((await target('נעולה', '739104', null, '10.0.0.1')).error).toMatch('מהחיבור הזה')
    expect((await target('נעולה', '739104', dev, '10.0.0.1')).id).toBe(id); expect((await target('נעולה', '739104', null, '10.0.0.2')).id).toBe(id)
  })
  test('זיהוי פנים או אצבע: רק חתימה נכונה, חד-פעמית, של מכשיר רשום', async () => {
    const id = randomUUID(), auth = randomUUID(), a = claimsFor(auth), origin = 'https://x.example', env = { rpc: (f, x) => rpc(db, {}, f, x, 'service_role'), secret: 's', origin }, enc = new TextEncoder()
    await saveUser('manager', id, 0, { full_name: 'פנים', role: 'soldier', name_login: true }); await rpc(db, {}, 'link_auth_user', { p_id: id, p_auth: auth }, 'service_role'); await rpc(db, a, 'start_session', { p_device: 'x' })
    const add = (c, x) => rpc(db, c, 'passkey_add', { p_cred: 'cred-' + id, p_alg: -7, p_device: 'x', p_code: '739104', ...x })
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']), key = b64(new Uint8Array(await crypto.subtle.exportKey('spki', keys.publicKey)))
    expect(await code(add(a, { p_key: key }))).toBe('NO_CODE'); await rpc(db, a, 'set_login_code', { p_code: '739104' })
    expect((await add(a, { p_key: key, p_code: '000001' })).error).toMatch('שגוי'); expect(await add(a, { p_key: key })).toEqual({ ok: true }); expect(await code(add(U.soldier.claims, { p_key: key }))).toBe('INVALID')
    const sha = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-256', b)), der = (s) => { const n = (v) => { let x = [...v]; while (x.length > 1 && x[0] === 0) x.shift(); if (x[0] > 127) x = [0, ...x]; return [2, x.length, ...x] }, b = [...n(s.slice(0, 32)), ...n(s.slice(32))]; return new Uint8Array([48, b.length, ...b]) }
    const sign = async (x = {}) => {
      const ch = x.ch ?? (await challenge(env)).challenge, client = enc.encode(JSON.stringify({ type: 'webauthn.get', challenge: ch, origin: x.origin ?? origin })), au = new Uint8Array(37); au.set(await sha(enc.encode(x.host ?? 'x.example'))); au[32] = x.flags ?? 5
      const data = new Uint8Array(69); data.set(au); data.set(await sha(client), 37)
      return { challenge: ch, cred: x.cred ?? 'cred-' + id, client: b64(client), auth: b64(au), sig: b64(der(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, x.key ?? keys.privateKey, data)))) }
    }
    for (let i = 0; i < 12; i++) expect((await check(env, await sign())).id).toBe(id) // גם מספרים שמתחילים באפס
    const ok = await sign(); expect((await check(env, ok)).id).toBe(id); expect(await check(env, ok)).toBe(null)
    const other = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])).privateKey, fake = (await challenge({ ...env, secret: 'z' })).challenge
    for (const x of [{ origin: 'https://evil.example' }, { host: 'evil.example' }, { flags: 1 }, { key: other }, { cred: 'cred-no-such-device' }, { ch: fake }, { ch: '' }, { ch: 'AAAA' }]) expect(await check(env, await sign(x))).toBe(null)
    expect(await check(env, await sign(), Date.now() + 4 * 6e4)).toBe(null)
    for (const f of ['passkey_get', 'passkey_use']) expect(await code(rpc(db, a, f, { p_cred: 'cred-' + id, ...(f === 'passkey_use' && { p_challenge: 'x' }) }))).not.toBe('OK')
    await rpc(db, U.soldier.claims, 'passkey_remove', { p_cred: 'cred-' + id }); expect((await check(env, await sign())).id).toBe(id)
    await rpc(db, U.manager.claims, 'disconnect_user', { p_id: id }); expect(await check(env, await sign())).toBe(null)
  })
  test('שעון שהוזז בטלפון לא קובע מתי בוצעה משימה', async () => {
    const late = (u, r, patch, h) => rpc(db, U[u].claims, 'save_record', { p_id: r.id, p_base: r.version, p_patch: patch, p_op: randomUUID(), p_ops: [], p_client_at: new Date(Date.now() - h * 36e5).toISOString() }).then((x) => x.record)
    const make = async () => { const t = await create('manager', { kind: 'task', title: 'שעון', assignees: [U.soldier.id], due_date: s.day(-1) }); await db.query(`alter table app.records disable trigger user`); await db.query(`update app.records set created_at = now() - interval '3 days' where id = $1`, [t.id]); await db.query(`alter table app.records enable trigger user`); return t }
    let r = await late('soldier', await make(), { status: 'done', done_date: s.day(-2) }, 48)
    expect(r.done_date).toBe(s.today); expect(Date.now() - Date.parse(r.data.done_phone)).toBeGreaterThan(47 * 36e5)
    const e = r.data.log.at(-1); expect(Date.now() - Date.parse(e.at)).toBeLessThan(6e4); expect(e.phone).toBeTruthy(); expect(Date.now() - Date.parse(r.data.acks[U.soldier.id])).toBeLessThan(6e4)
    // גם אחר כך אי אפשר לשנות את המועד או להסתיר את הסימון
    const back = (await save('soldier', r.id, r.version, { done_date: s.day(-2), data: { done_phone: null, result: 'x' } })).record
    expect(back.done_date).toBe(s.today); expect(back.data.done_phone).toBe(r.data.done_phone)
    r = await late('soldier', await make(), { status: 'done' }, 0.1); expect(r.data.done_phone).toBeUndefined(); expect(r.data.log.at(-1).phone).toBeUndefined()
  })
  test('כל אחד בוחר איך לפנות אליו', async () => {
    const set = (g) => rpc(db, U.soldier.claims, 'set_greet', { p_greet: g })
    await set('princess'); expect((await pull('soldier')).meta.me.greet).toBe('princess'); expect((await pull('soldier2')).meta.me.greet).toBe(null)
    for (const g of ['x', null]) expect(await code(set(g))).toBe('INVALID')
  })
  test('ניסיונות מוגבלים, ואין גישה מהדפדפן', async () => {
    await expect(rpc(db, U.soldier.claims, 'name_target', { p_name: 'x' })).rejects.toThrow(/permission denied/)
    for (let i = 0; i < 30; i++) await target('ניחוש')
    expect((await target('דוגמה')).error).toMatch('יותר מדי')
  })
})

const as = (u, fn, args = {}) => rpc(db, U[u].claims, fn, args)
const inbox = async (u) => (await pull(u)).meta.inbox
describe('ספריית מסמכים', () => {
  const none = { all: false, teams: [], people: [] }, aud = (x) => ({ ...none, ...x })
  const folder = (u, name, acl = null, x = {}) => { const id = randomUUID(); return as(u, 'save_folder', { p_id: id, p_base: 0, p_name: name, p_parent: null, p_team: null, p_acl: acl, ...x }).then(() => id) }
  const up = async (u, patch, x = {}, id = randomUUID()) => {
    const v = randomUUID(); await addPhoto(db, U[u].claims, `${id}/${v}`, 'library', x.bytes ?? 1000)
    return (await save(u, id, 0, { kind: 'file', title: 'מצגת', ...patch, data: { ...patch.data, upload: { id: v, name: 'a.pptx', ext: 'pptx', size: 1000, orig: 5000, ...x } } })).record
  }
  let open, view, guest
  beforeAll(async () => {
    // בדיקות קודמות סיימו את הגישה של המילואימניק
    await saveUser('manager', U.reservist.id, (await as('manager', 'list_users')).find((x) => x.id === U.reservist.id).version, { access_until: s.day(14) })
    open = await folder('manager', 'נהלים')
    view = await folder('manager', 'צפייה בלבד', { see: aud({ all: true }), edit: none, get: none })
    guest = await folder('manager', 'למילואים', { see: aud({ people: [U.reservist.id] }), edit: none, get: none })
  })
  test('ברירת מחדל: כולם רואים ומורידים, רק מנהל מעלה, ומילואימניק לא רואה כלום', async () => {
    const f = await up('manager', { data: { folder: open } })
    expect(f.data).toMatchObject({ ver: 1, ext: 'pptx', folder: open })
    expect(f.data.versions[0]).toMatchObject({ n: 1, size: 1000, orig: 5000, who: 'מנהל לדוגמה' })
    expect((await pull('soldier')).records.some((r) => r.id === f.id)).toBe(true)
    expect((await pull('reservist')).records.some((r) => r.id === f.id)).toBe(false)
    expect((await pull('reservist')).meta.folders.map((x) => x.name)).toEqual(['למילואים'])
    expect(await code(up('soldier', { data: { folder: open } }))).toBe('DENIED')
    expect(await code(save('soldier', f.id, f.version, { title: 'x' }))).toBe('DENIED')
    expect(await code(as('soldier', 'log_export', { p_ids: [f.id], p_action: 'download', p_title: null, p_detail: null, p_at: null }))).toBe('OK')
    const p = `${f.id}/${f.data.cur}`
    expect((await seePhoto(db, U.soldier.claims, p, 'library')).length).toBe(1)
    expect((await seePhoto(db, U.reservist.claims, p, 'library')).length).toBe(0)
  })
  test('צפייה בלי הורדה, והרשאת קובץ גוברת על התיקייה', async () => {
    const f = await up('manager', { data: { folder: view } })
    const out = (u, a = 'download') => code(as(u, 'log_export', { p_ids: [f.id], p_action: a, p_title: null, p_detail: null, p_at: null }))
    expect((await pull('soldier')).records.some((r) => r.id === f.id)).toBe(true)
    expect(await out('soldier')).toBe('DENIED')
    expect(await code(as('soldier', 'create_share', { p_file: f.id, p_hours: 24, p_pass: '' }))).toBe('DENIED')
    await save('manager', f.id, f.version, { data: { acl: { see: none, edit: aud({ people: [U.soldier2.id] }), get: none } } })
    expect((await pull('soldier')).records.some((r) => r.id === f.id)).toBe(false)
    expect(await out('soldier2')).toBe('OK')
    expect(await code(save('soldier2', f.id, f.version + 1, { title: 'חדש' }))).toBe('OK')
    expect(await code(save('soldier2', f.id, f.version + 2, { data: { acl: null } }))).toBe('DENIED')
    expect(await code(save('soldier2', f.id, f.version + 2, { deleted: true }))).toBe('DENIED')
  })
  test('רק מנהל המחלקה פותח למילואימניק, ומידע רגיש לא עובר דרך תיקייה', async () => {
    const f = await up('manager', { data: { folder: guest } })
    expect((await pull('reservist')).records.some((r) => r.id === f.id)).toBe(true)
    await save('manager', f.id, f.version, { sensitive: true })
    expect((await pull('reservist')).records.some((r) => r.id === f.id)).toBe(false)
    expect((await as('reservist', 'search_files', { p_q: 'סוד' })).length).toBe(0)
    await saveUser('manager', U.deputy.id, (await as('manager', 'list_users')).find((x) => x.id === U.deputy.id).version, { perms: ['task', 'doc', 'report', 'meeting', 'approve', 'file'] })
    expect(await code(folder('deputy', 'של הסגנית', { see: aud({ people: [U.reservist.id] }) }))).toBe('DENIED')
    expect(await code(folder('deputy', 'של הסגנית', { see: aud({ all: true }) }))).toBe('OK')
    expect(await code(folder('soldier', 'של חייל'))).toBe('DENIED')
  })
  test('גרסאות: הקודמות נשמרות ואפשר לחזור, וחיפוש בתוכן לפי הגרסה הנוכחית', async () => {
    const f = await up('manager', { title: 'נוהל', data: { folder: open } }, { text: 'שומרים על הבטיחות' })
    const v2 = randomUUID(); await addPhoto(db, U.manager.claims, `${f.id}/${v2}`, 'library')
    const g = (await save('manager', f.id, f.version, { data: { upload: { id: v2, name: 'b.pdf', ext: 'pdf', size: 5, text: 'נוסח מעודכן' } } })).record
    expect(g.data).toMatchObject({ ver: 2, cur: v2, ext: 'pdf' }); expect(g.data.versions.length).toBe(2); expect(g.data.upload).toBeUndefined()
    expect(await as('soldier', 'search_files', { p_q: 'מעודכן נוסח' })).toEqual([f.id])
    expect(await as('soldier', 'search_files', { p_q: 'הבטיחות' })).toEqual([])
    const h = (await save('manager', f.id, g.version, { data: { revert: f.data.cur } })).record
    expect(h.data).toMatchObject({ ver: 1, ext: 'pptx' }); expect(h.data.versions.length).toBe(2)
    expect(await as('soldier', 'search_files', { p_q: 'הבטיחות' })).toEqual([f.id])
  })
  test('גודל, סוג וקובץ חסר נדחים', async () => {
    expect(await code(up('manager', {}, { bytes: 46 * 1048576 }))).toBe('INVALID')
    expect(await code(up('manager', {}, { ext: 'exe' }))).toBe('INVALID')
    expect(await code(save('manager', randomUUID(), 0, { kind: 'file', title: 'x', data: { upload: { id: randomUUID(), ext: 'pdf' } } }))).toBe('INVALID')
  })
  test('סל מחזור: שחזור, ומחיקה סופית רק למנהל', async () => {
    const f = await up('manager', { data: { folder: open } }), p = `${f.id}/${f.data.cur}`
    const s = await as('manager', 'create_share', { p_file: f.id, p_hours: 1, p_pass: '' })
    await save('manager', f.id, f.version, { deleted: true })
    expect((await rpc(db, {}, 'open_share', { p_token: s.token, p_pass: null, p_get: false }, 'service_role')).error).toBeTruthy()
    expect(await code(as('soldier', 'list_trash'))).toBe('DENIED')
    expect((await as('manager', 'list_trash')).files.map((x) => x.id)).toContain(f.id)
    expect((await dropFile(db, U.manager.claims, p)).length).toBe(0)
    await as('manager', 'restore_record', { p_id: f.id })
    await save('manager', f.id, f.version + 2, { deleted: true })
    expect(await code(as('deputy', 'purge_file', { p_id: f.id }))).toBe('DENIED')
    expect(await as('manager', 'purge_file', { p_id: f.id })).toEqual([p])
    expect((await as('manager', 'list_trash')).left).toEqual([p])
    expect((await dropFile(db, U.soldier.claims, p)).length).toBe(0)
    expect((await dropFile(db, U.manager.claims, p)).length).toBe(1)
    expect(await code(as('manager', 'restore_record', { p_id: f.id }))).toBe('GONE')
  })
  test('קישור חיצוני: סיסמה, חסימת ניסיונות, תוקף וביטול', async () => {
    const f = await up('soldier', { title: 'של החייל' })
    const get = (t, pass = null) => rpc(db, {}, 'open_share', { p_token: t, p_pass: pass, p_get: false }, 'service_role')
    const s = await as('soldier', 'create_share', { p_file: f.id, p_hours: 24, p_pass: '4821' })
    expect(await get(s.token)).toEqual({ password: true })
    expect((await get(s.token, '4821')).path).toBe(`${f.id}/${f.data.cur}`)
    for (let i = 0; i < 5; i++) expect((await get(s.token, 'x')).error).toMatch('לא נכונה')
    expect((await get(s.token, '4821')).error).toMatch('יותר מדי')
    await as('manager', 'revoke_share', { p_id: s.id })
    expect((await get(s.token, '4821')).error).toMatch('בוטל')
    const t = await as('soldier', 'create_share', { p_file: f.id, p_hours: 1, p_pass: '' })
    await db.query(`update app.shares set expires_at = now() where id = $1`, [t.id])
    expect((await get(t.token)).error).toMatch('הסתיים')
    expect(await code(as('soldier', 'create_share', { p_file: f.id, p_hours: 9999, p_pass: '' }))).toBe('INVALID')
    await expect(as('soldier', 'open_share', { p_token: 'x', p_pass: null, p_get: false })).rejects.toThrow(/permission denied/)
  })
  test('יומן הייצוא פתוח למנהל בלבד, חסין משינוי, ושיתוף רגיש מתריע', async () => {
    await saveUser('manager', U.soldier2.id, (await as('manager', 'list_users')).find((x) => x.id === U.soldier2.id).version, {})
    const f = await up('manager', { title: 'רגיש מאוד', sensitive: true, data: { acl: { see: none, edit: none, get: aud({ people: [U.soldier2.id] }) } } })
    await as('soldier2', 'create_share', { p_file: f.id, p_hours: 1, p_pass: '' })
    const n = (await inbox('manager'))[0]
    expect(n.title).toBe('קובץ רגיש שותף החוצה'); expect(n.body).toMatch('חייל ב׳'); expect(n.title + n.body).not.toMatch('רגיש מאוד')
    await as('manager', 'read_notices', { p_upto: n.id }); expect((await inbox('manager'))[0].read).toBe(true)
    const log = await as('manager', 'export_log', { p_q: 'רגיש מאוד', p_actor: null, p_action: null, p_from: null, p_to: null, p_before: null })
    expect(log[0]).toMatchObject({ action: 'link', actor_name: 'חייל ב׳', sensitive: true })
    expect(await code(as('deputy', 'export_log', { p_q: null, p_actor: null, p_action: null, p_from: null, p_to: null, p_before: null }))).toBe('DENIED')
    await expect(db.query('delete from app.exports')).rejects.toThrow()
  })
  test('תיקייה לא ריקה לא נמחקת, ואי אפשר ליצור מעגל', async () => {
    expect(await code(as('manager', 'delete_folder', { p_id: open }))).toBe('INVALID')
    const c = await folder('manager', 'בת', null, { p_parent: view })
    expect((await pull('manager')).meta.folders.find((x) => x.id === c).eff.get).toMatchObject({ all: false })
    expect(await code(as('manager', 'save_folder', { p_id: view, p_base: 1, p_name: 'צפייה', p_parent: c, p_team: null, p_acl: null }))).toBe('INVALID')
  })
})

describe('פעולות יומיות', () => {
  const at = (h, n = 0) => `${s.day(n)} ${h}`, tick = (h, n = 0) => db.query(`select app.tick($1::timestamp)`, [at(h, n)])
  const ITEM = [randomUUID(), randomUUID()]
  const def = (x = {}, d = {}) => ({ kind: 'routine', title: 'בדיקת מצלמות', body: 'לעבור על כל המצלמות', assignees: [U.soldier.id], ...x,
    data: { days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', due_time: '23:59', rota: 'fixed', checklist: ITEM.map((id, i) => ({ id, text: `מצלמה ${i + 1}` })), fix_to: U.soldier2.id, ...d } })
  const today = async (id, n = 0) => (await db.query(`select * from app.records where id = md5('routine:' || $1::text || ':' || $2::text)::uuid`, [id, s.day(n)])).rows[0]
  const run = (u, r, x) => save(u, r.id, r.version, { run: { id: randomUUID(), items: Object.fromEntries(ITEM.map((i) => [i, { ok: true }])), ...x } })
  let R
  test('רק מנהל מגדיר, והיום נפתחת משימה נפרדת לאחראי', async () => {
    expect(await code(create('lead', def()))).toBe('DENIED')
    expect(await code(create('soldier', def()))).toBe('DENIED')
    expect(await code(create('manager', def({}, { due_time: '00:00' })))).toBe('INVALID')
    R = await create('manager', def())
    const t = await today(R.id)
    expect(t).toMatchObject({ title: 'בדיקת מצלמות', status: 'open', assignees: [U.soldier.id] })
    await tick('00:01'); await tick('00:02')
    const go = (await inbox('soldier')).filter((x) => x.url === 'r/' + t.id)
    expect(go.length).toBe(1); expect(go[0].title).toBe('הגיע הזמן: בדיקת מצלמות')
  })
  test('אישור ביצוע נרשם לפי שעון השרת, והשעה שבטלפון רק מצוינת', async () => {
    const x = await create('manager', def({ title: 'בדיקת שעון' })), t = await today(x.id)
    await db.query('alter table app.records disable trigger user'); await db.query(`update app.records set created_at = now() - interval '5 hours' where id = $1`, [t.id]); await db.query('alter table app.records enable trigger user')
    const r = (await rpc(db, U.soldier.claims, 'save_record', { p_id: t.id, p_base: t.version, p_patch: { run: { id: randomUUID(), items: Object.fromEntries(ITEM.map((i) => [i, { ok: true }])) } }, p_op: randomUUID(), p_ops: [], p_client_at: new Date(Date.now() - 36e5).toISOString() })).record
    const now = (await db.query(`select to_char(now() at time zone 'Asia/Jerusalem', 'HH24:MI') t`)).rows[0].t
    expect([r.status, r.done_date, r.data.done_time]).toEqual(['done', s.today, now]); expect(Date.now() - Date.parse(r.data.done_phone)).toBeGreaterThan(35e5)
    expect((await inbox('manager')).find((n) => n.url === 'r/' + t.id && n.title.startsWith('בוצע')).body).toContain('לפי הטלפון בוצע ב-')
    await save('manager', x.id, (await db.query('select version v from app.records where id = $1', [x.id])).rows[0].v, { deleted: true })
  })
  test('אישור ביצוע: מודיע למנהל מיד, ותקלה פותחת משימת טיפול נפרדת פעם אחת', async () => {
    const t = await today(R.id)
    expect(await code(save('soldier', t.id, t.version, { status: 'done' }))).toBe('INVALID')
    expect(await code(run('soldier', t, { items: {} }))).toBe('INVALID')
    expect(await code(run('soldier2', t))).toBe('GONE')
    const pic = randomUUID(); await addPhoto(db, U.soldier.claims, `${t.id}/${pic}.jpg`)
    const id = randomUUID(), r = (await run('soldier', t, { id, note: 'עברתי על הכול', items: { [ITEM[0]]: { ok: true }, [ITEM[1]]: { ok: false, note: 'אין תמונה', photos: [{ id: pic }] } } })).record
    expect(r).toMatchObject({ status: 'done', done_date: s.today }); expect(r.data).toMatchObject({ faults: 1, done_by: U.soldier.id })
    expect((await inbox('manager')).some((x) => /^בוצע: בדיקת מצלמות/.test(x.title) && /חייל א׳, בשעה \d\d:\d\d\. דווחה תקלה אחת/.test(x.body))).toBe(true)
    const fix = (await pull('soldier2')).records.find((x) => x.title === 'תקלה: מצלמה 2')
    expect(fix).toMatchObject({ status: 'open', assignees: [U.soldier2.id] }); expect(fix.body).toMatch('אין תמונה')
    expect((await seePhoto(db, U.soldier2.claims, `${t.id}/${pic}.jpg`)).length).toBe(1)
    expect(await code(run('soldier', r))).toBe('INVALID')
    await tick('00:01', 1)
    const n = await today(R.id, 1)
    await db.query(`update app.records set due_date = $2 where id = $1`, [n.id, s.today])
    await run('soldier', n, { items: { [ITEM[0]]: { ok: true }, [ITEM[1]]: { ok: false } } })
    const again = (await pull('soldier2')).records.filter((x) => x.title === 'תקלה: מצלמה 2')
    expect(again.length).toBe(1); expect(again[0].data.log.at(-1).text).toBe('דווח שוב')
  })
  test('לא בוצע בזמן: תזכורת לאחראי והתראה למנהל, ובסוף היום נסגר', async () => {
    const r = await create('manager', def({ title: 'מסדר יומי' }, { start: '07:00', due_time: '08:00', checklist: [] }))
    await tick('06:00', 2); const t = await today(r.id, 2)
    const has = async (u, re) => (await inbox(u)).some((x) => x.url === 'r/' + t.id && re.test(x.title))
    expect(await has('soldier', /הגיע/)).toBe(false)
    await tick('07:01', 2); expect(await has('soldier', /הגיע/)).toBe(true); expect(await has('manager', /לא בוצע/)).toBe(false)
    await tick('08:01', 2); expect(await has('soldier', /עוד לא אישרת/)).toBe(true); expect(await has('manager', /לא בוצע עד 08:00: מסדר יומי/)).toBe(true)
    await tick('00:01', 3); expect(await today(r.id, 2)).toMatchObject({ status: 'cancelled', data: { missed: true } })
  })
  test('תורנות מתחלפת, החלפה ליום אחד, ודילוג על מי שלא זמין', async () => {
    for (const x of ['soldier', 'soldier2', 'lead']) await as('manager', 'set_availability', { p_id: U[x].id, p_state: 'available', p_until: null, p_note: '' })
    const [a, b, c] = [U.soldier.id, U.soldier2.id, U.lead.id], r = await create('manager', def({ title: 'תורנות', assignees: [a, b, c] }, { rota: 'day', checklist: [], roster: { [s.day(1)]: c } }))
    const duty = async (n) => (await db.query(`select app.duty(r, $2::date) d from app.records r where id = $1`, [r.id, s.day(n)])).rows[0].d
    expect([await duty(0), await duty(1), await duty(2), await duty(3)]).toEqual([a, c, c, a])
    await as('manager', 'set_availability', { p_id: c, p_state: 'away', p_until: null, p_note: '' })
    expect(await duty(2)).toBe(a)
    await as('manager', 'set_availability', { p_id: c, p_state: 'available', p_until: null, p_note: '' })
    await save('manager', r.id, r.version, { data: { roster: { [s.today]: b } } })
    expect((await today(r.id)).assignees).toEqual([b])
    await save('manager', r.id, r.version + 1, { status: 'paused' })
    expect((await today(r.id)).status).toBe('cancelled')
  })
})

describe('כספת', () => {
  const CODE = 'kasefet-7', id = randomUUID(), item = (u, x = {}) => as(u, 'safe_save', { p_id: id, p_base: 0, p_name: 'אזעקה', p_descr: '', p_place: 'מחסן', p_category: 'אזעקות', p_secret: 'SECRET-4471', ...x })
  test('רק מנהל, וכל ניסיון אחר מתריע ונרשם', async () => {
    for (const u of ['deputy', 'lead', 'soldier', 'reservist']) for (const [f, a] of [['safe_state', {}], ['safe_list', {}], ['safe_unlock', { p_code: 'x' }], ['safe_get', { p_id: id, p_how: 'view' }]]) expect(await as(u, f, a)).toEqual({ denied: true })
    expect((await inbox('manager')).filter((x) => x.title === 'ניסיון גישה לכספת בלי הרשאה').length).toBe(16)
  })
  test('בלי הקוד האישי גם המנהל לא רואה כלום', async () => {
    expect(await as('manager', 'safe_state')).toEqual({ code: false })
    expect((await as('manager', 'safe_code', { p_old: null, p_new: '123456' })).error).toBeTruthy()
    expect(await as('manager', 'safe_code', { p_old: null, p_new: CODE })).toEqual({ ok: true })
    expect(await item('manager')).toEqual({ ok: true })
    await as('manager', 'safe_lock')
    for (const [f, a] of [['safe_list', {}], ['safe_get', { p_id: id, p_how: 'view' }], ['safe_history', { p_item: null, p_before: null }], ['safe_delete', { p_id: id }]]) expect(await as('manager', f, a)).toEqual({ locked: true })
    expect((await as('manager', 'safe_code', { p_old: 'x', p_new: 'other-99' })).error).toMatch('שגוי')
    expect(await as('manager', 'safe_unlock', { p_code: CODE })).toEqual({ ok: true })
  })
  test('מוצפן במסד, לא מופיע ברשימה, וכל צפייה והעתקה נרשמות', async () => {
    const raw = (await db.query(`select to_jsonb(i)::text t, encode(secret,'escape') e from app.safe_items i`)).rows[0]
    expect(raw.t + raw.e).not.toMatch('SECRET-4471')
    expect(JSON.stringify(await as('manager', 'safe_list'))).not.toMatch('SECRET-4471')
    expect(await as('manager', 'safe_get', { p_id: id, p_how: 'view' })).toEqual({ secret: 'SECRET-4471' })
    await as('manager', 'safe_get', { p_id: id, p_how: 'copy' })
    const before = (await as('manager', 'safe_list')).items[0]
    await item('manager', { p_base: 1, p_name: 'אזעקה ראשית', p_secret: null })
    const mid = (await as('manager', 'safe_list')).items[0]; expect(mid.changed_at).toBe(before.changed_at)
    await item('manager', { p_base: 2, p_name: 'אזעקה ראשית', p_secret: 'NEW-1' })
    expect((await as('manager', 'safe_list')).items[0].changed_at).not.toBe(before.changed_at)
    const rows = (await as('manager', 'safe_history', { p_item: id, p_before: null })).rows
    expect(rows.map((x) => x.action)).toEqual(['change', 'edit', 'copy', 'view', 'add']); expect(rows[3].actor_name).toBe('מנהל לדוגמה')
    await expect(db.query('delete from app.safe_log')).rejects.toThrow()
    for (const t of ['audit_log', 'notices', 'exports', 'safe_log', 'records']) expect((await db.query(`select count(*)::int n from app.${t} x where to_jsonb(x)::text like '%SECRET-4471%' or to_jsonb(x)::text like '%NEW-1%'`)).rows[0].n).toBe(0)
  })
  test('ננעלת אחרי חמישה ניסיונות ואחרי חמש דקות', async () => {
    await db.query(`update app.safe_open set until = now()`); expect(await as('manager', 'safe_list')).toEqual({ locked: true })
    await as('manager', 'safe_unlock', { p_code: CODE }); await as('manager', 'safe_delete', { p_id: id })
    expect((await db.query('select secret from app.safe_items')).rows[0].secret).toBe(null)
    for (let i = 0; i < 5; i++) await as('manager', 'safe_unlock', { p_code: 'no' })
    expect((await as('manager', 'safe_unlock', { p_code: CODE })).error).toMatch('נעולה')
  })
})

describe('חתימה על ציוד', () => {
  test('חתימה, הודעה למפקד ולאחראי, והחזרה באישור מפקד', async () => {
    const team = (await db.query('select team_id t from app.profiles where id = $1', [U.lead.id])).rows[0].t, ink = 'M10 10L50 60L90 20L140 80', lead = (await db.query('select full_name n from app.profiles where id = $1', [U.lead.id])).rows[0].n
    const sign = (u, x = {}) => rpc(db, U[u].claims, 'sign_equipment', { p_id: randomUUID(), p_team: team, p_items: [{ title: 'מכשיר קשר', qty: 1, serial: 'K-77' }, { title: 'סוללה', qty: 4, serial: '' }], p_note: '', p_signature: ink, ...x })
    const back = (u, id, items, ok) => rpc(db, U[u].claims, 'return_equipment', { p_signout: id, p_items: items, p_ok: ok }), list = (u) => rpc(db, U[u].claims, 'list_signouts', {})
    let seen = []; const fresh = async () => { const r = (await db.query(`select key, profile_id p, title, body from app.notices where key like 'signout:%'`)).rows.filter((x) => !seen.includes(x.key)); seen.push(...r.map((x) => x.key)); return r }
    const who = (r) => r.map((x) => Object.keys(U).find((k) => U[k].id === x.p)).sort()
    for (const x of [{ p_items: [] }, { p_items: null }, { p_items: [{ title: ' ', qty: 1 }] }, { p_items: [{ title: 'קסדה', qty: 0 }] }, { p_items: [{ title: 'קסדה', qty: 1.5 }] }, { p_signature: '' }, { p_signature: ink + '"><script>' }, { p_team: null }, { p_team: randomUUID() }]) expect(await code(sign('soldier', x))).toBe('INVALID')
    expect(await code(sign('reservist'))).toBe('DENIED'); expect(await code(list('reservist'))).toBe('DENIED'); expect(await fresh()).toEqual([])
    const managers = (await db.query(`select id from app.profiles where active and role = 'manager'`)).rows.length
    await sign('soldier'); expect((await fresh()).length).toBe(1 + managers) // בלי הגדרה: כל המנהלים
    const set = (await db.query(`select version v from app.settings where key = 'signouts'`)).rows[0].v
    await rpc(db, U.manager.claims, 'save_setting', { p_key: 'signouts', p_base: set, p_value: { report_to: [U.manager.id] } })
    const id = randomUUID(); await sign('soldier', { p_id: id }); await sign('soldier', { p_id: id }); let n = await fresh()
    expect(who(n)).toEqual(['lead', 'manager']); expect(n[0].body).toBe('מכשיר קשר (K-77), סוללה ×4'); expect(n[0].title).toMatch('חתימה על ציוד של')
    expect(await code(sign('soldier2', { p_id: id }))).toBe('CONFLICT')
    const one = async (u) => (await list(u)).signouts.find((x) => x.id === id), s0 = await one('soldier'), [a, b] = s0.items.map((x) => x.id)
    expect(s0).toMatchObject({ signature: ink, confirm: false }); expect((await one('lead')).confirm).toBe(true); expect(await one('soldier2')).toBeUndefined()
    expect((await list('soldier')).teams.find((t) => t.id === team).leads).toContain(lead); expect((await list('soldier2')).known.some((k) => k.title === 'מכשיר קשר')).toBe(false)
    expect((await pull('soldier')).meta.signouts).toEqual({ mine: 4, confirm: 0 })
    expect(await code(back('soldier2', id, [a], null))).toBe('DENIED'); expect(await code(back('soldier', id, [a], true))).toBe('DENIED'); expect(await code(back('lead', id, [a], null))).toBe('DENIED')
    expect(await code(back('lead', id, [a], false))).toBe('CONFLICT'); expect(await code(back('soldier', id, [randomUUID()], null))).toBe('CONFLICT'); expect(await code(back('soldier', id, [], null))).toBe('CONFLICT')
    await back('soldier', id, [a], null); expect(who(await fresh())).toEqual(['lead', 'manager']); expect(await code(back('soldier', id, [a, b], null))).toBe('CONFLICT')
    expect((await pull('lead')).meta.signouts.confirm).toBe(1); expect((await pull('soldier')).meta.signouts).toEqual({ mine: 4, confirm: 0 })
    await back('lead', id, [a], false); n = await fresh(); expect(who(n)).toEqual(['soldier']); expect(n[0].title).toBe('ההחזרה לא אושרה')
    await back('soldier', id, [a], null); await fresh(); await back('lead', id, [a, b], true); n = await fresh(); expect(who(n)).toEqual(['manager', 'soldier'])
    expect((await one('soldier')).items.every((x) => x.state === 'back' && x.back_by === lead)).toBe(true); expect(await code(back('manager', id, [a], true))).toBe('CONFLICT')
    expect((await pull('soldier')).meta.signouts.mine).toBe(2)
    const own = randomUUID(); await sign('lead', { p_id: own }); expect(who(await fresh())).toEqual(['manager']); const mine = (await list('lead')).signouts.find((x) => x.id === own)
    expect(mine.confirm).toBe(false); expect(await code(back('lead', own, [mine.items[0].id], true))).toBe('DENIED'); await back('manager', own, mine.items.map((x) => x.id), true)
    expect((await fresh()).filter((x) => x.p === U.lead.id).length).toBe(1)
    const log = JSON.stringify(await audit('manager', { p_entity: 'signouts' })); expect(log).toMatch('סוללה ×4'); expect(log).not.toMatch('L50 60')
    await expect(db.query('delete from app.signouts')).rejects.toThrow(); await expect(db.query(`update app.signouts set note = 'x'`)).rejects.toThrow()
  })
})

describe('תאריכי שחרור', () => {
  test('רק מנהל ממלא ורואה, בלי דריסה, עם תיעוד', async () => {
    const save = (u, ...rows) => rpc(db, U[u].claims, 'save_releases', { p_rows: rows }), list = () => rpc(db, U.manager.claims, 'list_releases', {}), id = U.soldier.id
    for (const u of ['soldier', 'lead', 'reservist']) { expect(await code(rpc(db, U[u].claims, 'list_releases', {}))).toBe('DENIED'); expect(await code(save(u, { id, day: '2027-05-01', was: '' }))).toBe('DENIED') }
    await save('manager', { id, day: '2027-05-01', was: '' }); expect((await list()).find((x) => x.id === id).day).toBe('2027-05-01')
    expect(await code(save('manager', { id, day: '2027-06-01', was: '' }))).toBe('CONFLICT')
    for (const day of ['1990-01-01', '2027-02-31', 'x']) expect(await code(save('manager', { id, day, was: '2027-05-01' }))).toBe('INVALID')
    expect(await code(save('manager', { id: randomUUID(), day: '2027-05-01', was: '' }))).toBe('INVALID')
    await save('manager', { id, day: '', was: '2027-05-01' }); expect((await list()).find((x) => x.id === id).day).toBe(null)
    await save('manager', { id, day: '2027-07-01', was: '' })
    expect(JSON.stringify(await audit('manager', { p_entity: 'releases' }))).toMatch('2027-05-01'); expect(JSON.stringify(await pull('soldier'))).not.toMatch('2027-07-01')
  })
})

describe('מסדר שבועי', () => {
  test('תזכורת לכולם, סימון של מי שנבחר, ותוצאה לאחראי', async () => {
    const id = randomUUID(), dow = new Date(s.today + 'T12:00').getDay(), list = async (u) => (await rpc(db, U[u].claims, 'list_musters', {})), one = async (u) => (await list(u)).musters.find((x) => x.id === id)
    const def = (u, x = {}) => rpc(db, U[u].claims, 'save_muster', { p_id: id, p_base: 0, p_title: 'מסדר ציוד', p_dow: dow, p_at: null, p_remind: '08:00', p_takers: [U.lead.id], p_report_to: U.manager.id, p_active: true, ...x })
    const mark = (u, absent, seen = null, day = s.today) => rpc(db, U[u].claims, 'mark_muster', { p_id: id, p_day: day, p_seen: seen, p_absent: absent.map((x) => U[x].id), p_note: '' })
    const notes = async (k) => (await db.query(`select profile_id p, title, body from app.notices where key like $1`, [k + '%'])).rows
    expect(await code(def('lead'))).toBe('DENIED'); for (const x of [{ p_takers: [] }, { p_remind: '25:00' }, { p_dow: 9 }, { p_title: ' ' }, { p_report_to: null }]) expect(await code(def('manager', x))).toBe('INVALID')
    await def('manager'); expect(await code(def('manager'))).toBe('CONFLICT')
    await db.query('select app.tick_musters($1::timestamp)', [s.today + ' 07:59']); expect(await notes('muster:' + id)).toEqual([])
    for (let i = 0; i < 2; i++) await db.query('select app.tick_musters($1::timestamp)', [s.today + ' 08:03'])
    const n = await notes('muster:' + id), of = (u) => n.filter((x) => x.p === U[u].id).length
    expect([of('soldier'), of('soldier2'), of('lead'), of('manager'), of('reservist')]).toEqual([1, 1, 1, 0, 0])
    await db.query('select app.tick_musters($1::timestamp)', [new Date(Date.parse(s.today) + 864e5).toISOString().slice(0, 10) + ' 09:00']); expect((await notes('muster:' + id)).length).toBe(n.length)
    expect((await pull('soldier')).meta.musters).toMatchObject([{ id, mark: false, sent: false }]); expect((await pull('lead')).meta.musters[0].mark).toBe(true); expect((await pull('reservist')).meta.musters).toEqual([])
    for (const u of ['soldier', 'reservist']) { expect(await code(mark(u, []))).toBe('DENIED'); expect(await code(list(u))).toBe('DENIED') }
    expect(await code(mark('lead', ['reservist']))).toBe('INVALID'); expect(await code(mark('lead', [], null, '2020-01-02'))).toBe('INVALID')
    await mark('lead', ['soldier2']); const a = await one('lead'); expect(a.days[0].names).toEqual(['חייל ב׳'])
    expect(await code(mark('manager', []))).toBe('CONFLICT')
    await mark('lead', ['soldier', 'soldier2'], a.days[0].sent_at); await mark('lead', [], (await one('lead')).days[0].sent_at)
    const r = await notes('mustersent:'); expect(r.every((x) => x.p === U.manager.id)).toBe(true)
    expect(r.map((x) => x.title)).toEqual(['מסדר ציוד: אחד לא הגיע', 'תיקון: מסדר ציוד: 2 לא הגיעו', 'תיקון: מסדר ציוד: כולם הגיעו']); expect(r[0].body).toMatch('חייל ב׳')
    expect(JSON.stringify(await audit('manager', { p_entity: 'musters' }))).toMatch('חייל ב׳')
    await def('manager', { p_base: 1, p_active: false }); expect((await pull('soldier')).meta.musters).toEqual([])
  })
})

describe('תאריך לידה ושחרור', () => {
  test('כל אחד ממלא רק מה שחסר, ומנהל המחלקה מקבל תזכורת שבוע לפני', async () => {
    const id = randomUUID(), a = claimsFor(randomUUID()), my = (c, b, r) => rpc(db, c, 'save_my_dates', { p_birthday: b, p_release: r }), need = async (c) => (await rpc(db, c, 'sync_pull', { p_cursor: 0, p_meta: '' })).meta.me.need_dates
    await saveUser('manager', id, 0, { full_name: 'תאריכון', role: 'soldier', phone: '0501112233' }); await rpc(db, {}, 'link_auth_user', { p_id: id, p_auth: a.sub }, 'service_role'); await rpc(db, a, 'start_session', { p_device: 'x' })
    expect(await need(a)).toEqual({ birthday: true, release: 'must' }); expect(await need(U.manager.claims)).toEqual({ birthday: true, release: 'ask' }); expect(await need(U.reservist.claims)).toBe(null)
    for (const [b, r] of [[null, '2027-03-10'], ['2006-03-10', null], ['2025-03-10', '2027-03-10'], ['1900-01-01', '2027-03-10'], ['2006-03-10', '1999-01-01']]) expect(await code(my(a, b, r))).toBe('INVALID')
    expect(await code(my(U.reservist.claims, '1990-01-01', null))).toBe('DENIED')
    await my(a, '2004-02-29', '2027-03-10'); expect(await need(a)).toBe(null)
    await my(a, '2000-01-01', '2030-01-01'); const row = async () => (await rpc(db, U.manager.claims, 'list_releases', {})).find((x) => x.id === id); expect(await row()).toMatchObject({ day: '2027-03-10', birthday: '2004-02-29' })
    const boss = (await db.query('select app.manager() m')).rows[0].m, notes = async () => (await db.query(`select key, profile_id p, title, body from app.notices where key like '%' || $1 || '%' and (key like 'bday:%' or key like 'release:%') order by id`, [id])).rows, tick = (t) => db.query('select app.tick_dates($1::timestamp)', [t])
    await tick('2027-02-20 12:00'); await tick('2027-02-21 07:55'); expect(await notes()).toEqual([])
    for (let i = 0; i < 2; i++) await tick('2027-02-21 08:00'); expect(await notes()).toMatchObject([{ p: boss, title: 'יום הולדת: תאריכון', body: '28.2.2027, בעוד 7 ימים' }])
    await tick('2027-03-03 08:00'); expect((await notes())[1]).toMatchObject({ p: boss, title: 'שחרור: תאריכון', body: '10.3.2027, בעוד 7 ימים' }); expect((await notes()).length).toBe(2)
    const save = (x) => rpc(db, U.manager.claims, 'save_releases', { p_rows: [{ id, ...x }] })
    expect(await code(save({ bday: '2003-01-03', bwas: '' }))).toBe('CONFLICT'); expect(await code(save({ bday: '2024-01-03', bwas: '2004-02-29' }))).toBe('INVALID')
    await save({ bday: '2003-01-03', bwas: '2004-02-29' }); expect(await row()).toMatchObject({ day: '2027-03-10', birthday: '2003-01-03' }); await tick('2027-12-28 09:00'); expect((await notes()).at(-1).body).toBe('3.1.2028, בעוד 6 ימים')
    await saveUser('manager', id, 1, { active: false }); await tick('2028-12-28 09:00'); expect((await notes()).length).toBe(3)
  })
})

describe('מסדר ניקיון', () => {
  test('סימון של האחראי, התראה למנהל כשלא נעשה, ובדיקת ההגדרות', async () => {
    const T = s.today, dow = String(new Date(T + 'T12:00').getDay()), v = async () => (await db.query(`select version v from app.settings where key = 'cleaning'`)).rows[0].v, notes = async (k) => (await db.query(`select profile_id p, title, body from app.notices where key like $1`, [k + '%'])).rows
    const base = { small: ['כיור'], big: ['חלונות', 'רצפה'], days: { [dow]: { kind: 'big', who: 'girls', place: 'מתחם', remind: '08:00', due: '12:00' } }, girls: [U.soldier2.id], boys: [], by: [U.lead.id], report_to: U.manager.id, from: T }
    const put = async (u, x) => rpc(db, U[u].claims, 'save_setting', { p_key: 'cleaning', p_base: await v(), p_value: x }), mark = (u, x = {}) => rpc(db, U[u].claims, 'mark_cleaning', { p_day: T, p_seen: null, p_done: ['חלונות'], p_note: '', ...x }), tick = (t, d = T) => db.query('select app.tick_cleaning($1::timestamp)', [d + ' ' + t]), day = (x) => ({ ...base, days: { [dow]: { ...base.days[dow], ...x } } })
    expect(await code(put('soldier', base))).toBe('DENIED')
    for (const x of [day({ due: '25:00' }), day({ due: '23:59' }), day({ remind: '13:00' }), day({ who: 'x' }), day({ kind: 'x' }), { ...base, big: [] }, { ...base, by: 'x' }, { ...base, by: ['x'] }, { ...base, days: { 9: base.days[dow] } }, {}]) expect(await code(put('manager', x))).toBe('INVALID')
    await put('manager', { ...base, from: '2999-01-01' }); await tick('12:05'); expect(await notes('cleanmiss:')).toEqual([]); await put('manager', base)
    await tick('07:55'); expect(await notes('clean:')).toEqual([])
    for (let i = 0; i < 2; i++) await tick('08:05'); expect((await notes('clean:')).map((x) => x.p).sort()).toEqual([U.soldier2.id, U.lead.id].sort())
    for (let i = 0; i < 2; i++) await tick('12:00'); expect(await notes('cleanmiss:')).toMatchObject([{ p: U.manager.id, title: 'לא נעשה מסדר' }])
    expect((await pull('soldier')).meta.cleaning).toMatchObject({ mark: false, done: null }); expect((await pull('lead')).meta.cleaning.mark).toBe(true); expect((await pull('reservist')).meta.cleaning).toBe(null)
    for (const u of ['soldier', 'deputy', 'reservist']) expect(await code(mark(u))).toBe('DENIED'); expect(await code(rpc(db, U.reservist.claims, 'list_cleanings', {}))).toBe('DENIED')
    expect(await code(mark('lead', { p_done: [] }))).toBe('INVALID'); expect(await code(mark('lead', { p_day: '2020-01-01' }))).toBe('INVALID')
    await mark('lead'); expect(await notes('cleanpart:')).toMatchObject([{ p: U.manager.id, body: 'לא סומן: רצפה' }]); expect(await code(mark('lead'))).toBe('CONFLICT')
    const at = (await pull('lead')).meta.cleaning.done.at; await mark('lead', { p_seen: at, p_done: ['חלונות', 'רצפה'] }); expect((await notes('cleanpart:')).length).toBe(1)
    const next = new Date(Date.parse(T) + 7 * 864e5).toISOString().slice(0, 10); await tick('12:00', next); expect((await notes('cleanmiss:')).length).toBe(2)
    await db.query(`update app.cleanings set day = day - 7`); await db.query(`update app.settings set value = value || jsonb_build_object('from', '2020-01-01') where key = 'cleaning'`)
    const l = await rpc(db, U.soldier.claims, 'list_cleanings', {}); expect(l[0]).toMatchObject({ done: true, missed: [], kind: 'big' }); expect(l[1].done).toBe(false)
    expect(JSON.stringify(await audit('manager', { p_entity: 'cleanings' }))).toMatch('רצפה'); await expect(db.query('delete from app.cleanings')).rejects.toThrow()
    await put('manager', { ...base, days: {} }); expect((await pull('lead')).meta.cleaning).toBe(null)
  })
})

test('חייל כותב רק למפקד הצוות שלו ולמנהלים שאינם הבעלים', async () => {
  const send = (u, x, id = randomUUID()) => rpc(db, U[u].claims, 'send_message', { p_id: id, p_body: 'שאלה', p_all: false, p_teams: [], p_people: [], ...x }).then(() => id), me = (await pull('soldier')).meta
  for (const x of [{ p_all: true }, { p_teams: [me.me.team_id] }, { p_people: [U.soldier2.id] }, { p_people: [U.deputy.id] }, { p_people: [U.lead.id, U.soldier2.id] }]) expect(await code(send('soldier', x))).toBe('DENIED')
  expect(await code(send('soldier2', { p_people: [U.lead.id] }))).toBe('DENIED') // מפקד של צוות אחר
  expect(me.people.some((p) => p.id === U.manager.id)).toBe(true)
  const was = (await db.query('select owner o from app.profiles where id = $1', [U.manager.id])).rows[0].o
  await db.query('update app.profiles set owner = true where id = $1', [U.manager.id]).catch(() => {}); if ((await db.query('select owner o from app.profiles where id = $1', [U.manager.id])).rows[0].o) expect(await code(send('soldier', { p_people: [U.manager.id] }))).toBe('DENIED')
  await db.query('update app.profiles set owner = false where id = $1', [U.manager.id])
  const id = await send('soldier', { p_people: [U.lead.id, U.manager.id] }); await db.query('update app.profiles set owner = $2 where id = $1', [U.manager.id, was])
  const p = (await pull('lead')).meta.popups.find((x) => x.id === id); expect([p.cmd, p.sound]).toEqual([false, null]); expect((await pull('soldier2')).meta.popups.some((x) => x.id === id)).toBe(false)
  const mine = (await rpc(db, U.soldier.claims, 'list_messages', { p_before: null })).find((x) => x.id === id); expect(mine.people.length).toBe(2)
  expect(await code(rpc(db, U.soldier2.claims, 'end_message', { p_id: id }))).toBe('DENIED'); await rpc(db, U.soldier.claims, 'end_message', { p_id: id }); expect((await pull('lead')).meta.popups.some((x) => x.id === id)).toBe(false)
})

const setting = async (u, k, x) => rpc(db, U[u].claims, 'save_setting', { p_key: k, p_base: (await db.query('select version v from app.settings where key = $1', [k])).rows[0].v, p_value: x })
test('ספירת צל״ם: מי שנבחר רואה את כל הספירות, אחרים לא', async () => {
  const mk = async (type) => (await db.query(`insert into app.records (id, kind, title, status, on_date, data, created_by, updated_by) values (gen_random_uuid(), 'report', 'ספירה', 'approved', current_date, jsonb_build_object('report_type', $1::text), $2, $2) returning id`, [type, U.manager.id])).rows[0].id
  const arms = await mk('tzelem'), other = await mk('security'), sees = async (u) => { const v = await rpc(db, U[u].claims, 'visible_index', {}); return [arms in v, other in v] }
  expect(await sees('lead')).toEqual([false, false]); expect(await code(setting('lead', 'tzelem_people', [U.lead.id]))).toBe('DENIED'); expect(await code(setting('manager', 'tzelem_people', {}))).toBe('INVALID')
  await setting('manager', 'tzelem_people', [U.lead.id]); expect(await sees('lead')).toEqual([true, false]); expect(await sees('soldier')).toEqual([false, false])
  // שליטה מלאה בספירות, ורק בהן: עריכה של דוח מאושר, החזרה, אישור ומחיקה
  const ver = async (id) => (await db.query('select version v from app.records where id = $1', [id])).rows[0].v, act = async (u, id, patch) => code(save(u, id, await ver(id), patch))
  expect(await act('lead', arms, { title: 'ספירה שנערכה' })).toBe('OK'); expect(await act('lead', arms, { data: { report_type: 'security' } })).toBe('DENIED'); expect(await act('lead', arms, { team_id: (await db.query('select team_id t from app.profiles where id = $1', [U.lead.id])).rows[0].t })).toBe('DENIED')
  expect(await act('lead', arms, { status: 'returned', data: { review_note: 'חסר' } })).toBe('OK'); expect(await act('lead', arms, { status: 'approved' })).toBe('OK')
  for (const p of [{ title: 'x' }, { status: 'returned' }, { deleted: true }]) expect(await act('lead', other, p)).not.toBe('OK')
  expect(await act('soldier', arms, { title: 'x' })).not.toBe('OK'); const gone = await mk('tzelem'); expect(await act('lead', gone, { deleted: true })).toBe('OK')
  await setting('manager', 'tzelem_people', []); expect(await sees('lead')).toEqual([false, false]); expect(await act('lead', arms, { title: 'y' })).not.toBe('OK')
})

test('לו״ז אישי: כל אחד לעצמו, מפקד לצוות שלו, מנהל לכולם', async () => {
  const ev = { who: U.soldier.id, kind: 'meeting', title: 'פגישה לבדיקה', day: '2027-03-01', from: '09:00', to: '10:00', place: 'משרד', note: '' }
  const put = (u, x = {}, id = randomUUID(), base = 0) => rpc(db, U[u].claims, 'save_event', { p_id: id, p_base: base, p_event: x && { ...ev, ...x } }).then(() => id), list = (u) => rpc(db, U[u].claims, 'list_events', { p_from: '2027-03-01', p_to: '2027-03-07' }), sees = async (u, id) => (await list(u)).find((x) => x.id === id)
  for (const x of [{ title: ' ' }, { kind: 'x' }, { day: '' }, { day: '2027-02-31' }, { from: '25:00' }, { to: '08:00' }, { from: '', to: '10:00' }]) expect(await code(put('soldier', x))).toBe('INVALID')
  expect(await code(put('soldier2'))).toBe('DENIED'); expect(await code(put('soldier', { who: U.lead.id }))).toBe('DENIED'); expect(await code(put('lead', { who: U.soldier2.id }))).toBe('DENIED'); expect(await code(put('deputy'))).toBe('DENIED')
  const own = await put('soldier'), id = await put('lead'); await put('lead', {}, id); await put('manager', { who: U.soldier2.id })
  expect(await sees('soldier', id)).toMatchObject({ edit: false, from: '09:00', to: '10:00' }); expect(await sees('soldier', own)).toMatchObject({ edit: true, by: null }); expect(await sees('soldier2', id)).toBeUndefined(); expect((await sees('lead', own)).edit).toBe(true); expect((await list('manager')).length).toBe(3); expect((await list('lead')).length).toBe(2)
  expect((await inbox('soldier')).filter((x) => x.title === 'אירוע חדש בלו״ז שלך').length).toBe(1)
  expect(await code(put('soldier', {}, id, 1))).toBe('DENIED'); expect(await code(put('soldier', null, id, 1))).toBe('DENIED'); await put('manager', { title: 'שונה' }, id, 1); expect(await code(put('lead', {}, id, 1))).toBe('CONFLICT')
  await put('lead', null, id, 2); expect(await sees('soldier', id)).toBeUndefined(); expect(await code(put('lead', {}, id, 3))).toBe('GONE'); expect((await inbox('soldier')).some((x) => x.title === 'אירוע בלו״ז שלך בוטל')).toBe(true)
  const cal = async (u) => (await db.query(`select w.event from app.profiles p, app.calendar_want(p) w where p.id = $1 and w.event->>'summary' = 'פגישה לבדיקה'`, [U[u].id])).rows.map((x) => x.event)
  expect(await cal('soldier')).toEqual([{ summary: 'פגישה לבדיקה', start: { dateTime: '2027-03-01T09:00:00', timeZone: 'Asia/Jerusalem' }, end: { dateTime: '2027-03-01T10:00:00', timeZone: 'Asia/Jerusalem' } }]); expect(await cal('lead')).toEqual([])
  await expect(db.query('delete from app.events')).rejects.toThrow()
})

test('סיווגים: רק מנהלים ומי שמנהל בחר', async () => {
  const list = (u) => rpc(db, U[u].claims, 'list_clearances', {}), put = (u, x = {}, base = 0) => rpc(db, U[u].claims, 'save_clearance', { p_id: U.soldier.id, p_base: base, p_row: { state: 'ok', level: 'רמה לבדיקה', until: '2028-01-01', note: '', ...x } })
  for (const u of ['lead', 'soldier', 'soldier2', 'deputy', 'reservist']) { expect(await code(list(u))).toBe('DENIED'); expect(await code(put(u))).toBe('DENIED') }
  expect(await code(put('manager', { state: '' }))).toBe('INVALID'); expect(await code(put('manager', { until: '2027-02-31' }))).toBe('INVALID'); await put('manager'); expect(await code(put('manager'))).toBe('CONFLICT')
  for (const u of ['lead', 'deputy']) expect(await code(setting(u, 'clearance_people', [U[u].id]))).toBe('DENIED')
  await setting('manager', 'clearance_people', [U.lead.id]); expect((await list('lead')).find((x) => x.id === U.soldier.id)).toMatchObject({ state: 'ok', level: 'רמה לבדיקה', version: 1 }); await put('lead', { state: 'process' }, 1); expect(await code(list('soldier'))).toBe('DENIED')
  for (const u of ['lead', 'soldier']) expect(JSON.stringify(await pull(u))).not.toMatch('רמה לבדיקה')
  expect(JSON.stringify(await audit('manager', { p_entity: 'clearances' }))).toMatch('רמה לבדיקה'); await setting('manager', 'clearance_people', []); expect(await code(list('lead'))).toBe('DENIED')
})

test('יומן שבוטל: לא מוצע לאף אחד גם כשהסודות מוגדרים', async () => {
  const ready = async () => (await db.query('select app.calendar_ready() r')).rows[0].r, was = (await db.query(`select value from app.private where key = 'calendar_ready'`)).rows[0]?.value
  await db.query(`insert into app.private values ('calendar_ready','true') on conflict (key) do update set value = 'true'`); expect(await ready()).toBe(true)
  await db.query(`insert into app.private values ('calendar_stopped','true')`); expect(await ready()).toBe(false); expect(await code(rpc(db, U.manager.claims, 'calendar_start', {}))).not.toBe('OK')
  await db.query(`delete from app.private where key = 'calendar_stopped'`); await db.query(`update app.private set value = $1 where key = 'calendar_ready'`, [was ?? 'false'])
})

test('מנהל המחלקה מקבל התראה על כל פעולה, חוץ משל הבעלים ושל עצמו, ובלי כפילויות', async () => {
  const boss = (await db.query('select app.manager() m')).rows[0].m, last = async () => Number((await db.query('select coalesce(max(id),0) i from app.notices')).rows[0].i)
  const run = async (f) => { const i = await last(); await f(); return (await db.query('select key k, title t, body b, url u from app.notices where profile_id = $1 and id > $2 order by id', [boss, i])).rows }
  const key = Object.keys(U).find((k) => U[k].id === boss), other = Object.keys(U).find((k) => k === 'soldier'), doc = (u, x = {}) => create(u, { kind: 'doc', title: 'תיעוד לבדיקת התראה', on_date: s.today, ...x })
  const own = (await db.query('select id from app.profiles where owner')).rows.map((x) => x.id); await db.query('update app.profiles set owner = false where owner')
  let rec; const n = await run(async () => { rec = await doc(other) }); expect(n).toHaveLength(1); expect(n[0].t).toMatch(/: הוספה, תיעוד$/); expect(n[0].b).toMatch(/^תיעוד לבדיקת התראה\. \d/); expect(n[0].u).toBe('r/' + rec.id)
  expect(await run(() => doc(key))).toEqual([])
  expect(await run(() => create(other, { kind: 'report', title: 'דוח', on_date: s.today, data: { report_type: 'infra', sections: { 'א': 'ב' } } }))).toHaveLength(1)
  await db.query(`update app.profiles set role = 'manager', owner = true where id = $1`, [U.soldier.id])
  expect(await run(() => doc(other))).toEqual([]); expect(await run(() => create(other, { kind: 'report', title: 'דוח', on_date: s.today, data: { report_type: 'infra', sections: { 'א': 'ב' } } }))).toEqual([])
  await db.query(`update app.profiles set role = 'soldier', owner = false where id = $1`, [U.soldier.id]); await db.query('update app.profiles set owner = true where id = any($1)', [own])
})

test('דיווח תקלה של חייל מגיע למפקד הצוות ולמנהל המחלקה בלבד, פעם אחת', async () => {
  const last = Number((await db.query('select coalesce(max(id),0) i from app.notices')).rows[0].i), boss = (await db.query('select app.manager() m')).rows[0].m
  const r = await create('soldier', { kind: 'doc', title: 'תקלה או חסר: אין חוטים', body: 'אין חוטים', on_date: s.today, data: { fault_report: true } })
  const got = (await db.query('select key k, profile_id p, title t, url u from app.notices where id > $1', [last])).rows
  expect(got.map((x) => x.p).sort()).toEqual([boss, U.lead.id].sort()); expect(got.every((x) => x.k.startsWith('fault:') && x.u === 'r/' + r.id && x.t.startsWith('תקלה או חסר: '))).toBe(true)
})

test('חייל מסיים משימה ופותח אותה שוב, כל עוד לא אושרה', async () => {
  const t = await create('manager', { kind: 'task', title: 'לבדוק', body: 'x', assignees: [U.soldier.id] }), v = async () => (await db.query('select version v from app.records where id = $1', [t.id])).rows[0].v
  expect((await save('soldier', t.id, await v(), { status: 'done', done_date: s.today })).record.status).toBe('done')
  const r = (await save('soldier', t.id, await v(), { status: 'in_progress' })).record; expect([r.status, r.done_date]).toEqual(['in_progress', null])
  await save('soldier', t.id, await v(), { status: 'done', done_date: s.today }); await save('manager', t.id, await v(), { approve: true }); expect(await code(save('soldier', t.id, await v(), { status: 'in_progress' }))).toBe('DENIED')
})

test('סיכום דוחות: יום חמישי ב-20:00, פעם אחת, רק למנהל המחלקה', async () => {
  const got = async (d) => (await db.query(`select profile_id p, body b, url u from app.notices where key = 'repweek:' || $1`, [d])).rows, tick = (t) => db.query('select app.tick($1::timestamp)', [t])
  await db.exec('begin')
  try {
    await db.query(`insert into app.records (id, kind, title, status, on_date, data, created_by, updated_by) values (gen_random_uuid(), 'report', 'צל״ם', 'submitted', '2027-04-05', '{"report_type":"tzelem"}', $1, $1), (gen_random_uuid(), 'report', 'ישן', 'submitted', '2027-04-03', '{"report_type":"infra"}', $1, $1)`, [U.soldier.id])
    await tick('2027-04-07 20:00'); await tick('2027-04-08 19:55'); expect([...await got('2027-04-07'), ...await got('2027-04-08')]).toEqual([])
    await tick('2027-04-08 20:00'); await tick('2027-04-08 20:05'); const boss = (await db.query('select app.manager() m')).rows[0].m
    expect(await got('2027-04-08')).toEqual([{ p: boss, b: 'הוגשו השבוע 1 דוחות. ספירת צל״ם: 1. לא הוגשו: סיור בתשתיות אימון, ספירת מלאי בינוי מבצעי, ניהול אבטחה', u: 'report-week?d=2027-04-08' }])
  } finally { await db.exec('rollback') }
})

test('תוכניות: רק מנהלים רואים ומעדכנים', async () => {
  const id = randomUUID(), list = (u) => rpc(db, U[u].claims, 'list_plans', { p_year: 2027 }), put = (u, x = {}, base = 1) => rpc(db, U[u].claims, 'save_plan', { p_id: id, p_base: base, p_row: { status: 'red', lead: 'מוביל', step: '', due: '2027-05-01', days_done: '3', note: 'חסם לבדיקה', ...x } })
  await db.query(`insert into app.plans (id, year, topic, pos, title) values ($1, 2027, 'נושא', 900, 'תת-נושא לבדיקה')`, [id])
  for (const u of ['lead', 'soldier', 'deputy', 'reservist']) { expect(await code(list(u))).toBe('DENIED'); expect(await code(put(u))).toBe('DENIED') }
  for (const x of [{ status: 'x' }, { due: '2027-02-31' }, { days_done: '-1' }]) expect(await code(put('manager', x))).toBe('INVALID')
  await put('manager'); expect(await code(put('manager'))).toBe('CONFLICT'); expect((await list('manager')).find((x) => x.id === id)).toMatchObject({ topic: 'נושא', status: 'red', due: '2027-05-01', days_done: 3, version: 2 })
  expect(JSON.stringify(await audit('manager', { p_entity: 'plans' }))).toMatch('חסם לבדיקה')
  // כשיש רשימה, גם מנהל שלא נמצא בה לא רואה, ומי שאינו מנהל לא נכנס דרכה
  await db.query(`insert into app.private values ('plans_people', $1)`, [JSON.stringify([U.soldier.id])]); for (const u of ['manager', 'soldier']) { expect(await code(list(u))).toBe('DENIED'); expect(await code(put(u, {}, 2))).toBe('DENIED') }
  await db.query(`update app.private set value = $1 where key = 'plans_people'`, [JSON.stringify([U.manager.id])]); expect(await code(list('manager'))).toBe('OK'); await db.query(`delete from app.private where key = 'plans_people'`)
  await expect(db.query('delete from app.plans')).rejects.toThrow()
})

test('החתמת חיילים שלא מהמחלקה: פרטים חובה, גישה, התראות והחזרה', async () => {
  const team = (await db.query('select team_id t from app.profiles where id = $1', [U.lead.id])).rows[0].t, ink = 'M10 10L50 60L90 20L140 80', G = { num: '8080246', first: 'אורח', last: 'לבדיקה', phone: '052-8080246' }
  const sign = (u, x = {}) => rpc(db, U[u].claims, 'guest_sign', { p_id: randomUUID(), p_team: team, p_guest: G, p_items: [{ title: 'פטיש חוץ', qty: 2 }, { title: 'מסור חוץ', qty: 1 }], p_note: '', p_signature: ink, ...x }), list = (u) => rpc(db, U[u].claims, 'list_guests', { p_team: team }), back = (u, id, items) => rpc(db, U[u].claims, 'guest_return', { p_signout: id, p_items: items })
  expect(await code(sign('manager'))).toBe('DENIED'); expect(await code(setting('lead', 'guest_desks', { [team]: [] }))).toBe('DENIED'); expect(await code(setting('manager', 'guest_desks', { [team]: 'x' }))).toBe('INVALID'); await setting('manager', 'guest_desks', { [team]: [] })
  for (const u of ['soldier', 'soldier2', 'reservist']) for (const f of [sign, list]) expect(await code(f(u))).toBe('DENIED')
  for (const g of [{ num: '12' }, { num: 'abcdefg' }, { first: '' }, { last: ' ' }, { phone: '' }, { phone: '12345' }, { phone: '03-1234567' }]) expect(await code(sign('lead', { p_guest: { ...G, ...g } }))).toBe('INVALID')
  for (const x of [{ p_guest: null }, { p_signature: '' }, { p_items: [] }]) expect(await code(sign('lead', x))).toBe('INVALID')
  const id = randomUUID(); await sign('manager', { p_id: id }); await sign('manager', { p_id: id }); expect(await code(sign('manager', { p_id: id, p_guest: { ...G, num: '1112223' } }))).toBe('CONFLICT')
  const got = (await inbox('lead')).filter((x) => x.title.includes('אורח לבדיקה (לא מהמחלקה)')); expect(got.length).toBe(1); expect(got[0].url).toBe('guests?t=' + team); expect(got[0].body).toMatch('פטיש חוץ')
  const s = (await list('lead')).signouts.find((x) => x.id === id), ids = s.items.map((x) => x.id); expect(s.guest).toEqual({ ...G, phone: '+972528080246' }); expect((await list('lead')).taken['פטיש חוץ']).toBe(2)
  // הפרטים לא יוצאים לשום מקום אחר
  for (const x of ['audit_log', 'notices']) expect((await db.query(`select count(*)::int n from app.${x} y where to_jsonb(y)::text ~ '8080246'`)).rows[0].n).toBe(0)
  for (const u of ['manager', 'lead', 'soldier']) { const l = await rpc(db, U[u].claims, 'list_signouts', {}); expect(l.signouts.some((x) => x.id === id)).toBe(false); expect(JSON.stringify([l, await pull(u)])).not.toMatch('8080246') }
  expect(await code(rpc(db, U.manager.claims, 'return_equipment', { p_signout: id, p_items: ids, p_ok: true }))).toBe('DENIED'); expect(await code(back('soldier', id, ids))).toBe('DENIED')
  await setting('manager', 'guest_desks', { [team]: [U.soldier.id] }); await back('soldier', id, [ids[0]]); expect(await code(back('lead', id, ids))).toBe('CONFLICT'); await back('lead', id, [ids[1]]); expect((await list('soldier')).signouts.find((x) => x.id === id).items.every((x) => x.state === 'back')).toBe(true); expect((await inbox('lead')).some((x) => x.title === 'ציוד הוחזר: אורח לבדיקה')).toBe(true)
  await expect(db.query('delete from app.signout_guests')).rejects.toThrow(); await setting('manager', 'guest_desks', {}); expect(await code(list('manager'))).toBe('DENIED')
})

test('החתמות נפרדות: רק אחראים שנבחרו ומנהלים', async () => {
  const team = (await db.query('select team_id t from app.profiles where id = $1', [U.lead.id])).rows[0].t, ink = 'M10 10L50 60L90 20L140 80'
  const sign = (u, x = {}) => rpc(db, U[u].claims, 'desk_sign', { p_id: randomUUID(), p_team: team, p_holder: U.soldier2.id, p_items: [{ title: 'רובוט לבדיקה', qty: 2 }], p_note: '', p_signature: ink, ...x }), desk = (u) => rpc(db, U[u].claims, 'list_desk', { p_team: team }), list = (u) => rpc(db, U[u].claims, 'list_signouts', {})
  const back = (u, id, items, ok) => rpc(db, U[u].claims, 'return_equipment', { p_signout: id, p_items: items, p_ok: ok })
  expect(await code(sign('manager'))).toBe('DENIED'); expect(await code(setting('soldier', 'sign_desks', { [team]: [U.soldier.id] }))).toBe('DENIED'); for (const x of [[], { [team]: 'x' }]) expect(await code(setting('manager', 'sign_desks', x))).toBe('INVALID')
  await setting('manager', 'sign_desks', { [team]: [U.soldier.id] })
  for (const u of ['lead', 'soldier2', 'deputy', 'reservist']) { expect(await code(desk(u))).toBe('DENIED'); expect(await code(sign(u))).toBe('DENIED') }
  expect(await code(rpc(db, U.soldier2.claims, 'sign_equipment', { p_id: randomUUID(), p_team: team, p_items: [{ title: 'רובוט', qty: 1 }], p_note: '', p_signature: ink }))).toBe('INVALID'); expect((await list('manager')).teams.some((t) => t.id === team)).toBe(false)
  for (const x of [{ p_holder: null }, { p_holder: randomUUID() }, { p_signature: '' }, { p_items: [] }]) expect(await code(sign('soldier', x))).toBe('INVALID')
  const id = randomUUID(); await sign('soldier', { p_id: id }); await sign('soldier', { p_id: id }); expect(await code(sign('soldier', { p_id: id, p_holder: U.lead.id }))).toBe('CONFLICT')
  const s = (await desk('soldier')).signouts.find((x) => x.id === id), items = s.items.map((x) => x.id); expect(s.holder).toBe(U.soldier2.id); expect(s.by).toBe('חייל א׳'); expect((await inbox('soldier2')).some((x) => x.title.startsWith('חתמת על ציוד של'))).toBe(true)
  expect((await list('soldier2')).signouts.find((x) => x.id === id).confirm).toBe(false); expect((await list('manager')).signouts.some((x) => x.id === id)).toBe(false)
  await back('soldier2', id, items, null); expect((await pull('soldier')).meta.signouts).toMatchObject({ confirm: 0, desk: 1 }); expect((await inbox('soldier')).some((x) => x.url === 'desk?t=' + team)).toBe(true)
  expect(await code(back('lead', id, items, true))).toBe('DENIED'); await back('soldier', id, items, true); expect((await desk('manager')).signouts.find((x) => x.id === id).items[0].state).toBe('back')
  await setting('manager', 'sign_desks', {}); expect(await code(desk('soldier'))).toBe('DENIED')
})

test('חייל שנבחר עורך מלאי, רק של הצוות שלו', async () => {
  const teams = (await pull('manager')).meta.teams, T = (n) => teams.find((t) => t.name === n).id, mk = async (team) => (await db.query(`insert into app.records (id, kind, title, status, team_id, data, created_by, updated_by) values (gen_random_uuid(), 'inventory', 'פריט בדיקה', 'ok', $1, '{"type":"fixed","qty":3,"unit":"יחידות"}', $2, $2) returning id`, [T(team), U.manager.id])).rows[0].id
  const mine = await mk('צוות טקסטיל'), other = await mk('צוות סדנה'), rec = (u, id, base, patch) => rpc(db, U[u].claims, 'save_record', { p_id: id, p_base: base, p_patch: patch, p_op: randomUUID(), p_ops: [], p_client_at: null })
  const move = (u, item, qty) => rec(u, randomUUID(), 0, { kind: 'move', title: 'x', body: 'ספירה', on_date: null, data: { item, type: 'count', qty } }), sees = async (u) => { const v = await rpc(db, U[u].claims, 'visible_index', {}); return [mine, other].map((i) => i in v) }
  expect(await sees('soldier')).toEqual([false, false]); expect(await code(move('soldier', mine, 5))).toBe('GONE'); expect(await code(rec('soldier', randomUUID(), 0, { kind: 'inventory', title: 'x', data: { type: 'fixed', qty: 1 } }))).toBe('DENIED')
  const v = async () => (await db.query(`select version v from app.settings where key = 'stock_editors'`)).rows[0].v, put = async (u, x) => rpc(db, U[u].claims, 'save_setting', { p_key: 'stock_editors', p_base: await v(), p_value: x })
  for (const u of ['soldier', 'lead']) expect(await code(put(u, [U[u].id]))).toBe('DENIED'); expect(await code(put('manager', {}))).toBe('INVALID'); await put('manager', [U.soldier.id])
  expect(await sees('soldier')).toEqual([true, false]); expect(await sees('soldier2')).toEqual([false, true].map(() => false))
  await move('soldier', mine, 5); expect((await db.query(`select data->'qty' q from app.records where id = $1`, [mine])).rows[0].q).toBe(5); expect(await code(move('soldier', other, 5))).toBe('GONE')
  const ver = async () => (await db.query('select version v from app.records where id = $1', [mine])).rows[0].v
  await rec('soldier', mine, await ver(), { title: 'שם חדש' }); expect(await code(rec('soldier', mine, await ver(), { team_id: T('צוות סדנה') }))).toBe('DENIED'); expect(await code(rec('soldier', mine, await ver(), { deleted: true }))).toBe('DENIED')
  expect(await code(rec('soldier', randomUUID(), 0, { kind: 'inventory', title: 'x', data: { type: 'fixed', qty: 1 } }))).toBe('INVALID') // מותר, רק חסרה תמונה
  await move('lead', mine, 6); expect(await code(move('lead', other, 6))).toBe('GONE')
  await put('manager', []); expect(await sees('soldier')).toEqual([false, false]); expect(await code(move('soldier', mine, 7))).toBe('GONE')
})

test('צליל לפקודות: רק של הבעלים, ורק אצל מי שנבחר', async () => {
  const send = (u, id = randomUUID()) => rpc(db, U[u].claims, 'send_message', { p_id: id, p_body: 'x', p_all: false, p_teams: [], p_people: [U.soldier.id, U.soldier2.id] }).then(() => id), sound = async (u, id) => (await pull(u)).meta.popups.find((x) => x.id === id).sound
  await db.query('update app.profiles set owner = false where owner'); await db.query('update app.profiles set owner = true where id = $1', [U.manager.id])
  await db.query(`update app.settings set value = jsonb_build_object('sound', 'bugle', 'people', jsonb_build_array($1::text)) where key = 'cmd_sound'`, [U.soldier.id])
  const a = await send('manager'), b = await send('lead').catch(() => null); expect(b).toBe(null)
  expect(await sound('soldier', a)).toBe('bugle'); expect(await sound('soldier2', a)).toBe(null)
  await db.query('update app.profiles set owner = false where owner'); expect(await sound('soldier', a)).toBe(null)
  await rpc(db, U.manager.claims, 'end_message', { p_id: a }); await db.query(`update app.settings set value = '{"people":[],"sound":"horn"}' where key = 'cmd_sound'`)
  expect(await code(rpc(db, U.manager.claims, 'save_setting', { p_key: 'cmd_sound', p_base: 1, p_value: { people: [], sound: 'bell' } }))).toBe('DENIED')
})

test('דוח 1: כל שבת ב-19:30, פעם אחת לכל משתמש פעיל', async () => {
  const n = async () => Number((await db.query(`select count(*) c from app.notices where key like 'doh1:%'`)).rows[0].c), tick = (t) => db.query('select app.tick($1::timestamp)', [t]), all = Number((await db.query(`select count(*) c from app.profiles where active and coalesce(access_until >= '2026-12-26', true)`)).rows[0].c)
  await db.query('begin')
  try {
    await tick('2026-12-25 19:30'); await tick('2026-12-26 19:25'); await tick('2026-12-27 19:30'); expect(await n()).toBe(0)
    await tick('2026-12-26 19:30'); await tick('2026-12-26 19:35'); expect(all).toBeGreaterThan(4); expect(await n()).toBe(all)
    await tick('2027-01-02 19:30'); expect(await n()).toBeGreaterThan(all)
  } finally { await db.query('rollback') }
})

test('דוח צל״ם: כל יום ב-18:00, רק למי שממלא ועוד לא הגיש', async () => {
  const got = async (d) => (await db.query(`select profile_id p from app.notices where key like 'tzelem:' || $1 || ':%'`, [d])).rows.map((x) => x.p), tick = (t) => db.query('select app.tick($1::timestamp)', [t])
  await db.query('begin')
  try {
    await tick('2027-04-01 18:00'); expect(await got('2027-04-01')).toEqual([]) // עוד לא נבחר אף אחד
    await db.query(`update app.settings set value = jsonb_build_array($1::text) where key = 'tzelem_people'`, [U.lead.id])
    await tick('2027-04-02 17:55'); expect(await got('2027-04-02')).toEqual([]); await tick('2027-04-02 18:00'); await tick('2027-04-02 18:05'); expect(await got('2027-04-02')).toEqual([U.lead.id])
    await db.query(`insert into app.records (id, kind, title, status, on_date, data, created_by, updated_by) values (gen_random_uuid(), 'report', 'ספירה', 'submitted', '2027-04-03', '{"report_type":"tzelem"}', $1, $1)`, [U.lead.id])
    await tick('2027-04-03 18:00'); expect(await got('2027-04-03')).toEqual([]); await tick('2027-04-04 18:00'); expect(await got('2027-04-04')).toEqual([U.lead.id])
  } finally { await db.query('rollback') }
})

describe('הודעות מנהלים', () => {
  const send = (u, x, id = randomUUID()) => rpc(db, U[u].claims, 'send_message', { p_id: id, p_body: 'מסדר בשמונה', p_all: false, p_teams: [], p_people: [], ...x }).then(() => id)
  const act = (u, fn, id, x = {}) => rpc(db, U[u].claims, fn, { p_id: id, ...x }), list = (u) => rpc(db, U[u].claims, 'list_messages', { p_before: null }), pop = async (u) => (await pull(u)).meta.popups
  test('קופצת עד אישור, והשולח רואה מי אישר', async () => {
    const id = await send('manager', { p_all: true })
    await send('manager', { p_all: true }, id) // שליחה חוזרת לא מכפילה
    expect((await pop('soldier')).filter((x) => x.id === id)).toMatchObject([{ body: 'מסדר בשמונה', from: 'מנהל לדוגמה' }])
    expect(await pop('reservist')).toEqual([]); expect(await pop('manager')).toEqual([])
    expect((await inbox('soldier')).some((x) => x.url === 'messages' && !x.body.includes('מסדר'))).toBe(true)
    await act('soldier', 'ack_message', id, { p_at: new Date(Date.now() - 6e3).toISOString() }) // נרשם לפי שעון השרת
    expect(await pop('soldier')).toEqual([])
    const m = (await list('manager')).find((x) => x.id === id), who = m.people.find((x) => x.name === 'חייל א׳')
    expect(who.acked_at >= m.at).toBe(true); expect(m.people.find((x) => x.name === 'חייל ב׳').acked_at).toBe(null)
    const own = (await list('soldier')).find((x) => x.id === id); expect([own.people, own.audience]).toEqual([null, null])
    expect(await code(act('manager', 'remind_message', id))).toBe('INVALID')
    for (const u of ['soldier', 'lead']) expect(await code(act(u, 'end_message', id))).toBe('DENIED')
    await act('manager', 'end_message', id); expect(await pop('soldier2')).toEqual([])
  })
  test('מנהל שולח לכולם, מפקד רק לצוות שלו או למנהל המחלקה', async () => {
    const id = (n) => teams.find((t) => t.name === n).id, { teams, head } = (await pull('lead')).meta; expect(head).toBe((await db.query('select app.manager() m')).rows[0].m)
    for (const x of [{ p_all: true }, { p_teams: [id('צוות סדנה')] }, { p_people: [U.soldier2.id] }, { p_people: [U.deputy.id] }, { p_people: [head, U.soldier2.id] }]) expect(await code(send('lead', x))).toBe('DENIED')
    const b = await send('lead', { p_teams: [id('צוות טקסטיל')], p_people: [head] }); for (const u of ['soldier', 'manager']) { expect((await pop(u)).map((x) => x.id)).toEqual([b]); await act(u, 'ack_message', b, { p_at: null }) }
    expect(await pop('soldier2')).toEqual([])
    for (const u of ['deputy', 'reservist']) expect(await code(send(u, { p_people: [U.soldier.id] }))).toBe('DENIED')
    expect(await code(send('manager', {}))).toBe('INVALID'); expect(await code(send('manager', { p_people: [U.soldier.id], p_body: '  ' }))).toBe('INVALID')
    const a = await send('manager', { p_people: [U.soldier.id] })
    expect((await pop('soldier')).map((x) => x.id)).toEqual([a]); expect(await pop('soldier2')).toEqual([])
    expect((await list('soldier2')).some((x) => x.id === a)).toBe(false); expect(await code(act('soldier2', 'ack_message', a, { p_at: null }))).toBe('OK')
    expect((await pop('soldier')).length).toBe(1)
    await db.query(`update app.messages set created_at = now() - interval '1 hour' where id = $1`, [a]); expect(await code(act('lead', 'remind_message', a))).toBe('DENIED'); expect(await code(act('manager', 'remind_message', a))).toBe('OK')
    await act('soldier', 'ack_message', a, { p_at: null }); await expect(db.query('delete from app.messages')).rejects.toThrow()
  })
})

describe('ביקורת', () => {
  test('כל שינוי נרשם עם ערך קודם וחדש, וניתן לשחזור', async () => {
    const t = await create('manager', { kind: 'task', title: 'ביקורת', data: { priority: 'normal' } })
    await save('manager', t.id, 1, { title: 'ביקורת 2', data: { priority: 'high' } })
    await save('manager', t.id, 2, { deleted: true })
    expect(await titles('manager')).not.toContain('ביקורת 2')
    await rpc(db, U.manager.claims, 'restore_record', { p_id: t.id })
    const h = await rpc(db, U.manager.claims, 'record_history', { p_id: t.id })
    expect(h.map((x) => x.action)).toEqual(['restore', 'delete', 'update', 'create'])
    expect(h[2].old).toEqual({ title: 'ביקורת', 'data.priority': 'normal' })
    expect(h[2].new).toEqual({ title: 'ביקורת 2', 'data.priority': 'high' })
    expect(h[2].actor_name).toBe('מנהל לדוגמה')
  })
  test('חיפוש וסינון, למורשים בלבד', async () => {
    expect((await audit('manager', { p_q: 'ביקורת 2', p_action: 'delete' })).length).toBe(1)
    expect((await audit('manager', { p_entity: 'profiles', p_action: 'disable' })).length).toBe(3)
    expect(await code(audit('soldier'))).toBe('DENIED')
  })
  test('שינוי הגדרה נרשם, והתנגשות מזוהה', async () => {
    await rpc(db, U.manager.claims, 'save_setting', { p_key: 'work_types', p_base: 1, p_value: ['א'] })
    expect(await code(rpc(db, U.manager.claims, 'save_setting', { p_key: 'work_types', p_base: 1, p_value: ['ב'] }))).toBe('CONFLICT')
    expect((await audit('manager', { p_entity: 'settings', p_action: 'update' }))[0].new.value).toEqual(['א'])
  })
  test('היומן והפריטים חסינים ממחיקה', async () => {
    for (const q of ['delete from app.audit_log', `update app.audit_log set actor_name='x'`, 'truncate app.audit_log', 'delete from app.records'])
      await expect(db.query(q)).rejects.toThrow()
  })
})

describe('Google Calendar', () => {
  test('חיבור, סנכרון של שינויים בלבד, מידע רגיש, תקלות וניתוק', async () => {
    const SCOPE = 'https://www.googleapis.com/auth/calendar.app.created', key = (await db.query(`select value v from app.private where key = 'cron_key'`)).rows[0].v
    const cals = new Map(); let log = [], down = 0, revoked = false, scope = SCOPE, n = 0, own = [], lists = null, extra = {}
    const e = { rpc: (f, a) => rpc(db, {}, f, a, 'service_role'), client: 'cid', secret: 'sec', self: 'https://x.test/functions/v1/calendar', fetch: async (u, i = {}) => {
      const x = new URL(u), p = x.pathname.split('/').slice(4).map(decodeURIComponent), j = (s, b) => new Response(b === undefined ? null : JSON.stringify(b), { status: s }), b = typeof i.body === 'string' ? JSON.parse(i.body) : null
      log.push(`${i.method} ${x.pathname}`)
      if (x.pathname === '/token') return revoked ? j(400, { error: 'invalid_grant' }) : j(200, { access_token: 'at', refresh_token: 'RT-SECRET', scope })
      if (x.pathname === '/revoke') return j(200, {})
      if (down) return j(down, {})
      if (!p[0]) { cals.set('c' + ++n, new Map()); return j(200, { id: 'c' + n }) }
      if (x.pathname.endsWith('/calendarList')) return lists ? j(200, { items: lists }) : j(403, {})
      if (extra[p[0]]) return j(200, { items: extra[p[0]] }); if (p[0] === 'hol' || p[0].includes('#')) throw new Error('לא אמור להיקרא')
      if (p[0] === 'primary' || p[0] === 'me@x.test') { expect(i.method).toBe('GET'); expect(x.searchParams.get('timeZone')).toBe('Asia/Jerusalem'); return x.searchParams.get('pageToken') ? j(200, { items: own.slice(1) }) : j(200, { items: own.slice(0, 1), nextPageToken: 'p2' }) }
      const c = cals.get(p[0]); if (!c) return j(404, {})
      if (!p[1]) { if (i.method === 'DELETE') { cals.delete(p[0]); return j(204) } return j(200, { id: p[0] }) }
      if (i.method === 'POST') { if (c.has(b.id)) return j(409, {}); expect(b.id).toMatch(/^[a-v0-9]{5,}$/); c.set(b.id, b); return j(200, b) }
      if (!c.has(p[2])) return j(i.method === 'DELETE' ? 410 : 404, {})
      if (i.method === 'DELETE') { c.delete(p[2]); return j(204) } c.set(p[2], b); return j(200, b) } }
    const meta = async (u) => (await pull(u)).meta.calendar, start = (u) => rpc(db, U[u].claims, 'calendar_start', {}), go = async (u, q = { code: 'k' }) => finish(e, new URLSearchParams({ state: await start(u), ...q })), names = (c) => [...cals.get(c).values()].map((x) => x.summary)
    expect(await meta('soldier')).toEqual({ ready: false, state: 'none', reads: false, account: null }); expect(await code(start('soldier'))).toBe('INVALID')
    await expect(work(e, 'bad')).rejects.toThrow(); await work({ ...e, secret: '' }, key); expect((await meta('soldier')).ready).toBe(false); await work(e, key); expect((await meta('soldier')).ready).toBe(true)
    for (const f of ['calendar_work', 'calendar_claim', 'calendar_link', 'calendar_done']) await expect(rpc(db, U.manager.claims, f, {})).rejects.toThrow()
    const u = new URL(startUrl(e, 'st')); expect(u.searchParams.get('scope')).toBe(SCOPE + ' https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly'); expect(u.searchParams.get('access_type')).toBe('offline')
    // משימה עם שעה, רגישה, ופגישה
    const t = randomUUID(), hid = randomUUID(), meet = randomUUID()
    await save('manager', t, 0, { kind: 'task', title: 'בדיקת יומן', body: 'פרטים פנימיים', assignees: [U.soldier.id], due_date: s.day(2), data: { due_time: '14:30' } })
    await save('manager', hid, 0, { kind: 'task', title: 'סודי ליומן', body: 'סוד', assignees: [U.soldier.id], due_date: s.day(2), sensitive: true })
    await save('manager', meet, 0, { kind: 'meeting', title: 'פגישת יומן', on_date: s.day(3), assignees: [U.soldier.id], data: {} })
    await rpc(db, U.manager.claims, 'save_muster', { p_id: randomUUID(), p_base: 0, p_title: 'מסדר יומן', p_dow: 4, p_at: '09:00', p_remind: '08:00', p_takers: [U.lead.id], p_report_to: U.manager.id, p_active: true })
    // ביטול, קישור משומש, הרשאה חסרה
    expect(await go('soldier', { error: 'access_denied' })).toBe('no'); const once = await start('soldier'); expect(await finish(e, new URLSearchParams({ state: 'nope', code: 'k' }))).toBe('bad')
    scope = 'openid'; expect(await finish(e, new URLSearchParams({ state: once, code: 'k' }))).toBe('no'); scope = SCOPE; expect(await finish(e, new URLSearchParams({ state: once, code: 'k' }))).toBe('bad'); expect(cals.size).toBe(0)
    expect(await go('soldier')).toBe('ok'); expect(await meta('soldier')).toEqual({ ready: true, state: 'on', reads: false, account: null })
    const all = names('c1'); expect(all).toEqual(expect.arrayContaining(['משימה: בדיקת יומן', 'פגישה: פגישת יומן', 'מסדר יומן'])); expect(all.join()).not.toMatch('סודי'); expect(JSON.stringify([...cals.get('c1').values()])).not.toMatch('פרטים פנימיים')
    const by = (x) => [...cals.get('c1').values()].find((y) => y.summary.includes(x)); expect(by('בדיקת יומן').start).toEqual({ dateTime: s.day(2) + 'T14:30:00', timeZone: 'Asia/Jerusalem' })
    expect(by('פגישת יומן')).toMatchObject({ start: { date: s.day(3) }, end: { date: s.day(4) } }); expect(by('מסדר יומן')).toMatchObject({ recurrence: ['RRULE:FREQ=WEEKLY'], start: { dateTime: '2026-12-24T09:00:00' } })
    // בלי שינוי לא פונים ל-Google בכלל
    log = []; await work(e, key); expect(log).toEqual([])
    const rec = async (id) => (await pull('manager')).records.find((r) => r.id === id)
    await save('manager', t, (await rec(t)).version, { title: 'שם חדש', due_date: s.day(5) }); down = 503; expect((await work(e, key)).failed).toBe(1); down = 0
    log = []; await work(e, key); expect(log).toEqual([]) // ממתין לפני ניסיון חוזר
    await db.query('update app.calendar_links set retry_at = now()'); await work(e, key); expect(by('שם חדש').start.dateTime).toBe(s.day(5) + 'T14:30:00'); expect(all.length).toBe(names('c1').length)
    await save('manager', meet, (await rec(meet)).version, { sensitive: true }); await save('manager', t, (await rec(t)).version, { status: 'cancelled' }); await work(e, key); expect(names('c1').join()).not.toMatch(/שם חדש|פגישת יומן/)
    // הרשאה שבוטלה, וחיבור מחדש לאותו יומן
    await db.query(`update app.calendar_events set hash = 'x' where profile_id = $1`, [U.soldier.id]); revoked = true; await work(e, key); revoked = false; expect((await meta('soldier')).state).toBe('lost')
    expect((await db.query(`select 1 from app.notices where key like 'callost:%' and profile_id = $1`, [U.soldier.id])).rows.length).toBe(1)
    expect(await go('soldier')).toBe('ok'); expect(cals.size).toBe(1)
    // ניתוק מוחק את היומן, ומחיקה ידנית מנתקת
    await rpc(db, U.soldier.claims, 'calendar_off', {}); await work(e, key); expect(cals.has('c1')).toBe(false); expect((await meta('soldier')).state).toBe('off')
    expect(await go('soldier')).toBe('ok'); cals.delete('c2'); await db.query(`update app.calendar_events set hash = 'x' where profile_id = $1`, [U.soldier.id]); await work(e, key); expect((await meta('soldier')).state).toBe('off')
    // מי שהושבת מאבד את היומן, ודילוג לא מנתק
    await rpc(db, U.soldier2.claims, 'calendar_skip', {}); expect((await meta('soldier2')).state).toBe('skip'); expect(await go('soldier2')).toBe('ok'); await rpc(db, U.soldier2.claims, 'calendar_skip', {}); expect((await meta('soldier2')).state).toBe('on')
    await db.query('update app.profiles set active = false where id = $1', [U.soldier2.id]); await work(e, key); expect(cals.size).toBe(0); await db.query('update app.profiles set active = true where id = $1', [U.soldier2.id])
    expect((await db.query('select count(*)::int n from app.calendar_links where token is not null')).rows[0].n).toBe(0)
    for (const x of ['audit_log', 'notices']) expect((await db.query(`select count(*)::int n from app.${x} y where to_jsonb(y)::text like '%RT-SECRET%'`)).rows[0].n).toBe(0)
    // מ-Google לאפליקציה: רק מי שנפתח לו, הפרטים רק לבעל היומן, ולמפקד "תפוס"
    await db.query(`insert into app.private values ('calendar_people', $1)`, [JSON.stringify([U.soldier.id])]); expect((await meta('soldier')).ready).toBe(true); expect((await meta('soldier2')).ready).toBe(false); expect(await code(start('soldier2'))).toBe('INVALID')
    const at = (d, h) => ({ dateTime: `${d}T${h}:00+02:00` }), see = async (w) => (await rpc(db, U[w].claims, 'list_events', { p_from: s.day(1), p_to: s.day(6) })).filter((x) => x.kind === 'google')
    own = [{ summary: 'רופא פרטי', start: at(s.day(1), '16:00'), end: at(s.day(1), '17:30') }, { summary: 'פנוי', transparency: 'transparent', start: { date: s.day(2) }, end: { date: s.day(3) } }, { status: 'cancelled', summary: 'בוטל', start: { date: s.day(2) }, end: { date: s.day(3) } }]
    scope = SCOPE + ' https://www.googleapis.com/auth/calendar.events.readonly'; expect(await go('soldier')).toBe('ok'); expect((await meta('soldier')).reads).toBe(true)
    expect((await see('soldier')).map((x) => [x.title, x.day, x.from, x.to, x.edit])).toEqual([['רופא פרטי', s.day(1), '16:00', '17:30', false], ['פנוי', s.day(2), null, null, false]])
    for (const w of ['lead', 'manager']) { const l = await see(w); expect(l.map((x) => [x.title, x.from])).toEqual([['תפוס', '16:00']]); expect(JSON.stringify(l)).not.toMatch('רופא') } expect(await see('soldier2')).toEqual([])
    // סנכרון מיידי: לעצמי, או מפקד לחייל שלו
    const now = (w, who = null) => rpc(db, U[w].claims, 'calendar_now', { p_who: who }); expect(await now('soldier')).toBe(U.soldier.id); expect(await now('soldier')).toBe(null); expect(await now('lead', U.soldier.id)).toBe(U.soldier.id); expect(await now('soldier2', U.soldier.id)).toBe(null); expect(await now('lead')).toBe(null)
    log = []; await work(e, key); expect(log).toEqual([]); own = []; await db.query(`update app.calendar_links set pulled_at = now() - interval '10 minutes' where profile_id = $1`, [U.soldier.id]); await work(e, key); expect(await see('soldier')).toEqual([])
    own = [{ summary: 'רופא פרטי', start: at(s.day(1), '16:00'), end: at(s.day(1), '17:30') }]; await db.query(`update app.calendar_links set pulled_at = null where profile_id = $1`, [U.soldier.id]); await work(e, key); expect((await see('soldier')).length).toBe(1)
    // כל היומנים שמוצגים: בלי כפילויות, בלי חגים ומוסתרים, ויומן משותף לצפייה לא נחשב תפוס
    own = [{ iCalUID: 'a', summary: 'ראשי', start: at(s.day(1), '08:00'), end: at(s.day(1), '09:00') }]; lists = [{ id: 'fam', accessRole: 'owner' }, { id: 'me@x.test', primary: true, accessRole: 'owner' }, { id: 'team', selected: true, accessRole: 'reader' }, { id: 'hol', accessRole: 'reader' }, { id: 'he.x#holiday@group.v', selected: true, accessRole: 'reader' }]
    extra = { fam: [{ ...own[0] }, { iCalUID: 'b', summary: 'משפחה', start: at(s.day(1), '10:00'), end: at(s.day(1), '11:00') }], team: [{ iCalUID: 'c', summary: 'של מישהו אחר', start: at(s.day(1), '12:00'), end: at(s.day(1), '13:00') }] }
    expect(await go('soldier')).toBe('ok'); expect((await meta('soldier')).account).toBe('me@x.test'); expect((await see('soldier')).map((x) => x.title)).toEqual(['ראשי', 'משפחה', 'של מישהו אחר']); expect((await see('lead')).map((x) => [x.title, x.from])).toEqual([['תפוס', '08:00'], ['תפוס', '10:00']]); expect(JSON.stringify(await pull('manager'))).not.toMatch('me@x.test')
    await rpc(db, U.soldier.claims, 'calendar_off', {}); expect((await meta('soldier')).account).toBe(null); expect(await see('soldier')).toEqual([]); await work(e, key); expect((await db.query('select count(*)::int n from app.google_events')).rows[0].n).toBe(0); expect((await meta('soldier')).reads).toBe(false)
    await db.query(`delete from app.private where key = 'calendar_people'`)
    // חציית חצות, כמה ימים, ודחייה
    const b = { title: 'x', busy: true }; expect(split({ summary: 'x', start: at('2027-01-01', '22:00'), end: at('2027-01-03', '02:00') })).toEqual([{ ...b, day: '2027-01-01', from: '22:00', to: null }, { ...b, day: '2027-01-02', from: null, to: null }, { ...b, day: '2027-01-03', from: '00:00', to: '02:00' }])
    expect(split({ summary: 'x', start: at('2027-01-01', '22:00'), end: at('2027-01-02', '00:00') }).length).toBe(1); expect(split({ start: { date: '2027-01-31' }, end: { date: '2027-02-02' } }).map((x) => x.day)).toEqual(['2027-01-31', '2027-02-01']); expect(split({ start: { date: '2027-01-31' }, end: { date: '2027-02-02' }, attendees: [{ self: true, responseStatus: 'declined' }] })).toEqual([])
    await db.query(`update app.musters set active = false where title = 'מסדר יומן'`)
  })
})

describe('פרופיל מלא', () => {
  const more = (u, p) => rpc(db, U[u].claims, 'person_more', { p_id: U[p].id })
  test('בקשות לעגלה ולכרטיס נסיעה סגורות לכולם', async () => {
    for (const u of ['soldier', 'manager']) await expect(rpc(db, U[u].claims, 'ask_request', { p_id: randomUUID(), p_kind: 'cart', p_day: s.today, p_at: '10:30', p_place: '', p_note: '' })).rejects.toThrow(/permission denied/)
  })
  test('מנהל לכולם, מפקד לצוות שלו, חייל לעצמו', async () => {
    const x = await more('lead', 'soldier'); expect(x.gear.length).toBeGreaterThan(0); expect(x.musters).toHaveProperty('absent')
    expect(await code(more('manager', 'soldier2'))).toBe('OK'); expect(await code(more('soldier', 'soldier'))).toBe('OK')
    expect(await code(more('lead', 'soldier2'))).toBe('DENIED'); expect(await code(more('soldier', 'lead'))).toBe('DENIED'); expect(await code(more('reservist', 'soldier'))).toBe('DENIED')
  })
})

describe('בעלים', () => {
  const row = async (id) => (await db.query('select * from app.profiles where id = $1', [id])).rows[0]
  const v = async () => (await db.query(`select version v from app.settings where key = 'app'`)).rows[0].v
  const base = { title: 'המחלקה', banner: '', names: { people: 'החיילים' }, who: { gantt: 'manager' }, order: ['people'] }
  const put = async (u, x) => rpc(db, U[u].claims, 'save_setting', { p_key: 'app', p_base: await v(), p_value: x })
  test('רק הבעלים משנה מנהלים ועורך את האפליקציה', async () => {
    // לפני שנקבעו בעלים, כל מנהל ממנה מנהלים, ואף אחד לא עורך את האפליקציה
    let l = await row(U.lead.id); await saveUser('manager', U.lead.id, l.version, { role: 'manager' }); expect(await code(put('manager', base))).toBe('DENIED')
    await db.query('select app.make_owner($1)', [U.lead.id]); const boss = await row(U.manager.id); l = await row(U.lead.id)
    expect((await pull('lead')).meta.me.owner).toBe(true); expect((await pull('soldier')).meta.settings.app.value.names).toEqual({})
    // מנהל רגיל לא נוגע בבעלים ולא ממנה מנהלים, אבל עורך את עצמו
    for (const f of ['disconnect_user', 'reset_login_code', 'access_target', 'make_invite']) expect(await code(rpc(db, U.manager.claims, f, { p_id: U.lead.id }))).toBe('DENIED')
    expect(await code(saveUser('manager', U.lead.id, l.version, { job: 'x' }))).toBe('DENIED')
    const s2 = await row(U.soldier2.id); expect(await code(saveUser('manager', U.soldier2.id, s2.version, { role: 'manager' }))).toBe('DENIED'); expect(await code(saveUser('manager', U.soldier2.id, s2.version, { owner: true, job: 'נגר' }))).toBe('OK'); expect((await row(U.soldier2.id)).owner).toBe(false)
    expect(await code(saveUser('manager', randomUUID(), 0, { full_name: 'מנהל חדש', role: 'manager', phone: '0521112233' }))).toBe('DENIED')
    expect(await code(saveUser('manager', U.manager.id, boss.version, { job: 'מנהל' }))).toBe('OK')
    // הבעלים כן, אבל לא יכול להוריד את עצמו
    expect(await code(saveUser('lead', U.manager.id, (await row(U.manager.id)).version, { job: 'ראש' }))).toBe('OK'); expect(await code(rpc(db, U.lead.claims, 'access_target', { p_id: U.manager.id }))).toBe('OK')
    for (const x of [{ role: 'soldier' }, { active: false }]) expect(await code(saveUser('lead', U.lead.id, l.version, x))).toBe('INVALID')
    // עריכת האפליקציה
    for (const u of ['manager', 'soldier']) expect(await code(put(u, base))).toBe('DENIED')
    for (const x of [{ ...base, names: { people: 'x'.repeat(41) } }, { ...base, who: { gantt: 'all' } }, { ...base, order: [1] }, { ...base, names: [] }, {}]) expect(await code(put('lead', x))).toBe('INVALID')
    await put('lead', base); expect((await pull('soldier')).meta.settings.app.value).toEqual(base)
    // התראות שמיועדות למנהל אחד הולכות למנהל המחלקה ולא לבעלים
    await db.query('update app.profiles set head = true where id = $1', [U.manager.id]); expect((await db.query('select app.manager() m')).rows[0].m).toBe(U.manager.id)
    expect(await code(rpc(db, U.lead.claims, 'make_owner', { p_id: U.lead.id }))).not.toBe('OK')
  })
})
