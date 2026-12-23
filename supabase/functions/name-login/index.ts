// כניסה עם שם פרטי וקוד אישי, ובפעם הראשונה עם השם בלבד (חיילים ומפקדי צוותים) או בקישור אישי. הכול נבדק במסד (name_target), כולל הגבלת ניסיונות לפי מכשיר וחיבור.
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
    const { name, code, invite, device } = await req.json(), cut = (x: unknown, n: number) => x == null ? null : String(x).slice(0, n)
    const ip = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? ''
    const { data: t, error } = await admin.rpc('name_target', { p_name: String(name ?? '').slice(0, 60), p_code: cut(code, 20), p_device: cut(device, 80), p_ip: ip, p_invite: cut(invite, 80) })
    if (error) throw error
    if (t.error) return reply(403, { message: t.error, hint: 'DENIED' })
    if (t.need_code) return reply(200, { need_code: true })
    const email = t.email ?? `${t.id}@users.invalid`
    if (!t.auth_user_id) {
      const { data, error: e1 } = await admin.auth.admin.createUser({ email, email_confirm: true, ...(t.phone && { phone: t.phone.slice(1), phone_confirm: true }) })
      if (e1) throw e1
      const { error: e2 } = await admin.rpc('link_auth_user', { p_id: t.id, p_auth: data.user!.id })
      if (e2) throw e2
    }
    const { data: link, error: e3 } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
    if (e3) throw e3
    return reply(200, { token_hash: link.properties.hashed_token, type: link.properties.verification_type })
  } catch (e) {
    console.error(e)
    return reply(500, { message: 'הכניסה נכשלה. נסה שוב בעוד דקה.' })
  }
})
