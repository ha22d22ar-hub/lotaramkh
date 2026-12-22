import { useState } from 'react'
import { call, message } from './lib/api'
import { sync } from './lib/store'
import { Err, F } from './ui'

const digits = (s: string) => s.replace(/\D/g, '').slice(0, 6)
/** אחרי הכניסה הראשונה בשם פרטי בוחרים קוד אישי. בלי זה אי אפשר להמשיך. */
export function CodeGate({ name }: { name: string }) {
  const [a, setA] = useState(''), [b, setB] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const save = async () => {
    if (a.length < 6) return setErr('הקוד צריך להיות בן 6 ספרות.')
    if (a !== b) return setErr('שני הקודים לא זהים.')
    setBusy(true); setErr('')
    try { await call('set_login_code', { p_code: a }); await sync() } catch (e) { setErr(message(e)); void sync() } finally { setBusy(false) }
  }
  const box = (label: string, v: string, set: (s: string) => void, auto = false) => <F label={label}><input className="ltr" type="password" inputMode="numeric" autoComplete="new-password" autoFocus={auto} value={v} onChange={(e) => set(digits(e.target.value))} /></F>
  return <div className="gate"><h1>שלום {name}, בחר קוד אישי</h1><p>הקוד שומר שאף אחד לא ייכנס בשם שלך. תצטרך אותו בכל כניסה ממכשיר חדש או אחרי התנתקות.</p>
    <form className="sec" style={{ gap: 16 }} onSubmit={(e) => { e.preventDefault(); void save() }}>
      <input hidden readOnly autoComplete="username" value={name} />
      {box('קוד בן 6 ספרות', a, setA, true)}{box('אותו קוד שוב', b, setB)}<Err>{err}</Err>
      <button className="btn main big" disabled={busy}>{busy ? 'שומר…' : 'שמור קוד'}</button></form></div>
}
