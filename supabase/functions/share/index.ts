// פתוח בלי כניסה, כי מי שמקבל קישור לא רשום. ההרשאה היא הקישור עצמו, ובמייל המשתמש המחובר.
// סודות למייל: SMTP_USER ו-SMTP_PASS, כמו ב-jobs.
import { encodeBase64 } from 'jsr:@std/encoding@1/base64'
import { createClient } from 'npm:@supabase/supabase-js@2'
import nodemailer from 'npm:nodemailer@10.6.7'
import { share, ShareError } from './core.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } })
const url = Deno.env.get('SUPABASE_URL')!, admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!), lib = admin.storage.from('library')
const user = Deno.env.get('SMTP_USER'), pass = Deno.env.get('SMTP_PASS')

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    return reply(200, await share({
      admin: async (fn, args) => { const { data, error } = await admin.rpc(fn, args); if (error) throw error; return data },
      caller: async (fn, args) => { const { data, error } = await caller.rpc(fn, args); if (error) throw new ShareError(error.message, error.hint ?? 'DENIED'); return data },
      sign: async (path) => { const { data, error } = await lib.createSignedUrl(path, 300); if (error) throw error; return data.signedUrl },
      read: async (path) => { const { data, error } = await lib.download(path); if (error) throw error; return encodeBase64(await data.arrayBuffer()) },
      mailReady: () => !!user && !!pass,
      mail: async (m) => { await nodemailer.createTransport({ host: Deno.env.get('SMTP_HOST') ?? 'smtp.gmail.com', port: 465, secure: true, auth: { user: user!, pass: pass! } }).sendMail({
        from: { name: 'ניהול המחלקה', address: user! }, to: m.to, subject: m.subject, html: m.html, attachments: [{ filename: m.attachment!.filename, content: m.attachment!.base64, encoding: 'base64' }] }) },
    }, await req.json()))
  } catch (e) {
    if (e instanceof ShareError) return reply(400, { message: e.message, hint: e.hint })
    console.error(e)
    return reply(500, { message: 'הפעולה נכשלה בשרת. נסה שוב.', hint: 'NETWORK' })
  }
})
