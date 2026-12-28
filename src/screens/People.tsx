import { useEffect, useState } from 'react'
import { call, message } from '../lib/api'
import { addDays, fmtDate, parse, today, weekStart } from '../lib/dates'
import { AVAIL, has, isLate, isOpen, KINDS, roleName, inTeam, leads, teamNames } from '../lib/model'
import { save, sync, useStore } from '../lib/store'
import { availOn, byDue, load, perf } from '../lib/tasks'
import { isTask } from '../lib/metrics.ts'
import type { Avail, Person } from '../lib/types'
import { go } from '../nav'
import { DatesCard, DatesLine, nextBirthday, useDates } from './PersonDates'
import { Chips, Err, F, Pick, RecList, Section, toast, useMeta } from '../ui'

const phone = (p: Person) => p.phone?.replace('+972', '0')
const AvailTag = ({ p }: { p: Person }) => { const a = availOn(p); return <span className={'tag av-' + a}>{AVAIL[a]}{a !== 'available' && p.avail_until ? ` עד ${fmtDate(p.avail_until)}` : ''}</span> }

export function People() {
  const m = useMeta(), { records } = useStore(), [q, setQ] = useState(''), [team, setTeam] = useState(''), [st, setSt] = useState(''), all = [...records.values()], now = today(), max = m.settings.tasks.value.max_per_day, { boss, rows, err } = useDates()
  const at = (p: Person) => { const d = rows?.get(p.id); return st === 'release' ? (d?.day && d.day >= now ? d.day : '') : d?.birthday ? nextBirthday(d.birthday) : '' }, soon = st === 'release' || st === 'bday', lack = (p: Person) => { const d = rows?.get(p.id); return !!d && !(d.day && d.birthday) }
  const found = m.people.filter((p) => p.active && (!team || inTeam(p, team)) && (!st || (soon ? !!at(p) : st === 'lack' ? lack(p) : st === 'reservist' ? p.role === 'reservist' : availOn(p) === st)) && [p.full_name, p.job, phone(p), roleName(p)].join(' ').includes(q.trim()))
  const groups = soon ? (found.length ? [{ id: '', name: st === 'release' ? 'משתחררים, מהקרוב לרחוק' : 'ימי הולדת, מהקרוב לרחוק', people: [...found].sort((a, b) => at(a).localeCompare(at(b))) }] : []) : [...m.teams.map((t) => ({ id: t.id as string | null, name: t.name })), { id: null, name: 'ללא צוות' }].map((t) => ({ ...t, people: found.filter((p) => (t.id ? inTeam(p, t.id) : !p.team_id)) })).filter((g) => g.people.length)
  return <>
    {has(m, 'users') && <div className="btns"><button className="btn main" onClick={() => go('users/new')}>הוספת אדם</button><button className="btn" onClick={() => go('users')}>כניסה והרשאות</button></div>}
    <input type="search" aria-label="חיפוש אדם" placeholder="שם, תפקיד או טלפון" value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="two">{m.teams.length > 1 && <Pick label="צוות" value={team} onChange={setTeam} empty="כל הצוותים" options={m.teams.map((t) => [t.id, t.name])} />}
      <Pick label="הצג" value={st} onChange={setSt} empty="כולם" options={[...Object.entries(AVAIL), ['reservist', 'מילואימניקים'], ...(boss ? [['release', 'מי משתחרר בקרוב'], ['bday', 'ימי הולדת קרובים'], ['lack', 'חסר תאריך']] as [string, string][] : [])]} /></div>
    <Err>{err}</Err>
    <p aria-live="polite"><b>{found.length} אנשים</b>, {found.filter((p) => availOn(p) === 'available').length} זמינים היום</p>
    {groups.map((g) => <Section key={g.name} title={`${g.name} (${g.people.length})`}><div className="card">{g.people.map((p) => { const n = load(all, p.id, now).length, late = all.filter((r) => isLate(r) && r.assignees.includes(p.id)).length
      return <button key={p.id} className="row" onClick={() => go('people/' + p.id)}><span className="grow"><b>{p.full_name}</b><span className="sub">{[roleName(p), p.job, phone(p)].filter(Boolean).join(' · ')}</span>
        <span className="sub">{n ? `${n} משימות היום` : 'אין משימות להיום'}{n > max && <b className="late" style={{ display: 'inline' }}> · עומס יתר</b>}{late > 0 && <span className="late"> · {late} באיחור</span>}</span><DatesLine d={rows?.get(p.id)} /></span><AvailTag p={p} /></button> })}</div></Section>)}
    {!found.length && <p className="empty">לא נמצאו אנשים.</p>}
  </>
}

