import { openDB, type IDBPDatabase } from 'idb'
import { useSyncExternalStore } from 'react'
import { ApiError, call, deviceName, isLockout, message, supabase, uploadRaw } from './api'
import { applyMove } from './inventory'
import { applyPatch, conflictFields, extras, mergePatch, OPS, unflatten } from './merge'
import type { Meta, Patch, Pending, Rec } from './types'

export interface State {
  phase: 'loading' | 'login' | 'locked' | 'code' | 'ready'
  lockReason?: string
  uid?: string
  meta?: Meta
  /** מצב מוצג: נתוני השרת עם השינויים המקומיים מעליהם */
  records: Map<string, Rec>
  pending: Map<string, Pending>
  online: boolean
  syncing: boolean
  lastSync?: string
  syncError?: string
  /** התקדמות העלאה של קבצים לספרייה, בין 0 ל-1 */
  uploads: Record<string, number>
  /** הודעות שאושרו במכשיר הזה, גם אם האישור עוד לא הגיע לשרת */
  acked: Set<string>
}
let state: State = { phase: 'loading', records: new Map(), pending: new Map(), online: navigator.onLine, syncing: false, uploads: {}, acked: new Set() }
let base = new Map<string, Rec>()
let db: IDBPDatabase | undefined
const subs = new Set<() => void>()
const channel = new BroadcastChannel('lotar')

function set(p: Partial<State>) { state = { ...state, ...p }; subs.forEach((f) => f()) }
export const getState = () => state
export const useStore = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), getState)

function rebuild(extra: Partial<State> = {}) {
  const pending = extra.pending ?? state.pending, records = new Map(base), me = state.meta?.me.id ?? ''
  for (const p of pending.values()) {
    if (p.patch.deleted) { records.delete(p.id); continue }
    const now = p.at
    const b = base.get(p.id) ?? (p.base === 0 ? blank(p.id, me, now) : undefined)
    if (b) records.set(p.id, applyPatch(b, p.patch, state.meta?.me, now))
  }
  // תנועות מלאי שעוד לא נשלחו כבר משפיעות על הכמות המוצגת
  for (const p of pending.values()) if (p.kind === 'move' && p.state === 'pending' && records.get(p.id)?.status === 'applied') {
    const m = records.get(p.id)!, it = records.get(m.data.item!)
    if (it) records.set(it.id, applyMove(it, m))
  }
  set({ ...extra, records })
}
const blank = (id: string, me: string, now: string): Rec => ({
  id, kind: 'task', title: '', body: '', status: 'open', team_id: null, on_date: null, due_date: null, done_date: null, assignees: [], shared_with: [],
  sensitive: false, data: {}, approved_by: null, approved_at: null, created_by: me, created_at: now, updated_by: me, updated_at: now, version: 0,
})

/** תמונה או קובץ מצורף */
export interface LocalPhoto { id: string; blob: Blob; sent: boolean }
export const putPhoto = (p: LocalPhoto) => db!.put('photos', p)
export const localPhoto = (id: string): Promise<LocalPhoto | undefined> => db!.get('photos', id)
/** מוחק תמונות מהמכשיר, חוץ מכאלה שעוד לא הגיעו לשרת */
async function clearPhotos(all = false) {
  for (const p of (await db?.getAll('photos')) as LocalPhoto[] ?? []) if (all || p.sent) await db!.delete('photos', p.id)
}
/** התמונות עולות לפני הפריט, כי השרת בודק שהן קיימות */
async function pushPhotos(p: Pending) {
  const d = p.patch.data, run = p.patch.run
  for (const [bucket, { id }] of [...[...(d?.photos ?? []), ...(p.patch.log_add ?? []).flatMap((x) => x.photos), ...(run ? [...run.photos, ...Object.values(run.items).flatMap((x) => x.photos ?? [])] : [])].map((x) => ['photos', x] as const), ...(d?.files ?? []).map((x) => ['files', x] as const)]) {
    const l = await localPhoto(id)
    if (!l || l.sent) continue
    const { error } = await supabase.storage.from(bucket).upload(`${p.id}/${id}${bucket === 'photos' ? '.jpg' : ''}`, l.blob, { contentType: l.blob.type })
    const code = Number((error as { statusCode?: string } | null)?.statusCode ?? 0)
    if (error && code !== 409) {
      if (!code || code >= 500 || code === 429) throw new ApiError('', 'NETWORK')
      throw new ApiError(bucket === 'photos' ? 'התמונה לא התקבלה בשרת. פתח את התיעוד, הסר את התמונה וצלם שוב.' : 'הקובץ לא התקבל בשרת. פתח את המשימה, הסר אותו וצרף שוב.', 'REJECTED')
    }
    await putPhoto({ ...l, sent: true })
  }
}

