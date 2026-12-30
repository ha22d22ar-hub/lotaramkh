import { useState } from 'react'
import { call, message } from '../lib/api'
import { CYCLE_KINDS, dayText, EVERY, warnText, type Board, type Cycle, type Every, type Post } from '../lib/cycles'
import { fmtTime } from '../lib/dates'
import { sync } from '../lib/store'
import { back, go } from '../nav'
import { Check, Chips, Err, F, Pick, Section, toast, useMeta } from '../ui'

const AUTO: [string, string][] = [['infra', 'דוח סיור בתשתיות מהאפליקציה'], ['security', 'דוח ניהול אבטחה מהאפליקציה'], ['stock', 'השוואת מלאי מול מצאי'], ['clear', 'שינויים ברשימת הסיווגים'], ['sheet', 'טבלת ספירה']]
const DAYS_BEFORE = [14, 7, 3, 2, 1, 0]

/** עריכת פריט: שם, תדירות, תאריך והתראות, בלי לגעת בקוד */
export function CycleForm({ c, posts }: { c?: Cycle; posts: Post[] }) {
  const [v, set] = useState(() => ({ title: c?.title ?? '', kind: c?.kind ?? 'report', owner_post: c?.owner_post ?? '', ok_post: c ? c.ok_post ?? '' : posts.find((p) => p.key === 'commander')?.id ?? '', help_post: c?.help_post ?? '', help_text: c?.help_text ?? '', every: c?.every ?? 'month' as Every, first_on: c?.first_on ?? '', due_time: c?.due_time?.slice(0, 5) ?? '', warn_owner: c?.warn_owner ?? [7, 3], warn_ok: c?.warn_ok ?? [0], warn_at: c?.warn_at.slice(0, 5) ?? '08:00', auto: c?.auto ?? '', secret: c?.secret ?? false, see_posts: c?.see_posts ?? [], note: c?.note ?? '', active: c?.active ?? true }))
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), put = (p: Partial<typeof v>) => set({ ...v, ...p }), opts = posts.map((p): [string, string] => [p.id, `${p.name} (${p.who || 'אין מחזיק'})`])
  const days = (l: number[]) => [...new Set([...DAYS_BEFORE, ...l])].sort((a, b) => b - a).map((n): [string, string] => [String(n), warnText([n])]), flip = (l: number[], n: number) => (l.includes(n) ? l.filter((x) => x !== n) : [...l, n]), self = v.owner_post === v.ok_post
  const save = async () => {
    setBusy(true); setErr('')
    const empty = (x: string) => x || null
    try { await call('save_cycle', { p_id: c?.id ?? null, p_base: c?.version ?? 0, p_row: { ...v, owner_post: empty(v.owner_post), ok_post: empty(v.ok_post), help_post: empty(v.help_post), first_on: empty(v.first_on), due_time: empty(v.due_time), auto: empty(v.auto) } }); toast('נשמר'); void sync(); go('cycles?v=board', true) } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  return <div className="sec" style={{ gap: 16 }}>
    <F label="שם"><input value={v.title} maxLength={160} onChange={(e) => put({ title: e.target.value })} /></F>
    <Chips label="סוג" options={Object.entries(CYCLE_KINDS)} value={v.kind} onChange={(x) => put({ kind: x as Cycle['kind'] })} />
    <Pick label="תפקיד אחראי" options={opts} value={v.owner_post} onChange={(owner_post) => put({ owner_post })} empty="בחר תפקיד" />
    <Pick label="תפקיד מאשר" options={opts} value={v.ok_post} onChange={(ok_post) => put({ ok_post })} empty="לא נדרש אישור" />
    <Chips label="תדירות" options={Object.entries(EVERY)} value={v.every} onChange={(x) => put({ every: x as Every })} />
    <div className="two"><F label="תאריך היעד הראשון" hint={v.first_on ? `מכאן מחושבים כל המועדים: ${dayText({ ...v, due_time: v.due_time || null })}.` : 'קובע גם את היום בשבוע או בחודש. בלי תאריך הפריט לא מתחיל.'}><input type="date" value={v.first_on} onChange={(e) => put({ first_on: e.target.value })} /></F>
      <F label="שעת יעד (לא חובה)" hint="בלי שעה: עד סוף היום."><input type="time" value={v.due_time} onChange={(e) => put({ due_time: e.target.value })} /></F></div>
    <Chips label="התראות לאחראי" options={days(v.warn_owner)} value={v.warn_owner.map(String)} onChange={(x) => put({ warn_owner: flip(v.warn_owner, +x) })} />
    {v.ok_post && !self && <Chips label="התראות למאשר" options={days(v.warn_ok)} value={v.warn_ok.map(String)} onChange={(x) => put({ warn_ok: flip(v.warn_ok, +x) })} />}
    <F label="שעת ההתראה"><input type="time" value={v.warn_at} onChange={(e) => put({ warn_at: e.target.value })} /></F>
    <Pick label="תפקיד נוסף שמקבל התראה" options={opts} value={v.help_post} onChange={(help_post) => put({ help_post })} empty="אין" />
    {v.help_post && <F label="מה התפקיד הזה צריך לסמן (לא חובה)" hint='למשל: נקבע זמן בלו״ז'><input value={v.help_text} maxLength={120} onChange={(e) => put({ help_text: e.target.value })} /></F>}
    <Pick label="תוכן מהאפליקציה" options={AUTO} value={v.auto} onChange={(auto) => put({ auto })} empty="אין, רק סימון ואישור" />
    <Check label="גישה מוגבלת: התוכן פתוח רק לאחראי, למאשר ולתפקידים שנבחרו" checked={v.secret} onChange={(secret) => put({ secret })} />
    {v.secret && <Chips label="תפקידים נוספים שרואים את התוכן" options={opts} value={v.see_posts} onChange={(x) => put({ see_posts: v.see_posts.includes(x) ? v.see_posts.filter((y) => y !== x) : [...v.see_posts, x] })} />}
    <F label="הערות"><textarea value={v.note} maxLength={1000} onChange={(e) => put({ note: e.target.value })} /></F>
    <Check label="פעיל" checked={v.active} onChange={(active) => put({ active })} />
    {c && <p className="sub">שינוי תדירות או תאריך חל מהמועד הבא. מה שכבר נפתח וההיסטוריה לא משתנים.</p>}
    <Err>{err}</Err><div className="btns"><button className="btn main" disabled={busy} onClick={() => void save()}>שמור</button><button className="btn" onClick={back}>ביטול</button></div>
  </div>
}

