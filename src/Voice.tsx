import { useEffect, useRef, useState } from 'react'
import { loadFile } from './lib/photos'
import { putPhoto } from './lib/store'
import type { FileRef } from './lib/types'
import { Err } from './ui'

const MAX = 120, TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg']
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
const icon = (d: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
const MIC = 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3', STOP = 'M7 7h10v10H7z', PLAY = 'M8 5l11 7-11 7z'

export const voices = (files?: FileRef[]) => files?.filter((f) => f.voice) ?? []
/** מחליף את ההקלטה ומשאיר את שאר הקבצים */
export const withVoice = (files: FileRef[] | undefined, v?: FileRef) => [...(files ?? []).filter((f) => !f.voice), ...(v ? [v] : [])]

/** כפתור השמעה. ההקלטה נטענת מראש, כי באייפון הנגינה חייבת להתחיל מיד בלחיצה. */
export function VoicePlay({ rec, f }: { rec: string; f: FileRef }) {
  const [url, setUrl] = useState(''), [bad, setBad] = useState(false), [on, setOn] = useState(false), [n, retry] = useState(0), a = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    let u = '', live = true; setBad(false)
    loadFile(rec, f).then((b) => { if (live) { u = URL.createObjectURL(new Blob([b], { type: f.type })); setUrl(u) } }, () => live && setBad(true))
    return () => { live = false; if (u) URL.revokeObjectURL(u) }
  }, [rec, f.id, n])
  if (bad) return <Err>ההקלטה לא זמינה כרגע. <button type="button" className="link" onClick={() => retry(n + 1)}>נסה שוב</button></Err>
  return <div className="voice"><button type="button" className="btn" disabled={!url} onClick={() => { const x = a.current!; if (on) { x.pause(); x.currentTime = 0 } else void x.play().catch(() => setBad(true)) }}>{icon(on ? STOP : PLAY)}{on ? 'עצור' : 'השמע הקלטה'} ({clock(f.voice!)})</button>
    {url && <audio ref={a} src={url} onPlay={() => setOn(true)} onPause={() => setOn(false)} onEnded={() => setOn(false)} />}</div>
}

/** הקלטה אחת, עד שתי דקות. לוחצים כדי להתחיל ולוחצים כדי לסיים. */
export function VoicePicker({ rec, value, onChange, onBusy }: { rec: string; value?: FileRef; onChange: (f?: FileRef) => void; onBusy?: (b: boolean) => void }) {
  const [secs, setSecs] = useState<number | null>(null), [wait, setWait] = useState(false), [err, setErr] = useState(''), live = useRef<MediaRecorder | null>(null), alive = useRef(true), change = useRef(onChange); change.current = onChange
  const stop = () => { if (live.current?.state === 'recording') live.current.stop() }
  useEffect(() => {
    alive.current = true
    const hide = () => { if (document.hidden) stop() }
    document.addEventListener('visibilitychange', hide)
    return () => { alive.current = false; document.removeEventListener('visibilitychange', hide); stop() }
  }, [])
  useEffect(() => { onBusy?.(wait || secs !== null) }, [wait, secs !== null])
  useEffect(() => { if (secs !== null && secs >= MAX) stop() }, [secs])
  const start = async () => {
    setErr('')
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return setErr('הטלפון הזה לא תומך בהקלטה. אפשר לכתוב במקום.')
    setWait(true)
    let mic: MediaStream | undefined
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!alive.current) return mic.getTracks().forEach((t) => t.stop())
      const s = mic, m = new MediaRecorder(s, { mimeType: TYPES.find((t) => MediaRecorder.isTypeSupported(t)), audioBitsPerSecond: 32_000 }), parts: Blob[] = [], from = Date.now(), tick = setInterval(() => setSecs(Math.floor((Date.now() - from) / 1000)), 250)
      m.ondataavailable = (e) => { if (e.data.size) parts.push(e.data) }
      m.onstop = async () => {
        clearInterval(tick); s.getTracks().forEach((t) => t.stop()); live.current = null
        const ms = Date.now() - from, blob = new Blob(parts, { type: 'application/octet-stream' })
        try {
          if (!alive.current) return
          if (ms < 700 || !blob.size) return setErr('ההקלטה קצרה מדי. לחץ, דבר, ולחץ שוב לסיום.')
          const type = (m.mimeType || parts[0].type).split(';')[0], voice = Math.min(MAX, Math.max(1, Math.round(ms / 1000))), id = crypto.randomUUID()
          await putPhoto({ id, blob, sent: false }); change.current({ id, name: `הקלטה ${clock(voice)}`, size: blob.size, voice, type })
        } catch (e) { console.error(e); setErr('לא הצלחנו לשמור את ההקלטה בטלפון. נסה שוב.') } finally { setSecs(null) }
      }
      live.current = m; m.start(); setSecs(0)
    } catch (e) {
      mic?.getTracks().forEach((t) => t.stop())
      const n = (e as Error).name
      setErr(n === 'NotAllowedError' ? 'אין הרשאה למיקרופון. אשר גישה למיקרופון בהגדרות הדפדפן ונסה שוב.' : n === 'NotFoundError' ? 'לא נמצא מיקרופון במכשיר.' : 'ההקלטה לא התחילה. בדוק שאין שיחה פעילה ונסה שוב.')
    } finally { setWait(false) }
  }
  return <div className="f" role="group" aria-label="הקלטה קולית">
    {secs !== null ? <button type="button" className="btn main rec" onClick={stop}>{icon(STOP)}סיים הקלטה ({clock(secs)})</button>
      : value ? <div className="btns"><VoicePlay rec={rec} f={value} /><button type="button" className="btn" aria-label="מחק הקלטה" onClick={() => onChange(undefined)}>מחק</button></div>
        : <button type="button" className="btn voice-new" disabled={wait} onClick={start}>{icon(MIC)}{wait ? 'פותח מיקרופון…' : 'הקלט במקום לכתוב'}</button>}
    <Err>{err}</Err></div>
}
