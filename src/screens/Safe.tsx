import { useEffect, useRef, useState, type FormEvent } from 'react'
import { call, message } from '../lib/api'
import { fmtTime } from '../lib/dates'
import { Err, F, Pick, Section, toast } from '../ui'

// שום דבר מהמסך הזה לא נשמר במכשיר, לא נכנס לחיפוש ולא ניתן לייצוא.
interface Item { id: string; name: string; descr: string; place: string; category: string; changed_at: string; version: number }
interface Row { id: number; at: string; actor_name: string; device: string | null; action: string; label: string }
type Gate = { denied?: boolean; locked?: boolean; error?: string }
const ACTS: Record<string, string> = { denied: 'ניסיון כניסה בלי הרשאה', open: 'כניסה לכספת', wrong: 'קוד שגוי', code: 'הוגדר קוד כספת', view: 'צפייה', copy: 'העתקה', add: 'הוספה', edit: 'עריכת פרטים', change: 'שינוי סיסמה', delete: 'מחיקה' }
const CATS = ['אזעקות', 'קודנים', 'מנעולים', 'מחשבים', 'אתרים ומערכות', 'אחר'], SHOW = 10

export function SafeScreen() {
  const [at, setAt] = useState<'wait' | 'denied' | 'setup' | 'locked' | 'open'>('wait'), [note, setNote] = useState(''), [err, setErr] = useState(''), once = useRef(false)
  const open = useRef(false); open.current = at === 'open'
  const check = () => call<Gate & { code?: boolean }>('safe_state').then((s) => { setErr(''); setAt(s.denied ? 'denied' : s.code ? 'locked' : 'setup') }, (e) => setErr(message(e)))
  const lock = (why = '') => { if (!open.current) return; open.current = false; setAt('locked'); setNote(why); void call('safe_lock').catch(() => {}) }
  useEffect(() => {
    if (!once.current) { once.current = true; void check() }
    // יציאה מהמסך, מעבר לאפליקציה אחרת או חוסר פעילות נועלים
    let last = Date.now()
    const hide = () => { if (document.hidden) lock('הכספת ננעלה כי יצאת מהאפליקציה.') }, touch = () => { last = Date.now() }, t = setInterval(() => { if (Date.now() - last > 120_000) lock('הכספת ננעלה אחרי שתי דקות בלי פעולה.') }, 5000)
    document.addEventListener('visibilitychange', hide); addEventListener('pointerdown', touch); addEventListener('keydown', touch)
    return () => { lock(); clearInterval(t); document.removeEventListener('visibilitychange', hide); removeEventListener('pointerdown', touch); removeEventListener('keydown', touch) }
  }, [])
  if (at === 'wait') return err ? <><Err>{err}</Err><button className="btn" onClick={check}>נסה שוב</button></> : <p className="empty" role="status">בודק הרשאה…</p>
  if (at === 'denied') return <div className="note bad"><b>אין לך הרשאה לכספת.</b><span>הכספת פתוחה למנהל המחלקה בלבד. ניסיון הכניסה נרשם, והמנהל קיבל התראה.</span></div>
  if (at === 'setup') return <Code first done={() => setAt('open')} />
  if (at === 'locked') return <Unlock note={note} done={() => { setNote(''); setAt('open') }} />
  return <Open lock={lock} />
}
const Secret = ({ label, value, onChange, hint, auto }: { label: string; value: string; onChange: (v: string) => void; hint?: string; auto?: boolean }) => <F label={label} hint={hint}><input className="ltr" type="password" autoComplete="new-password" autoFocus={auto} value={value} onChange={(e) => onChange(e.target.value)} /></F>

function Unlock({ note, done }: { note: string; done: () => void }) {
  const [code, setCode] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const go = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { const r = await call<Gate>('safe_unlock', { p_code: code }); setCode(''); if (r.error) setErr(r.error); else done() } catch (x) { setErr(message(x)) } finally { setBusy(false) } }
  return <form className="card pad" onSubmit={go}>{note && <p className="sub">{note}</p>}<Secret label="קוד הכספת" value={code} onChange={setCode} auto /><Err>{err}</Err><button className="btn main big" disabled={busy || !code}>{busy ? 'בודק…' : 'פתח כספת'}</button></form>
}
function Code({ first, done }: { first?: boolean; done: () => void }) {
  const [old, setOld] = useState(''), [a, setA] = useState(''), [b, setB] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const go = async (e: FormEvent) => {
    e.preventDefault(); if (a !== b) return setErr('שני הקודים לא זהים. הקלד שוב.')
    setBusy(true); setErr(''); try { const r = await call<Gate>('safe_code', { p_old: old || null, p_new: a }); if (r.error) setErr(r.error); else { toast('קוד הכספת נשמר'); done() } } catch (x) { setErr(message(x)) } finally { setBusy(false) }
  }
  return <form className="card pad" onSubmit={go}><h2>{first ? 'בחירת קוד לכספת' : 'החלפת קוד הכספת'}</h2>{first && <p>הקוד יידרש בכל כניסה לכספת. אי אפשר לשחזר אותו, אז שמור אותו לעצמך.</p>}
    {!first && <Secret label="הקוד הנוכחי" value={old} onChange={setOld} />}<Secret label="קוד חדש" hint="לפחות 6 תווים, לא רצף כמו 123456" value={a} onChange={setA} /><Secret label="הקוד החדש שוב" value={b} onChange={setB} />
    <Err>{err}</Err><button className="btn main big" disabled={busy || a.length < 6 || !b}>שמור קוד</button></form>
}