/** קובץ לספרייה יכול להיות גדול, ולכן הוא עולה מחוץ לסנכרון ולא מעכב שינויים אחרים. true כשהקובץ כבר בשרת. */
let uploading = false
async function uploaded(p: Pending): Promise<boolean> {
  const id = p.patch.data?.upload?.id, l = id && await localPhoto(id)
  if (!id || !l || l.sent) return true
  if (uploading) return false
  uploading = true
  const uid = state.uid, show = (n?: number) => { const u = { ...state.uploads }; if (n === undefined) delete u[p.id]; else u[p.id] = n; set({ uploads: u }) }
  show(0)
  void navigator.locks.request('lotar-upload', async () => {
    let next: Partial<Pending> | null = null
    try { await uploadRaw(`${p.id}/${id}`, l.blob, show); if (state.uid === uid) await putPhoto({ ...l, sent: true }) } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'NETWORK') { console.error(e); next = { state: 'error', error: e instanceof ApiError ? e.message : 'הקובץ לא עלה. נסה שוב.' } }
      else { uploading = false; show(); if (state.uid === uid) set({ online: navigator.onLine }); return }
    }
    uploading = false; show()
    if (state.uid !== uid) return
    if (next) { const cur = (await db!.get('pending', p.id)) as Pending | undefined; if (cur) await putPending(p.id, { ...cur, ...next }) }
    void sync()
  })
  return false
}
/** רישום ביומן הייצוא של נתונים שיוצאו מהמכשיר. בלי רשת הרישום מחכה ונשלח אחר כך. */
export async function noteExport(action: 'export' | 'print', title: string) {
  if (!db) return
  const tx = db.transaction('kv', 'readwrite'), q = ((await tx.store.get('exportLog')) ?? []) as unknown[]
  await tx.store.put([...q, { p_ids: [], p_action: action, p_title: title, p_detail: null, p_at: new Date().toISOString() }], 'exportLog'); await tx.done
  void sync()
}
async function pushExports() {
  for (;;) {
    const q = ((await db!.get('kv', 'exportLog')) ?? []) as Record<string, unknown>[]
    if (!q.length) return
    await call('log_export', q[0])
    const tx = db!.transaction('kv', 'readwrite')
    await tx.store.put((((await tx.store.get('exportLog')) ?? []) as unknown[]).slice(1), 'exportLog'); await tx.done
  }
}

/** אישור של הודעת מנהל. נשמר במכשיר קודם, ונשלח גם אם אין עכשיו קליטה. */
export async function ackPopup(id: string) {
  const tx = db!.transaction('kv', 'readwrite'), q = ((await tx.store.get('acks')) ?? []) as { p_id: string; p_at: string }[]
  await tx.store.put([...q, { p_id: id, p_at: new Date().toISOString() }], 'acks'); await tx.done
  set({ acked: new Set([...state.acked, id]) })
  void sync()
}
async function pushAcks() {
  for (;;) {
    const q = ((await db!.get('kv', 'acks')) ?? []) as { p_id: string; p_at: string }[]
    if (!q.length) return
    await call('ack_message', q[0])
    const tx = db!.transaction('kv', 'readwrite')
    await tx.store.put((((await tx.store.get('acks')) ?? []) as unknown[]).slice(1), 'acks'); await tx.done
  }
}

const dbName = (uid: string) => `lotar-${uid}`
async function open(uid: string) {
  db?.close()
  db = await openDB(dbName(uid), 2, {
    upgrade(d, old) {
      if (old < 1) { d.createObjectStore('records', { keyPath: 'id' }); d.createObjectStore('pending', { keyPath: 'id' }); d.createObjectStore('kv') }
      d.createObjectStore('photos', { keyPath: 'id' })
    },
  })
}
async function loadLocal() {
  if (!db) return
  const [recs, pend, meta, lastSync] = await Promise.all([db.getAll('records'), db.getAll('pending'), db.get('kv', 'meta'), db.get('kv', 'lastSync')])
  base = new Map(recs.map((r: Rec) => [r.id, r]))
  const acks = ((await db.get('kv', 'acks')) ?? []) as { p_id: string }[]
  if (acks.length) state = { ...state, acked: new Set([...state.acked, ...acks.map((x) => x.p_id)]) }
  if (meta) state = { ...state, meta }
  rebuild({ pending: new Map(pend.map((p: Pending) => [p.id, p])), lastSync })
}

