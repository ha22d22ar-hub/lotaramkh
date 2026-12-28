import { registerSW } from 'virtual:pwa-register'

declare const __BUILD__: string
export const BUILD = __BUILD__
let reg: ServiceWorkerRegistration | undefined
/** מחפש גרסה חדשה. כשיש, היא מותקנת והמסך נטען מחדש לבד. הטיוטות נשמרות במכשיר. */
export const checkUpdate = async () => { if (!reg) return false; await reg.update(); return !!(reg.installing || reg.waiting) }
/** אפליקציה שהותקנה בטלפון חוזרת מהרקע בלי טעינה, ולכן בודקים גם בחזרה אליה */
export function watchUpdates() {
  let last = Date.now()
  registerSW({ immediate: true, onRegisteredSW: (_, r) => { reg = r } })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible' || Date.now() - last < 60_000) return; last = Date.now(); checkUpdate().catch(() => {}) })
}
