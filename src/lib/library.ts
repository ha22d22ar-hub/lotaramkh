import { ApiError, call, supabase } from './api'
import { localPhoto, putPhoto } from './store'
import type { Acl, Aud, FileVersion, Folder, Meta, Rec } from './types'

export const cur = (r: Rec): FileVersion | undefined => r.data.versions?.find((v) => v.id === r.data.cur)
export const TYPES: [string, string, string[]][] = [['deck', 'מצגות', ['pptx', 'ppt', 'ppsx']], ['doc', 'Word', ['docx', 'doc']], ['pdf', 'PDF', ['pdf']], ['sheet', 'Excel', ['xlsx', 'xls', 'csv']], ['image', 'תמונות', ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic']], ['video', 'סרטונים', ['mp4', 'm4v', 'mov', 'webm']], ['text', 'טקסט', ['txt']]]
export const typeOf = (ext?: string) => TYPES.find(([, , e]) => e.includes(ext ?? ''))?.[0] ?? 'link'
const MIME: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', txt: 'text/plain', csv: 'text/csv',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
export const mime = (ext = '') => MIME[ext] ?? 'application/octet-stream'

/** מהמכשיר אם הקובץ כבר ירד, אחרת מהשרת */
export async function loadFile(rec: string, v: FileVersion): Promise<Blob> {
  const l = await localPhoto(v.id)
  if (l) return new Blob([l.blob], { type: mime(v.ext) })
  // קישור חתום, כי הורדה של קובץ גדול ארוכה ממגבלת הזמן של קריאה רגילה
  const { data, error } = await supabase.storage.from('library').createSignedUrl(`${rec}/${v.id}`, 300)
  if (error) throw new ApiError(navigator.onLine ? 'הקובץ לא זמין. ייתכן שההרשאה שלך השתנתה.' : 'הקובץ עוד לא ירד למכשיר הזה. נסה שוב כשיש חיבור.', 'NETWORK')
  const blob = await fetchBlob(data.signedUrl)
  if (blob.size < 12 * 1048576) await putPhoto({ id: v.id, blob, sent: true }).catch(() => {})
  return new Blob([blob], { type: mime(v.ext) })
}
export async function fetchBlob(url: string) {
  try { const r = await fetch(url); if (!r.ok) throw 0; return await r.blob() } catch { throw new ApiError('ההורדה נקטעה. בדוק את החיבור ונסה שוב.', 'NETWORK') }
}
export function saveBlob(blob: Blob, name: string) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name })
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}
type Act = 'download' | 'zip' | 'print' | 'mail' | 'send'
/** השרת בודק הרשאה ורושם ביומן. רק אחרי שהצליח הקובץ יוצא. */
export const logFiles = (rs: Rec[], action: Act, detail: Record<string, unknown> | null = null) => call('log_export', { p_ids: rs.map((r) => r.id), p_action: action, p_title: null, p_detail: detail, p_at: new Date().toISOString() })

const safe = (s: string) => s.replace(/[\\/:*?"<>|\u200e\u200f]/g, ' ').trim()
/** שם הקובץ להורדה: הכותרת שבאפליקציה, בסיומת המקורית */
export const outName = (r: Rec, v = cur(r)) => `${safe(r.title)}.${v?.ext ?? 'txt'}`
export async function download(r: Rec, v = cur(r)!) { const b = await loadFile(r.id, v); await logFiles([r], 'download', { ver: v.n }); saveBlob(b, outName(r, v)) }
export async function downloadZip(rs: Rec[], say: (t: string) => void) {
  const { zip } = await import('fflate'), out: Record<string, [Uint8Array, { level: 0 }]> = {}
  for (const [i, r] of rs.entries()) {
    say(`מוריד ${i + 1} מתוך ${rs.length}`)
    let n = outName(r)
    for (let k = 2; out[n]; k++) n = outName(r).replace(/(\.[^.]+)$/, ` (${k})$1`)
    out[n] = [new Uint8Array(await (await loadFile(r.id, cur(r)!)).arrayBuffer()), { level: 0 }]
  }
  await logFiles(rs, 'zip', { count: rs.length })
  const b = await new Promise<Uint8Array>((ok, no) => zip(out, (e, d) => (e ? no(e) : ok(d))))
  saveBlob(new Blob([b as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), `מסמכים ${new Date().toLocaleDateString('sv')}.zip`)
}
export const shareUrl = (token: string) => `${location.origin}${location.pathname}#/s/${token}`

// ───────────── תיקיות והרשאות ─────────────

export const folderPath = (m: Meta, id?: string | null): Folder[] => { const f = m.folders.find((x) => x.id === id); return f ? [...folderPath(m, f.parent_id), f] : [] }
export const pathName = (m: Meta, id?: string | null) => folderPath(m, id).map((f) => f.name).join(' / ')
export const inside = (m: Meta, id: string): string[] => [id, ...m.folders.filter((f) => f.parent_id === id).flatMap((f) => inside(m, f.id))]

export type Level = 'see' | 'get' | 'edit'
export const LEVELS: [Level, string][] = [['see', 'צפייה בלבד'], ['get', 'צפייה והורדה'], ['edit', 'עריכה']]
export interface Entry { who: string; level: Level }
/** הרשאות כרשימה של מי ומה. who הוא all, t:מזהה צוות או p:מזהה אדם */
export function entries(a?: Acl | null): Entry[] {
  const m = new Map<string, Level>()
  for (const level of ['see', 'get', 'edit'] as const) { const x = a?.[level]; if (!x) continue; if (x.all) m.set('all', level); x.teams.forEach((t) => m.set('t:' + t, level)); x.people.forEach((p) => m.set('p:' + p, level)) }
  return [...m].map(([who, level]) => ({ who, level }))
}
export function toAcl(list: Entry[]): Acl {
  const aud = (l: Level): Aud => { const e = list.filter((x) => x.level === l).map((x) => x.who); return { all: e.includes('all'), teams: e.filter((x) => x.startsWith('t:')).map((x) => x.slice(2)).sort(), people: e.filter((x) => x.startsWith('p:')).map((x) => x.slice(2)).sort() } }
  return { see: aud('see'), edit: aud('edit'), get: aud('get') }
}
export const whoName = (m: Meta, who: string) => who === 'all' ? 'כולם, חוץ ממילואימניקים' : who.startsWith('t:') ? m.teams.find((t) => t.id === who.slice(2))?.name ?? 'צוות' : m.people.find((p) => p.id === who.slice(2))?.full_name ?? 'משתמש'
