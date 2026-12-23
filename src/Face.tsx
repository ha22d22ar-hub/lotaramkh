import { useEffect, useState } from 'react'
import { message } from './lib/api'
import { FACE, face, faceAble, faceOff, faceOn, faceOpen } from './lib/face'
import { signOut, useStore } from './lib/store'
import { Err, F, toast, useMeta } from './ui'

const digits = (s: string) => s.replace(/\D/g, '').slice(0, 6)
const LATER = 'lotar-face-later'
const WHAT = 'הזיהוי נעשה בתוך המכשיר, ושום תמונה או טביעת אצבע לא נשלחות אלינו. אם אין זיהוי פנים או אצבע, משתמשים בסיסמה של המכשיר.'

/** הקוד שנבחר זה עתה, כדי שלא יצטרכו להקליד אותו שוב */
let fresh = ''
export const freshCode = (c: string) => { fresh = c }

function useFace(done: () => void) {
  const m = useMeta(), { uid } = useStore(), [code, setCode] = useState(fresh), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(''); try { await f(); done() } catch (e) { setErr(message(e)) } finally { setBusy(false) } }
  const need = !!m.me.name_login, on = () => run(async () => { await faceOn(uid!, m.me.full_name, code); fresh = ''; toast('הזיהוי הופעל במכשיר הזה') })
  const field = need && !fresh && <F label="הקוד האישי שלך"><input className="ltr" type="password" inputMode="numeric" autoComplete="current-password" value={code} onChange={(e) => setCode(digits(e.target.value))} /></F>
  return { err, busy, run, on, field, ok: !need || code.length === 6 }
}

/** מוצע פעם אחת בכל מכשיר שיש בו זיהוי */
let passed = ''
export const faceAsked = (uid: string) => passed === uid || face()?.uid === uid || localStorage.getItem(LATER) === uid || !navigator.onLine
export function FaceGate({ uid, done }: { uid: string; done: () => void }) {
  const [able, setAble] = useState<boolean>(), { err, busy, on, field, ok } = useFace(done), later = () => { fresh = ''; localStorage.setItem(LATER, uid); done() }
  useEffect(() => { void faceAble().then((x) => { setAble(x); if (!x) { passed = uid; done() } }) }, [])
  if (!able) return null
  return <div className="gate"><h1>כניסה עם {FACE}</h1><p>המכשיר יזכור אותך, ובכל פתיחה של האפליקציה תזדהה במקום להקליד קוד.</p><p>{WHAT}</p>
    <form className="sec" style={{ gap: 16 }} onSubmit={(e) => { e.preventDefault(); void on() }}>{field}<Err>{err}</Err>
      <button className="btn main big" disabled={busy || !ok}>{busy ? 'רגע…' : 'הפעל'}</button><button type="button" className="link" onClick={later}>לא עכשיו</button></form></div>
}

export function FaceCard() {
  const { uid } = useStore(), [able, setAble] = useState(false), [, again] = useState(0), { err, busy, run, on, field, ok } = useFace(() => again((n) => n + 1)), active = face()?.uid === uid
  useEffect(() => { void faceAble().then(setAble) }, [])
  if (!able && !active) return null
  return <div className="note"><span><b>כניסה עם {FACE}.</b> {active ? 'פעילה במכשיר הזה.' : WHAT}</span>{!active && field}<Err>{err}</Err>
    {active ? <button className="btn" disabled={busy} onClick={() => run(faceOff)}>בטל במכשיר הזה</button> : <button className="btn" disabled={busy || !ok} onClick={on}>הפעל</button>}</div>
}

export function FaceLock({ done }: { done: () => void }) {
  const f = face()!, [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const open = async () => { setBusy(true); setErr(''); try { await faceOpen(f); done() } catch (e) { setErr(message(e)) } finally { setBusy(false) } }
  return <div className="gate"><img className="logo" src="./icon.svg" alt="" /><h1>שלום {f.name.split(' ')[0]}</h1><p>האפליקציה נעולה.</p><Err>{err}</Err>
    <button className="btn main big" disabled={busy} onClick={open}>{busy ? 'מזהה…' : `פתח עם ${FACE}`}</button>
    <button className="link" onClick={() => signOut()}>כניסה עם שם וקוד</button></div>
}
