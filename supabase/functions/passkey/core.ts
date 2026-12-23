// אימות כניסה ב-WebAuthn. משותף לפונקציית הקצה, לשרת הפיתוח ולבדיקות.
export interface Env { rpc: (fn: string, args: Record<string, unknown>) => Promise<any>; secret: string; origin: string }
export interface Signed { challenge: string; cred: string; client: string; auth: string; sig: string }
type Bytes = Uint8Array<ArrayBuffer>

const enc = new TextEncoder(), LIFE = 3 * 60_000
export const unb64 = (s: string): Bytes => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
export const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
const sha = async (b: Bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', b))
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])
const mac = async (secret: string, data: Bytes) => new Uint8Array(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', enc.encode('passkey:' + secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), data))

/** אתגר חתום עם שעה, כדי לא לשמור במסד בקשות של מי שלא נכנס */
export async function start(env: Env, now = Date.now()) {
  const head = new Uint8Array(24); new DataView(head.buffer).setFloat64(0, now); crypto.getRandomValues(head.subarray(8))
  const out = new Uint8Array(56); out.set(head); out.set(await mac(env.secret, head), 24)
  return { challenge: b64(out) }
}
/** חתימת ECDSA מגיעה בקידוד DER, ו-WebCrypto מצפה ל-r ו-s ברצף */
function raw(der: Bytes): Bytes {
  const out = new Uint8Array(64); let at = 2
  for (const end of [32, 64]) {
    if (der[at] !== 2) throw new Error('der')
    const n = der[at + 1], v = der.subarray(at + 2, at + 2 + n), x = v[0] === 0 ? v.subarray(1) : v
    if (x.length > 32) throw new Error('der')
    out.set(x, end - x.length); at += 2 + n
  }
  return out
}
async function signed(alg: number, key: string, sig: Bytes, data: Bytes) {
  const algo = alg === -7 ? { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
  return crypto.subtle.verify(algo, await crypto.subtle.importKey('spki', unb64(key), algo, false, ['verify']), alg === -7 ? raw(sig) : sig, data)
}
/** מחזיר את המשתמש אם החתימה, האתר, האתגר ואימות בעל המכשיר תקינים. אחרת null. */
export async function check(env: Env, x: Signed, now = Date.now()): Promise<{ id: string; email: string | null } | null> {
  try {
    const ch = unb64(x.challenge), head = ch.slice(0, 24), age = now - new DataView(head.buffer).getFloat64(0)
    if (ch.length !== 56 || !same(ch.slice(24), await mac(env.secret, head)) || !(age >= 0 && age < LIFE)) return null
    const client = unb64(x.client), c = JSON.parse(new TextDecoder().decode(client)), auth = unb64(x.auth)
    if (c.type !== 'webauthn.get' || c.challenge !== b64(ch) || c.origin !== env.origin || c.crossOrigin === true) return null
    // 1: נוכחות, 4: אימות בעל המכשיר בפנים, אצבע או סיסמה
    if (auth.length < 37 || !same(auth.slice(0, 32), await sha(enc.encode(new URL(env.origin).hostname))) || (auth[32] & 5) !== 5) return null
    const k = await env.rpc('passkey_get', { p_cred: x.cred })
    if (!k) return null
    const data = new Uint8Array(auth.length + 32); data.set(auth); data.set(await sha(client), auth.length)
    if (!(await signed(k.alg, k.key, unb64(x.sig), data)) || !(await env.rpc('passkey_use', { p_cred: x.cred, p_challenge: b64(ch) }))) return null
    return { id: k.id, email: k.email }
  } catch (e) { if (e instanceof Error && e.message.startsWith('rpc:')) throw e; return null }
}
