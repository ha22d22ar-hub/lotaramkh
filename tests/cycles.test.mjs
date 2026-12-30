import { beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { addPhoto, createDb, rpc, seed, seedCycles, seePhoto } from '../dev/db.mjs'

let db, s, U, P, C
const q = async (sql, a = []) => (await db.query(sql, a)).rows
const as = (u, fn, a = {}) => rpc(db, U[u].claims, fn, a)
const code = (p) => p.then(() => 'OK', (e) => e.hint ?? e.message)
const board = (u) => as(u, 'list_cycles')
const run = async (key, n = 0) => (await q(`select *, due::text d, slot::text s from app.cycle_runs where cycle_id = $1 order by slot`, [C[key]]))[n]
const act = async (u, r, what, note = '', files = []) => as(u, 'act_cycle', { p_id: r.id, p_base: (await q('select version from app.cycle_runs where id = $1', [r.id]))[0].version, p_do: what, p_note: note, p_files: files })
const tick = (day, time = '09:00') => db.query(`select app.tick_cycles($1::timestamp)`, [`${day} ${time}`])
const notes = async (u, r) => (await q(`select key, title, body from app.notices where profile_id = $1 and url = $2 and key not like 'cyclate%' order by id`, [U[u].id, 'cycles/' + r.id]))
const meta = async (u) => (await as(u, 'sync_pull', { p_cursor: 0, p_meta: '' })).meta.cycles
const next = async (every, first, after) => (await q(`select app.cycle_next($1,$2,$3)::text d`, [every, first, after]))[0].d
const row = async (key) => (await board('lead')).cycles.find((c) => c.id === C[key])

beforeAll(async () => { db = await createDb(); s = await seed(db); U = s.users; ({ P, C } = await seedCycles(db, s)) })

describe('מועדים', () => {
  test('כל תדירות מחושבת מהתאריך הראשון', async () => {
    expect(await next('week', '2027-01-06', '2027-01-06')).toBe('2027-01-13')
    expect(await next('week2', '2027-01-07', '2027-01-20')).toBe('2027-01-21')
    expect(await next('week3', '2027-01-06', '2027-01-27')).toBe('2027-02-17')
    expect(await next('month', '2027-01-04', '2027-01-31')).toBe('2027-02-04')
    expect(await next('quarter', '2027-01-10', '2027-01-10')).toBe('2027-04-10')
    expect(await next('month', '2027-01-04', '2026-12-01')).toBe('2027-01-04')
  })
  test('31 בחודש לא נודד אחרי פברואר', async () => {
    expect(await next('month', '2027-01-31', '2027-01-31')).toBe('2027-02-28')
    expect(await next('month', '2027-01-31', '2027-02-28')).toBe('2027-03-31')
    expect(await next('quarter', '2026-11-30', '2027-02-28')).toBe('2027-05-30')
  })
  test('מופע נוצר פעם אחת גם אם רץ שוב', async () => {
    const n = async () => (await q('select count(*)::int n from app.cycle_runs'))[0].n, a = await n()
    await db.query('select app.make_runs(app.today())'); expect(await n()).toBe(a)
  })
})

describe('מי רואה מה', () => {
  test('כל אחד רק את התפקיד שלו, מפקד ומנהל הכול', async () => {
    expect((await board('soldier')).cycles.map((c) => c.title).sort()).toEqual(['דוח סיור', 'שטיפת רכבים'].sort())
    expect((await board('deputy')).cycles.map((c) => c.title).sort()).toEqual(['דוח חודשי', 'שיחה רחבה'].sort())
    expect((await board('manager')).cycles).toHaveLength(7); expect((await board('lead')).cycles).toHaveLength(7)
    expect((await board('soldier')).posts).toEqual([])
    expect(await meta('soldier')).toMatchObject({ all: false, admin: false, ok: false }); expect(await meta('soldier2')).not.toBeNull()
  })
  test('שם התפקיד ושם מי שמחזיק בו', async () => { expect((await row('monthly')).owner_text).toBe('לשכה (סגנית לדוגמה)'); expect((await row('tour')).owner_text).toBe('סיורים (כל הצוות)') })
  test('בלי תפקיד אין גישה, והניסיון נרשם', async () => {
    const r = await run('monthly'); expect((await as('soldier', 'get_cycle_run', { p_id: r.id })).denied).toBeTruthy()
    expect((await act('soldier', r, 'send')).denied).toBeTruthy(); expect((await act('deputy', r, 'ok')).denied).toBeTruthy(); expect((await act('lead', r, 'send')).denied).toBeTruthy()
    expect((await q(`select by_name from app.cycle_log where run_id = $1 and action = 'blocked' order by id`, [r.id])).map((x) => x.by_name)).toEqual(['חייל א׳', 'חייל א׳', 'סגנית לדוגמה', 'מפקד צוות טקסטיל'])
    expect((await run('monthly')).state).toBe('open')
  })
  test('רק מנהל האפליקציה משנה תפקידים, פריטים ומועדים', async () => {
    const r = await run('cars'), c = await row('cars')
    for (const u of ['manager', 'deputy', 'soldier']) {
      expect(await code(as(u, 'save_post', { p_id: P.cars, p_base: 1, p_name: 'רכבים', p_holder: U[u].id, p_team: null }))).toBe('DENIED')
      expect(await code(as(u, 'save_cycle', { p_id: C.cars, p_base: c.version, p_row: { title: 'אחר' } }))).toBe('DENIED')
      expect(await code(as(u, 'move_cycle_run', { p_id: r.id, p_base: r.version, p_due: s.day(5) }))).toBe('DENIED')
    }
  })
})

describe('התראות', () => {
  test('רכבים: אחראי שבוע, שלושה ימים וביום עצמו; מאשר ביום עצמו עם המצב', async () => {
    const r = await run('cars', 1); await q(`select 1`)
    for (const n of [7, 6, 3, 1, 0]) { await tick(s.day(14 - n)); await tick(s.day(14 - n)) }
    expect((await notes('soldier', r)).map((x) => x.title)).toEqual(['שטיפת רכבים: בעוד שבוע', 'שטיפת רכבים: בעוד 3 ימים', 'שטיפת רכבים: היום'])
    const b = await notes('manager', r); expect(b).toHaveLength(1); expect(b[0].body).toContain('עוד לא סומן שבוצע'); expect(b[0].body).toContain('רכבים (חייל א׳)')
  })
  test('לא לפני שעת ההתראה', async () => {
    const r = await run('monthly', 0); await tick(s.day(0), '07:59'); expect(await notes('deputy', r)).toEqual([]); await tick(s.day(0), '08:00'); expect((await notes('deputy', r))[0].title).toBe('דוח חודשי: בעוד 3 ימים')
  })
  test('שיחה רחבה: גם למפקד וגם ללשכה, והלשכה מסמנת', async () => {
    const r = await run('talk'); await tick(s.day(0))
    expect(await notes('manager', r)).toHaveLength(1); expect((await notes('deputy', r))[0].body).toContain('נקבע זמן בלו״ז')
    expect((await act('manager', r, 'help')).denied).toBeTruthy(); expect(await act('deputy', r, 'help')).toEqual({})
    expect((await notes('manager', r)).at(-1).title).toBe('טופל: שיחה רחבה'); expect((await board('manager')).runs.find((x) => x.id === r.id).help_by).toBe('סגנית לדוגמה')
    expect(await code(act('deputy', r, 'help'))).toBe('INVALID')
  })
  test('פריט רגיש לא מופיע בשם בהתראה', async () => { const r = await run('ammo', 1); await tick((await q(`select ($1::date - 7)::text d`, [r.d]))[0].d); expect((await notes('soldier2', r))[0].title).toMatch(/^דוח רגיש/) })
})

describe('הגשה, אישור ואיחור', () => {
  test('הגשה לא סוגרת. רק אישור סוגר, עם שם ושעה', async () => {
    const r = await run('cars'); expect(await code(act('manager', r, 'ok'))).toBe('INVALID')
    expect(await act('soldier', r, 'send', 'נשטפו שניים')).toEqual({}); expect((await run('cars')).state).toBe('sent')
    expect((await notes('manager', r)).at(-1).title).toBe('ממתין לאישור שלך: שטיפת רכבים'); expect((await meta('manager')).wait).toBeGreaterThan(0)
    expect(await act('manager', r, 'ok')).toEqual({})
    const p = await as('soldier', 'get_cycle_run', { p_id: r.id }); expect(p.run).toMatchObject({ state: 'done', sent_by: 'חייל א׳', ok_by: 'מנהל לדוגמה', sent_note: 'נשטפו שניים' }); expect(p.log.map((x) => x.action)).toEqual(['send', 'ok'])
    expect(await code(act('manager', r, 'ok'))).toBe('INVALID')
  })
  test('החזרה לתיקון דורשת הסבר, ואפשר להגיש שוב', async () => {
    const r = await run('monthly'); await act('deputy', r, 'send'); expect(await code(act('manager', r, 'back', ''))).toBe('INVALID')
    await act('manager', r, 'back', 'חסר נתון'); expect((await as('deputy', 'get_cycle_run', { p_id: r.id })).run).toMatchObject({ state: 'open', back_note: 'חסר נתון' }); await act('deputy', r, 'send')
  })
  test('עדכון על גרסה ישנה נחסם', async () => { const r = await run('monthly'); expect(await code(as('manager', 'act_cycle', { p_id: r.id, p_base: 0, p_do: 'ok', p_note: '', p_files: [] }))).toBe('CONFLICT') })
  test('מה שעבר נשאר אדום עד אישור, והמופע הבא נוצר בנפרד', async () => {
    await db.query(`update app.cycles set first_on = first_on - 14, from_on = from_on - 14 where id = $1`, [C.clear]); await db.query(`insert into app.cycle_runs (cycle_id, slot, due) values ($1, $2, $2)`, [C.clear, s.day(-7)])
    const old = await run('clear'); expect(old.d).toBe(s.day(-7))
    await tick(s.day(0)); await tick(s.day(0))
    const late = await q(`select body from app.notices where profile_id = $1 and key like 'cyclate:' || $2 || '%'`, [U.manager.id, old.id]); expect(late).toHaveLength(1); expect(late[0].body).toContain('חרגת מהזמן')
    const red = (await meta('manager')).red.find((x) => x.url === 'cycles/' + old.id); expect(red.text).toContain('לפני 7 ימים'); expect((await run('clear', 1)).d).toBe(s.day(0))
    await act('manager', old, 'ok'); expect((await meta('manager')).red.some((x) => x.url === 'cycles/' + old.id)).toBe(false); expect((await run('clear', 1)).state).toBe('open')
  })
  test('אחראי שלא הגיש: אדום גם אצלו וגם אצל המאשר, עם ההסבר הנכון', async () => {
    const r = await run('cars', 1); await db.query(`update app.cycle_runs set due = $2 where id = $1`, [r.id, s.day(-2)])
    const f = async (u) => (await meta(u)).red.find((x) => x.url === 'cycles/' + r.id)?.text
    expect(await f('soldier')).toContain('עוד לא סימנת ביצוע'); expect(await f('manager')).toContain('רכבים (חייל א׳) עוד לא סימן ביצוע')
    await act('soldier', r, 'send'); expect(await f('soldier')).toBeUndefined(); expect(await f('manager')).toContain('עוד לא אישרת')
  })
  test('שעת יעד קובעת מתי זה איחור', async () => {
    const late = async (now) => (await q(`select app.run_late(r, c, $1::timestamp) v from app.cycle_runs r join app.cycles c on c.id = r.cycle_id where c.key = 'talk' order by slot limit 1`, [now]))[0].v
    expect(await late(s.day(3) + ' 23:59')).toBe(false); expect(await late(s.day(4) + ' 00:00')).toBe(true)
    await db.query(`update app.cycles set due_time = '12:00' where key = 'talk'`); expect(await late(s.day(3) + ' 12:00')).toBe(true); expect(await late(s.day(3) + ' 11:59')).toBe(false); await db.query(`update app.cycles set due_time = null where key = 'talk'`)
  })
  test('דוח קיים שהוגש ולא אושר מופיע באדום רק אצל המפקד', async () => {
    const id = randomUUID(); await as('lead', 'save_record', { p_id: id, p_base: 0, p_patch: { kind: 'report', title: 'דוח ספירה ישן', on_date: s.day(-1), data: { report_type: 'security' } }, p_op: randomUUID(), p_ops: [], p_client_at: null })
    const has = async (u) => (await meta(u))?.red.some((x) => x.url === 'r/' + id); expect(await has('manager')).toBe(true); expect(await has('lead')).toBe(false)
    await as('manager', 'save_record', { p_id: id, p_base: 1, p_patch: { status: 'approved' }, p_op: randomUUID(), p_ops: [], p_client_at: null }); expect(await has('manager')).toBe(false)
  })
})

describe('חילופי תפקיד ושינויים', () => {
  test('מחזיק חדש מקבל את הפתוחים, הגישה וההתראות. ההיסטוריה נשארת על שם מי שעשה', async () => {
    const done = await run('monthly'); await act('manager', done, 'ok'); const open = await run('monthly', 1); expect(open.state).toBe('open')
    const o = (await board('lead')).posts.find((x) => x.id === P.office)
    await as('lead', 'save_post', { p_id: P.office, p_base: o.version, p_name: 'לשכה', p_holder: U.reservist.id, p_team: null })
    expect((await board('reservist')).cycles.map((c) => c.title)).toContain('דוח חודשי'); expect(await code(board('deputy'))).toBe('DENIED'); expect((await act('deputy', open, 'send')).denied).toBeTruthy()
    expect((await as('reservist', 'get_cycle_run', { p_id: done.id })).run).toMatchObject({ sent_by: 'סגנית לדוגמה', ok_by: 'מנהל לדוגמה' })
    expect((await q(`select title from app.notices where profile_id = $1 and key like 'post:%'`, [U.reservist.id]))[0].title).toBe('קיבלת את התפקיד: לשכה')
    await tick((await q(`select ($1::date - 7)::text d`, [open.d]))[0].d); expect(await notes('reservist', open)).toHaveLength(1); expect(await act('reservist', open, 'send')).toEqual({})
    const t = (await board('lead')).posts.find((x) => x.id === P.office).terms; expect(t[0]).toMatchObject({ who: 'מילואימניק לדוגמה', to: null })
  })
  test('תפקיד בלי מחזיק פעיל: ההתראה מגיעה למנהל האפליקציה', async () => {
    await db.query('update app.profiles set active = false where id = $1', [U.soldier2.id]); expect((await meta('lead')).empty).toEqual(['ספירות'])
    expect((await q('select app.post_tell($1) v', [P.ammo]))[0].v).toEqual([U.lead.id]); await db.query('update app.profiles set active = true where id = $1', [U.soldier2.id])
  })
  test('שינוי תדירות חל מהמועד הבא ולא נוגע במה שכבר נפתח', async () => {
    const before = await q(`select id, due::text d from app.cycle_runs where cycle_id = $1 and (state <> 'open' or slot <= app.today() or version > 1) order by slot`, [C.cars]), c = await row('cars')
    await as('lead', 'save_cycle', { p_id: C.cars, p_base: c.version, p_row: { every: 'month', first_on: s.day(20) } })
    const after = await q(`select id, due::text d from app.cycle_runs where cycle_id = $1 order by slot`, [C.cars]); expect(after.slice(0, before.length)).toEqual(before); expect(after.slice(before.length).every((x) => x.d >= s.day(20))).toBe(true); expect(after.length).toBeGreaterThan(before.length)
    expect(await code(as('lead', 'save_cycle', { p_id: C.cars, p_base: c.version, p_row: { every: 'week' } }))).toBe('CONFLICT')
  })
  test('הזזת מועד בודד לא משנה את התדירות', async () => {
    const r = await run('tour'); await as('lead', 'move_cycle_run', { p_id: r.id, p_base: r.version, p_due: s.day(4) }); const x = await run('tour'); expect([x.d, x.s]).toEqual([s.day(4), s.day(2)]); expect((await run('tour', 1)).d).toBe(s.day(9))
  })
  test('פריט חדש, כיבוי והדלקה בלי איחורים מהעבר', async () => {
    const row0 = { title: 'פריט חדש', kind: 'task', owner_post: P.cars, ok_post: P.commander, every: 'week', first_on: s.day(-30), warn_owner: [3], warn_ok: [] }
    expect(await code(as('lead', 'save_cycle', { p_id: null, p_base: 0, p_row: { ...row0, every: 'day' } }))).toBe('INVALID'); expect(await code(as('lead', 'save_cycle', { p_id: null, p_base: 0, p_row: { ...row0, warn_owner: [99] } }))).toBe('INVALID')
    const id = await as('lead', 'save_cycle', { p_id: null, p_base: 0, p_row: row0 }), l = await q('select due::text d from app.cycle_runs where cycle_id = $1 order by slot', [id]); expect(l[0].d >= s.day(0)).toBe(true)
    await as('lead', 'save_cycle', { p_id: id, p_base: 1, p_row: { active: false } }); expect((await board('soldier')).cycles.some((c) => c.id === id)).toBe(false)
  })
})

describe('תוכן', () => {
  test('ספירה רגישה: רק מורשים, בלי ייצוא וקבצים, עם רישום צפייה, עריכה ואישור', async () => {
    const r = await run('ammo'), rows = [{ name: 'פריט א', want: 10, have: 9, note: '' }]
    const admin = await as('lead', 'get_cycle_run', { p_id: r.id }); expect(admin.sheet).toBeUndefined(); expect(admin.log).toBeUndefined(); expect(admin.cycle.open).toBe(false)
    expect((await as('deputy', 'get_cycle_run', { p_id: r.id })).denied).toBeTruthy(); expect((await as('manager', 'save_cycle_sheet', { p_id: r.id, p_base: r.version, p_rows: rows })).denied).toBeTruthy()
    expect(await code(act('soldier2', r, 'send'))).toBe('INVALID')
    await as('soldier2', 'get_cycle_run', { p_id: r.id }); await as('soldier2', 'save_cycle_sheet', { p_id: r.id, p_base: r.version, p_rows: rows }); expect(await code(act('soldier2', r, 'send', '', [{ id: randomUUID(), name: 'a' }]))).toBe('INVALID')
    await act('soldier2', r, 'send'); expect((await as('manager', 'get_cycle_run', { p_id: r.id })).sheet).toEqual(rows); await act('manager', r, 'ok')
    expect((await q(`select by_name || ':' || action v from app.cycle_log where run_id = $1 order by id`, [r.id])).map((x) => x.v)).toEqual(['סגנית לדוגמה:blocked', 'מנהל לדוגמה:blocked', 'חייל ב׳:view', 'חייל ב׳:edit', 'חייל ב׳:send', 'מנהל לדוגמה:view', 'מנהל לדוגמה:ok'])
    // בחודש הבא: אותם פריטים ותקן, בלי הספירה
    expect((await as('soldier2', 'get_cycle_run', { p_id: (await run('ammo', 1)).id })).sheet).toEqual([{ name: 'פריט א', want: 10, have: null }])
    expect(JSON.stringify(await as('manager', 'search_audit', { p_q: null, p_actor: null, p_entity: null, p_action: null, p_from: null, p_to: null, p_before: null }))).not.toContain('פריט א"')
  })
  test('מלאי מול מצאי נלקח מהמלאי ונשמר כפי שאושר', async () => {
    const r = await run('stock'), get = async () => (await as('manager', 'get_cycle_run', { p_id: r.id })).stock, a = await get(); expect(a.teams.map((t) => t.items).reduce((x, y) => x + y)).toBe(4); expect(a.diff).toEqual([])
    const d = s.recs.discs, mv = await as('manager', 'save_record', { p_id: randomUUID(), p_base: 0, p_patch: { kind: 'move', body: 'ספירה', data: { type: 'count', item: d.id, qty: 38 } }, p_op: randomUUID(), p_ops: [], p_client_at: null }).then(() => 'OK', (e) => e.message); expect(mv).toBe('OK')
    expect((await get()).diff).toMatchObject([{ title: 'דיסק חיתוך 115', book: 40, have: 38 }]); await act('manager', r, 'ok')
    await as('manager', 'save_record', { p_id: randomUUID(), p_base: 0, p_patch: { kind: 'move', body: 'ספירה', data: { type: 'count', item: d.id, qty: 30 } }, p_op: randomUUID(), p_ops: [], p_client_at: null }); expect((await get()).diff[0].have).toBe(38)
  })
  test('סיווגים: רואים מה השתנה מאז האישור הקודם', async () => {
    const x = (await as('manager', 'list_plan_rows', { p_year: 2027 })).find((y) => y.sheet === 'people'), r = await run('clear', 1), ch = async () => (await as('manager', 'get_cycle_run', { p_id: r.id })).changes
    expect(await ch()).toEqual([]); await as('manager', 'save_plan_row', { p_id: x.id, p_base: x.version, p_cells: { coi: 'נחתם' } }); expect((await ch())[0].name).toBeTruthy(); await act('manager', r, 'ok'); expect((await ch()).length).toBe(1)
  })
  test('הגשת הדוח הרגיל מסמנת הגשה, ואישור באחד מהמקומות סוגר בשניהם', async () => {
    const put = (u, id, base, patch) => as(u, 'save_record', { p_id: id, p_base: base, p_patch: patch, p_op: randomUUID(), p_ops: [], p_client_at: null })
    const id = randomUUID(); await put('soldier', id, 0, { kind: 'report', title: 'סיור', on_date: s.day(0), data: { report_type: 'infra', sections: { 'מה תקין': 'א' } } })
    let r = await run('tour'); expect([r.state, r.rec]).toEqual(['sent', id]); await put('manager', id, 1, { status: 'returned', data: { review_note: 'חסר' } }); expect((await run('tour')).state).toBe('open')
    const v = async () => (await q('select version, status from app.records where id = $1', [id]))[0]; await put('soldier', id, (await v()).version, { status: 'submitted' }); expect((await run('tour')).state).toBe('sent')
    expect(await act('manager', r, 'ok')).toEqual({}); expect((await v()).status).toBe('approved'); expect((await run('tour')).state).toBe('done')
  })
  test('קובץ מצורף: רק האחראי מעלה, ורק מי שרואה פותח', async () => {
    const r = await run('monthly', 2) ?? await run('monthly', 1); await db.query(`update app.cycle_runs set state = 'open' where id = $1`, [r.id]); const id = randomUUID(), n = `${r.id}/${id}`
    await addPhoto(db, U.reservist.claims, n, 'files'); expect(await seePhoto(db, U.manager.claims, n, 'files')).toHaveLength(1); expect(await seePhoto(db, U.soldier.claims, n, 'files')).toHaveLength(0)
    expect(await code(act('reservist', r, 'send', '', [{ id: randomUUID(), name: 'חסר.pdf' }]))).toBe('INVALID'); expect(await act('reservist', r, 'send', '', [{ id, name: 'a.pdf', size: 5 }])).toEqual({})
  })
  test('היסטוריה לא נמחקת ולא משתנה', async () => { expect(await code(db.query('delete from app.cycle_log'))).not.toBe('OK'); expect(await code(db.query(`update app.cycle_log set note = 'x'`))).not.toBe('OK') })
})
