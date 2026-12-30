// מסד נתונים מקומי לפיתוח ולבדיקות: Postgres אמיתי (PGlite) עם אותן מיגרציות של הייצור.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

const dir = new URL('../supabase/migrations/', import.meta.url)

export async function createDb() {
  const db = new PGlite({ extensions: { pgcrypto } })
  // מה ש-Supabase מספק מוכן
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    grant usage on schema auth, public to anon, authenticated, service_role;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'sub','')::uuid $$;
    create schema extensions; create extension pgcrypto schema extensions;
    create schema vault;
    create table vault.decrypted_secrets (id uuid primary key default gen_random_uuid(), name text unique, decrypted_secret text);
    create function vault.create_secret(new_secret text, new_name text, new_description text default '', new_key_id uuid default null) returns uuid language sql as
      $$ insert into vault.decrypted_secrets (name, decrypted_secret) values (new_name, new_secret) returning id $$;
    create schema storage;
    grant usage on schema storage to authenticated;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (bucket_id text, name text, metadata jsonb, primary key (bucket_id, name));
    alter table storage.objects enable row level security;
    grant select, insert, delete on storage.objects to authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`)
  for (const f of readdirSync(dir).sort()) await db.exec(readFileSync(new URL(f, dir), 'utf8'))
  return db
}

/** מריץ פונקציה ציבורית בזהות של המשתמש, כמו PostgREST */
export function rpc(db, claims, fn, args = {}, role = 'authenticated') {
  if (!/^[a-z_]+$/.test(fn) || !Object.keys(args).every((k) => /^[a-z_]+$/.test(k))) throw new Error('bad name')
  const keys = Object.keys(args)
  return db.transaction(async (tx) => {
    const { rows: types } = await tx.query(
      `select unnest(proargnames) n, format_type(unnest(proargtypes::oid[]), null) t from pg_proc where proname=$1 and pronamespace='public'::regnamespace`, [fn])
    const type = Object.fromEntries(types.map((t) => [t.n, t.t]))
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    await tx.exec(`set local role ${role}`)
    const vals = keys.map((k) => (type[k] === 'jsonb' && args[k] !== null ? JSON.stringify(args[k]) : args[k]))
    const { rows } = await tx.query(
      `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}::${type[k] ?? 'text'}`).join(',')}) v`, vals)
    return rows[0]?.v ?? null
  })
}

export const claimsFor = (authId, extra = {}) => ({
  sub: authId, role: 'authenticated', session_id: randomUUID(),
  amr: [{ method: 'otp', timestamp: Math.floor(Date.now() / 1000) }], ...extra,
})

/** פעולה על storage.objects תחת מדיניות הגישה, כמו שירות האחסון */
export const storage = (db, claims, sql, name) => db.transaction(async (tx) => {
  await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
  await tx.exec('set local role authenticated')
  return (await tx.query(sql, [name])).rows
})
const known = (b) => { if (!['photos', 'files', 'library'].includes(b)) throw new Error('bad bucket'); return b }
export const addPhoto = (db, claims, name, bucket = 'photos', size = 1000) => storage(db, claims, `insert into storage.objects values ('${known(bucket)}', $1, '{"size":${Number(size)}}')`, name)
export const seePhoto = (db, claims, name, bucket = 'photos') => storage(db, claims, `select name from storage.objects where bucket_id = '${known(bucket)}' and name = $1`, name)

export const dropFile = (db, claims, name) => storage(db, claims, `delete from storage.objects where bucket_id = 'library' and name = $1 returning name`, name)

