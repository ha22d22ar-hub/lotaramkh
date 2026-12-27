import { useState } from 'react'
import { call, calendarUrl, message } from './lib/api'
import { sync } from './lib/store'
import { Err, toast, useMeta } from './ui'

const WHAT = 'היומן שלך מתחבר לשני הכיוונים. מה שמוצג אצלך ב-Google Calendar מופיע בלו״ז האישי שלך כאן, ומפקדים ומנהלים רואים רק "תפוס" ואת השעות. הלו״ז, המשימות, הפגישות והמסדרים מכאן מופיעים ב-Google ביומן נפרד בשם "המחלקה", שם ושעה בלבד.'
const WARN = 'במסך של Google מסמנים את כל ההרשאות. אם מופיע שהאפליקציה לא מאומתת, לוחצים "מתקדם" ואז ממשיכים. את היומן הפרטי שלך האפליקציה רק קוראת, ולא יכולה לשנות.'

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
  return <div className="note"><span><b>Google Calendar.</b> {c.state === 'on' ? (c.reads && c.account ? <>היומן מחובר לשני הכיוונים. שינויים מתעדכנים תוך כ-10 דקות. החשבון: <bdi>{c.account}</bdi></> : c.reads ? 'היומן מחובר, אבל רק היומן הראשי. כדי לראות את כל היומנים שלך, חבר שוב וסמן את כל ההרשאות.' : 'היומן מחובר, אבל לא אושרה קריאה של האירועים שלך. כדי לראות אותם כאן, חבר שוב וסמן את כל ההרשאות.') : c.state === 'lost' ? 'החיבור התנתק. חבר שוב כדי שהיומן ימשיך להתעדכן.' : WHAT}</span><Err>{err}</Err>
    {c.state === 'on' && !(c.reads && c.account) && <button className="btn main" disabled={busy} onClick={connect}>חבר שוב</button>}
    {c.state === 'on' ? <button className="btn" disabled={busy} onClick={off}>נתק את היומן</button> : <button className="btn" disabled={busy} onClick={connect}>{c.state === 'lost' ? 'חבר שוב' : 'חבר יומן'}</button>}</div>
}
