import { beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { addPhoto, claimsFor, createDb, rpc, seed, seePhoto } from '../dev/db.mjs'

let db, s, U
const pull = (u) => rpc(db, U[u].claims, 'sync_pull', { p_cursor: 0, p_meta: '' })
const titles = async (u) => (await pull(u)).records.map((r) => r.title)
const save = (u, id, base, patch, op = randomUUID(), ops = []) =>
  rpc(db, U[u].claims, 'save_record', { p_id: id, p_base: base, p_patch: patch, p_op: op, p_ops: ops, p_client_at: null })
const create = async (u, patch) => (await save(u, randomUUID(), 0, patch)).record
const saveUser = (u, id, base, patch) => rpc(db, U[u].claims, 'save_user', { p_id: id, p_base: base, p_patch: patch })
const audit = (u, a = {}) => rpc(db, U[u].claims, 'search_audit', { p_q: null, p_actor: null, p_entity: null, p_action: null, p_from: null, p_to: null, p_before: null, ...a })
const code = (p) => p.then(() => 'OK', (e) => e.hint ?? e.message)

beforeAll(async () => { db = await createDb(); s = await seed(db); U = s.users })

describe('צפייה', () => {
  test('חייל רואה רק את שלו', async () => {
    const own = ['כיסוי לציוד קשר', 'החלפת רוכסנים', 'תפירת כיסים לאפודים', ...Array(4).fill('ייצור נרתיקים')]
    expect((await titles('soldier')).sort()).toEqual(['גזירת בד לנרתיקים', 'תיקון 12 אפודים', 'תיקון תיקי נשיאה', ...own].sort())
    expect(await titles('soldier2')).toEqual(['ספירת ציוד בסדנה'])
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
    await save('manager', id, 0, { kind: 'task', title: 'א' }, op)
    expect((await save('manager', id, 0, { kind: 'task', title: 'א' }, op)).record.version).toBe(1)
    expect((await save('manager', id, 0, { kind: 'task', title: 'ב' }, randomUUID(), [op])).record.title).toBe('ב')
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
    expect((await audit('manager', { p_entity: 'profiles', p_action: 'disable' })).length).toBe(1)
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
