import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, OFFLINE, message, nameLogin, supabase } from '../lib/api'
import { FACE, face, faceAble, faceLogin, forget, keep, opened } from '../lib/face'
import { getState, start } from '../lib/store'
import { go } from '../nav'
import { Err, F } from '../ui'

const e164 = (p: string) => { const d = p.replace(/\D/g, ''); return '+' + (d.startsWith('00') ? d.slice(2) : d.startsWith('0') ? '972' + d.slice(1) : d) }

export function Login({ token, type, invite }: { token: string | null; type: string | null; invite: string | null }) {
  const [who, setWho] = useState(''), [code, setCode] = useState(''), [sent, setSent] = useState(false), [ask, setAsk] = useState(false)
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const id = who.includes('@') ? { email: who.trim() } : { phone: e164(who) }

  const run = async (f: () => Promise<void>) => {
    setBusy(true); setErr('')
    try { await f() } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  const check = (error: { status?: number; code?: string } | null, bad: string) => {
    if (!error) return
    if (!error.status || error.status >= 500) throw new ApiError(OFFLINE, 'NETWORK')
    if (error.status === 429) throw new ApiError('נשלחו יותר מדי בקשות. חכה דקה ונסה שוב.', 'RATE')
    throw new ApiError(bad, 'BAD')
  }
  const enter = async (uid: string) => { if (face() && face()!.uid !== uid) forget(); opened(uid); go('', true); await start(uid) }
  const [known, setKnown] = useState(face), [able, setAble] = useState(false)
  useEffect(() => { void faceAble().then(setAble) }, [])
  const byFace = () => run(async () => {
    let t
    try { t = await faceLogin(known) } catch (e) { if (e instanceof ApiError && e.code === 'DENIED') { forget(); setKnown(null) } throw e }
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: t.token_hash, type: t.type })
    check(error, 'הכניסה נכשלה. נסה שוב.')
    await enter(data.user!.id)
    const me = getState().meta?.me
    if (me) keep(data.user!.id, me.full_name, t.cred)
  })
  const byLink = () => run(async () => {
    if (invite) {
      const t = await nameLogin({ invite })
      if (t.need_code) return go('login', true)
      const { data, error } = await supabase.auth.verifyOtp(t)
      check(error, 'הכניסה נכשלה. נסה שוב.')
      return enter(data.user!.id)
    }
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: token!, type: (type ?? 'magiclink') as 'magiclink' })
    check(error, 'הקישור כבר נוצל או שפג תוקפו. בקש מהמנהל קישור חדש, או היכנס עם קוד לטלפון.')
    await enter(data.user!.id)
  })
  const byName = !!who.trim() && !/[\d@]/.test(who)
  const send = (e: FormEvent) => { e.preventDefault(); void run(async () => {
    if (byName) {
      const t = await nameLogin({ name: who.trim(), ...(ask && { code }) })
      if (t.need_code) return setAsk(true)
      const { data, error } = await supabase.auth.verifyOtp(t)
      check(error, 'הכניסה נכשלה. נסה שוב.')
      return enter(data.user!.id)
    }
    const { error } = await supabase.auth.signInWithOtp({ ...id, options: { shouldCreateUser: false } } as Parameters<typeof supabase.auth.signInWithOtp>[0])
    check(error, 'לא הצלחנו לשלוח קוד. בדוק שהמספר נכון ושהמנהל הוסיף אותך, או בקש ממנו קישור כניסה.')
    setSent(true)
  }) }
  const verify = (e: FormEvent) => { e.preventDefault(); void run(async () => {
    const { data, error } = await supabase.auth.verifyOtp('email' in id ? { email: id.email!, token: code, type: 'email' } : { phone: id.phone!, token: code, type: 'sms' })
    check(error, 'הקוד שגוי או שפג תוקפו. בדוק את ההודעה או בקש קוד חדש.')
    await enter(data.user!.id)
  }) }

  return (
    <div className="gate">
      <img className="logo" src="./icon.svg" alt="" />
      <h1>ניהול המחלקה</h1>
      {token || invite ? <>
        <p>קיבלת קישור כניסה אישי. לחץ כדי להתחבר במכשיר הזה.{invite && ' אחרי הכניסה תבחר קוד אישי.'}</p><Err>{err}</Err>
        <button className="btn main big" disabled={busy} onClick={byLink}>{busy ? 'מתחבר…' : 'כניסה'}</button>
        <button className="link" onClick={() => go('login', true)}>{invite ? 'כבר בחרתי קוד, כניסה עם שם' : 'כניסה עם קוד לטלפון'}</button>
      </> : !sent ? (
        <form className="sec" style={{ gap: 16 }} onSubmit={send}>
          {able && !ask && <button type="button" className={'btn big' + (known ? ' main' : '')} disabled={busy} onClick={byFace}>{known ? `${known.name.split(' ')[0]}, כניסה עם ${FACE}` : `כניסה עם ${FACE}`}</button>}
          <F label="שם פרטי" hint="אפשר גם טלפון או מייל"><input value={who} onChange={(e) => setWho(e.target.value)} autoComplete="username" inputMode="text" required autoFocus={!known} readOnly={ask} /></F>
          {ask && <F label="הקוד האישי שלך"><input className="ltr" type="password" inputMode="numeric" autoComplete="current-password" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required autoFocus /></F>}
          <Err>{err}</Err>
          <button className="btn main big" disabled={busy}>{busy ? 'רגע…' : who.trim() && !byName ? 'שלח לי קוד' : 'כניסה'}</button>
          {ask && <button type="button" className="link" onClick={() => { setAsk(false); setCode(''); setErr('') }}>כניסה עם שם אחר</button>}
        </form>
      ) : (
        <form className="sec" style={{ gap: 16 }} onSubmit={verify}>
          <F label={`הקוד שנשלח אל ${who}`}><input className="ltr" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} inputMode="numeric" autoComplete="one-time-code" maxLength={8} required autoFocus /></F>
          <Err>{err}</Err>
          <button className="btn main big" disabled={busy}>{busy ? 'בודק…' : 'כניסה'}</button>
          <button type="button" className="link" onClick={() => { setSent(false); setCode(''); setErr('') }}>שינוי מספר או קוד חדש</button>
        </form>
      )}
    </div>
  )
}
