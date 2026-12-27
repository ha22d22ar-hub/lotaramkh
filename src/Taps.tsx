import { useEffect, useState } from 'react'
import { bark } from './lib/sound'
import type { Meta } from './lib/types'

const TIMES = 10, GAP = 1500
/** מילה שלמה, כדי ששם קצר לא ייתפס בתוך מילה אחרת */
const has = (t: string, w: string) => ` ${t.replace(/[^\p{L}\p{N}׳״]+/gu, ' ')} `.includes(` ${w} `)
/** עשר לחיצות ברצף על מילה שהוגדרה מציגות כיתוב על כל המסך או משמיעות צליל */
export function Taps({ list }: { list?: Meta['settings']['taps']['value'] }) {
  const [text, setText] = useState('')
  useEffect(() => {
    if (!list?.length) return
    let word = '', n = 0, last = 0
    const tap = (e: MouseEvent) => {
      const t = (e.target as Element).textContent ?? '', hit = t.length <= 120 ? list.find((x) => has(t, x.word)) : undefined, now = Date.now()
      n = hit && hit.word === word && now - last < GAP ? n + 1 : hit ? 1 : 0; word = hit?.word ?? ''; last = now
      if (hit && n >= TIMES) { n = 0; if (hit.sound === 'bark') bark(); if (hit.text) setText(hit.text) }
    }
    addEventListener('click', tap, true); return () => removeEventListener('click', tap, true)
  }, [list])
  return text ? <div className="tap-say" role="alertdialog" aria-modal="true" aria-label={text}><p>{text}</p><button className="btn big" autoFocus onClick={() => setText('')}>הבנתי</button></div> : null
}