export function PersonCard({ p }: { p: Person }) {
  const m = useMeta(), { records } = useStore(), now = today(), all = [...records.values()].filter((r) => isTask(r) && r.assignees.includes(p.id)), max = m.settings.tasks.value.max_per_day
  const open = all.filter(isOpen).sort(byDue), done = all.filter((r) => r.status === 'done').sort((a, b) => b.done_date!.localeCompare(a.done_date!)), days = Array.from({ length: 7 }, (_, i) => addDays(now, i)), loads = days.map((d) => load(all, p.id, d).length), top = Math.max(max + 1, ...loads)
  const months = Array.from({ length: 6 }, (_, i) => { const d = parse(now), a = new Date(d.getFullYear(), d.getMonth() - 5 + i, 1), b = new Date(a.getFullYear(), a.getMonth() + 1, 0), f = (x: Date) => x.toLocaleDateString('sv'); return { t: a.toLocaleDateString('he-IL', { month: 'long' }), ...perf(all, { from: f(a), to: f(b) }) } })
  const year = perf(all, { from: addDays(now, -365), to: now }), mine = p.id === m.me.id, lead = leads(m, p.team_id), boss = has(m, 'task') || lead
  // מילואימניק: כל מה שנפתח לו, עם אפשרות לסגור
  const shared = p.role === 'reservist' && m.me.role === 'manager' ? [...records.values()].filter((r) => r.shared_with.includes(p.id) && r.kind !== 'move') : []
  return <>
    <div className="card pad"><div><h1>{p.full_name}</h1><p className="chips" style={{ marginTop: 8 }}><AvailTag p={p} />{!p.active && <span className="tag bad">מושבת</span>}</p></div>
      <dl><dt>תפקיד</dt><dd>{[roleName(p), p.job].filter(Boolean).join(', ')}</dd><dt>צוות</dt><dd>{teamNames(m, p) || 'ללא צוות'}</dd>
        {p.avail_note && availOn(p) !== 'available' && <><dt>הערה</dt><dd>{p.avail_note}</dd></>}{p.role === 'reservist' && p.access_until && <><dt>גישה עד</dt><dd>{fmtDate(p.access_until)}</dd></>}</dl>
      {p.phone && <div className="btns"><a className="btn" href={'tel:' + p.phone}>התקשר <span className="ltr">{phone(p)}</span></a><a className="btn" href={'https://wa.me/' + p.phone.replace('+', '')} target="_blank" rel="noreferrer">WhatsApp</a></div>}
      <div className="btns">{boss && p.active && <button className="btn main" onClick={() => go('new/task?who=' + p.id)}>תן משימה</button>}{(mine || lead || m.me.role === 'manager') && p.active && <button className="btn" onClick={() => go('schedule?who=' + p.id)}>לו״ז</button>}{has(m, 'users') && <button className="btn" onClick={() => go('users/' + p.id)}>פרטים והרשאות</button>}</div></div>
    {p.active && <DatesCard key={'d' + p.id} id={p.id} />}
    {(mine || lead || m.me.role === 'manager' || has(m, 'users')) && <Availability key={p.avail + p.avail_until} p={p} />}
    {(mine || lead || m.me.role === 'manager') && <More key={p.id} p={p} />}
    <Section title="עומס בשבוע הקרוב"><div className="card pad"><div className="loads">{days.map((d, i) => <div key={d} className={loads[i] > max ? 'over' : ''}><b>{loads[i]}</b><i style={{ height: `${(loads[i] / top) * 64}px` }} /><small>{i ? parse(d).toLocaleDateString('he-IL', { weekday: 'narrow' }) : 'היום'}</small></div>)}</div>
      <p className="sub">{loads.some((n) => n > max) ? `יש ימים עם יותר מ-${max} משימות.` : `אין יום עם יותר מ-${max} משימות.`}</p></div></Section>
    <Section title="ביצועים"><div className="card pad"><div className="nums3"><span><b>{year.pct === null ? '–' : year.pct + '%'}</b>בזמן בשנה האחרונה</span><span><b>{year.done}</b>הושלמו</span><span><b>{year.late}</b>באיחור עכשיו</span></div>
      <table><thead><tr><th>חודש</th><th>הושלמו</th><th>בזמן</th></tr></thead><tbody>{months.map((x) => <tr key={x.t}><td>{x.t}</td><td>{x.done}</td><td>{x.pct === null ? 'אין נתון' : `${x.pct}% (${x.ontime} מתוך ${x.due})`}</td></tr>)}</tbody></table>
      {m.me.role !== 'manager' && !mine && <p className="sub">המספרים כוללים רק משימות שפתוחות לך לצפייה.</p>}</div></Section>
    <Section title={`משימות פתוחות (${open.length})`}><RecList items={open} empty="אין משימות פתוחות." max={8} /></Section>
    {p.role === 'reservist' && m.me.role === 'manager' && <Section title={`מה פתוח למילואימניק (${shared.length})`}><div className="card">{shared.map((r) => <div className="row" key={r.id}><button className="grow link" style={{ textAlign: 'start' }} onClick={() => go('r/' + r.id)}>{KINDS[r.kind].one}: {r.title}</button>
      <button className="btn" onClick={() => save(r.id, { shared_with: r.shared_with.filter((x) => x !== p.id) }, r).then(() => toast('הצפייה נסגרה'))}>סגור צפייה</button></div>)}{!shared.length && <p className="empty">לא נפתח לו שום פריט.</p>}</div></Section>}
    <Section title={`הושלמו (${done.length})`}><RecList items={done} empty="עוד לא הושלמו משימות." max={5} /></Section>
    <button className="btn" onClick={() => go(`print/plan?from=${weekStart(now)}&who=${p.id}`)}>תוכנית שבועית להדפסה</button>
  </>
}

