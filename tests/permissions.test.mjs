import { beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import pptx from 'pptxgenjs'
import { metrics } from '../src/lib/metrics.ts'
import { sendWeek } from '../supabase/functions/jobs/core.ts'
import { addPhoto, claimsFor, createDb, rpc, seed, seePhoto } from '../dev/db.mjs'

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
  test('תזכורת יומית, תזכורת שנייה והתראה למנהל, בלי כפילויות', async () => {
    await setting('alerts', { daily_report_people: [U.soldier.id, U.lead.id] })
    expect(await at(thu + ' 10:00')).toEqual([])
    expect((await at(thu + ' 16:31')).map((n) => n.p).sort()).toEqual([U.soldier.id, U.lead.id].sort())
    expect((await at(thu + ' 16:40')).filter((n) => n.key.startsWith('daily')).length).toBe(2)
    await create('soldier', { kind: 'report', title: 'יומי', on_date: thu, data: { report_type: 'daily' } })
    const late = (await at(thu + ' 19:05')).filter((n) => /^daily[23]/.test(n.key)).map((n) => n.p)
    expect(late).toEqual([U.lead.id, U.manager.id])
    expect((await at('2031-01-10 19:05')).filter((n) => n.key.includes('2031-01-10'))).toEqual([]) // שישי
  })
  test('יום חמישי: טיוטה, הודעה, ואז שליחה אחת', async () => {
    const rows = () => db.query(`select id, data, sensitive from app.records where data->'dept' = 'true' and on_date = $1`, [thu]).then((r) => r.rows)
    expect((await rows()).length).toBe(1) // נוצר כבר בבדיקה הקודמת, אחרי שעת ההכנה
    await at(thu + ' 15:05')
    expect((await db.query('select count(*)::int n from app.week_sends')).rows[0].n).toBe(1)
    const [w] = await rows()
    expect(w.sensitive).toBe(true)
    await sendWeek(env, w.id, null)
    await at(thu + ' 15:10')
    expect((await db.query('select count(*)::int n from app.week_sends')).rows[0].n).toBe(0)
    expect((await rows())[0].data.sent_to).toEqual(['manager@example.com'])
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
  const target = (n) => rpc(db, {}, 'name_target', { p_name: n }, 'service_role')
  test('רק מי שסומן, ורק בשם הפרטי', async () => {
    const id = randomUUID()
    await saveUser('manager', id, 0, { full_name: 'בדיקה כהן', role: 'soldier', name_login: true })
    expect((await target(' בדיקה ')).id).toBe(id)
    for (const n of ['כהן', 'בדיקה כהן', '', '%', 'מנהל', 'חייל']) expect((await target(n)).error).toMatch('לא מוכר')
    expect(await code(saveUser('manager', randomUUID(), 0, { full_name: 'בדיקה לוי', role: 'soldier', name_login: true }))).toBe('INVALID')
    expect(await code(saveUser('manager', randomUUID(), 0, { full_name: 'בלי טלפון', role: 'soldier' }))).toBe('INVALID')
    await saveUser('manager', id, 1, { active: false })
    expect((await target('בדיקה')).id).toBeUndefined()
  })
  test('ניסיונות מוגבלים, ואין גישה מהדפדפן', async () => {
    await expect(rpc(db, U.soldier.claims, 'name_target', { p_name: 'x' })).rejects.toThrow(/permission denied/)
    for (let i = 0; i < 30; i++) await target('ניחוש')
    expect((await target('דוגמה')).error).toMatch('יותר מדי')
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
    expect((await audit('manager', { p_entity: 'profiles', p_action: 'disable' })).length).toBe(2)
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
