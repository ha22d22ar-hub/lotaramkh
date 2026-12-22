import { useEffect, useState } from 'react'
import { call, message, shareCall, supabase, type Shared } from '../lib/api'
import { fmtSize } from '../lib/compress'
import { fmtDate, fmtTime } from '../lib/dates'
import { cur, download, entries, fetchBlob, LEVELS, loadFile, logFiles, mime, outName, pathName, saveBlob, shareUrl, whoName } from '../lib/library'
import { canDelete, fileCan, has, KINDS } from '../lib/model'
import { save, sync, useStore } from '../lib/store'
import type { FileVersion, Rec } from '../lib/types'
import { back, go } from '../nav'
import { Check, Chips, Err, F, Pick, Section, toast, useMeta, useName } from '../ui'
import { Viewer } from '../Viewer'
import { DropZone, keep, SizeNote, usePack } from './Library'
import { PendingNote, RecHistory } from './RecordView'

const HOURS: [string, string][] = [['1', 'שעה'], ['24', 'יום'], ['72', '3 ימים'], ['168', 'שבוע'], ['720', '30 יום']]
interface Share { id: string; token: string; file: string; title: string; by: string; created_at: string; expires_at: string; password: boolean; opens: number }

export function FileView({ r }: { r: Rec }) {
  const m = useMeta(), name = useName(), { records, pending, uploads } = useStore(), d = r.data, v = cur(r), waiting = pending.has(r.id), up = uploads[r.id]
  const get = !!v && fileCan(m, r, 'get'), edit = fileCan(m, r, 'edit'), out = get && m.me.role !== 'reservist' && !waiting
  const [blob, setBlob] = useState<Blob>(), [err, setErr] = useState(''), [busy, setBusy] = useState(''), [panel, setPanel] = useState<'' | 'link' | 'mail' | 'version' | 'delete'>(''), [big, setBig] = useState(false)
  const heavy = !!v && v.size > 15 * 1048576
  useEffect(() => {
    setBlob(undefined)
    if (!v || (heavy && !big)) return
    let live = true; setErr('')
    loadFile(r.id, v).then((b) => { if (live) setBlob(b) }, (e) => { if (live) setErr(message(e)) })
    return () => { live = false }
  }, [v?.id, big, waiting])
  const act = async (label: string, f: () => Promise<unknown>) => { setErr(''); setBusy(label); try { await f() } catch (e) { if ((e as Error).name !== 'AbortError') setErr(message(e)) } finally { setBusy('') } }
  const put = async (patch: Parameters<typeof save>[1], msg: string) => { try { await save(r.id, patch, r); toast(msg) } catch { toast('לא הצלחנו לשמור במכשיר. נסה שוב.') } }
  const file = blob && v && new File([blob], outName(r), { type: mime(v.ext) }), device = !!file && !!navigator.canShare?.({ files: [file] })
  const url = d.url && /^https?:\/\//i.test(d.url) ? d.url : null, week = d.week && [...records.values()].find((x) => x.kind === 'report' && x.data.dept && x.on_date === d.week)
  const facts = ([['קטגוריה', d.category], ['תיקייה', pathName(m, d.folder)], ['קובץ', v && `${v.name}, ${fmtSize(v.size)}`], ['לפני הקטנה', v?.orig && v.orig > v.size && fmtSize(v.orig)], ['העלה', v && `${v.who}, ${fmtTime(v.at)}`], ['גרסה', d.versions && d.versions.length > 1 && `${v?.n} מתוך ${d.versions.length}`]] as [string, string | undefined | false][]).filter(([, x]) => x)

  return <>
    <PendingNote id={r.id} />
    {up !== undefined && <div className="card pad"><b>מעלה את הקובץ: {Math.round(up * 100)}%</b><span className="bar"><i style={{ width: `${up * 100}%` }} /></span><p className="sub">אפשר להמשיך לעבוד. השאר את האפליקציה פתוחה עד שההעלאה תסתיים.</p></div>}
    <div className="card pad">
      <div><h1>{r.title}</h1><p className="chips" style={{ marginTop: 8 }}>{r.sensitive && <span className="tag bad">מידע רגיש</span>}{d.tags?.map((t) => <span key={t} className="tag">{t}</span>)}</p></div>
      {r.body && <p className="pre">{r.body}</p>}
      {url && <a href={url} target="_blank" rel="noreferrer noopener" className="ltr">{url}</a>}
    </div>
    {v && (blob ? <Viewer blob={blob} ext={v.ext} title={r.title} /> : heavy && !big ? <div className="card pad"><p>הקובץ שוקל {fmtSize(v.size)}.</p><button className="btn" onClick={() => setBig(true)}>הצג תצוגה מקדימה</button></div> : !err && <div className="viewer"><p className="empty" role="status">טוען את הקובץ…</p></div>)}
    <Err>{err}</Err>
    {v && !get && <div className="note">המסמך פתוח לך לצפייה בלבד, בלי הורדה ושיתוף.</div>}
    {get && <button className="btn main big" disabled={!!busy || waiting} onClick={() => act('download', () => download(r))}>{busy === 'download' ? 'מוריד…' : 'הורדה'}</button>}
    {get && <div className="btns">
      {out && <button className="btn" onClick={() => setPanel(panel === 'link' ? '' : 'link')}>קישור או וואטסאפ</button>}
      {out && <button className="btn" onClick={() => setPanel(panel === 'mail' ? '' : 'mail')}>שליחה במייל</button>}
      {out && device && <button className="btn" disabled={!!busy} onClick={() => act('send', async () => { await logFiles([r], 'send'); await navigator.share({ files: [file!], title: r.title }) })}>שליחת הקובץ מהמכשיר</button>}
      <button className="btn" disabled={waiting} onClick={() => go('print/file?id=' + r.id)}>הדפסה</button></div>}
    {panel === 'link' && <LinkPanel r={r} />}
    {panel === 'mail' && <MailPanel r={r} v={v!} done={() => setPanel('')} />}
    <div className="card pad"><dl>{facts.map(([k, x]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{x}</dd></div>)}</dl>
      {d.links?.map((id) => records.get(id)).filter((x): x is Rec => !!x).map((x) => <button key={x.id} className="link" style={{ textAlign: 'start' }} onClick={() => go('r/' + x.id)}>{KINDS[x.kind].one}: {x.title}</button>)}
      {d.week && (week ? <button className="link" style={{ textAlign: 'start' }} onClick={() => go('r/' + week.id)}>סיכום השבוע של {fmtDate(d.week)}</button> : <p className="sub">שייך לשבוע שמתחיל ב-{fmtDate(d.week)}</p>)}
      {has(m, 'file') && <p className="sub">{d.acl ? `הרשאות: ${entries(d.acl).map((e) => `${whoName(m, e.who)} (${LEVELS.find(([l]) => l === e.level)![1]})`).join(', ') || 'רק המנהל ומי שהעלה'}` : 'הרשאות לפי התיקייה'}</p>}</div>

    {d.versions && <Section title="גרסאות" action={edit && !waiting ? <button className="link" onClick={() => setPanel(panel === 'version' ? '' : 'version')}>גרסה חדשה</button> : undefined}>
      {panel === 'version' && <VersionPanel r={r} done={() => setPanel('')} />}
      <div className="card">{[...d.versions].reverse().map((x) => <div key={x.id} className="row"><span className="grow"><b>גרסה {x.n}{x.id === d.cur && ' (נוכחית)'}</b><span className="sub">{x.who}, {fmtTime(x.at)}, {fmtSize(x.size)}{x.note && <><br />{x.note}</>}</span></span>
        {x.id !== d.cur && <span className="btns">{get && !waiting && <button className="link" disabled={!!busy} onClick={() => act('old', () => download(r, x))}>הורד</button>}{edit && !waiting && <button className="link" onClick={() => put({ data: { revert: x.id } }, `חזרנו לגרסה ${x.n}`)}>חזור אליה</button>}</span>}</div>)}</div></Section>}

    <div className="btns">{edit && <button className="btn" onClick={() => go(`r/${r.id}/edit`)}>עריכה</button>}{!v && !waiting && edit && <button className="btn" onClick={() => setPanel('version')}>צרף קובץ</button>}{canDelete(m, r) && <button className="btn danger" onClick={() => setPanel('delete')}>מחיקה</button>}</div>
    {!d.versions && panel === 'version' && <VersionPanel r={r} done={() => setPanel('')} />}
    {panel === 'delete' && <div className="note bad"><span>להעביר את "{r.title}" לסל המחזור? הוא יישמר שם 30 יום, ורק המנהל יכול למחוק אותו סופית. קישורים שנשלחו יפסיקו לעבוד.</span>
      <div className="btns"><button className="btn danger" onClick={() => { void put({ deleted: true }, 'הועבר לסל המחזור'); go('list/file', true) }}>העבר לסל</button><button className="btn" onClick={() => setPanel('')}>השאר</button></div></div>}
    <p className="sub">נוצר על ידי {name(r.created_by)}, {fmtTime(r.created_at)}. עודכן על ידי {name(r.updated_by)}, {fmtTime(r.updated_at)}.</p>
    {r.version > 0 && <RecHistory id={r.id} />}
  </>
}

function VersionPanel({ r, done }: { r: Rec; done: () => void }) {
  const [small, setSmall] = useState(true), p = usePack(small), x = p.list[0], [note, setNote] = useState(''), [err, setErr] = useState('')
  const go_ = async () => { try { await save(r.id, { data: await keep(x, note.trim()) }, r); toast('הגרסה החדשה עולה'); done() } catch { setErr('לא הצלחנו לשמור במכשיר. בדוק שיש מקום פנוי ונסה שוב.') } }
  return <div className="card pad"><h2>גרסה חדשה</h2>{!x ? <DropZone one onFiles={p.add} /> : <><div className="line"><span className="grow"><b>{x.file.name}</b><SizeNote x={x} /></span><button className="link" onClick={p.clear}>החלף</button></div>
    <Check label="להקטין קובץ גדול" checked={small} onChange={(s) => { setSmall(s); p.redo(s) }} /><F label="מה השתנה"><input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></F></>}
    <Err>{x?.err || err}</Err><div className="btns"><button className="btn main" disabled={!x?.out || !!x.err || p.busy} onClick={go_}>העלה גרסה</button><button className="btn" onClick={done}>ביטול</button></div></div>
}

export function ShareRow({ s, title, onGone }: { s: Share; title?: boolean; onGone: () => void }) {
  const [busy, setBusy] = useState(false), url = shareUrl(s.token), text = `${s.title}\n${url}\nהקישור בתוקף עד ${fmtTime(s.expires_at)}.${s.password ? ' הסיסמה תישלח בנפרד.' : ''}`
  const stop = async () => { setBusy(true); try { await call('revoke_share', { p_id: s.id }); toast('הקישור בוטל'); onGone() } catch (e) { toast(message(e)); setBusy(false) } }
  return <div className="card pad">{title && <button className="link" style={{ textAlign: 'start' }} onClick={() => go('r/' + s.file)}><b>{s.title}</b></button>}
    <input className="ltr" readOnly aria-label="הקישור" value={url} onFocus={(e) => e.target.select()} /><p className="sub">{s.by}. בתוקף עד {fmtTime(s.expires_at)}.{s.password && ' מוגן בסיסמה.'} {s.opens ? `נפתח ${s.opens === 1 ? 'פעם אחת' : s.opens + ' פעמים'}.` : 'עוד לא נפתח.'}</p>
    <div className="btns"><button className="btn" onClick={() => navigator.clipboard.writeText(url).then(() => toast('הקישור הועתק'), () => toast('סמן את הקישור והעתק אותו ידנית'))}>העתק</button>
      <a className="btn" target="_blank" rel="noreferrer" href={'https://wa.me/?text=' + encodeURIComponent(text)}>וואטסאפ</a><a className="btn" href={`mailto:?subject=${encodeURIComponent(s.title)}&body=${encodeURIComponent(text)}`}>מייל עם הקישור</a>
      <button className="btn danger" disabled={busy} onClick={stop}>בטל קישור</button></div></div>
}
function LinkPanel({ r }: { r: Rec }) {
  const [list, setList] = useState<Share[]>([]), [hours, setHours] = useState('72'), [pass, setPass] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const load = () => call<Share[]>('list_shares', { p_file: r.id }).then(setList, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [])
  const make = async () => { setErr(''); setBusy(true); try { await call('create_share', { p_file: r.id, p_hours: Number(hours), p_pass: pass.trim() || null }); setPass(''); await load() } catch (e) { setErr(message(e)) } finally { setBusy(false) } }
  return <><div className="card pad"><h2>קישור למי שאין לו חשבון</h2><Chips label="בתוקף למשך" options={HOURS} value={hours} onChange={setHours} />
    <F label="סיסמה, לא חובה" hint="לפחות 4 תווים. שלח אותה בנפרד מהקישור."><input className="ltr" autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} /></F>
    {r.sensitive && <div className="note bad">זה קובץ רגיש. מנהל המחלקה יקבל התראה על השיתוף.</div>}<Err>{err}</Err><button className="btn main" disabled={busy} onClick={make}>צור קישור</button></div>
    {list.map((s) => <ShareRow key={s.id} s={s} onGone={load} />)}</>
}
function MailPanel({ r, v, done }: { r: Rec; v: FileVersion; done: () => void }) {
  const [to, setTo] = useState(''), [note, setNote] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  if (v.size > 18 * 1048576) return <div className="note">הקובץ גדול מדי לצירוף למייל. צור קישור ושלח אותו במקום.</div>
  const send = async () => { setErr(''); setBusy(true); try { await shareCall({ mail: r.id, to: to.trim(), note: note.trim() }); toast('המייל נשלח'); done() } catch (e) { setErr(message(e)); setBusy(false) } }
  return <form className="card pad" onSubmit={(e) => { e.preventDefault(); void send() }}><h2>שליחת הקובץ במייל</h2><F label="כתובת מייל"><input className="ltr" type="email" required value={to} onChange={(e) => setTo(e.target.value)} /></F>
    <F label="הודעה"><textarea value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} /></F>{r.sensitive && <div className="note bad">זה קובץ רגיש. מנהל המחלקה יקבל התראה על השליחה.</div>}
    <Err>{err}</Err><button className="btn main" disabled={busy}>{busy ? 'שולח…' : 'שלח עם הקובץ'}</button></form>
}