export function Posts({ b, load }: { b: Board; load: () => Promise<void> }) {
  const [add, setAdd] = useState(false)
  return <Section title="מי מחזיק בכל תפקיד"><p className="sub">כשמחליפים מחזיק, המשימות הפתוחות, ההתראות והגישה עוברות אליו מיד. מה שכבר נעשה נשאר על שם מי שעשה.</p>
    {b.posts.map((p) => <PostCard key={p.id + p.version} p={p} load={load} />)}
    {add ? <PostCard load={async () => { setAdd(false); await load() }} /> : <button className="btn" onClick={() => setAdd(true)}>הוסף תפקיד</button>}</Section>
}
function PostCard({ p, load }: { p?: Post; load: () => Promise<void> }) {
  const m = useMeta(), [name, setName] = useState(p?.name ?? ''), [who, setWho] = useState(p?.holder ? 'p' + p.holder : p?.team_id ? 't' + p.team_id : ''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const one = !!p?.key && ['admin', 'commander'].includes(p.key), opts: [string, string][] = [...m.people.filter((x) => x.active).map((x): [string, string] => ['p' + x.id, x.full_name]), ...(one ? [] : m.teams.filter((t) => t.active).map((t): [string, string] => ['t' + t.id, 'כל הצוות: ' + t.name]))]
  const save = async () => {
    setBusy(true); setErr('')
    try { await call('save_post', { p_id: p?.id ?? null, p_base: p?.version ?? 0, p_name: name, p_holder: who[0] === 'p' ? who.slice(1) : null, p_team: who[0] === 't' ? who.slice(1) : null }); toast(p && p.open > 0 ? `נשמר. ${p.open === 1 ? 'פריט פתוח אחד עבר' : p.open + ' פריטים פתוחים עברו'} למחזיק החדש.` : 'נשמר'); void sync(); await load() } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  return <details className="card pad" open={!p}><summary><span>{p ? <>{p.name} <span className="sub">{p.who || 'אין מחזיק'}{p.open > 0 && `, ${p.open === 1 ? 'פריט פתוח אחד' : p.open + ' פריטים פתוחים'}`}</span></> : 'תפקיד חדש'}</span>{p && !p.who && <span className="tag red">אין מחזיק</span>}</summary>
    <div className="sec" style={{ gap: 12 }}><F label="שם התפקיד"><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></F><Pick label="מי מחזיק בתפקיד" options={opts} value={who} onChange={setWho} empty="אף אחד" />
      <Err>{err}</Err><button className="btn main" disabled={busy} onClick={() => void save()}>שמור</button>
      {!!p?.terms.length && <div className="sub">{p.terms.map((t, i) => <div key={i}>{t.who}: מ־{fmtTime(t.from)}{t.to ? ` עד ${fmtTime(t.to)}` : ', עכשיו'}</div>)}</div>}</div></details>
}
