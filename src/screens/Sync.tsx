import { useState } from 'react'
import { fmtTime } from '../lib/dates'
import { conflictFields } from '../lib/merge'
import { FIELDS, KINDS } from '../lib/model'
import { discard, resolve, retry, sync, useStore } from '../lib/store'
import type { Pending } from '../lib/types'
import { go } from '../nav'
import { Err, Section, toast, useMeta } from '../ui'
import { show } from './Audit'

export function SyncScreen() {
  const s = useStore(), all = [...s.pending.values()], waiting = all.filter((p) => p.state === 'pending')
  return <>
    <div className="card pad">
      <b>{s.syncing ? 'מסנכרן עכשיו…' : s.online ? 'מחובר' : 'אין חיבור. אפשר להמשיך לעבוד, הכול נשמר במכשיר.'}</b>
      <span className="sub">{s.lastSync ? `סנכרון אחרון ${fmtTime(s.lastSync)}` : 'עוד לא בוצע סנכרון'}</span>
      <Err>{s.syncError}</Err>
      <button className="btn main" disabled={s.syncing} onClick={() => sync()}>סנכרן עכשיו</button>
    </div>
    {all.filter((p) => p.state === 'conflict').map((p) => <Conflict key={p.id + p.server!.version} p={p} />)}
    {all.filter((p) => p.state === 'error').map((p) => <div key={p.id} className="note bad"><b>{KINDS[p.kind].one}: {p.title}</b><span>{p.error}</span>
      <div className="btns"><button className="btn" onClick={() => retry(p.id)}>נסה שוב</button>
        {s.records.has(p.id) && !p.patch.deleted && <button className="btn" onClick={() => go(`r/${p.id}`)}>פתח</button>}
        <button className="btn danger" onClick={() => confirm('לוותר על השינוי הזה? הוא לא נשלח לשרת ולא יהיה אפשר לשחזר אותו.') && discard(p.id)}>ותר על השינוי</button></div></div>)}
    <Section title={`ממתינים לשליחה (${waiting.length})`}><div className="card">
      {waiting.map((p) => <button key={p.id} className="row" onClick={() => !p.patch.deleted && go('r/' + p.id)}><span className="grow"><b>{p.title}</b>
        <span className="sub">{KINDS[p.kind].one} · {p.patch.deleted ? 'מחיקה' : p.base ? 'עדכון' : 'חדש'} · {fmtTime(p.at)}</span></span></button>)}
      {!waiting.length && <p className="empty">הכול נשלח.</p>}</div></Section>
  </>
}

function Conflict({ p }: { p: Pending }) {
  const m = useMeta(), fields = conflictFields(p)
  // שדה שרק המשתמש שינה נשמר אוטומטית; שדה ששניהם שינו דורש בחירה
  const [pick, setPick] = useState<Record<string, 'mine' | 'theirs' | undefined>>(() => Object.fromEntries(fields.map((f) => [f.field, f.clash ? undefined : 'mine'])))
  const text = (f: string, v: unknown) => show(m, f, v, p.kind)
  if (p.patch.deleted) return <div className="note bad"><b>ביקשת למחוק את "{p.title}", אבל {p.by} עדכן אותו בינתיים.</b>
    <div className="btns"><button className="btn danger" onClick={() => resolve(p.id, { deleted: true })}>מחק בכל זאת</button><button className="btn" onClick={() => discard(p.id)}>אל תמחק</button></div></div>
  return <div className="card pad">
    <div><h2>{p.title}</h2><p>{p.by} שינה את הפריט בזמן שערכת אותו. בחר מה נשאר. שום דבר לא נדרס.</p></div>
    {fields.map((f) => <fieldset key={f.field} className="f"><legend>{FIELDS[f.field] ?? f.field}</legend>
      <div className="two">{(['mine', 'theirs'] as const).map((side) => <button key={side} className="chip pre" style={{ borderRadius: 12, textAlign: 'start' }} aria-pressed={pick[f.field] === side} onClick={() => setPick({ ...pick, [f.field]: side })}>
        <small>{side === 'mine' ? 'שלי' : `של ${p.by}`}</small><br />{text(f.field, f[side])}</button>)}</div></fieldset>)}
    <button className="btn main" disabled={fields.some((f) => !pick[f.field])} onClick={async () => {
      await resolve(p.id, Object.fromEntries(fields.filter((f) => pick[f.field] === 'mine').map((f) => [f.field, f.mine]))); toast('הבחירה נשמרה') }}>שמור את הבחירה</button>
  </div>
}
