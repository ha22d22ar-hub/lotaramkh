// שתי כניסות: התזמון (כותרת x-cron-key) שולח תזכורות וסיכום, ומנהל מחובר שולח סיכום בלחיצה.
// סודות למייל: SMTP_USER ו-SMTP_PASS. ברירת המחדל היא Gmail עם סיסמת אפליקציה.
import { createClient } from 'npm:@supabase/supabase-js@2'
import nodemailer from 'npm:nodemailer@10.6.7'
import pptx from 'npm:pptxgenjs@4.0.1'
import * as webpush from 'npm:web-push@4.0.0'
import { sendWeek, tick, type Env } from './core.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } })
const url = Deno.env.get('SUPABASE_URL')!, admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

const env: Env = {
  rpc: async (fn, args) => { const { data, error } = await admin.rpc(fn, args); if (error) throw new Error(error.message); return data },
  photo: async (path) => { const { data, error } = await admin.storage.from('photos').download(path); if (error) throw error; return new Uint8Array(await data.arrayBuffer()) },
  mail: async (m) => {
    const user = Deno.env.get('SMTP_USER'), pass = Deno.env.get('SMTP_PASS')
    if (!user || !pass) throw new Error('שליחת מייל עוד לא הוגדרה. צריך להוסיף SMTP_USER ו-SMTP_PASS ב-Supabase.')
    await nodemailer.createTransport({ host: Deno.env.get('SMTP_HOST') ?? 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } }).sendMail({
      from: { name: 'ניהול המחלקה', address: user }, to: m.to, subject: m.subject, html: m.html,
      attachments: m.attachment ? [{ filename: m.attachment.filename, content: m.attachment.base64, encoding: 'base64' }] : [],
    })
  },
  push: async (sub, payload, k) => {
    const r = webpush.generateRequestDetails(sub as never, payload, { vapidDetails: { subject: url, ...k }, TTL: 6 * 3600 })
    const res = await fetch(r.endpoint, { method: 'POST', headers: r.headers as unknown as Record<string, string>, body: r.body as unknown as BodyInit })
    await res.body?.cancel()
    if (res.status === 404 || res.status === 410) return false
    if (!res.ok) throw new Error('push ' + res.status)
    return true
  },
  newKeys: () => webpush.generateVAPIDKeys(),
  Pptx: ((pptx as unknown as { default?: unknown }).default ?? pptx) as Env['Pptx'],
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const key = req.headers.get('x-cron-key')
  try {
    if (key) return reply(200, await tick(env, key))
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const { id } = await req.json()
    const { data: by, error } = await caller.rpc('can_send_week', { p_id: id })
    if (error) return reply(403, { message: error.message, hint: error.hint })
    await sendWeek(env, id, by)
    return reply(200, { ok: true })
  } catch (e) {
    console.error(e)
    return reply(500, { message: (e as Error).message || 'השליחה נכשלה. נסה שוב.' })
  }
})
