import { useEffect, useState } from 'react'
import { call } from '../lib/api'
import { activityDate, KIND_LIST, KINDS, matches, roleName, teamNames } from '../lib/model'
import { PRESETS, preset, type Preset } from '../lib/dates'
import { useStore } from '../lib/store'
import { Pick, RecList, Section, useMeta, useName } from '../ui'

export function SearchScreen() {
  // החיפוש רץ רק על מה שהשרת אישר למשתמש, ולכן לא יכול לחשוף מידע חסום. עובד גם בלי רשת.
  const { records } = useStore(), m = useMeta(), name = useName()
  const [q, setQ] = useState(''), [kind, setKind] = useState(''), [period, setPeriod] = useState(''), [who, setWho] = useState('')
  const range = period ? preset(period as Preset) : null
  // תוכן של קבצים נבדק בשרת, שמחזיר רק מה שמותר למשתמש לראות
  const [hits, setHits] = useState<string[]>([])
  useEffect(() => { setHits([]); if (q.trim().length < 2) return; let live = true; const t = setTimeout(() => call<string[]>('search_files', { p_q: q }).then((x) => { if (live) setHits(x) }, () => {}), 350); return () => { live = false; clearTimeout(t) } }, [q])
  const active = q.trim() || kind || period || who
  const found = active ? [...records.values()].filter((r) => !r.data.routine && (!kind || r.kind === kind || (kind === 'textile' && r.kind === 'doc')) && (!who || r.assignees.includes(who) || r.created_by === who)
    && (!range || (activityDate(r) >= range.from && activityDate(r) <= range.to)) && (hits.includes(r.id) || matches(r, q, name))).sort((a, b) => activityDate(b).localeCompare(activityDate(a))) : []
  const people = (q.trim() || kind === 'person') && !period && (!kind || kind === 'person') ? m.people.filter((p) => (!who || p.id === who) && [p.full_name, p.phone, p.phone?.replace(/^\+972/, '0'), p.email, roleName(p)].join(' ').includes(q.trim())) : []
  return <>
    <input type="search" aria-label="חיפוש" placeholder="מה לחפש?" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
    <div className="two">
      <Pick label="סוג" value={kind} onChange={setKind} empty="הכול" options={[...KIND_LIST.filter((k) => k !== 'doc').map((k): [string, string] => [k, KINDS[k].many]), ['person', 'אנשים']]} />
      <Pick label="תקופה" value={period} onChange={setPeriod} empty="כל הזמן" options={PRESETS.map((p) => [p, p])} />
      <Pick label="מבצע" value={who} onChange={setWho} empty="כולם" options={m.people.map((p) => [p.id, p.full_name])} />
    </div>
    {people.length > 0 && <Section title={`אנשים (${people.length})`}><div className="card">{people.map((p) => <div className="row" key={p.id}>
      <span className="grow"><b>{p.full_name}</b><span className="sub">{[roleName(p), teamNames(m, p)].filter(Boolean).join(' · ')}</span></span>
      {!p.active ? <span className="tag">מושבת</span> : p.phone && <a className="ltr" href={'tel:' + p.phone}>{p.phone}</a>}</div>)}</div></Section>}
    {active && kind !== 'person' && <Section title={`תוצאות (${found.length})`}><RecList items={found} showKind empty="לא נמצא דבר. נסה מילה אחרת או הסר סינון." /></Section>}
    {!active && <p className="sub">חיפוש במשימות, תיעודים, דוחות, פגישות, מלאי, מסמכים ואנשים.</p>}
  </>
}
