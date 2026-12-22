import { call } from './api'

export const pushState = (): 'on' | 'ask' | 'blocked' | 'install' | 'none' => {
  const ios = /iPhone|iPad/.test(navigator.userAgent), standalone = matchMedia('(display-mode: standalone)').matches
  if (!('PushManager' in window) || !('Notification' in window)) return ios && !standalone ? 'install' : 'none'
  return Notification.permission === 'denied' ? 'blocked' : Notification.permission === 'granted' ? 'on' : 'ask'
}
const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
/** רושם את המכשיר להתראות. בטוח להריץ שוב: אותו מכשיר מעדכן את הרישום הקיים. */
export async function enablePush(): Promise<string | null> {
  if ((await Notification.requestPermission()) !== 'granted') return 'ההתראות חסומות בדפדפן. אפשר לאשר אותן בהגדרות האתר.'
  const key = await call<string | null>('push_key', {})
  if (!key) return 'ההתראות עוד לא הופעלו בשרת. נסה שוב בעוד כמה דקות.'
  const reg = await navigator.serviceWorker.ready, applicationServerKey = bytes(key)
  let sub = await reg.pushManager.getSubscription()
  const old = sub?.options.applicationServerKey
  if (sub && old && String(new Uint8Array(old)) !== String(applicationServerKey)) { await sub.unsubscribe(); sub = null }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
  await call('save_push', { p_sub: sub.toJSON() })
  return null
}
