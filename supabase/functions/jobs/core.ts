// הלוגיקה של jobs בלי תלות בסביבה, כדי ששרת הפיתוח והבדיקות יריצו בדיוק אותו קוד.
import { buildDeck } from '../../../src/lib/deck.ts'
import { mailHtml, mailSubject } from '../../../src/lib/mail.ts'
import { buildWeek, slides } from '../../../src/lib/week.ts'

export interface Mail { to: string; subject: string; html: string; attachment?: { filename: string; base64: string } }
export interface Env {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<any>
  photo: (path: string) => Promise<Uint8Array>
  mail: (m: Mail) => Promise<void>
  /** מחזיר false כשהמכשיר כבר לא רשום */
  push: (sub: { endpoint: string }, payload: string, keys: { publicKey: string; privateKey: string }) => Promise<boolean>
  newKeys: () => { publicKey: string; privateKey: string }
  Pptx: new () => any
}

export async function sendWeek(e: Env, id: string, by: string | null) {
  try {
    const d = await e.rpc('week_data', { p_id: id })
    if (!d.to.length) throw new Error('למנהל אין כתובת מייל. הוסף אותה בכרטיס המשתמש.')
    const name = (x: string) => d.people.find((p: { id: string }) => p.id === x)?.full_name ?? ''
    const snap = buildWeek(d.record, d.records, name, d.settings.presentation_template, d.today)
    const attachment = d.settings.weekly.deck ? { filename: `סיכום שבוע ${snap.from}.pptx`, base64: await buildDeck(e.Pptx, slides(snap), (p) => e.photo(`${p.rec}/${p.id}.jpg`), 'base64') } : undefined
    for (const t of d.to) await e.mail({ to: t.email, subject: mailSubject(snap), html: mailHtml(snap, t.name, d.settings.weekly.site, id), attachment })
    await e.rpc('week_result', { p_id: id, p_by: by, p_snapshot: snap, p_to: d.to.map((t: { email: string }) => t.email), p_error: null })
  } catch (x) {
    await e.rpc('week_result', { p_id: id, p_by: by, p_snapshot: null, p_to: null, p_error: String((x as Error).message ?? x) })
    throw x
  }
}

export async function tick(e: Env, key: string) {
  const j = await e.rpc('claim_jobs', { p_key: key })
  if (!j.vapid_public) { const k = e.newKeys(); await e.rpc('set_vapid', { p_public: k.publicKey, p_private: k.privateKey }) }
  const gone: string[] = []
  await Promise.all(j.push.map(async (n: { sub: { endpoint: string }; title: string; body: string; url: string; ack: boolean }) => {
    try { if (!(await e.push(n.sub, JSON.stringify({ title: n.title, body: n.body, url: n.url, ack: n.ack }), { publicKey: j.vapid_public, privateKey: j.vapid_private }))) gone.push(n.sub.endpoint) } catch (x) { console.error('push', x) }
  }))
  if (gone.length) await e.rpc('drop_push', { p_endpoints: gone })
  let failed = 0
  for (const id of j.weeks) await sendWeek(e, id, null).catch((x) => { failed++; console.error('week', x) })
  return { push: j.push.length, gone: gone.length, weeks: j.weeks.length, failed }
}
