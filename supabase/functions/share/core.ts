// קישור חיצוני ושליחת קובץ במייל. בלי תלות בסביבה, כדי ששרת הפיתוח יריץ בדיוק אותו קוד.
import type { Mail } from '../jobs/core.ts'

type Rpc = (fn: string, args: Record<string, unknown>) => Promise<any>
export interface ShareEnv {
  admin: Rpc
  /** קריאה בשם המשתמש המחובר */
  caller: Rpc
  /** כתובת זמנית לקובץ */
  sign: (path: string) => Promise<string>
  /** הקובץ ב-base64 */
  read: (path: string) => Promise<string>
  mailReady: () => boolean
  mail: (m: Mail) => Promise<void>
}
export class ShareError extends Error { hint: string; constructor(message: string, hint = 'INVALID') { super(message); this.hint = hint } }
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export async function share(e: ShareEnv, b: Record<string, unknown>): Promise<unknown> {
  if (typeof b.token === 'string') {
    if (!/^[\w-]{16,100}$/.test(b.token)) return { error: 'הקישור לא תקין. בקש קישור חדש ממי ששלח לך אותו.' }
    const { path, ...r } = await e.admin('open_share', { p_token: b.token, p_pass: typeof b.pass === 'string' ? b.pass.slice(0, 200) : null, p_get: b.get === true })
    return path ? { ...r, url: await e.sign(path) } : r
  }
  if (typeof b.mail === 'string') {
    const to = String(b.to ?? '').trim(), note = String(b.note ?? '').slice(0, 2000)
    if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(to)) throw new ShareError('כתובת המייל לא תקינה.')
    const f = await e.caller('mail_target', { p_id: b.mail })
    if (f.size > 18 * 1048576) throw new ShareError('הקובץ גדול מדי לצירוף למייל. שלח קישור במקום.')
    if (!e.mailReady()) throw new ShareError('שליחת מייל עוד לא הוגדרה בשרת. בינתיים אפשר ליצור קישור ולשלוח אותו.')
    const base64 = await e.read(f.path)
    // קודם רושמים ביומן, כדי שקובץ לא ייצא בלי תיעוד
    await e.caller('log_export', { p_ids: [b.mail], p_action: 'mail', p_title: null, p_detail: { to }, p_at: new Date().toISOString() })
    await e.mail({ to, subject: f.title, attachment: { filename: `${f.title.replace(/[\\/:*?"<>|\r\n]/g, ' ')}.${/\.([^.]+)$/.exec(f.name)?.[1] ?? 'bin'}`, base64 },
      html: `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:16px;line-height:1.6">${note ? `<p style="white-space:pre-wrap">${esc(note)}</p>` : ''}<p>מצורף הקובץ "${esc(f.title)}".</p><p style="color:#6b5a5d">נשלח על ידי ${esc(f.by)} מאפליקציית ניהול המחלקה.</p></div>` })
    return { ok: true }
  }
  throw new ShareError('בקשה לא מוכרת.')
}
