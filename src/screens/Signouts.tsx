import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react'
import { ApiError, call, message } from '../lib/api'
import { fmtTime } from '../lib/dates'
import { sync } from '../lib/store'
import { DraftNote, Err, F, Pick, Section, toast, useDraft, useMeta } from '../ui'

interface Item { id: string; title: string; qty: number; serial: string; state: 'out' | 'asked' | 'back'; back_by: string | null; back_at: string | null }
interface Signout { id: string; holder: string; name: string; team_id: string; team: string; signature: string; note: string; signed_at: string; confirm: boolean; items: Item[] }
interface Data { teams: { id: string; name: string; leads: string[] }[]; known: { title: string; serial: string; team_id: string | null }[]; signouts: Signout[] }

const STATE = { out: ['חתום', 'open'], asked: ['ממתין לאישור החזרה', 'warn'], back: ['הוחזר', 'ok'] } as const
const label = (x: Item) => x.title + (x.qty > 1 ? ` ×${x.qty}` : '')

export function SignoutsScreen() {
  const m = useMeta(), [d, setD] = useState<Data>(), [err, setErr] = useState(''), [open, setOpen] = useState(false), [q, setQ] = useState('')
  const load = () => call<Data>('list_signouts', {}).then((x) => { setD(x); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [])
  if (!d) return err ? <Err>{err}</Err> : <p className="empty">טוען…</p>
  const live = (s: Signout) => s.items.some((i) => i.state !== 'back'), hit = (s: Signout) => !q.trim() || [s.name, s.team, ...s.items.flatMap((i) => [i.title, i.serial])].some((x) => x.includes(q.trim()))
  const wait = d.signouts.filter((s) => s.confirm && s.items.some((i) => i.state === 'asked')), mine = d.signouts.filter((s) => s.holder === m.me.id && live(s) && !wait.includes(s))
  const others = d.signouts.filter((s) => s.holder !== m.me.id && live(s) && !wait.includes(s)), old = d.signouts.filter((s) => !live(s)), boss = m.me.role !== 'soldier'
  const cards = (l: Signout[]) => l.map((s) => <Card key={s.id} s={s} reload={load} />)
  if (open) return <New d={d} done={() => { setOpen(false); void load() }} cancel={() => setOpen(false)} />
  return <><Err>{err}</Err>
    <button className="btn main big" onClick={() => setOpen(true)}>חתימה חדשה</button>
    {wait.length > 0 && <Section title="ממתינים לאישור החזרה">{cards(wait)}</Section>}
    <Section title="חתום עליי">{cards(mine)}{!mine.length && <p className="empty">אין ציוד שחתום עליך.</p>}</Section>
    {boss && <Section title="ציוד שנמצא אצל אנשים"><input type="search" aria-label="חיפוש בחתימות" placeholder="שם, ציוד או מספר סידורי" value={q} onChange={(e) => setQ(e.target.value)} />
      {cards(others.filter(hit))}{!others.filter(hit).length && <p className="empty">{others.length ? 'אין חתימה שמתאימה לחיפוש.' : wait.length ? 'אין ציוד נוסף.' : 'אין ציוד חתום כרגע.'}</p>}</Section>}
    {old.length > 0 && <details><summary>חתימות שנסגרו</summary>{cards(old.filter(hit))}</details>}
  </>
}

function Card({ s, reload }: { s: Signout; reload: () => Promise<void> }) {
  const m = useMeta(), [err, setErr] = useState(''), [busy, setBusy] = useState(false), mine = s.holder === m.me.id
  const send = async (ids: string[], ok: boolean | null, msg: string) => {
    setBusy(true); setErr('')
    try { await call('return_equipment', { p_signout: s.id, p_items: ids, p_ok: ok }); toast(msg); void sync(); await reload() }
    catch (e) { if (e instanceof ApiError && e.code === 'CONFLICT') await reload(); setErr(message(e)) } finally { setBusy(false) }
  }
  const out = s.items.filter((i) => i.state === 'out').map((i) => i.id), asked = s.items.filter((i) => i.state === 'asked').map((i) => i.id)
  return <div className="card pad"><div><b>{mine ? 'חתמת' : s.name}</b><span className="sub"> · ציוד של {s.team} · {fmtTime(s.signed_at)}</span></div>
    {s.items.map((i) => <div key={i.id} className="run-item"><span><b>{label(i)}</b>{i.serial && <span className="sub"> מספר <bdi>{i.serial}</bdi></span>}{i.state === 'back' && <span className="sub"> אישר קבלה: {i.back_by}, {fmtTime(i.back_at!)}</span>}</span>
      {i.state === 'out' && (mine || s.confirm) && s.items.length > 1 ? <button className="btn" disabled={busy} aria-label={`${s.confirm ? 'הוחזר' : 'החזרתי'}: ${i.title}`} onClick={() => send([i.id], s.confirm ? true : null, s.confirm ? 'ההחזרה אושרה' : 'נשלח לאישור המפקד')}>{s.confirm ? 'הוחזר' : 'החזרתי'}</button> : <span className={'tag ' + STATE[i.state][1]}>{STATE[i.state][0]}</span>}</div>)}
    {s.note && <p>{s.note}</p>}
    <Err>{err}</Err>
    {s.confirm && asked.length > 0 && <div className="btns"><button className="btn main" disabled={busy} onClick={() => send(asked, true, 'ההחזרה אושרה')}>אישור, הציוד אצלי</button><button className="btn" disabled={busy} onClick={() => send(asked, false, 'ההחזרה לא אושרה')}>לא קיבלתי</button></div>}
    {(out.length > 1 || (out.length === 1 && s.items.length === 1)) && (mine || s.confirm) && <button className="btn" disabled={busy} onClick={() => send(out, s.confirm ? true : null, s.confirm ? 'ההחזרה אושרה' : 'נשלח לאישור המפקד')}>{s.confirm ? (out.length > 1 ? 'הכול הוחזר' : 'הציוד הוחזר') : out.length > 1 ? 'החזרתי הכול' : 'החזרתי את הציוד'}</button>}
    <details><summary>הצג חתימה</summary><svg className="sign" viewBox="0 0 600 220" role="img" aria-label={`החתימה של ${s.name}`}><path d={s.signature} /></svg></details></div>
}

interface Line { title: string; qty: string; serial: string }
const blank = (): Line => ({ title: '', qty: '1', serial: '' })
function New({ d, done, cancel }: { d: Data; done: () => void; cancel: () => void }) {
  const m = useMeta(), dr = useDraft('signout', () => ({ id: crypto.randomUUID() as string, team: m.me.team_id ?? '', items: [blank()], note: '' })), v = dr.value, [ink, setInk] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const set = (n: number, p: Partial<Line>) => dr.set({ items: v.items.map((x, i) => (i === n ? { ...x, ...p } : x)) }), team = d.teams.find((t) => t.id === v.team)
  /** בחירה של ציוד מוכר ממלאת גם את המספר ואת המחלקה */
  const name = (n: number, title: string) => {
    const k = d.known.filter((x) => x.title === title)
    dr.set({ items: v.items.map((x, i) => (i === n ? { ...x, title, serial: x.serial || (k.length === 1 ? k[0].serial : '') } : x)), ...(k[0]?.team_id && v.items.length === 1 && d.teams.some((t) => t.id === k[0].team_id) && { team: k[0].team_id }) })
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('')
    const items = v.items.filter((x) => x.title.trim() || x.serial.trim()).map((x) => ({ title: x.title.trim(), qty: +x.qty, serial: x.serial.trim() }))
    if (!items.length || items.some((x) => x.title.length < 2)) return setErr('כתוב את שם הציוד בכל שורה.')
    if (items.some((x) => !Number.isInteger(x.qty) || x.qty < 1 || x.qty > 9999)) return setErr('הכמות צריכה להיות מספר שלם, 1 או יותר.')
    if (!team) return setErr('בחר לאיזו מחלקה הציוד שייך.')
    if (ink.length < 60) return setErr('חסרה חתימה. חתום עם האצבע במסגרת.')
    setBusy(true)
    try { await call('sign_equipment', { p_id: v.id, p_team: v.team, p_items: items, p_note: v.note, p_signature: ink }); dr.done(); toast('החתימה נשמרה וההודעה נשלחה'); void sync(); done() } catch (x) { setErr(message(x)) } finally { setBusy(false) }
  }
  return <form className="sec" onSubmit={submit}><DraftNote d={dr} />
    {v.items.map((x, n) => <fieldset key={n} className="card pad" aria-label={`פריט ${n + 1}`}>
      <F label={v.items.length > 1 ? `ציוד ${n + 1}` : 'איזה ציוד'}><input list="known-gear" value={x.title} maxLength={100} placeholder="למשל: מכשיר קשר" onChange={(e) => name(n, e.target.value)} /></F>
      <div className="two"><F label="כמות"><input type="number" inputMode="numeric" min={1} max={9999} value={x.qty} onChange={(e) => set(n, { qty: e.target.value })} /></F><F label="מספר סידורי (לא חובה)"><input className="ltr" value={x.serial} maxLength={60} onChange={(e) => set(n, { serial: e.target.value })} /></F></div>
      {v.items.length > 1 && <button type="button" className="link" onClick={() => dr.set({ items: v.items.filter((_, i) => i !== n) })}>הסר פריט</button>}</fieldset>)}
    <datalist id="known-gear">{[...new Set(d.known.map((x) => x.title))].map((x) => <option key={x} value={x} />)}</datalist>
    {v.items.length < 30 && <button type="button" className="btn" onClick={() => dr.set({ items: [...v.items, blank()] })}>עוד פריט</button>}
    <div className="card pad"><Pick label="הציוד שייך למחלקה" value={v.team} onChange={(t) => dr.set({ team: t })} empty="בחר מחלקה" options={d.teams.map((t) => [t.id, t.name])} />
      {team && <p className="sub">{team.leads.length ? `ההודעה תישלח למפקדי המחלקה (${team.leads.join(', ')}) ולהנהלה.` : 'למחלקה הזו אין מפקד, ולכן ההודעה תישלח רק להנהלה.'}</p>}
      <F label="הערה (לא חובה)"><textarea rows={2} maxLength={500} value={v.note} onChange={(e) => dr.set({ note: e.target.value })} /></F></div>
    <div className="card pad"><h2>חתימה</h2><p className="sub">אני מאשר שקיבלתי את הציוד ושהוא באחריותי עד שאחזיר אותו.</p><Pad value={ink} onChange={(s) => { setInk(s); setErr('') }} /></div>
    <Err>{err}</Err><button className="btn main big" disabled={busy}>{busy ? 'שולח…' : 'חתום ושלח'}</button><button type="button" className="btn" onClick={cancel}>ביטול</button></form>
}

function Pad({ value, onChange }: { value: string; onChange: (s: string) => void }) {
  const at = useRef<{ id: number; x: number; y: number } | null>(null), path = useRef(value)
  const point = (e: PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(), f = (n: number, max: number) => Math.max(0, Math.min(max, Math.round(n * max))); return { id: e.pointerId, x: f((e.clientX - r.left) / r.width, 600), y: f((e.clientY - r.top) / r.height, 220) } }
  const add = (s: string) => { if (path.current.length + s.length < 20000) onChange(path.current += s) }
  const down = (e: PointerEvent<SVGSVGElement>) => { if (at.current) return; e.currentTarget.setPointerCapture(e.pointerId); const p = at.current = point(e); add(`M${p.x} ${p.y}`) }
  const move = (e: PointerEvent<SVGSVGElement>) => { const o = at.current; if (!o || o.id !== e.pointerId) return; const p = point(e); if (Math.hypot(p.x - o.x, p.y - o.y) < 4) return; at.current = p; add(`L${p.x} ${p.y}`) }
  const up = (e: PointerEvent) => { if (at.current?.id === e.pointerId) at.current = null }
  return <><svg className="sign pad-in" viewBox="0 0 600 220" role="img" aria-label="מקום לחתימה" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
    <line x1="40" x2="560" y1="175" y2="175" />{!value && <text x="300" y="120" textAnchor="middle">חתום כאן עם האצבע</text>}<path d={value} /></svg>
    <button type="button" className="link" disabled={!value} onClick={() => onChange(path.current = '')}>נקה חתימה</button></>
}
