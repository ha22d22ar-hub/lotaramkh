import { useEffect, useState } from 'react'
import { message } from './lib/api'
import { enablePush, pushState } from './lib/push'
import { Err, toast } from './ui'

/** הפעלת התראות במכשיר. `quiet` מציג רק כשיש מה לעשות. */
export function PushCard({ quiet }: { quiet?: boolean }) {
  const [s, setS] = useState(pushState), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [hide, setHide] = useState(() => !!localStorage.getItem('lotar-push-later'))
  // מחדש את הרישום אחרי התחברות מחדש
  useEffect(() => { if (quiet && s === 'on' && navigator.onLine) enablePush().catch(() => {}) }, [])
  const on = async () => { setBusy(true); setErr(''); try { const e = await enablePush(); setS(pushState()); if (e) setErr(e); else toast('ההתראות הופעלו במכשיר הזה') } catch (e) { console.error(e); setErr(message(e)) } finally { setBusy(false) } }
  if (quiet && (s !== 'ask' || hide)) return null
  const text = { on: 'ההתראות פעילות במכשיר הזה.', ask: 'קבל תזכורת לדוח היומי, משימות ואישורים גם כשהאפליקציה סגורה.', blocked: 'ההתראות חסומות. אפשר לאשר אותן בהגדרות הדפדפן עבור האתר הזה.', install: 'באייפון צריך קודם להוסיף את האפליקציה למסך הבית: כפתור השיתוף, ואז "הוספה למסך הבית".', none: 'הדפדפן הזה לא תומך בהתראות.' }[s]
  return <div className="note"><span><b>התראות בטלפון.</b> {text}</span><Err>{err}</Err>
    {s === 'ask' && <div className="btns"><button className="btn" disabled={busy} onClick={on}>הפעל התראות</button>{quiet && <button className="btn" onClick={() => { localStorage.setItem('lotar-push-later', '1'); setHide(true) }}>לא עכשיו</button>}</div>}</div>
}

const HOW: Record<string, string> = {
  ask: 'כדי שלא תפספס משימה, תורנות או תזכורת, צריך לאשר קבלת עדכונים במכשיר הזה. אחרי הלחיצה הטלפון ישאל, ובוחרים "אישור".',
  app: 'העדכונים חסומים במכשיר הזה. פותחים את הגדרות הטלפון, נכנסים ל"התראות", בוחרים את האפליקציה ומאשרים. אחר כך חוזרים לכאן ולוחצים "בדוק שוב".',
  blocked: 'העדכונים חסומים במכשיר הזה. פותחים את הגדרות האתר בדפדפן (הסמל ליד הכתובת למעלה), נכנסים ל"התראות" ובוחרים "אישור". אחר כך חוזרים לכאן ולוחצים "בדוק שוב".',
  install: 'באייפון העדכונים עובדים רק מהאפליקציה שבמסך הבית. בספארי לוחצים על כפתור השיתוף, אחר כך "הוסף למסך הבית", ונכנסים מהסמל החדש.',
  none: 'הדפדפן הזה לא יודע לקבל עדכונים. אם פתחת את הקישור מתוך וואטסאפ, פתח אותו ב-Chrome או בספארי.',
}
const PASS = 'lotar-push-gate'
/** בכניסה לאפליקציה כל משתמש מתבקש לאשר עדכונים. מי שהמכשיר שלו לא מאפשר ממשיך, ויתבקש שוב בכניסה הבאה. */
export const pushAsked = (uid: string) => pushState() === 'on' || !navigator.onLine || sessionStorage.getItem(PASS) === uid
export function PushGate({ uid, done }: { uid: string; done: () => void }) {
  const [s, setS] = useState(pushState), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const pass = () => { sessionStorage.setItem(PASS, uid); done() }
  const on = async () => {
    setBusy(true); setErr('')
    try { const e = await enablePush(); if (!e) return pass(); setErr(pushState() === 'blocked' ? '' : e) } catch (e) { console.error(e); setErr(message(e)) } finally { setS(pushState()); setBusy(false) }
  }
  return <div className="gate"><h1>אישור קבלת עדכונים</h1><p>{HOW[s === 'on' ? 'ask' : s === 'blocked' && matchMedia('(display-mode: standalone)').matches ? 'app' : s]}</p>
    {err && <div className="note bad" role="alert">{err}</div>}
    {(s === 'ask' || s === 'on') && <button className="btn main big" disabled={busy} onClick={on}>{busy ? 'רגע…' : 'אישור ומעבר לאפליקציה'}</button>}
    {s === 'blocked' && <button className="btn main big" onClick={() => { const x = pushState(); if (x === 'blocked') setErr('העדכונים עדיין חסומים.'); else { setErr(''); setS(x) } }}>בדוק שוב</button>}
    {(err || !['ask', 'on'].includes(s)) && <button className="link" onClick={pass}>המשך בלי עדכונים הפעם</button>}
  </div>
}