interface Extra { gear: { id: string; title: string; qty: number; serial: string; asked: boolean; at: string }[]; musters: { total: number; absent: { title: string; day: string }[] } }
/** ציוד ומסדרים. נטען מהשרת ולא נשמר במכשיר. */
function More({ p }: { p: Person }) {
  const [d, setD] = useState<Extra>(), [err, setErr] = useState('')
  const load = () => call<Extra>('person_more', { p_id: p.id }).then((x) => { setD(x); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [])
  if (!d) return err ? <Err>{err}</Err> : null
  return <><Err>{err}</Err>
    <Section title={`ציוד חתום (${d.gear.length})`}><div className="card">{d.gear.map((g) => <div key={g.id} className="row"><span className="grow"><b>{g.title}{g.qty > 1 && ` ×${g.qty}`}</b><span className="sub">{g.serial && <>מספר <bdi>{g.serial}</bdi> · </>}מ-{fmtDate(g.at.slice(0, 10))}</span></span>{g.asked && <span className="tag warn">ממתין לאישור החזרה</span>}</div>)}{!d.gear.length && <p className="empty">אין ציוד חתום.</p>}</div></Section>
    <Section title="מסדרים בשנה האחרונה"><div className="card pad"><p>{!d.musters.total ? 'עוד לא היו מסדרים.' : !d.musters.absent.length ? 'לא נרשם חיסור.' : `חיסורים: ${d.musters.absent.length} מתוך ${d.musters.total}`}</p>{d.musters.absent.slice(0, 8).map((x) => <p key={x.title + x.day} className="sub">{x.title}, {fmtDate(x.day)}</p>)}</div></Section>
  </>
}

function Availability({ p }: { p: Person }) {
  const [v, set] = useState({ avail: availOn(p) as Avail, until: p.avail_until ?? '', note: p.avail_note ?? '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const put = async () => { setBusy(true); setErr(''); try { await call('set_availability', { p_id: p.id, p_state: v.avail, p_until: v.until || null, p_note: v.note }); toast('הזמינות עודכנה'); await sync() } catch (e) { setErr(message(e)) } finally { setBusy(false) } }
  return <details className="card pad"><summary>עדכון זמינות</summary><div className="sec" style={{ gap: 14 }}><Chips label="מצב" options={Object.entries(AVAIL)} value={v.avail} onChange={(x) => set({ ...v, avail: x as Avail })} />
    {v.avail !== 'available' && <div className="two"><F label="עד תאריך" hint="אחריו חוזר לזמין לבד"><input type="date" min={today()} value={v.until} onChange={(e) => set({ ...v, until: e.target.value })} /></F><F label="הערה"><input value={v.note} maxLength={120} placeholder="חופשה, קורס" onChange={(e) => set({ ...v, note: e.target.value })} /></F></div>}
    <Err>{err}</Err><button className="btn main" disabled={busy} onClick={put}>שמור זמינות</button></div></details>
}