function Open({ lock }: { lock: (why?: string) => void }) {
  const [items, setItems] = useState<Item[]>([]), [err, setErr] = useState(''), [q, setQ] = useState(''), [cat, setCat] = useState(''), [tab, setTab] = useState<'list' | 'log' | 'code'>('list'), [edit, setEdit] = useState<Item | 'new' | null>(null), [shown, setShown] = useState<{ id: string; secret: string; left: number } | null>(null)
  /** true כשאפשר להמשיך */
  const pass = (r: Gate) => { if (r.locked || r.denied) { lock('הכספת ננעלה. הקלד את הקוד שוב.'); return false } if (r.error) { setErr(r.error); return false } return true }
  const load = async () => { try { const r = await call<Gate & { items: Item[] }>('safe_list'); if (pass(r)) { setItems(r.items); setErr('') } } catch (e) { setErr(message(e)) } }
  useEffect(() => { void load() }, [])
  useEffect(() => { if (!shown) return; const t = setTimeout(() => setShown(shown.left > 1 ? { ...shown, left: shown.left - 1 } : null), 1000); return () => clearTimeout(t) }, [shown])
  const view = async (i: Item) => { if (shown?.id === i.id) return setShown(null); setErr(''); try { const r = await call<Gate & { secret: string }>('safe_get', { p_id: i.id, p_how: 'view' }); if (pass(r)) setShown({ id: i.id, secret: r.secret, left: SHOW }) } catch (e) { setErr(message(e)) } }
  const copy = async (i: Item) => {
    setErr('')
    const get = call<Gate & { secret: string }>('safe_get', { p_id: i.id, p_how: 'copy' }).then((r) => { if (!pass(r)) throw 0; return r.secret })
    try {
      // אייפון מאפשר העתקה רק אם היא מתחילה מיד עם הלחיצה
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) await navigator.clipboard.write([new ClipboardItem({ 'text/plain': get.then((s) => new Blob([s], { type: 'text/plain' })) })])
      else await navigator.clipboard.writeText(await get)
      toast('הועתק, בלי להציג'); setTimeout(() => { void navigator.clipboard.writeText('').catch(() => {}) }, 45_000)
    } catch { get.then(() => setErr('הדפדפן חסם את ההעתקה. אפשר להציג ולהקליד.'), (e) => { if (e) setErr(message(e)) }) }
  }
  const cats = [...new Set(items.map((i) => i.category).filter(Boolean))], list = items.filter((i) => (!cat || i.category === cat) && [i.name, i.descr, i.place, i.category].join(' ').includes(q.trim()))
  if (edit) return <Edit item={edit === 'new' ? null : edit} cats={[...new Set([...CATS, ...cats])]} pass={pass} done={() => { setEdit(null); void load() }} />
  return <>
    <div className="btns"><button className="btn main" onClick={() => { setShown(null); setEdit('new') }}>הוסף סיסמה או קוד</button><button className="btn" onClick={() => lock()}>נעל</button></div>
    <Err>{err}</Err>
    {tab === 'list' && <>{items.length > 4 && <div className="two"><input type="search" aria-label="חיפוש בכספת" placeholder="חיפוש בכספת" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />{cats.length > 1 && <select aria-label="קטגוריה" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">כל הקטגוריות</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>}</div>}
      {list.map((i) => <div key={i.id} className="card pad"><div><b>{i.name}</b><p className="sub">{[i.category, i.place].filter(Boolean).join(' · ')}</p>{i.descr && <p className="pre">{i.descr}</p>}</div>
        <div className="secret ltr" aria-live="polite">{shown?.id === i.id ? <b>{shown.secret}</b> : '••••••••'}</div>{shown?.id === i.id && <p className="sub">מוסתר בעוד {shown.left} שניות</p>}
        <div className="btns"><button className="btn" onClick={() => view(i)}>{shown?.id === i.id ? 'הסתר' : 'הצג'}</button><button className="btn" onClick={() => copy(i)}>העתק</button><button className="btn" onClick={() => { setShown(null); setEdit(i) }}>עריכה</button></div><p className="sub">הסיסמה שונתה לאחרונה {fmtTime(i.changed_at)}</p></div>)}
      {!list.length && <div className="card"><p className="empty">{items.length ? 'לא נמצא.' : 'הכספת ריקה.'}</p></div>}</>}
    {tab === 'log' && <Log pass={pass} />}{tab === 'code' && <Code done={() => setTab('list')} />}
    <div className="btns"><button className="btn" onClick={() => { setShown(null); setTab(tab === 'log' ? 'list' : 'log') }}>{tab === 'log' ? 'חזרה לסיסמאות' : 'יומן גישה'}</button><button className="btn" onClick={() => { setShown(null); setTab(tab === 'code' ? 'list' : 'code') }}>{tab === 'code' ? 'ביטול' : 'החלפת קוד הכספת'}</button></div>
  </>
}
function Edit({ item, cats, pass, done }: { item: Item | null; cats: string[]; pass: (r: Gate) => boolean; done: () => void }) {
  const [id] = useState(item?.id ?? crypto.randomUUID()), [v, set] = useState({ name: item?.name ?? '', descr: item?.descr ?? '', place: item?.place ?? '', category: item?.category ?? '', secret: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const run = async (fn: string, args: Record<string, unknown>, msg: string) => { setBusy(true); setErr(''); try { const r = await call<Gate>(fn, args); if (r.error) setErr(r.error); else if (pass(r)) { toast(msg); done() } } catch (e) { setErr(message(e)) } finally { setBusy(false) } }
  return <form className="card pad" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void run('safe_save', { p_id: id, p_base: item?.version ?? 0, p_name: v.name, p_descr: v.descr, p_place: v.place, p_category: v.category, p_secret: v.secret || null }, 'נשמר בכספת') }}><h2>{item ? 'עריכה' : 'סיסמה או קוד חדש'}</h2>
    <F label="שם"><input value={v.name} maxLength={120} autoComplete="off" onChange={(e) => set({ ...v, name: e.target.value })} /></F><Secret label={item ? 'סיסמה או קוד חדש' : 'הסיסמה או הקוד'} hint={item ? 'השאר ריק כדי לא לשנות' : undefined} value={v.secret} onChange={(secret) => set({ ...v, secret })} />
    <Pick label="קטגוריה" value={v.category} onChange={(category) => set({ ...v, category })} empty="ללא" options={cats.map((c) => [c, c])} /><F label="מיקום"><input value={v.place} maxLength={200} autoComplete="off" onChange={(e) => set({ ...v, place: e.target.value })} /></F><F label="תיאור" hint="לא לכתוב כאן את הסיסמה עצמה"><textarea value={v.descr} onChange={(e) => set({ ...v, descr: e.target.value })} /></F>
    <Err>{err}</Err><div className="btns"><button className="btn main" disabled={busy || !v.name.trim() || (!item && !v.secret)}>שמור</button><button type="button" className="btn" onClick={done}>ביטול</button>{item && <button type="button" className="btn danger" disabled={busy} onClick={() => { if (confirm(`למחוק את "${item.name}"? אי אפשר לשחזר.`)) void run('safe_delete', { p_id: id }, 'נמחק') }}>מחק</button>}</div></form>
}
function Log({ pass }: { pass: (r: Gate) => boolean }) {
  const [rows, setRows] = useState<Row[]>([]), [more, setMore] = useState(false), [err, setErr] = useState('')
  const load = (before: number | null) => call<Gate & { rows: Row[] }>('safe_history', { p_item: null, p_before: before }).then((r) => { if (pass(r)) { setRows((o) => (before ? [...o, ...r.rows] : r.rows)); setMore(r.rows.length === 50) } }, (e) => setErr(message(e)))
  useEffect(() => { void load(null) }, [])
  return <Section title="יומן גישה"><Err>{err}</Err><div className="card">{rows.map((r) => <div key={r.id} className="row"><span className="grow"><b>{ACTS[r.action] ?? r.action}{r.label && `: ${r.label}`}</b><span className="sub">{[r.actor_name, fmtTime(r.at), r.device].filter(Boolean).join(' · ')}</span></span>{['denied', 'wrong'].includes(r.action) && <span className="tag bad">חריג</span>}</div>)}{more && <button className="row link" onClick={() => void load(rows.at(-1)!.id)}>הצג עוד</button>}</div></Section>
}