// ───────────── כניסה ויציאה ─────────────

const UID = 'lotar-uid'
export async function boot() {
  const uid = localStorage.getItem(UID)
  if (!uid) { set({ phase: 'login' }); return }
  await start(uid)
}
export async function start(uid: string) {
  localStorage.setItem(UID, uid)
  // אחסון קבוע מונע מהדפדפן לפנות שינויים שטרם נשלחו
  void navigator.storage?.persist?.()
  base = new Map()
  set({ uid, phase: 'loading', meta: undefined, records: new Map(), pending: new Map(), lockReason: undefined, syncError: undefined, acked: new Set() })
  await open(uid)
  await loadLocal()
  const until = state.meta?.me.access_until
  if (until && until < new Date().toLocaleDateString('sv')) return lock('תקופת הגישה שלך הסתיימה. להארכה פנה למנהל המחלקה.')
  if (state.meta) set({ phase: 'ready' })
  registered = false
  await sync()
  listen(uid)
}
/** חסימה: הנתונים שהורדו נמחקים מהמכשיר, שינויים שלא נשלחו נשארים עד שהגישה תחזור */
async function lock(reason: string, wipe = true) {
  if (!wipe) return set({ phase: 'locked', lockReason: reason, syncing: false })
  await db?.clear('records'); await db?.clear('kv'); await clearPhotos(); localStorage.removeItem('lotar-logo')
  clearDrafts()
  base = new Map()
  set({ phase: 'locked', lockReason: reason, meta: undefined, records: new Map(), syncing: false })
}
export async function signOut(discard = false) {
  const uid = state.uid
  if (db) {
    await db.clear('records'); await db.clear('kv')
    await clearPhotos(discard)
    if (discard) await db.clear('pending')
  }
  if (discard || !state.pending.size) clearDrafts()
  void supabase.removeAllChannels()
  await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
  localStorage.removeItem(UID); localStorage.removeItem('lotar-logo')
  db?.close(); db = undefined; base = new Map()
  set({ phase: 'login', uid: undefined, meta: undefined, records: new Map(), pending: new Map(), lockReason: undefined })
  if (uid) channel.postMessage('signout')
}

// ───────────── שמירה מקומית ─────────────

/** נשמר קודם במכשיר ורק אחר כך נשלח. `seen` הוא הפריט כפי שהמשתמש ראה אותו כשפתח את הטופס. */
export async function save(id: string, patch: Patch, seen: Rec | null) {
  if (!db) throw new Error('no db')
  const op = crypto.randomUUID(), at = new Date().toISOString()
  const tx = db.transaction('pending', 'readwrite')
  const cur = (await tx.store.get(id)) as Pending | undefined
  const orig: Partial<Rec> | null = seen && Object.fromEntries(Object.keys(patch).filter((k) => !OPS.includes(k)).map((k) => [k, seen[k as keyof Rec]]))
  const next: Pending = cur
    ? { ...cur, patch: mergePatch(cur.patch, patch), orig: cur.orig && { ...orig, ...cur.orig, data: { ...orig?.data, ...cur.orig.data } as Rec['data'] },
        op, ops: [...cur.ops, cur.op].slice(-20), at, state: cur.state === 'conflict' ? 'conflict' : 'pending', error: undefined }
    : { id, kind: (patch.kind ?? seen?.kind)!, title: '', base: seen?.version ?? 0, patch, orig, op, ops: [], at, state: 'pending' }
  next.title = patch.title ?? (next.title || seen?.title || '')
  await tx.store.put(next)
  await tx.done
  rebuild({ pending: new Map(state.pending).set(id, next) })
  channel.postMessage('changed')
  void sync()
}
async function putPending(id: string, next: Pending | null) {
  if (next) await db!.put('pending', next); else await db!.delete('pending', id)
  const m = new Map(state.pending)
  if (next) m.set(id, next); else m.delete(id)
  rebuild({ pending: m })
  channel.postMessage('changed')
}
export const discard = (id: string) => putPending(id, null)
export async function retry(id: string) {
  const p = state.pending.get(id)
  if (p) { await putPending(id, { ...p, state: 'pending', error: undefined }); void sync() }
}
/** פתרון התנגשות: נשלחים רק השדות שהמשתמש בחר להשאיר, על בסיס הגרסה העדכנית */
export async function resolve(id: string, keep: Record<string, unknown>) {
  const p = state.pending.get(id)!
  const more = extras(p.patch)
  if (!Object.keys(keep).length && !Object.keys(more).length) return discard(id)
  // התמונה הממוזערת הולכת עם הבחירה בתמונות
  if (keep['data.photos'] && p.patch.data?.thumb) keep = { ...keep, 'data.thumb': p.patch.data.thumb }
  await putPending(id, { ...p, patch: { ...unflatten(keep), ...more }, orig: p.server!, base: p.server!.version, server: undefined, by: undefined, state: 'pending', op: crypto.randomUUID(), ops: [] })
  void sync()
}

