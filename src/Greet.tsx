import { useEffect, useState } from 'react'
import { call, message } from './lib/api'
import { GREETS } from './lib/model'
import { sync } from './lib/store'
import { Chips, Err, useMeta } from './ui'

/** שעון חי. מתעדכן בדיוק כשהדקה מתחלפת. */
export function Clock() {
  const [d, setD] = useState(() => new Date())
  useEffect(() => {
    let t = 0
    const tick = () => { setD(new Date()); clearTimeout(t); t = window.setTimeout(tick, 60_050 - (Date.now() % 60_000)) }, wake = () => { if (!document.hidden) tick() }
    tick(); document.addEventListener('visibilitychange', wake)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', wake) }
  }, [])
  return <><time className="clock">{d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false })}</time><p>{d.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' })}</p></>
}

export function GreetPick() {
  const { me } = useMeta(), [err, setErr] = useState('')
  const pick = (g: string) => { setErr(''); call('set_greet', { p_greet: g }).then(() => sync(), (e) => setErr(message(e))) }
  return <div className="card pad"><Chips label="איך לפנות אליך?" options={Object.entries(GREETS).map(([k, x]) => [k, x.pick])} value={me.greet ?? ''} onChange={pick} /><Err>{err}</Err></div>
}
