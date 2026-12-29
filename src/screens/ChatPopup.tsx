import { useEffect, useState } from 'react'
import { call, message } from '../lib/api'
import { fmtTime } from '../lib/dates'
import { armSound, play } from '../lib/sound'
import { sync } from '../lib/store'
import { Err, useMeta } from '../ui'
import type { Msg } from './Chat'

/** הודעה חדשה בצ'אט של השניים קופצת על כל המסך עד שמאשרים. התוכן לא נשמר במכשיר. */
export function ChatPopup() {
  const { dm, me, people } = useMeta(), [list, setList] = useState<Msg[]>([]), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const x = list[0], cmd = !!people.find((p) => p.full_name === dm?.name && p.id !== me.id)?.owner
  useEffect(armSound, [])
  useEffect(() => { if (!dm?.unread) return setList([]); call<Msg[]>('list_dm').then((l) => setList(l.filter((m) => !m.mine && !m.read)), () => {}) }, [dm?.unread, dm?.last])
  useEffect(() => { if (x) return play(cmd ? 'horn' : 'bell') }, [x?.seq])
  if (!x) return null
  const ok = async () => { setBusy(true); setErr(''); try { await call('read_dm', { p_upto: x.seq }); setList((l) => l.slice(1)); void sync() } catch (e) { setErr(message(e)) } finally { setBusy(false) } }
  return <div className="popup"><div key={x.seq} role="alertdialog" aria-modal="true" aria-labelledby="popup-t" aria-describedby="popup-b">
    <h2 id="popup-t">{cmd ? 'פקודה!' : 'הודעה'}</h2><p><b>הודעה מ{dm!.name}</b></p><p className="sub">{fmtTime(x.at)}{list.length > 1 && `, עוד ${list.length - 1} אחריה`}</p>
    <p id="popup-b" className="pre">{x.body}</p><Err>{err}</Err>
    <button className="btn main big" autoFocus disabled={busy} onClick={ok}>קראתי ואישרתי</button></div></div>
}