// ───────────── סנכרון ─────────────

let registered = false, running: Promise<void> | null = null, again = false
export function sync(): Promise<void> {
  if (running) { again = true; return running }
  running = navigator.locks.request('lotar-sync', run).then(() => {
    running = null
    if (again) { again = false; return sync() }
  })
  return running
}
async function run() {
  if (!db || !state.uid || state.phase === 'locked' || state.phase === 'login') return
  const uid = state.uid
  set({ syncing: true })
  try {
    const { data, error } = await supabase.auth.getSession()
    if (!data.session) {
      if (navigator.onLine && (!error || (error.status ?? 0) >= 400 && (error.status ?? 0) < 500)) throw new ApiError('צריך להתחבר מחדש.', 'AUTH')
      throw new ApiError('', 'NETWORK')
    }
    if (!registered) { await call('start_session', { p_device: deviceName() }); registered = true }
    await pushAcks()
    await push()
    await pushExports()
    await pull()
    if (state.uid !== uid) return
    const lastSync = new Date().toISOString()
    await db.put('kv', lastSync, 'lastSync')
    set({ phase: 'ready', online: true, syncing: false, lastSync, syncError: undefined })
  } catch (e) {
    if (state.uid !== uid) return
    if (isLockout(e)) return void (await lock(message(e), !(e instanceof ApiError && e.code === 'AUTH')))
    // השרת לא מוסר נתונים עד שנבחר קוד אישי
    if (e instanceof ApiError && e.code === 'NO_CODE') return set({ phase: 'code', online: true, syncing: false, syncError: undefined })
    const offline = e instanceof ApiError && e.code === 'NETWORK'
    if (!offline) console.error(e)
    set({ syncing: false, online: !offline, syncError: offline ? undefined : message(e) })
  }
}
async function push() {
  // קריאה מהמסד המקומי, כי ייתכן שלשונית אחרת הוסיפה שינויים
  const queue = ((await db!.getAll('pending')) as Pending[]).filter((p) => p.state === 'pending').sort((a, b) => a.at.localeCompare(b.at))
  for (const p of queue) {
    let next: Partial<Pending> | null = null, saved: Rec | undefined
    try {
      if (!(await uploaded(p))) continue
      await pushPhotos(p)
      const r = await call<{ record?: Rec; conflict?: Rec; by?: string }>('save_record',
        { p_id: p.id, p_base: p.base, p_patch: p.patch, p_op: p.op, p_ops: p.ops, p_client_at: p.at })
      if (r.conflict) {
        next = { state: 'conflict', server: r.conflict, by: r.by }
        // תנועת מלאי שלי קידמה את הגרסה, או שבמשימה כל אחד שינה שדה אחר: אין מה לבחור, אז ממשיכים לבד
        if ((r.conflict.updated_by === state.meta?.me.id || ['task', 'file'].includes(p.kind)) && !p.patch.deleted && !conflictFields({ ...p, server: r.conflict }).some((f) => f.clash)) { next = { base: r.conflict.version, orig: r.conflict, ops: [] }; again = true }
      }
      else saved = r.record
    } catch (e) {
      if (!(e instanceof ApiError) || ['NETWORK', 'NO_CODE'].includes(e.code) || isLockout(e)) throw e
      next = { state: 'error', error: e.message }
    }
    const newer = (await db!.get('pending', p.id)) as Pending | undefined
    if (saved) { base.set(saved.id, saved); await db!.put('records', saved) }
    else if (!next) { base.delete(p.id); await db!.delete('records', p.id) }
    if (!newer) { rebuild(); continue }
    // המשתמש המשיך לערוך בזמן השליחה: העריכה החדשה נשארת בתור על בסיס הגרסה ששמרנו
    if (newer.op !== p.op) await putPending(p.id, next?.state === 'conflict' ? { ...newer, ...next } : saved ? { ...newer, base: saved.version, orig: saved } : newer)
    else await putPending(p.id, next && { ...p, ...next })
  }
}
interface Pulled { records: Rec[]; more: boolean; cursor: number; checksum: number; meta_hash: string; meta: Meta | null }
async function store(recs: Rec[]) {
  const tx = db!.transaction('records', 'readwrite')
  for (const r of recs) if ((base.get(r.id)?.version ?? 0) <= r.version) { base.set(r.id, r); void tx.store.put(r) }
  await tx.done
}
async function pull() {
  let changed = false, r: Pulled
  do {
    const [cursor, hash] = await Promise.all([db!.get('kv', 'cursor'), db!.get('kv', 'metaHash')])
    r = await call<Pulled>('sync_pull', { p_cursor: cursor ?? 0, p_meta: hash ?? '' })
    if (r.records.length) { await store(r.records); changed = true }
    if (r.meta) { await db!.put('kv', r.meta, 'meta'); await db!.put('kv', r.meta_hash, 'metaHash'); state = { ...state, meta: r.meta }; announce(r.meta); changed = true }
    await db!.put('kv', r.cursor, 'cursor')
  } while (r.more)
  const mine = [...base.values()].reduce((s, x) => s + parseInt(x.id.slice(0, 8), 16) + x.version, 0)
  if (mine !== Number(r.checksum)) { await reconcile(); changed = true }
  if (changed) { rebuild(); channel.postMessage('changed') }
}
/** משלים פריטים שנפתחו למשתמש ומסיר פריטים שנמחקו או שאין אליהם עוד הרשאה */
async function reconcile() {
  const index = await call<Record<string, number>>('visible_index')
  for (const id of [...base.keys()]) if (!(id in index)) { for (const v of base.get(id)?.data.versions ?? []) await db!.delete('photos', v.id); base.delete(id); await db!.delete('records', id) }
  const missing = Object.keys(index).filter((id) => base.get(id)?.version !== index[id])
  for (let i = 0; i < missing.length; i += 200) await store(await call<Rec[]>('fetch_records', { p_ids: missing.slice(i, i + 200) }))
}