// ───────────── מסכי ניהול ─────────────

export function LinksScreen() {
  const [list, setList] = useState<Share[]>(), [err, setErr] = useState('')
  const load = () => call<Share[]>('list_shares', { p_file: null }).then(setList, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [])
  return <><p className="sub">קישורים שעדיין פותחים מסמך למי שמחזיק בהם. ביטול נכנס לתוקף מיד.</p><Err>{err}</Err>{list?.map((s) => <ShareRow key={s.id} s={s} title onGone={load} />)}{list && !list.length && <div className="card"><p className="empty">אין קישורים פעילים.</p></div>}</>
}

interface Trash { files: { id: string; title: string; ext: string; deleted_at: string; by: string; size: number; due: boolean }[]; left: string[] }
export function TrashScreen() {
  const boss = useMeta().me.role === 'manager', [t, setT] = useState<Trash>(), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const load = () => call<Trash>('list_trash').then(setT, (e) => setErr(message(e)))
  // קובץ שנמחק הרגע אולי עוד לא נשלח לשרת
  useEffect(() => { void sync().then(load) }, [])
  const wipe = async (names: string[]) => { for (let i = 0; i < names.length; i += 100) { const { error } = await supabase.storage.from('library').remove(names.slice(i, i + 100)); if (error) throw error } }
  const run = async (f: () => Promise<unknown>, msg: string) => { setErr(''); setBusy(true); try { await f(); toast(msg); await sync() } catch (e) { setErr(message(e)) } finally { await load(); setBusy(false) } }
  const purge = (l: Trash['files']) => { if (confirm(l.length === 1 ? `למחוק סופית את "${l[0].title}"? אי אפשר לשחזר.` : `למחוק סופית ${l.length} קבצים? אי אפשר לשחזר.`)) void run(async () => { for (const f of l) await wipe(await call<string[]>('purge_file', { p_id: f.id })) }, 'נמחק סופית') }
  const due = t?.files.filter((f) => f.due) ?? []
  return <><p className="sub">קובץ שנמחק נשמר כאן 30 יום לפחות. {boss ? 'רק אתה יכול למחוק סופית.' : 'רק מנהל המחלקה יכול למחוק סופית.'}</p><Err>{err}</Err>
    {boss && due.length > 0 && <div className="note"><span>{due.length === 1 ? 'קובץ אחד עבר' : `${due.length} קבצים עברו`} 30 יום בסל.</span><button className="btn" disabled={busy} onClick={() => purge(due)}>מחק אותם סופית</button></div>}
    {boss && !!t?.left.length && <div className="note"><span>מחיקה קודמת נקטעה ונשארו {t.left.length} קבצים באחסון.</span><button className="btn" disabled={busy} onClick={() => run(() => wipe(t.left), 'האחסון נוקה')}>השלם את המחיקה</button></div>}
    <div className="card">{t?.files.map((f) => <div key={f.id} className="row"><span className="grow"><b>{f.title}</b><span className="sub">{f.by}, {fmtTime(f.deleted_at)}{f.size ? `, ${fmtSize(f.size)}` : ''}</span></span><span className="btns"><button className="link" disabled={busy} onClick={() => run(() => call('restore_record', { p_id: f.id }), 'הקובץ שוחזר')}>שחזר</button>{boss && <button className="link" disabled={busy} onClick={() => purge([f])}>מחק סופית</button>}</span></div>)}
      {t && !t.files.length && <p className="empty">סל המחזור ריק.</p>}</div></>
}

