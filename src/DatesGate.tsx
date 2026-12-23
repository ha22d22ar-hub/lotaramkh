import { useState } from 'react'
import { call, message } from './lib/api'
import { sync } from './lib/store'
import type { User } from './lib/types'
import { Err, F } from './ui'

/** בכניסה הראשונה כל אחד ממלא תאריך לידה ותאריך שחרור */
export function DatesGate({ need }: { need: NonNullable<User['need_dates']> }) {
  const [b, setB] = useState(''), [r, setR] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true); setErr('')
    try { await call('save_my_dates', { p_birthday: b || null, p_release: r || null }); await sync() } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  return <div className="gate"><h1>עוד רגע נכנסים</h1><p>מלא את התאריכים שלך. רק המנהלים רואים אותם, ואחרי השמירה רק מנהל יכול לתקן.</p>
    <form className="sec" style={{ gap: 16 }} onSubmit={(e) => { e.preventDefault(); void save() }}>
      {need.birthday && <F label="תאריך לידה"><input type="date" required min="1930-01-01" value={b} onChange={(e) => setB(e.target.value)} /></F>}
      {need.release && <F label={need.release === 'must' ? 'תאריך שחרור' : 'תאריך שחרור (אם יש)'}><input type="date" required={need.release === 'must'} min="2020-01-01" max="2099-12-31" value={r} onChange={(e) => setR(e.target.value)} /></F>}
      <Err>{err}</Err><button className="btn main big" disabled={busy}>{busy ? 'שומר…' : 'שמור והמשך'}</button></form></div>
}
