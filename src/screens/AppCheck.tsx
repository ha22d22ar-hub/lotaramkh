import { useEffect, useRef, useState } from 'react'
import { call, message, supabase } from '../lib/api'
import { fmtTime } from '../lib/dates'
import { pushState } from '../lib/push'
import { getState, sync } from '../lib/store'
import { go } from '../nav'
import { BUILD, checkUpdate } from '../update'
import { useMeta } from '../ui'

type Res = { ok: boolean; text: string }
const PUSH = { on: '', ask: 'עוד לא אושרו במכשיר הזה. מפעילים במסך ההתראות.', blocked: 'חסומות בהגדרות המכשיר.', install: 'באייפון צריך קודם להוסיף את האפליקציה למסך הבית.', none: 'הדפדפן הזה לא תומך בהתראות.' }
const CHECKS: [string, () => Promise<Res>][] = [
  ['חיבור לשרת', async () => { const t = performance.now(); await call('push_key'); const ms = Math.round(performance.now() - t); return { ok: ms < 3000, text: ms < 3000 ? `השרת ענה תוך ${ms} אלפיות שנייה.` : `השרת ענה, אבל לאט: ${(ms / 1000).toFixed(1)} שניות.` } }],
  ['הכניסה שלך', async () => { const { data } = await supabase.auth.getSession(); return data.session ? { ok: true, text: 'אתה מחובר במכשיר הזה.' } : { ok: false, text: 'צריך להתחבר מחדש.' } }],
  ['סנכרון נתונים', async () => {
    await sync()
    const s = getState(), bad = [...s.pending.values()].filter((p) => p.state !== 'pending').length, n = s.pending.size
    if (s.syncError || !s.online) return { ok: false, text: s.syncError ?? 'אין חיבור, הנתונים יסונכרנו כשתהיה קליטה.' }
    return { ok: !n, text: bad ? `${bad} שינויים צריכים טיפול. הקש על מצב הסנכרון למעלה.` : n ? `${n} שינויים מחכים לשליחה.` : `הכל נשלח. סונכרן ${s.lastSync ? fmtTime(s.lastSync) : 'עכשיו'}.` }
  }],
  ['אחסון במכשיר', async () => {
    const k = 'lotar-check'; localStorage.setItem(k, '1'); const wrote = localStorage.getItem(k) === '1'; localStorage.removeItem(k)
    const e = await navigator.storage?.estimate?.(), free = e?.quota ? (e.quota - (e.usage ?? 0)) / 1048576 : undefined
    return { ok: wrote && (free === undefined || free > 50), text: !wrote ? 'אי אפשר לשמור במכשיר.' : free === undefined ? 'השמירה במכשיר עובדת.' : free > 50 ? `השמירה עובדת, תפוסים ${Math.max(1, Math.round((e!.usage ?? 0) / 1048576))} מ״ב.` : 'נשאר מעט מקום במכשיר.' }
  }],
  ['התראות', async () => {
    const s = pushState(); if (s !== 'on') return { ok: false, text: PUSH[s] }
    const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager.getSubscription()
    return sub ? { ok: true, text: 'מאושרות והמכשיר רשום.' } : { ok: false, text: 'מאושרות, אבל המכשיר לא רשום. צא מהאפליקציה והיכנס שוב.' }
  }],
  ['גרסת האפליקציה', async () => (await checkUpdate()) ? { ok: false, text: 'יש גרסה חדשה, היא מותקנת עכשיו.' } : { ok: true, text: `מעודכנת, מ-${BUILD}.` }],
]

/** בדיקות אמיתיות של המכשיר והחיבור. הקשה על שורה מריצה אותה שוב. */
export function AppCheck() {
  const { dm } = useMeta(), [res, setRes] = useState<(Res | null)[]>(() => CHECKS.map(() => null)), tap = useRef(0)
  const run = async (i: number) => {
    const put = (r: Res | null) => setRes((l) => l.map((x, j) => (j === i ? r : x)))
    put(null)
    try { put(await CHECKS[i][1]()) } catch (e) { put({ ok: false, text: message(e) }) }
  }
  const all = () => CHECKS.forEach((_, i) => void run(i))
  useEffect(all, [])
  const press = (i: number) => {
    // dblclick לא מגיע בכל הטלפונים, ולכן נמדד הזמן בין שתי הקשות
    if (i === CHECKS.length - 1) { const now = Date.now(), twice = now - tap.current < 600; tap.current = twice ? 0 : now; if (twice) return go('dm') }
    void run(i)
  }
  const bad = res.filter((x) => x && !x.ok).length, wait = res.some((x) => !x)
  return <><p className="sub">{wait ? 'בודק…' : bad ? `${bad === 1 ? 'בדיקה אחת דורשת' : `${bad} בדיקות דורשות`} טיפול.` : 'הכל תקין.'}</p>
    <div className="card">{CHECKS.map(([t], i) => { const r = res[i]; return <button key={t} className="row check-row" onClick={() => press(i)}><span className="grow"><b>{t}{i === CHECKS.length - 1 && !!dm?.unread && <i className="dot" />}</b><span className="sub">{r?.text ?? 'בודק…'}</span></span>{r && <span className={'tag ' + (r.ok ? 'ok' : 'warn')}>{r.ok ? 'תקין' : 'לבדוק'}</span>}</button> })}</div>
    <button className="btn main" onClick={all}>בדוק הכל שוב</button></>
}