const ACTS: Record<string, string> = { download: 'הורדה', zip: 'הורדה ב-ZIP', print: 'הדפסה', mail: 'שליחה במייל', send: 'שליחה מהמכשיר', export: 'ייצוא נתונים', link: 'יצירת קישור', link_open: 'קישור נפתח', link_get: 'הורדה דרך קישור', unlink: 'ביטול קישור' }
interface Row { id: number; at: string; actor_name: string | null; action: string; record_id: string | null; title: string; sensitive?: boolean; detail: Record<string, unknown> | null }
const detail = (d: Row['detail']) => d ? [d.to && `אל ${d.to}`, d.hours && `בתוקף ${HOURS.find(([h]) => h === String(d.hours))?.[1] ?? d.hours + ' שעות'}`, d.password && 'עם סיסמה', d.sent_by && `קישור של ${d.sent_by}`, d.ver && `גרסה ${d.ver}`, Number(d.count) > 1 && `${d.count} קבצים יחד`].filter(Boolean).join(', ') : ''
export function ExportLog() {
  const m = useMeta(), { records } = useStore(), [f, set] = useState({ q: '', actor: '', action: '', from: '', to: '' }), [rows, setRows] = useState<Row[]>([]), [more, setMore] = useState(false), [err, setErr] = useState('')
  const load = (before: number | null) => call<Row[]>('export_log', { p_q: f.q, p_actor: f.actor || null, p_action: f.action || null, p_from: f.from || null, p_to: f.to || null, p_before: before }).then((x) => { setRows((o) => (before ? [...o, ...x] : x)); setMore(x.length === 50); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { const t = setTimeout(() => void load(null), 300); return () => clearTimeout(t) }, [f])
  if (m.me.role !== 'manager') return <Err>יומן הייצוא פתוח למנהל המחלקה בלבד.</Err>
  return <><input type="search" aria-label="חיפוש ביומן" placeholder="שם קובץ או אדם" value={f.q} onChange={(e) => set({ ...f, q: e.target.value })} />
    <div className="filters two-col"><Pick label="פעולה" value={f.action} onChange={(action) => set({ ...f, action })} empty="הכול" options={Object.entries(ACTS)} /><Pick label="מי" value={f.actor} onChange={(actor) => set({ ...f, actor })} empty="כולם" options={m.people.map((p) => [p.id, p.full_name])} />
      <F label="מתאריך"><input type="date" value={f.from} onChange={(e) => set({ ...f, from: e.target.value })} /></F><F label="עד תאריך"><input type="date" value={f.to} onChange={(e) => set({ ...f, to: e.target.value })} /></F></div>
    <Err>{err}</Err><div className="card">{rows.map((x) => { const body = <span className="grow"><b>{ACTS[x.action] ?? x.action}: {x.title}</b><span className="sub">{[x.actor_name ?? 'מי שקיבל את הקישור', fmtTime(x.at), detail(x.detail)].filter(Boolean).join(' · ')}</span></span>; return x.record_id && records.has(x.record_id) ? <button key={x.id} className="row" onClick={() => go('r/' + x.record_id)}>{body}</button> : <div key={x.id} className="row">{body}</div> })}
      {!rows.length && !err && <p className="empty">אין רישומים.</p>}{more && <button className="row link" onClick={() => void load(rows.at(-1)!.id)}>הצג עוד</button>}</div></>
}

// ───────────── הדפסה, ודף למי שקיבל קישור ─────────────

export function FilePrint({ id }: { id: string }) {
  const r = useStore().records.get(id), v = r && cur(r), m = useMeta(), [blob, setBlob] = useState<Blob>(), [ready, setReady] = useState(false), [err, setErr] = useState('')
  const ok = !!r && !!v && fileCan(m, r, 'get')
  useEffect(() => { if (ok) loadFile(r.id, v).then(setBlob, (e) => setErr(message(e))) }, [ok])
  if (!ok) return <div className="print"><p>המסמך לא נמצא, או שאין לך הרשאה להדפיס אותו.</p></div>
  return <div className="print doc-print"><div className="btns noprint"><button className="btn main" disabled={!ready} onClick={async () => { setErr(''); try { await logFiles([r], 'print', { ver: v.n }); print() } catch (e) { setErr(message(e)) } }}>{ready ? 'הדפס' : 'מכין להדפסה…'}</button><button className="btn" onClick={back}>חזרה</button></div>
    <Err>{err}</Err>{blob && <Viewer blob={blob} ext={v.ext} title={r.title} all onReady={() => setReady(true)} />}</div>
}

export function SharePage({ token }: { token: string }) {
  const [s, setS] = useState<Shared>(), [pass, setPass] = useState(''), [blob, setBlob] = useState<Blob>(), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const open = async () => {
    setBusy(true); setErr('')
    try { const x = await shareCall<Shared>({ token, pass }); setS(x); if (x.error) setErr(x.error); if (x.url) setBlob(new Blob([await fetchBlob(x.url)], { type: mime(x.ext) })) } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  useEffect(() => { void open() }, [])
  const get = async () => { setBusy(true); setErr(''); try { const x = await shareCall<Shared>({ token, pass, get: true }); if (!x.url) setErr(x.error ?? 'הקישור לא זמין.'); else saveBlob(blob ?? await fetchBlob(x.url), `${x.title}.${x.ext}`) } catch (e) { setErr(message(e)) } finally { setBusy(false) } }
  return <div className="shell shared"><header className="top"><h1>{s?.title ?? 'מסמך משותף'}</h1></header><main>
    {!s && !err && <p className="empty" role="status">פותח את הקישור…</p>}
    {s?.password && !s.url && <form className="card pad" onSubmit={(e) => { e.preventDefault(); void open() }}><F label="הקישור מוגן. מה הסיסמה?"><input className="ltr" type="password" autoFocus value={pass} onChange={(e) => setPass(e.target.value)} /></F><button className="btn main" disabled={busy || !pass}>פתח</button></form>}
    <Err>{err}</Err>{!s && err && <button className="btn" onClick={open}>נסה שוב</button>}
    {s?.url && <><button className="btn main big" disabled={busy} onClick={get}>הורדה{s.size ? ` (${fmtSize(s.size)})` : ''}</button>{blob && <Viewer blob={blob} ext={s.ext!} title={s.title!} />}<p className="sub">הקישור בתוקף עד {fmtTime(s.expires_at!)}.</p></>}
  </main></div>
}
