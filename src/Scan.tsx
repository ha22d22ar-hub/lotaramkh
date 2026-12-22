import { useEffect, useRef, useState } from 'react'

/** סריקת ברקוד או QR במצלמה. הספרייה נטענת רק כשפותחים. */
export function ScanButton({ onCode }: { onCode: (code: string) => void }) {
  const [open, setOpen] = useState(false)
  return <><button type="button" className="btn" onClick={() => setOpen(true)}>סרוק ברקוד</button>
    {open && <Scanner onClose={() => setOpen(false)} onCode={(c) => { setOpen(false); navigator.vibrate?.(60); onCode(c) }} />}</>
}
function Scanner({ onCode, onClose }: { onCode: (c: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null), done = useRef(onCode), [err, setErr] = useState('')
  done.current = onCode
  useEffect(() => {
    let stop: (() => void) | undefined, live = true
    import('@zxing/browser').then(({ BrowserMultiFormatReader }) => new BrowserMultiFormatReader()
      .decodeFromConstraints({ video: { facingMode: 'environment' } }, video.current!, (r, _e, c) => { if (r && live) { live = false; c.stop(); done.current(r.getText()) } }))
      .then((c) => { stop = () => c.stop(); if (!live) c.stop() }, (e) => { console.error(e); if (live) setErr('אין גישה למצלמה. אשר אותה בהגדרות הדפדפן, או הקלד את המספר.') })
    return () => { live = false; stop?.() }
  }, [])
  return <div className="scan" role="dialog" aria-label="סריקת ברקוד"><video ref={video} muted playsInline /><p>{err || 'כוון את המצלמה אל הברקוד'}</p><button type="button" className="btn" onClick={onClose}>סגור</button></div>
}
