import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { call, message } from '../lib/api'
import { fmtTime } from '../lib/dates'
import { sync } from '../lib/store'
import { Err, useMeta } from '../ui'

export interface Msg { seq: number; id: string; mine: boolean; body: string; at: string; read: boolean }

/** צ'אט של שני אנשים בלבד. ההודעות לא נשמרות במכשיר, רק נטענות מהשרת כשהמסך פתוח. */
export function Chat() {
  const { dm } = useMeta(), [list, setList] = useState<Msg[]>(), [older, setOlder] = useState(false), [text, setText] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const id = useRef(''), end = useRef<HTMLDivElement>(null), last = list?.[list.length - 1]?.seq
  const load = async () => {
    const got = await call<Msg[]>('list_dm')
    // מה שכבר נטען מלפני 50 ההודעות האחרונות נשאר
    setList((old) => [...(old ?? []).filter((x) => got.length > 0 && x.seq < got[0].seq), ...got])
    setOlder((o) => o || got.length === 50)
    const top = got.filter((x) => !x.mine && !x.read).pop()
    if (top && !document.hidden) { await call('read_dm', { p_upto: top.seq }); void sync() }
  }
  useEffect(() => { load().then(() => setErr(''), (e) => setErr(message(e))) }, [dm?.last, dm?.seen, dm?.unread])
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) void sync() }, 8000); return () => clearInterval(t) }, [])
  useLayoutEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [last])
  const more = async () => {
    setBusy(true); setErr('')
    try { const got = await call<Msg[]>('list_dm', { p_before: list![0].seq }); setList((l) => [...got, ...l!]); setOlder(got.length === 50) } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  const send = async () => {
    if (!text.trim() || busy) return
    setBusy(true); setErr('')
    // אותו מזהה בניסיון חוזר, כדי שהודעה לא תישלח פעמיים
    id.current ||= crypto.randomUUID()
    try { await call('send_dm', { p_id: id.current, p_body: text }) } catch (e) { setErr(message(e)); setBusy(false); return }
    id.current = ''; setText(''); setBusy(false)
    load().catch((e) => setErr(message(e)))
  }
  return <div className="chat">
    <p className="sub">רק אתם שניכם רואים את השיחה הזו.</p>
    {older && !!list?.length && <button className="btn" disabled={busy} onClick={more}>הודעות קודמות</button>}
    {!list && !err && <p className="empty">טוען…</p>}
    {list && !list.length && <p className="empty">עוד אין הודעות. כתוב את הראשונה.</p>}
    {list?.map((x) => <div key={x.id} className={'bubble' + (x.mine ? ' mine' : '')}><p className="pre">{x.body}</p><small>{fmtTime(x.at)}{x.mine && (x.read ? ', נקרא' : ', נשלח')}</small></div>)}
    <div className="chat-send" ref={end}><Err>{err}</Err>
      <textarea aria-label={`הודעה ל${dm?.name ?? ''}`} placeholder="כתוב הודעה" rows={1} maxLength={4000} value={text} onChange={(e) => { id.current = ''; setText(e.target.value) }} />
      <button className="btn main" disabled={busy || !text.trim()} onClick={send}>שלח</button></div>
  </div>
}
