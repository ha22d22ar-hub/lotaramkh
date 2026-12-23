import { ApiError, call, deviceName, OFFLINE, supabase } from './api'

// זיהוי פנים, אצבע או סיסמת המכשיר (WebAuthn). המכשיר עושה את הזיהוי, והשרת מקבל רק חתימה.
const KEY = 'lotar-face', OPEN = 'lotar-face-ok', IDLE = 5 * 60_000
export interface Face { uid: string; name: string; cred: string }

const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
const unb64 = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
const random = () => crypto.getRandomValues(new Uint8Array(32))

const ua = navigator.userAgent
export const FACE = /iPhone|iPad/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1) ? 'Face ID' : /Mac/.test(ua) ? 'Touch ID' : /Windows/.test(ua) ? 'Windows Hello' : 'זיהוי פנים או אצבע'
export const faceAble = async () => !!globalThis.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false)

/** המשתמש האחרון שהפעיל זיהוי במכשיר הזה. נשמר גם אחרי התנתקות. */
export function face(): Face | null { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { return null } }
export const forget = () => localStorage.removeItem(KEY)
const remember = (f: Face) => localStorage.setItem(KEY, JSON.stringify(f))

export const opened = (uid: string) => sessionStorage.setItem(OPEN, uid)
export const faceLocked = (uid: string | undefined) => !!uid && face()?.uid === uid && sessionStorage.getItem(OPEN) !== uid
/** אחרי חמש דקות ברקע האפליקציה ננעלת שוב */
export function watchIdle(changed: () => void) {
  let left = 0
  const f = () => { if (document.hidden) left = Date.now(); else if (left && Date.now() - left > IDLE) { sessionStorage.removeItem(OPEN); changed() } }
  document.addEventListener('visibilitychange', f)
  return () => document.removeEventListener('visibilitychange', f)
}

function failed(e: unknown): never {
  if (e instanceof ApiError) throw e
  const n = (e as DOMException)?.name
  if (n === 'NotAllowedError' || n === 'AbortError') throw new ApiError('הזיהוי בוטל או לא הצליח. נסה שוב.', 'CANCEL')
  console.error(e)
  throw new ApiError('הזיהוי לא עובד במכשיר הזה. אפשר להיכנס עם השם והקוד האישי.', 'NONE')
}
const ask = (challenge: Uint8Array<ArrayBuffer>, cred?: string) => navigator.credentials.get({ publicKey: {
  challenge, rpId: location.hostname, userVerification: 'required', timeout: 60_000, ...(cred && { allowCredentials: [{ type: 'public-key' as const, id: unb64(cred), transports: ['internal' as const] }] }),
} }).then((c) => c as PublicKeyCredential, failed)

export async function faceOn(uid: string, name: string, code: string) {
  const c = await navigator.credentials.create({ publicKey: {
    challenge: random(), rp: { id: location.hostname, name: 'ניהול המחלקה' }, user: { id: new TextEncoder().encode(uid), name, displayName: name },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], timeout: 60_000, attestation: 'none',
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
  } }).then((x) => x as PublicKeyCredential, failed)
  const r = c.response as AuthenticatorAttestationResponse, key = r.getPublicKey?.()
  if (!key) throw new ApiError('הדפדפן ישן מדי לזיהוי. עדכן את המכשיר ונסה שוב.', 'NONE')
  const out = await call<{ error?: string }>('passkey_add', { p_cred: c.id, p_alg: r.getPublicKeyAlgorithm(), p_key: b64(key), p_device: deviceName(), p_code: code })
  if (out.error) throw new ApiError(out.error, 'INVALID')
  remember({ uid, name, cred: c.id }); opened(uid)
}
export async function faceOff() {
  const f = face(); if (f) await call('passkey_remove', { p_cred: f.cred })
  forget()
}
/** פתיחת הנעילה במכשיר שכבר מחובר. עובד גם בלי רשת. */
export async function faceOpen(f: Face) { await ask(random(), f.cred); opened(f.uid) }

async function edge<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('passkey', { body })
  if (!error) return data as T
  const b = await (error.context as Response | undefined)?.json?.().catch(() => null)
  throw new ApiError(b?.message ?? OFFLINE, b?.hint ?? 'NETWORK')
}
/** כניסה מלאה. בלי `f` המכשיר מציע את המשתמשים ששמורים בו. */
export async function faceLogin(f: Face | null) {
  const { challenge } = await edge<{ challenge: string }>({ action: 'start' }), c = await ask(unb64(challenge), f?.cred), r = c.response as AuthenticatorAssertionResponse
  const t = await edge<{ token_hash: string; type: 'magiclink' }>({ action: 'login', challenge, cred: c.id, client: b64(r.clientDataJSON), auth: b64(r.authenticatorData), sig: b64(r.signature) })
  return { ...t, cred: c.id }
}
export const keep = (uid: string, name: string, cred: string) => { remember({ uid, name, cred }); opened(uid) }
