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
