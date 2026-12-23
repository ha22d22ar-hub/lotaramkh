import { useEffect, useState, type FormEvent } from 'react'
import { call, message, userAccess } from '../lib/api'
import { fmtDate, fmtTime, today, addDays } from '../lib/dates'
import { PERMS, ROLES, roleName, teamNames } from '../lib/model'
import { sync } from '../lib/store'
import type { Meta, Role, User } from '../lib/types'
import { back, go } from '../nav'
import { Check, Chips, DraftNote, Err, F, Pick, toast, toggle, useDraft, useMeta } from '../ui'

function useUsers() {
  const [users, setUsers] = useState<User[]>(), [err, setErr] = useState('')
  const load = () => call<User[]>('list_users').then((u) => { setUsers(u); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [])
  return { users, err, load }
}

const inviteLink = async (id: string) => `${location.origin}${location.pathname}#/login?i=${await call<string>('make_invite', { p_id: id })}`
const linkText = (u: User, link: string, once: string) => `שלום ${u.full_name}, זה קישור הכניסה האישי שלך לאפליקציית המחלקה. ${once} אל תעביר אותו הלאה:\n${link}`
const sendText = (text: string) => navigator.share ? navigator.share({ text }).catch(() => {}) : navigator.clipboard.writeText(text).then(() => toast('הקישור הועתק'), () => toast('ההעתקה נכשלה. סמן את הקישור והעתק ידנית.'))
const FIRST = 'הוא תקף לשבוע, ובכניסה תבחר קוד.'

/** מראה של name_target בשרת: חיילים ומפקדי צוותים נכנסים בפעם הראשונה עם השם בלבד */
const byNameOnly = (u: User) => u.role === 'soldier' || u.role === 'team_lead'

function Waiting({ users, reload }: { users: User[]; reload: () => void }) {
  const [links, setLinks] = useState<Record<string, string>>({}), [busy, setBusy] = useState(''), [err, setErr] = useState('')
  const make = async (u: User) => { setBusy(u.id); setErr(''); try { const l = await inviteLink(u.id); setLinks((x) => ({ ...x, [u.id]: l })); reload() } catch (e) { setErr(message(e)) } finally { setBusy('') } }
  if (!users.length) return null
  return <details className="card pad" open><summary><b>עוד לא בחרו קוד ({users.length})</b></summary>
    <p className="sub">חיילים ומפקדי צוותים פותחים את האתר, כותבים שם פרטי ובוחרים קוד. מנהל, סגן או מילואימניק צריך בפעם הראשונה קישור אישי, ושולחים אותו רק אליו.</p><Err>{err}</Err>
    {users.map((u) => <div key={u.id} className="row"><span className="grow"><b>{u.full_name}</b><span className="sub">{byNameOnly(u) ? 'נכנס עם השם הפרטי' : links[u.id] ? 'הקישור מוכן' : u.invited_until ? `יש קישור בתוקף עד ${fmtTime(u.invited_until)}` : 'אין קישור'}</span></span>
      {byNameOnly(u) ? null : links[u.id] ? <button className="btn main" onClick={() => sendText(linkText(u, links[u.id], FIRST))}>שלח</button> : <button className="btn" disabled={!!busy} onClick={() => make(u)}>{u.invited_until ? 'קישור חדש' : 'הכן קישור'}</button>}</div>)}</details>
}

/** מראה של app.can_admin בשרת */
const mayAdmin = (m: Meta, u: User) => m.me.owner || (u.role === 'manager' ? m.me.role === 'manager' && (u.id === m.me.id || !m.people.some((p) => p.owner)) : m.me.role === 'manager' || u.role !== 'deputy')

export function Users() {
  const { users, err, load } = useUsers(), m = useMeta(), [q, setQ] = useState(''), [role, setRole] = useState('')
  const found = users?.filter((u) => (!role || u.role === role) && [u.full_name, u.phone, u.phone?.replace('+972', '0'), u.email].join(' ').includes(q.trim()))
  return <>
    <button className="btn main big" onClick={() => go('users/new')}>הוספת משתמש</button>
    {users && <Waiting reload={load} users={users.filter((u) => u.active && u.name_login && !u.has_code && !(u.access_until && u.access_until < today()) && mayAdmin(m, u))} />}
    <input type="search" aria-label="חיפוש משתמש" placeholder="חיפוש לפי שם, טלפון או מייל" value={q} onChange={(e) => setQ(e.target.value)} />
    <Pick label="תפקיד" value={role} onChange={setRole} empty="כל התפקידים" options={Object.entries(ROLES)} />
    <Err>{err}</Err>
    {found && <div className="card">{found.map((u) => {
      const ended = !!u.access_until && u.access_until < today()
      return <button key={u.id} className="row" onClick={() => go('users/' + u.id)}>
        <span className="grow"><b>{u.full_name}</b><span className="sub">{[roleName(u), teamNames(m, u), u.access_until && `גישה עד ${fmtDate(u.access_until)}`].filter(Boolean).join(' · ')}<br />
          {u.last_seen ? `נכנס לאחרונה ${fmtTime(u.last_seen)}, ${u.device}` : 'עוד לא נכנס'}</span></span>
        {(!u.active || ended) && <span className="tag bad">{u.active ? 'הגישה הסתיימה' : 'מושבת'}</span>}</button>
    })}{!found.length && <p className="empty">לא נמצאו משתמשים.</p>}</div>}
    {!users && !err && <p className="sub">טוען…</p>}
  </>
}

export function UserForm({ id }: { id: string }) {
  const { users, err, load } = useUsers(), m = useMeta()
  if (id === 'new') return <Form />
  const u = users?.find((x) => x.id === id)
  if (!users) return <><Err>{err}</Err>{!err && <p className="sub">טוען…</p>}</>
  return u ? mayAdmin(m, u) ? <><Form key={u.version} user={u} /><Access user={u} reload={load} /></> : <div className="card pad"><h1>{u.full_name}</h1><p>{roleName(u)}</p><p className="sub">רק הבעלים יכול לשנות מנהלים.</p></div> : <Err>המשתמש לא נמצא.</Err>
}

function Form({ user }: { user?: User }) {
  const m = useMeta(), boss = m.me.role === 'manager', mayPick = m.me.owner || (boss && !m.people.some((p) => p.owner))
  const d = useDraft(user ? 'user-' + user.id : 'user-new', () => ({
    id: user?.id ?? crypto.randomUUID(), version: user?.version ?? 0, full_name: user?.full_name ?? '', role: user?.role ?? ('soldier' as Role), team_id: user?.team_id ?? '',
    phone: user?.phone?.replace('+972', '0') ?? '', email: user?.email ?? '', access_until: user?.access_until ?? '', perms: user?.perms ?? ['task', 'report'], job: user?.job ?? '', name_login: user?.name_login ?? false, extra_teams: user?.extra_teams ?? [],
  }))
  const v = d.value, [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('')
    try {
      const { id, version, ...patch } = v
      await call('save_user', { p_id: id, p_base: version, p_patch: { ...patch, team_id: v.team_id || null, access_until: v.access_until || null } })
      d.done(); void sync()
      toast('המשתמש נשמר')
      // הכנת חשבון הכניסה. אם נכשלת, היא תושלם בלחיצה על "קישור כניסה"
      const changed = !user || (user.phone?.replace('+972', '0') ?? '') !== v.phone || (user.email ?? '') !== v.email
      if (changed && (user?.active ?? true)) await userAccess(id, 'provision').catch((x) => toast(message(x)))
      if (user) back(); else go('users/' + id, true)
    } catch (x) { setErr(message(x)) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} className="sec" style={{ gap: 16 }}>
      <DraftNote d={d} />
      <div className="card pad">
        <F label="שם מלא"><input required value={v.full_name} onChange={(e) => d.set({ full_name: e.target.value })} autoFocus={!user} /></F>
        <F label="טלפון"><input required={!v.name_login} className="ltr" type="tel" value={v.phone} onChange={(e) => d.set({ phone: e.target.value })} /></F>
        <Chips label="תפקיד" options={Object.entries(ROLES).filter(([r]) => user?.owner ? r === 'manager' : r === 'manager' ? r === user?.role || mayPick : boss || r !== 'deputy')} value={v.role}
          onChange={(r) => d.set({ role: r as Role, ...(r === 'reservist' && !v.access_until && { access_until: addDays(today(), 30) }) })} />
        <Pick label="צוות" value={v.team_id} onChange={(team_id) => d.set({ team_id })} empty="ללא צוות" options={m.teams.filter((t) => t.active || t.id === v.team_id).map((t) => [t.id, t.name])} />
        {v.role === 'team_lead' && m.teams.length > 1 && <Chips label="מפקד גם על" options={m.teams.filter((t) => t.id !== v.team_id && (t.active || v.extra_teams.includes(t.id))).map((t) => [t.id, t.name])} value={v.extra_teams} onChange={(x) => d.set({ extra_teams: toggle(v.extra_teams, x) })} />}
        <F label="תפקיד בפועל"><input value={v.job} maxLength={60} placeholder="לדוגמה: תופר, מסגר" onChange={(e) => d.set({ job: e.target.value })} /></F>
        <F label="מייל"><input className="ltr" type="email" value={v.email} onChange={(e) => d.set({ email: e.target.value })} /></F>
        {v.role === 'reservist' && <F label="הגישה מסתיימת בתאריך" hint="אחרי התאריך הזה הכניסה נחסמת אוטומטית."><input required type="date" value={v.access_until} onChange={(e) => d.set({ access_until: e.target.value })} /></F>}
        {v.role === 'deputy' && <Chips label="מה מותר לו" options={Object.entries(PERMS)} value={v.perms} onChange={(x) => d.set({ perms: toggle(v.perms, x) })} />}
        <Check label="כניסה עם שם פרטי בלבד" checked={v.name_login} onChange={(name_login) => d.set({ name_login })} />
        {v.name_login && <p className="sub">{v.role === 'soldier' || v.role === 'team_lead' ? 'בכניסה הראשונה מספיק השם' : 'בכניסה הראשונה צריך קישור אישי'}, ואז בוחרים קוד אישי בן 6 ספרות. מאז נכנסים עם השם והקוד.</p>}
      </div>
      <Err>{err}</Err>
      <button className="btn main big" disabled={busy}>{busy ? 'שומר…' : 'שמור'}</button>
    </form>
  )
}

function Access({ user: u, reload }: { user: User; reload: () => void }) {
  const [link, setLink] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(''); try { await f(); reload() } catch (e) { setErr(message(e)) } finally { setBusy(false) } }
  const first = u.name_login && !u.has_code
  const make = () => run(async () => {
    if (first) return setLink(await inviteLink(u.id))
    const { token_hash, type } = await userAccess(u.id, 'link')
    setLink(`${location.origin}${location.pathname}#/login?t=${token_hash}&k=${type}`)
  })
  const share = () => sendText(linkText(u, link, first ? FIRST : 'הוא חד-פעמי.'))
  return <div className="card pad">
    <h2>כניסה ומכשירים</h2>
    <p className="sub">{u.last_seen ? `נכנס לאחרונה ${fmtTime(u.last_seen)} מ-${u.device}. מחובר ב-${u.open_sessions} מכשירים.` : 'עוד לא נכנס לאפליקציה.'}</p>
    <Err>{err}</Err>
    {link && <div className="note ok"><span className="ltr" style={{ overflowWrap: 'anywhere' }}>{link}</span><button className="btn main" onClick={share}>שלח או העתק</button></div>}
    <div className="btns">
      {u.active && <button className="btn" disabled={busy} onClick={make}>קישור כניסה</button>}
      {!!u.open_sessions && <button className="btn" disabled={busy} onClick={() => confirm(`לנתק את ${u.full_name} מכל המכשירים?`) && run(() => call('disconnect_user', { p_id: u.id }))}>נתק מכל המכשירים</button>}
      {u.has_code && <button className="btn" disabled={busy} onClick={() => confirm(`לאפס את הקוד של ${u.full_name}? כל המכשירים שלו ינותקו, ${byNameOnly(u) ? 'ומי שייכנס ראשון עם השם יבחר קוד חדש.' : 'וכדי להיכנס שוב יהיה צורך בקישור אישי ממך.'}`) && run(() => call('reset_login_code', { p_id: u.id }).then(() => toast(byNameOnly(u) ? 'הקוד אופס. אפשר להיכנס עם השם ולבחור קוד חדש.' : 'הקוד אופס. עכשיו שלח קישור כניסה.')))}>אפס קוד כניסה</button>}
      {!u.owner && <button className={'btn' + (u.active ? ' danger' : '')} disabled={busy} onClick={() => (!u.active || confirm(`להשבית את ${u.full_name}? הכניסה תיחסם מיד. כל התיעודים יישמרו עם השם.`))
        && run(() => call('save_user', { p_id: u.id, p_base: u.version, p_patch: { active: !u.active } }))}>{u.active ? 'השבת משתמש' : 'הפעל מחדש'}</button>}
    </div>
  </div>
}