/** צוותים, משתמשים ופריטים לדוגמה */
export async function seed(db) {
  const T = { textile: randomUUID(), workshop: randomUUID() }
  await db.query(`insert into app.teams(id,name) values ($1,'צוות טקסטיל'),($2,'צוות סדנה')`, [T.textile, T.workshop])
  const today = (await db.query(`select app.today()::text d`)).rows[0].d
  const day = (n) => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10)
  const users = {}
  const add = async (key, name, role, team, phone, x = {}) => {
    const u = { id: randomUUID(), auth: randomUUID(), phone }
    await db.query(`insert into app.profiles(id,auth_user_id,full_name,role,team_id,phone,access_until,perms) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [u.id, u.auth, name, role, team, phone, x.until ?? null, x.perms ?? []])
    u.claims = claimsFor(u.auth)
    users[key] = u
  }
  await add('manager', 'מנהל לדוגמה', 'manager', null, '+972500000001')
  await add('deputy', 'סגנית לדוגמה', 'deputy', null, '+972500000002', { perms: ['task', 'doc', 'report', 'meeting', 'approve'] })
  await add('lead', 'מפקד צוות טקסטיל', 'team_lead', T.textile, '+972500000003')
  await add('soldier', 'חייל א׳', 'soldier', T.textile, '+972500000004')
  await add('soldier2', 'חייל ב׳', 'soldier', T.workshop, '+972500000005')
  await add('reservist', 'מילואימניק לדוגמה', 'reservist', T.textile, '+972500000006', { until: day(14) })
  await db.query(`insert into app.plan_rows (year, sheet, section, pos, n, title, cells) values
    (2027,'projects','פרק לדוגמה',1,1,'פרויקט ראשון','{"kind":"תוכנית","cluster":"מטה","priority":"1","lead":"","step":"מחזור א׳","due":"2027-06-30","days_plan":"14","days_done":"","status":"ירוק","need":""}'),
    (2027,'projects','פרק לדוגמה',2,2,'פרויקט שני','{"kind":"ממתין","status":"ירוק"}'), (2027,'tasks','פרק לדוגמה',1,1,'משימה במפה','{"area":"פרק לדוגמה","kind":"משימה","urgent":"דחוף","status":"טרם התחיל"}'),
    (2027,'routines','',1,1,'שגרה לדוגמה','{"every":"שבועי"}'), (2027,'routines','',2,2,'סיור לדוגמה','{"every":"שבועי","into":"דוח","auto":"infra"}'), (2027,'routines','',3,3,'יומי לדוגמה','{"every":"יומי","into":"דוח"}'), (2027,'metrics','',1,1,'מדד לדוגמה','{"goal":"80%","avg":"1"}'), (2027,'metrics','',2,2,'דוח לדוגמה','{"goal":"הוגש כל חודש"}'),
    (2027,'people','',1,1,'אדם לדוגמה','{"cluster":"מטה","coi":"לא נחתם"}'), (2027,'demos','',1,1,'פריט לדוגמה','{}')`)
  await db.query(`update app.settings set value = '[{"word":"חייל א׳","text":"כיתוב לבדיקה"},{"word":"חייל ב׳","sound":"bark"}]' where key = 'taps'`)
  await db.query(`insert into app.profiles (full_name, role, team_id, name_login) values ('דוגמה', 'soldier', $1, true)`, [T.workshop])
  for (const u of Object.values(users)) await rpc(db, u.claims, 'start_session', { p_device: 'נתוני דוגמה' })
  await db.query(`update app.profiles set email = 'manager@example.com' where id = $1`, [users.manager.id])
  const save = (u, patch, id = randomUUID()) =>
    rpc(db, users[u].claims, 'save_record', { p_id: id, p_base: 0, p_patch: patch, p_op: randomUUID(), p_ops: [], p_client_at: new Date().toISOString() })
      .then((r) => r.record)
  const { soldier, soldier2, reservist, lead } = users
  const recs = {
    soldierTask: await save('manager', { kind: 'task', title: 'תיקון 12 אפודים', body: 'רצועות קרועות', assignees: [soldier.id], team_id: T.textile, due_date: today, data: { priority: 'high' } }),
    late: await save('manager', { kind: 'task', title: 'ספירת ציוד בסדנה', body: 'לספור את כל הכלים לפי הרשימה', assignees: [soldier2.id], team_id: T.workshop, due_date: day(-3) }),
    done: await save('manager', { kind: 'task', title: 'גזירת בד לנרתיקים', body: 'לגזור 40 יחידות לפי השבלונה', assignees: [soldier.id], team_id: T.textile, status: 'done', data: { result: '40 יחידות מוכנות' } }),
    resTask: await save('manager', { kind: 'task', title: 'הדרכת מכונת תפירה', body: 'הדרכה של שעה על המכונה החדשה', assignees: [reservist.id], team_id: T.textile, due_date: day(5) }),
    secret: await save('manager', { kind: 'file', title: 'מסמך רגיש לדוגמה', team_id: T.textile, sensitive: true }),
  }
  for (const n of [-80, -50, -20, -6]) await save('manager', { kind: 'meeting', title: 'פגישת תיאום טקסטיל', on_date: day(n), status: 'held', team_id: T.textile, assignees: [lead.id], data: { partner: 'מחלקת טקסטיל' } })
  await save('manager', { kind: 'meeting', title: 'פגישת תיאום טקסטיל', on_date: day(2), team_id: T.textile, assignees: [lead.id], data: { partner: 'מחלקת טקסטיל', time: '10:00' } })
  for (const n of [-21, -14, -7]) await save('deputy', { kind: 'report', title: 'סיור בתשתיות אימון', on_date: day(n), data: { report_type: 'infra', sections: { 'מה תקין': 'לדוגמה' } } })
  const stock = async (title, data, x = {}) => {
    const id = randomUUID(), photo = randomUUID()
    await addPhoto(db, users.manager.claims, `${id}/${photo}.jpg`)
    return save('manager', { kind: 'inventory', title, team_id: T.textile, assignees: [lead.id], ...x, data: { type: 'consumable', photos: [{ id: photo, type: 'product' }], ...data } }, id)
  }
  recs.thread = await stock('חוט ניילון שחור', { category: 'חומרי גלם', sku: 'TX-1001', qty: 3, min_qty: 10, unit: 'גלילים', store: 'מחסן א', shelf: '2' })
  recs.discs = await stock('דיסק חיתוך 115', { category: 'חומרי גלם', sku: '7290001234567', qty: 40, min_qty: 15, unit: 'יחידות', store: 'מחסן ב', cabinet: '3' }, { team_id: T.workshop, assignees: [soldier2.id] })
  recs.machine = await stock('מכונת תפירה תעשייתית', { type: 'fixed', category: 'מכונות', sku: 'SN-48213', qty: 1, unit: 'יחידה', store: 'סדנת טקסטיל', last_check: day(-170), next_check: day(12) })
  recs.pail = await stock('פיילה לצבע', { type: 'fixed', category: 'כלי עבודה', sku: 'P-07', qty: 4, unit: 'יחידות', store: 'מחסן ב' }, { team_id: T.workshop })
  await save('soldier', { kind: 'doc', title: 'תיקון תיקי נשיאה', body: 'הוחלפו 5 רוכסנים', on_date: day(-1), assignees: [soldier.id], data: { work_type: 'תיקון' } })
  const textile = async (u, title, work_type, qty, n) => {
    const id = randomUUID(), photo = randomUUID()
    await addPhoto(db, users[u].claims, `${id}/${photo}.jpg`)
    return save(u, { kind: 'textile', title, body: 'בוצע לפי ההזמנה', status: 'done', on_date: day(n), done_date: day(n), assignees: [users[u].id], team_id: T.textile, data: { work_type, qty, photos: [{ id: photo, type: 'product' }] } }, id)
  }
  const daily = async (n, x) => {
    const id = randomUUID(), photo = randomUUID()
    await addPhoto(db, users.lead.claims, `${id}/${photo}.jpg`)
    return save('lead', { kind: 'report', title: 'סיור בתשתיות אימון', on_date: day(n), data: { report_type: 'infra', photos: [{ id: photo, type: 'product' }], sections: x } }, id)
  }
  recs.daily = await daily(0, { 'איפה היה הסיור': 'מתקן לדוגמה א', 'מה תקין': 'תאורה וגידור', 'ליקויים ותקלות': 'דלת לא נסגרת', 'מה צריך לתקן ומי מטפל': 'להחליף ציר בדלת' })
  recs.vests = await textile('soldier', 'תפירת כיסים לאפודים', 'ייצור', 24, 0)
  await textile('soldier', 'החלפת רוכסנים', 'תיקון', 7, 0)
  for (const n of [-9, -16, -24, -40]) { await textile('soldier', 'ייצור נרתיקים', 'ייצור', 12 - n, n); await textile('lead', 'תיקון רצועות', 'תיקון', 4 - Math.round(n / 5), n) }
  await save('soldier', { kind: 'textile', title: 'כיסוי לציוד קשר', body: 'נגזר הבד, מחכה לתפירה', status: 'in_progress', on_date: day(-6), assignees: [soldier.id], data: { work_type: 'גזירה', qty: 10 } })
  return { users, teams: T, recs, today, day, save }
}

/** מערך מחזורי לדוגמה: תפקידים, מחזיקים ופריטים בתאריכים קבועים */
export async function seedCycles(db, s) {
  const post = async (key, name, holder, team = null) => (await db.query(`insert into app.posts (key, name, holder, team_id) values ($1,$2,$3,$4) returning id`, [key, name, holder, team])).rows[0].id
  const U = s.users, P = { commander: await post('commander', 'מפקד לדוגמה', U.manager.id), admin: await post('admin', 'מנהל לדוגמה', U.lead.id), office: await post(null, 'לשכה', U.deputy.id), cars: await post(null, 'רכבים', U.soldier.id), ammo: await post(null, 'ספירות', U.soldier2.id), field: await post(null, 'סיורים', null, s.teams.textile) }
  const C = {}
  const add = async (key, title, kind, owner, ok, every, first, warnOwner, warnOk, x = {}) => { C[key] = (await db.query(`insert into app.cycles (key, title, kind, owner_post, ok_post, every, first_on, from_on, warn_owner, warn_ok, auto, secret, help_post, help_text) values ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11,$12,$13) returning id`,
    [key, title, kind, owner, ok, every, first, warnOwner, warnOk, x.auto ?? null, x.secret ?? false, x.help ?? null, x.text ?? ''])).rows[0].id }
  const d = s.day
  await add('cars', 'שטיפת רכבים', 'task', P.cars, P.commander, 'week2', d(0), [7, 3, 0], [0])
  await add('talk', 'שיחה רחבה', 'talk', P.commander, P.commander, 'week', d(3), [3], [], { help: P.office, text: 'נקבע זמן בלו״ז' })
  await add('monthly', 'דוח חודשי', 'report', P.office, P.commander, 'month', d(3), [7, 3], [0])
  await add('tour', 'דוח סיור', 'report', P.field, P.commander, 'week', d(2), [], [0], { auto: 'infra' })
  await add('stock', 'מלאי מול מצאי', 'report', P.commander, P.commander, 'month', d(1), [0], [], { auto: 'stock' })
  await add('ammo', 'דוח ספירות', 'report', P.ammo, P.commander, 'month', d(2), [7], [0], { auto: 'sheet', secret: true })
  await add('clear', 'מעבר על הרשימה', 'report', P.commander, P.commander, 'week', d(0), [0], [], { auto: 'clear' })
  await db.query(`select app.make_runs(app.today())`)
  return { P, C }
}
