// כניסה עם זיהוי פנים, אצבע או סיסמת המכשיר. `start` מנפיק אתגר, `login` בודק את החתימה ומחזיר אסימון כניסה.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { check, start, type Env } from './core.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } })
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, admin = createClient(Deno.env.get('SUPABASE_URL')!, key, { auth: { persistSession: false } })
const env: Env = {
  rpc: async (fn, args) => { const { data, error } = await admin.rpc(fn, args); if (error) throw new Error('rpc: ' + error.message); return data },
  secret: key, origin: new URL(Deno.env.get('SITE_URL') ?? 'https://ha22d22ar-hub.github.io/lotaramkh/docs/').origin,
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const b = await req.json(), s = (x: unknown) => String(x ?? '').slice(0, 4000)
    if (b.action === 'start') return reply(200, await start(env))
    const u = await check(env, { challenge: s(b.challenge), cred: s(b.cred), client: s(b.client), auth: s(b.auth), sig: s(b.sig) })
    if (!u) return reply(403, { message: 'הזיהוי לא פעיל יותר במכשיר הזה. היכנס עם השם והקוד האישי.', hint: 'DENIED' })
    const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email: u.email ?? `${u.id}@users.invalid` })
    if (error) throw error
    return reply(200, { token_hash: data.properties.hashed_token, type: data.properties.verification_type })
  } catch (e) {
    console.error(e)
    return reply(500, { message: 'הכניסה נכשלה. נסה שוב בעוד דקה.' })
  }
})
