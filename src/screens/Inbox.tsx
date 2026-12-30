import { useEffect, useState } from 'react'
import { fmtTime } from '../lib/dates'
import { readNotices } from '../lib/store'
import { go } from '../nav'
import { PushCard } from '../Push'
import { useMeta } from '../ui'
import { RedAlerts } from './Cycles'

export function Bell() {
  const n = useMeta().inbox.filter((x) => !x.read).length
  return <button className="bell" aria-label={n ? `התראות, ${n} חדשות` : 'התראות'} onClick={() => go('inbox')}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 16V11a6 6 0 0112 0v5l2 2H4zM10 21h4" /></svg>{n > 0 && <b key={n}>{n > 9 ? '9+' : n}</b>}</button>
}
export function Inbox() {
  // מה שהיה חדש בכניסה נשאר מסומן גם אחרי שהשרת רשם שנקרא
  const m = useMeta(), { inbox } = m, [fresh] = useState(() => new Set(inbox.filter((x) => !x.read).map((x) => x.id))), top = inbox[0]?.id
  useEffect(() => { void readNotices() }, [top])
  return <><RedAlerts m={m} /><div className="card">{inbox.map((x) => <button key={x.id} className="row" onClick={() => go(x.url)}><span className="grow"><b>{x.title}</b><span className="sub">{x.body && <>{x.body}<br /></>}{fmtTime(x.at)}</span></span>{(fresh.has(x.id) || !x.read) && <span className="tag bad">חדש</span>}</button>)}{!inbox.length && <p className="empty">אין התראות.</p>}</div><PushCard /></>
}
