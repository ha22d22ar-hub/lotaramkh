import { useState } from 'react'
import { GUEST_KINDS } from './lib/model'
import { useStore } from './lib/store'
import type { Guest } from './lib/types'
import { useMeta } from './ui'

const clean = (s: string) => s.trim().replace(/\s+/g, ' ')
/** שמות של מי שלא באפליקציה, במשימה או בפגישה. all(): הרשימה כולל שם שהוקלד ועוד לא נוסף. */
export function useGuests(list: Guest[], onChange: (l: Guest[]) => void) {
  const m = useMeta(), { records } = useStore(), [text, setText] = useState(''), [kind, setKind] = useState<Guest['kind']>('soldier')
  const known = new Map([...records.values()].flatMap((r) => r.data.guests ?? []).map((g) => [g.name, g.kind])), name = clean(text)
  const all = () => (!name || list.some((g) => g.name === name) ? list : [...list, { name, kind }])
  const add = () => { if (name) { onChange(all()); setText('') } }
  const type = (s: string) => { setText(s); const k = known.get(clean(s)); if (k) setKind(k) }
  const el = <fieldset className="f"><legend>אנשים שלא באפליקציה</legend>
    {list.map((g) => <div key={g.name} className="line"><span className="grow">{g.name} <small className="sub">{GUEST_KINDS[g.kind]}</small></span><button type="button" className="link" aria-label={'הסר את ' + g.name} onClick={() => onChange(list.filter((x) => x !== g))}>הסר</button></div>)}
    <input aria-label="שם של מי שלא באפליקציה" placeholder="שם מלא" value={text} maxLength={80} list="known-guests" autoComplete="off" onChange={(e) => type(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
    <datalist id="known-guests">{[...known.keys()].filter((n) => !list.some((g) => g.name === n)).map((n) => <option key={n} value={n} />)}</datalist>
    <div className="line"><select aria-label="חייל או מילואימניק" className="grow" value={kind} onChange={(e) => setKind(e.target.value as Guest['kind'])}>{Object.entries(GUEST_KINDS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select><button type="button" className="btn" disabled={!name} onClick={add}>הוסף שם</button></div>
    {m.people.some((p) => p.active && p.full_name === name) && <p className="sub">{name} כבר באפליקציה. אם בוחרים ברשימה למעלה, המשימה או הפגישה תופיע גם באפליקציה שלו.</p>}
    <p className="sub">רק השם נרשם. הם לא מקבלים התראות ולא נכנסים לאפליקציה.</p></fieldset>
  return { el, all }
}
