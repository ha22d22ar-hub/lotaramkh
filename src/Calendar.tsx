import { useState } from 'react'
import { call, calendarUrl, message } from './lib/api'
import { sync } from './lib/store'
import { Err, toast, useMeta } from './ui'

const WHAT = 'הלו״ז האישי, המשימות, הפגישות והמסדרים שלך יופיעו ב-Google Calendar, ביומן נפרד בשם "המחלקה". רק השם והשעה עוברים ל-Google, בלי פרטים ובלי מידע רגיש. לשאר האירועים שלך אין לנו גישה.'
const WARN = 'אם Google מציגה שהאפליקציה לא מאומתת, לוחצים "מתקדם" ואז ממשיכים.'

function useConnect() {
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(''); try { await f() } catch (e) { setErr(message(e)) } finally { setBusy(false) } }
  return { err, busy, run, connect: () => run(async () => { location.href = await calendarUrl() }) }
}

/** מוצג פעם אחת לכל משתמש. אפשר לדלג, ולחבר אחר כך מ"החשבון שלי". */
export function CalendarGate() {
  const { err, busy, run, connect } = useConnect()
  return <div className="gate"><h1>חיבור ליומן שלך</h1><p>{WHAT}</p><p>{WARN}</p>
    <Err>{err}</Err>
    <button className="btn main big" disabled={busy} onClick={connect}>{busy ? 'רגע…' : 'חבר את Google Calendar'}</button>
    <button className="link" disabled={busy} onClick={() => run(async () => { await call('calendar_skip', {}); await sync() })}>לא עכשיו</button>
  </div>
}

export function CalendarCard() {
  const c = useMeta().calendar, { err, busy, run, connect } = useConnect()
  if (!c?.ready) return null
  const off = () => { if (confirm('לנתק? היומן "המחלקה" יימחק מ-Google Calendar שלך. באפליקציה לא יימחק כלום.')) void run(async () => { await call('calendar_off', {}); toast('היומן נותק ויימחק בדקות הקרובות'); await sync() }) }
  return <div className="note"><span><b>Google Calendar.</b> {c.state === 'on' ? 'היומן מחובר. שינויים מתעדכנים בו תוך כמה דקות.' : c.state === 'lost' ? 'החיבור התנתק. חבר שוב כדי שהיומן ימשיך להתעדכן.' : WHAT}</span><Err>{err}</Err>
    {c.state === 'on' ? <button className="btn" disabled={busy} onClick={off}>נתק את היומן</button> : <button className="btn" disabled={busy} onClick={connect}>{c.state === 'lost' ? 'חבר שוב' : 'חבר יומן'}</button>}</div>
}
