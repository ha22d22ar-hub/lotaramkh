import { useState, type FormEvent } from 'react'
import { ApiError, OFFLINE, message, supabase } from '../lib/api'
import { start } from '../lib/store'
import { go } from '../nav'
import { Err, F } from '../ui'

const e164 = (p: string) => { const d = p.replace(/\D/g, ''); return '+' + (d.startsWith('00') ? d.slice(2) : d.startsWith('0') ? '972' + d.slice(1) : d) }

export function Login({ token, type }: { token: string | null; type: string | null }) {
  const [who, setWho] = useState(''), [code, setCode] = useState(''), [sent, setSent] = useState(false)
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
  const enter = async (uid: string) => { go('', true); await start(uid) }
  const byLink = () => run(async () => {
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: token!, type: (type ?? 'magiclink') as 'magiclink' })
    check(error, 'הקישור כבר נוצל או שפג תוקפו. בקש מהמנהל קישור חדש, או היכנס עם קוד לטלפון.')
    await enter(data.user!.id)
  })
  const send = (e: FormEvent) => { e.preventDefault(); void run(async () => {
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
      {token ? <>
        <p>קיבלת קישור כניסה אישי. לחץ כדי להתחבר במכשיר הזה.</p><Err>{err}</Err>
        <button className="btn main big" disabled={busy} onClick={byLink}>{busy ? 'מתחבר…' : 'כניסה'}</button>
        <button className="link" onClick={() => go('login', true)}>כניסה עם קוד לטלפון</button>
      </> : !sent ? (
        <form className="sec" style={{ gap: 16 }} onSubmit={send}>
          <F label="טלפון או מייל"><input className="ltr" value={who} onChange={(e) => setWho(e.target.value)} autoComplete="username" inputMode="text" required autoFocus /></F>
          <Err>{err}</Err>
          <button className="btn main big" disabled={busy}>{busy ? 'שולח…' : 'שלח לי קוד'}</button>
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
