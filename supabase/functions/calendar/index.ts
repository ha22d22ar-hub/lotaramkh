// שלוש כניסות: התזמון (כותרת x-cron-key), חזרה מ-Google (GET), ומשתמש מחובר שמתחיל חיבור (POST).
// סודות: GOOGLE_CLIENT_ID ו-GOOGLE_CLIENT_SECRET. בלעדיהם החיבור לא מוצג באפליקציה.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { finish, startUrl, work, type Env } from './core.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } })
const url = Deno.env.get('SUPABASE_URL')!, admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const SITE = Deno.env.get('SITE_URL') ?? 'https://ha22d22ar-hub.github.io/lotaramkh/docs/'
const env: Env = {
  rpc: async (fn, args) => { const { data, error } = await admin.rpc(fn, args); if (error) throw new Error(error.message); return data },
  fetch: (u, init) => fetch(u, { ...init, signal: AbortSignal.timeout(15_000) }),
  client: Deno.env.get('GOOGLE_CLIENT_ID')?.trim() ?? '', secret: Deno.env.get('GOOGLE_CLIENT_SECRET')?.trim() ?? '', self: url + '/functions/v1/calendar',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method === 'GET') {
    let name = ''
    const r = await finish(env, new URL(req.url).searchParams, (n) => { name = n }).catch((e) => { console.error(e); return 'bad' })
    return new Response(null, { status: 302, headers: { Location: `${SITE}calendar.html#${r}${r === 'ok' && name ? '=' + encodeURIComponent(name) : ''}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
  }
  try {
    const key = req.headers.get('x-cron-key')
    if (key) return reply(200, await work(env, key))
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const body = await req.json().catch(() => ({}))
    // סנכרון מיידי אחרי שינוי בלו״ז או כשפותחים אותו
    if (body?.sync) {
      const { data: who, error } = await caller.rpc('calendar_now', { p_who: body.who ?? null })
      if (error) return reply(403, { message: error.message, hint: error.hint })
      if (who) await work(env, null, who)
      return reply(200, { done: !!who })
    }
    const { data, error } = await caller.rpc('calendar_start')
    if (error) return reply(403, { message: error.message, hint: error.hint })
    return reply(200, { url: startUrl(env, data) })
  } catch (e) {
    console.error(e)
    return reply(500, { message: 'החיבור נכשל. נסה שוב בעוד דקה.' })
  }
})