// ───────────── התראות בתוך האפליקציה ─────────────

let seenNotice: number | undefined, onNotice: (title: string) => void = () => {}
export const noticeTo = (f: typeof onNotice) => { onNotice = f }
function announce(m: Meta) {
  const top = m.inbox[0]
  if (top && seenNotice !== undefined && top.id > seenNotice && !top.read) onNotice(top.title)
  seenNotice = top?.id ?? 0
}
export async function readNotices() {
  const top = state.meta?.inbox.find((x) => !x.read)
  if (top) try { await call('read_notices', { p_upto: state.meta!.inbox[0].id }); await sync() } catch { /* יסומן בפעם הבאה */ }
}
/** השרת מאותת כשיש התראה חדשה, והאפליקציה מושכת אותה מיד. האיתות עצמו ריק. */
function listen(uid: string) {
  const me = state.meta?.me.id
  if (!me || state.uid !== uid || import.meta.env.MODE !== 'production') return
  void supabase.removeAllChannels().then(() => supabase.channel('u-' + me).on('broadcast', { event: 'ping' }, () => void sync()).subscribe())
}

navigator.serviceWorker?.addEventListener('message', (e) => { if (typeof e.data?.go === 'string') location.hash = '/' + e.data.go })
addEventListener('online', () => { set({ online: true }); void sync() })
addEventListener('offline', () => set({ online: false }))
document.addEventListener('visibilitychange', () => { if (!document.hidden) void sync() })
setInterval(() => { if (!document.hidden) void sync() }, 45_000)
channel.onmessage = (e) => { if (e.data === 'signout') location.reload(); else if (state.phase === 'ready') void loadLocal() }

// ───────────── טיוטות ─────────────

const draftKey = (key: string) => `lotar-draft-${state.uid}-${key}`
export function readDraft<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(draftKey(key)) ?? 'null') } catch { return null }
}
export const writeDraft = (key: string, v: unknown) => { try { localStorage.setItem(draftKey(key), JSON.stringify(v)) } catch { /* האחסון מלא */ } }
export const clearDraft = (key: string) => localStorage.removeItem(draftKey(key))
function clearDrafts() {
  for (const k of Object.keys(localStorage)) if (k.startsWith(`lotar-draft-${state.uid}-`)) localStorage.removeItem(k)
}
