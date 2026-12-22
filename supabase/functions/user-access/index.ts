// יוצר/מעדכן את חשבון הכניסה של משתמש, ומפיק עבורו קישור כניסה חד-פעמי.
// בדיקת ההרשאה נעשית במסד (access_target) בזהות של המנהל שקרא לפונקציה.
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const url = Deno.env.get('SUPABASE_URL')!
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  })
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

  const { profile_id, action } = await req.json()
  const { data: t, error } = await caller.rpc('access_target', { p_id: profile_id })
  if (error) return reply(403, { message: error.message, hint: error.hint })

  // למי שאין מייל נוצרת כתובת פנימית שלא נשלח אליה דבר
  const email = t.email ?? `${t.id}@users.invalid`
  const attrs = { email, email_confirm: true, ...(t.phone && { phone: t.phone.slice(1), phone_confirm: true }) }
  const { data, error: e1 } = t.auth_user_id
    ? await admin.auth.admin.updateUserById(t.auth_user_id, attrs)
    : await admin.auth.admin.createUser(attrs)
  if (e1 || !data.user) {
    console.error(e1)
    return reply(400, { message: 'לא הצלחנו להכין את הכניסה. בדוק שהטלפון והמייל נכונים ולא שייכים למשתמש אחר.' })
  }
  if (!t.auth_user_id) {
    const { error: e2 } = await admin.rpc('link_auth_user', { p_id: t.id, p_auth: data.user.id })
    if (e2) return reply(500, { message: 'החשבון נוצר אבל לא חובר למשתמש. נסה שוב.' })
  }
  if (action !== 'link') return reply(200, { ok: true })

  const { data: link, error: e3 } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
  if (e3) return reply(500, { message: 'לא הצלחנו להפיק קישור. נסה שוב בעוד דקה.' })
  return reply(200, { token_hash: link.properties.hashed_token, type: link.properties.verification_type })
})
