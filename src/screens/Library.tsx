import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { call, message } from '../lib/api'
import { EXT, extOf, fmtSize, pack, type Packed } from '../lib/compress'
import { fmtDate, PRESETS, preset, weekStart, type Preset } from '../lib/dates'
import { cur, download, downloadZip, entries, folderPath, inside, LEVELS, pathName, toAcl, TYPES, typeOf, whoName, type Entry, type Level } from '../lib/library'
import { diffPatch } from '../lib/merge'
import { dayOf } from '../lib/metrics.ts'
import { canCreate, fileCan, has, KINDS, matches } from '../lib/model'
import { putPhoto, save, sync, useStore } from '../lib/store'
import type { Acl, Folder, Patch, Rec } from '../lib/types'
import { back, go } from '../nav'
import { Check, Chips, Err, F, Pick, Section, toast, useMeta, useName } from '../ui'

const LETTER: Record<string, string> = { deck: 'מצגת', doc: 'Word', pdf: 'PDF', sheet: 'Excel', image: 'תמונה', video: 'סרטון', text: 'טקסט', link: 'קישור' }
export function FileIcon({ r }: { r: Rec }) { const t = typeOf(r.data.ext); return r.data.thumb ? <img className="thumb" src={r.data.thumb} alt="" /> : <span className={'thumb ficon f-' + t}>{LETTER[t]}</span> }

export function FileRow({ r, pick, on }: { r: Rec; pick?: () => void; on?: boolean }) {
  const m = useMeta(), { pending, uploads } = useStore(), v = cur(r), p = pending.get(r.id), up = uploads[r.id]
  const body = <><FileIcon r={r} /><span className="grow"><b>{r.title}</b><span className="sub">{[r.data.category, v ? fmtSize(v.size) : r.data.url ? 'קישור' : '', pathName(m, r.data.folder), v?.who, fmtDate(dayOf(v?.at ?? r.created_at))].filter(Boolean).join(' · ')}</span>
    {up !== undefined && <span className="bar" role="progressbar" aria-label="העלאה" aria-valuenow={Math.round(up * 100)}><i style={{ width: `${up * 100}%` }} /></span>}</span>
    {r.sensitive && <span className="tag bad">רגיש</span>}{p && <span className={'tag ' + (p.state === 'pending' ? 'wait' : 'bad')}>{up !== undefined ? `${Math.round(up * 100)}%` : p.state === 'pending' ? 'ממתין להעלאה' : 'דורש טיפול'}</span>}</>
  return pick ? <label className="row check"><input type="checkbox" checked={!!on} onChange={pick} />{body}</label> : <button className="row" onClick={() => go('r/' + r.id)}>{body}</button>
}

export function LibraryScreen({ query }: { query: URLSearchParams }) {
  const { records, online } = useStore(), m = useMeta(), name = useName(), folder = query.get('f'), boss = has(m, 'file')
  const [q, setQ] = useState(''), [type, setType] = useState(''), [cat, setCat] = useState(''), [period, setPeriod] = useState(''), [hits, setHits] = useState<string[]>([]), [picked, setPicked] = useState<string[] | null>(null), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [n, setN] = useState(60)
  const [edit, setEdit] = useState<Folder | 'new' | null>(null), [stats, setStats] = useState<{ used: number; trash: number } | null>(null)
  const here = m.folders.find((f) => f.id === folder), filtering = !!(q.trim() || type || cat || period)
  useEffect(() => { if (boss && online) call<typeof stats>('library_stats').then(setStats, () => {}) }, [boss, online])
  // חיפוש בתוך תוכן הקבצים נעשה בשרת. שם, תיאור ותגיות נמצאים גם בלי רשת.
  useEffect(() => { setHits([]); if (q.trim().length < 2) return; let live = true; const t = setTimeout(() => call<string[]>('search_files', { p_q: q }).then((x) => { if (live) setHits(x) }, () => {}), 350); return () => { live = false; clearTimeout(t) } }, [q])
  const range = period ? preset(period as Preset) : null, scope = folder ? inside(m, folder) : null, known = new Set(m.folders.map((f) => f.id))
  const files = [...records.values()].filter((r) => r.kind === 'file')
  // קובץ בתיקייה שלא פתוחה למשתמש מוצג ברמה הראשית
  const at = (r: Rec) => (r.data.folder && known.has(r.data.folder) ? r.data.folder : null)
  const items = files.filter((r) => (filtering ? !scope || scope.includes(at(r) ?? '') : at(r) === folder) && (!type || typeOf(r.data.ext) === type) && (!cat || r.data.category === cat)
    && (!range || (dayOf(cur(r)?.at ?? r.created_at) >= range.from && dayOf(cur(r)?.at ?? r.created_at) <= range.to)) && (hits.includes(r.id) || matches(r, q, name)))
    .sort((a, b) => (cur(b)?.at ?? b.created_at).localeCompare(cur(a)?.at ?? a.created_at))
  const subs = filtering ? [] : m.folders.filter((f) => (f.parent_id && known.has(f.parent_id) ? f.parent_id : null) === folder)
  const chosen = items.filter((r) => picked?.includes(r.id)), can = (r: Rec) => !!cur(r) && r.version > 0 && fileCan(m, r, 'get')
  const zip = async () => { setErr(''); setBusy('מכין…'); try { await (chosen.length === 1 ? download(chosen[0]) : downloadZip(chosen, setBusy)); setPicked(null) } catch (e) { setErr(message(e)) } finally { setBusy('') } }
  return <>
    {folder && <p><button className="link" onClick={() => go('list/file')}>ספרייה</button>{folderPath(m, folder).map((f) => <span key={f.id}> / {f.id === folder ? <b>{f.name}</b> : <button className="link" onClick={() => go('list/file?f=' + f.id)}>{f.name}</button>}</span>)}</p>}
    {canCreate(m, 'file') && (!here || here.edit) && <DropZone onFiles={(fs) => { held = fs; go('new/file' + (folder ? '?f=' + folder : '')) }} />}
    <input type="search" aria-label="חיפוש בספרייה" placeholder="שם, תגית או תוכן המסמך" value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="filters"><Pick label="סוג קובץ" value={type} onChange={setType} empty="הכול" options={TYPES.map(([k, t]) => [k, t])} /><Pick label="קטגוריה" value={cat} onChange={setCat} empty="הכול" options={m.settings.file_categories.value.map((x) => [x, x])} /><Pick label="תקופה" value={period} onChange={setPeriod} empty="כל הזמן" options={PRESETS.map((p) => [p, p])} /></div>
    {subs.length > 0 && <div className="folders">{subs.map((f) => { const k = inside(m, f.id), c = files.filter((r) => k.includes(at(r) ?? '')).length; return <button key={f.id} className="folder" onClick={() => go('list/file?f=' + f.id)}><b>{f.name}</b><small>{c === 1 ? 'קובץ אחד' : `${c} קבצים`}{f.team_id && `, ${m.teams.find((t) => t.id === f.team_id)?.name ?? ''}`}</small></button> })}</div>}
    <Err>{err}</Err>
    <Section title={filtering ? `נמצאו ${items.length}` : here ? here.name : 'מסמכים'} action={items.some(can) ? <button className="link" onClick={() => setPicked(picked ? null : [])}>{picked ? 'בטל בחירה' : 'בחר כמה'}</button> : undefined}>
      <div className="card">{(picked ? items.filter(can) : items).slice(0, n).map((r) => <FileRow key={r.id} r={r} {...(picked && { on: picked.includes(r.id), pick: () => setPicked(picked.includes(r.id) ? picked.filter((x) => x !== r.id) : [...picked, r.id]) })} />)}
        {!items.length && <p className="empty">{filtering ? 'לא נמצא מסמך. נסה מילה אחרת או הסר סינון.' : 'אין כאן מסמכים עדיין.'}</p>}{items.length > n && <button className="row link" onClick={() => setN(n + 60)}>הצג עוד</button>}</div></Section>
    {picked && <button className="btn main big" disabled={!chosen.length || !!busy} onClick={zip}>{busy || (chosen.length > 1 ? `הורד ${chosen.length} קבצים כ-ZIP` : chosen.length ? 'הורד קובץ אחד' : 'סמן קבצים להורדה')}</button>}
    {boss && !edit && <div className="btns"><button className="btn" onClick={() => setEdit('new')}>תיקייה חדשה</button>{here && <button className="btn" onClick={() => setEdit(here)}>עריכת התיקייה</button>}</div>}
    {edit && <FolderForm key={edit === 'new' ? 'new' : edit.id} f={edit === 'new' ? null : edit} parent={folder} done={(gone) => { setEdit(null); if (gone) go('list/file' + (here?.parent_id ? '?f=' + here.parent_id : ''), true) }} />}
    {!folder && <div className="btns"><button className="btn" onClick={() => go('library/links')}>קישורים פעילים</button>{boss && <button className="btn" onClick={() => go('library/trash')}>סל מחזור{stats?.trash ? ` (${stats.trash})` : ''}</button>}{m.me.role === 'manager' && <button className="btn" onClick={() => go('library/log')}>יומן ייצוא</button>}</div>}
    {stats && !folder && <p className="sub">בשימוש {fmtSize(stats.used)} מתוך 1GB שכלול בתוכנית החינמית{stats.used > 800 * 1048576 && '. המקום עומד להיגמר, כדאי לרוקן את סל המחזור'}.</p>}
  </>
}

// קבצים שנבחרו במסך הספרייה עוברים לטופס ההעלאה
let held: File[] = []
export function DropZone({ onFiles, one }: { onFiles: (f: File[]) => void; one?: boolean }) {
  const [over, setOver] = useState(false)
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); const f = [...e.dataTransfer.files]; if (f.length) onFiles(one ? f.slice(0, 1) : f) }
  return <label className={'drop' + (over ? ' over' : '')} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop}>
    <b>{one ? 'בחר קובץ' : 'העלאת קבצים'}</b><span>מצגת, Word, PDF, Excel, תמונה או סרטון. אפשר גם לגרור לכאן.</span>
    <input type="file" multiple={!one} accept={[...EXT.map((e) => '.' + e), 'image/*', 'video/*'].join(',')} onChange={(e) => { const f = [...e.target.files ?? []]; e.target.value = ''; if (f.length) onFiles(f) }} /></label>
}

export interface Ready { id: string; file: File; out?: Packed; say: string; err?: string }
/** מקטין ומכין כל קובץ, ובודק שהוא לא חורג מהמגבלה */
export function usePack(small: boolean) {
  const m = useMeta(), max = m.settings.library.value.max_mb, [list, setList] = useState<Ready[]>([]), live = useRef(true), chain = useRef(Promise.resolve())
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const upd = (id: string, p: Partial<Ready>) => { if (live.current) setList((l) => l.map((x) => (x.id === id ? { ...x, ...p } : x))) }
  const run = (x: Ready, s: boolean) => { chain.current = chain.current.then(async () => {
    const ext = extOf(x.file.name)
    if (!EXT.includes(ext)) return upd(x.id, { say: '', err: 'סוג הקובץ לא נתמך. אפשר להעלות מצגות, Word, PDF, Excel, תמונות וסרטונים.' })
    if (!x.file.size) return upd(x.id, { say: '', err: 'הקובץ ריק.' })
    if (x.file.size > 400 * 1048576) return upd(x.id, { say: '', err: `הקובץ שוקל ${fmtSize(x.file.size)}, גדול מדי גם להקטנה. פצל אותו לכמה קבצים.` })
    upd(x.id, { say: 'בודק את הקובץ', err: undefined, out: undefined })
    const out = await pack(x.file, s, (say) => upd(x.id, { say })), over = out.blob.size > max * 1048576
    upd(x.id, { say: '', out, err: over ? `הקובץ שוקל ${fmtSize(out.blob.size)}${out.blob.size < x.file.size ? ' גם אחרי הקטנה' : ''}, והמגבלה היא ${max}MB. הקטן אותו או פצל אותו לכמה קבצים.` : undefined })
  }).catch((e) => { console.error(e); upd(x.id, { say: '', err: 'לא הצלחנו לקרוא את הקובץ. בחר אותו שוב.' }) }) }
  const add = (files: File[]) => { const xs = files.map((file): Ready => ({ id: crypto.randomUUID(), file, say: 'ממתין' })); setList((l) => [...l, ...xs]); xs.forEach((x) => run(x, small)); return xs }
  return { list, add, remove: (id: string) => setList((l) => l.filter((x) => x.id !== id)), redo: (s: boolean) => list.forEach((x) => run(x, s)), clear: () => setList([]), busy: list.some((x) => x.say) }
}
export const SizeNote = ({ x }: { x: Ready }) => <span className="sub" aria-live="polite">{x.say ? x.say + '…' : x.out && (x.out.blob.size < x.file.size ? <>הוקטן מ-{fmtSize(x.file.size)} ל-<b style={{ display: 'inline' }}>{fmtSize(x.out.blob.size)}</b></> : `${fmtSize(x.file.size)}, לא היה צריך להקטין`)}</span>
/** הקובץ נשמר במכשיר לפני השליחה, כך שהעלאה שנקטעה ממשיכה לבד */
export async function keep(x: Ready, note = ''): Promise<Patch['data']> {
  const id = crypto.randomUUID(), o = x.out!
  await putPhoto({ id, blob: new Blob([await o.blob.arrayBuffer()], { type: 'application/octet-stream' }), sent: false })
  return { upload: { id, name: o.name, ext: o.ext, size: o.blob.size, orig: x.file.size, note, text: o.text }, thumb: o.thumb ?? '' }
}
const bare = (n: string) => n.replace(/\.[^.]+$/, '')

export function LinkPicker({ links, onChange }: { links: string[]; onChange: (l: string[]) => void }) {
  const { records } = useStore(), name = useName(), [q, setQ] = useState('')
  const found = q.trim().length > 1 ? [...records.values()].filter((r) => ['task', 'report', 'meeting', 'textile', 'routine'].includes(r.kind) && !r.data.routine && !links.includes(r.id) && matches(r, q, name)).slice(0, 6) : []
  return <fieldset className="f"><legend>קישור למשימה או לדוח</legend>{links.map((id) => <div key={id} className="line"><span className="grow">{records.get(id)?.title ?? 'פריט שלא פתוח לך'}</span><button type="button" className="link" onClick={() => onChange(links.filter((x) => x !== id))}>הסר</button></div>)}
    <input type="search" aria-label="חיפוש משימה או דוח" placeholder="חפש לפי שם" value={q} onChange={(e) => setQ(e.target.value)} />
    {found.map((r) => <button type="button" key={r.id} className="chip" style={{ textAlign: 'start' }} onClick={() => { onChange([...links, r.id]); setQ('') }}>{KINDS[r.kind].one}: {r.title}</button>)}</fieldset>
}

export function AclEditor({ value, onChange, base }: { value: Acl | null; onChange: (a: Acl | null) => void; base: string }) {
  const m = useMeta(), list = entries(value), set = (l: Entry[]) => onChange(toAcl(l)), manager = m.me.role === 'manager'
  const free = [['all', whoName(m, 'all')], ...m.teams.filter((t) => t.active).map((t) => ['t:' + t.id, t.name]), ...m.people.filter((p) => p.active && p.role !== 'manager' && (manager || p.role !== 'reservist')).map((p) => ['p:' + p.id, p.full_name + (p.role === 'reservist' ? ' (מילואים)' : '')])].filter(([k]) => !list.some((e) => e.who === k)) as [string, string][]
  return <fieldset className="f"><legend>מי רואה, מוריד ועורך</legend>
    <Chips label="" options={[['', base], ['own', 'רק מי שאבחר']]} value={value ? 'own' : ''} onChange={(x) => onChange(x ? value ?? toAcl([]) : null)} />
    {value && <>{list.map((e) => <div key={e.who} className="line"><span className="grow">{whoName(m, e.who)}</span><select aria-label={'הרשאה של ' + whoName(m, e.who)} value={e.level} onChange={(x) => set(list.map((y) => (y.who === e.who ? { ...y, level: x.target.value as Level } : y)))}>{LEVELS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select><button type="button" className="link" onClick={() => set(list.filter((y) => y.who !== e.who))}>הסר</button></div>)}
      <select aria-label="הוסף אדם או צוות" value="" onChange={(e) => e.target.value && set([...list, { who: e.target.value, level: 'get' }])}><option value="">הוסף אדם או צוות…</option>{free.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      <small>מנהל המחלקה ומי שהעלה תמיד רואים. {manager ? 'מילואימניק רואה רק אם בחרת אותו בשמו.' : 'רק מנהל המחלקה יכול לפתוח למילואימניקים.'}</small></>}</fieldset>
}
const folderOptions = (m: ReturnType<typeof useMeta>, skip: string[] = []) => m.folders.filter((f) => f.edit && !skip.includes(f.id)).map((f): [string, string] => [f.id, pathName(m, f.id)]).sort((a, b) => a[1].localeCompare(b[1], 'he'))

function FolderForm({ f, parent, done }: { f: Folder | null; parent: string | null; done: (gone?: boolean) => void }) {
  const m = useMeta(), [v, set] = useState({ name: f?.name ?? '', parent: f ? f.parent_id ?? '' : parent ?? '', team: f?.team_id ?? '', acl: f?.acl ?? null as Acl | null }), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [id] = useState(f?.id ?? crypto.randomUUID())
  const run = async (p: Promise<unknown>, msg: string, gone?: boolean) => { setBusy(true); setErr(''); try { await p; await sync(); toast(msg); done(gone) } catch (e) { setErr(message(e)); setBusy(false) } }
  return <form className="card pad" onSubmit={(e) => { e.preventDefault(); void run(call('save_folder', { p_id: id, p_base: f?.version ?? 0, p_name: v.name, p_parent: v.parent || null, p_team: v.team || null, p_acl: v.acl }), 'התיקייה נשמרה') }}><h2>{f ? 'עריכת תיקייה' : 'תיקייה חדשה'}</h2>
    <F label="שם התיקייה"><input value={v.name} maxLength={80} autoFocus onChange={(e) => set({ ...v, name: e.target.value })} /></F>
    <div className="two"><Pick label="בתוך" value={v.parent} onChange={(parent) => set({ ...v, parent })} empty="הספרייה הראשית" options={folderOptions(m, f ? inside(m, f.id) : [])} /><Pick label="צוות" value={v.team} onChange={(team) => set({ ...v, team })} empty="לכל המחלקה" options={m.teams.filter((t) => t.active || t.id === v.team).map((t) => [t.id, t.name])} /></div>
    <AclEditor value={v.acl} onChange={(acl) => set({ ...v, acl })} base={v.parent ? 'כמו בתיקייה שמעליה' : v.team ? 'הצוות רואה ומוריד' : 'כולם רואים ומורידים'} />
    <Err>{err}</Err><div className="btns"><button className="btn main" disabled={busy || !v.name.trim()}>שמור תיקייה</button><button type="button" className="btn" onClick={() => done()}>ביטול</button>{f && <button type="button" className="btn danger" disabled={busy} onClick={() => { if (confirm(`למחוק את התיקייה "${f.name}"?`)) void run(call('delete_folder', { p_id: f.id }), 'התיקייה נמחקה', true) }}>מחק תיקייה</button>}</div></form>
}

export function FileForm({ rec, folder }: { rec?: Rec; folder?: string | null }) {
  const m = useMeta(), boss = has(m, 'file'), d = rec?.data, [small, setSmall] = useState(true), p = usePack(small)
  const [names, setNames] = useState<Record<string, string>>({}), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [seen] = useState(rec)
  const [v, set] = useState({ title: rec?.title ?? '', body: rec?.body ?? '', category: d?.category ?? '', tags: d?.tags?.join(', ') ?? '', folder: d ? d.folder ?? '' : folder ?? '', url: d?.url ?? '', links: d?.links ?? [], week: d?.week ?? '', sensitive: !!rec?.sensitive, acl: d?.acl ?? null as Acl | null })
  const upd = (x: Partial<typeof v>) => set({ ...v, ...x }), guess = (x: Ready) => ({ deck: 'מצגות', image: 'תמונות', sheet: 'דוחות' } as Record<string, string>)[typeOf(extOf(x.file.name))]
  const add = (fs: File[]) => { const xs = p.add(fs), g = guess(xs[0]); if (!v.category && g && m.settings.file_categories.value.includes(g)) set((o) => ({ ...o, category: g })); setNames((o) => ({ ...o, ...Object.fromEntries(xs.map((x) => [x.id, bare(x.file.name)])) })) }
  useEffect(() => { if (held.length && !rec) { const f = held; held = []; add(f) } }, [])
  if (rec && !fileCan(m, rec, 'edit')) return <Err>המסמך פתוח לך לצפייה בלבד.</Err>
  const linkOnly = !rec && !p.list.length, needFolder = m.me.role === 'reservist' && !v.folder
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('')
    if (needFolder) return setErr('בחר תיקייה שהמנהל פתח לך להעלאה.')
    if (v.url && !/^https?:\/\//i.test(v.url)) return setErr('הקישור צריך להתחיל ב-https://')
    if (linkOnly && !v.url) return setErr('בחר קובץ להעלאה, או הדבק קישור.')
    if ((rec || linkOnly) && !v.title.trim()) return setErr('חסר שם למסמך.')
    if (p.list.some((x) => x.err)) return setErr('יש קובץ שאי אפשר להעלות. הסר אותו מהרשימה.')
    if (p.list.some((x) => !names[x.id]?.trim())) return setErr('חסר שם לאחד הקבצים.')
    const data = { category: v.category, tags: [...new Set(v.tags.split(/[,\n]/).map((t) => t.trim()).filter(Boolean))], folder: v.folder || null, url: v.url, links: v.links, week: v.week || null, ...(boss && { acl: v.acl }) }
    const common: Patch = { body: v.body, data, ...(has(m, 'sensitive') && { sensitive: v.sensitive }) }
    setBusy(true)
    try {
      if (seen) { const patch = diffPatch(seen, { ...common, title: v.title.trim() }); if (Object.keys(patch).length) await save(seen.id, patch, seen); toast('נשמר'); return back() }
      if (linkOnly) { const id = crypto.randomUUID(); await save(id, { ...common, kind: 'file', title: v.title.trim() }, null); toast('נשמר'); return go('r/' + id, true) }
      const ids: string[] = []
      for (const x of p.list) { const id = crypto.randomUUID(); await save(id, { ...common, kind: 'file', title: names[x.id].trim(), data: { ...data, ...await keep(x) } }, null); ids.push(id) }
      toast(!navigator.onLine ? 'נשמר במכשיר. יעלה כשיחזור החיבור.' : ids.length > 1 ? 'הקבצים עולים' : 'הקובץ עולה')
      go(ids.length > 1 ? 'list/file' + (v.folder ? '?f=' + v.folder : '') : 'r/' + ids[0], true)
    } catch (x) { console.error(x); setErr('לא הצלחנו לשמור במכשיר. בדוק שיש מקום פנוי ונסה שוב.'); setBusy(false) }
  }
  return <form onSubmit={submit} className="sec" style={{ gap: 16 }}>
    {!rec && <>{!p.list.length && <DropZone onFiles={add} />}
      {p.list.length > 0 && <div className="card">{p.list.map((x) => <div key={x.id} className="row"><span className="grow"><input aria-label="שם הקובץ" value={names[x.id] ?? ''} maxLength={200} onChange={(e) => setNames({ ...names, [x.id]: e.target.value })} /><SizeNote x={x} />{x.err && <span className="late" role="alert" style={{ display: 'block' }}>{x.err}</span>}</span><button type="button" className="link" onClick={() => p.remove(x.id)}>הסר</button></div>)}
        <label className="row link file-more">הוסף עוד קבצים<input type="file" multiple aria-label="הוסף עוד קבצים" onChange={(e) => { const f = [...e.target.files ?? []]; e.target.value = ''; if (f.length) add(f) }} /></label></div>}
      {p.list.length > 0 && <Check label="להקטין קבצים גדולים, הטקסט נשאר קריא" checked={small} onChange={(s) => { setSmall(s); p.redo(s) }} />}</>}
    <div className="card pad">
      {(rec || linkOnly) && <F label="שם המסמך"><input value={v.title} maxLength={200} onChange={(e) => upd({ title: e.target.value })} /></F>}
      <Chips label="קטגוריה" options={[...new Set([...m.settings.file_categories.value, ...(v.category ? [v.category] : [])])].map((x) => [x, x])} value={v.category} onChange={(x) => upd({ category: x === v.category ? '' : x })} />
      <Pick label="תיקייה" value={v.folder} onChange={(x) => upd({ folder: x })} empty={boss ? 'הספרייה הראשית' : 'בלי תיקייה, רק לי ולמנהל'} options={folderOptions(m)} />
      <F label="תיאור"><textarea value={v.body} onChange={(e) => upd({ body: e.target.value })} /></F>
      <F label="תגיות" hint="מופרדות בפסיק"><input value={v.tags} onChange={(e) => upd({ tags: e.target.value })} placeholder="בטיחות, רענון" /></F>
    </div>
    <details className="card pad" open={!!rec && (v.links.length > 0 || !!v.week || !!v.acl || v.sensitive)}><summary>קישורים והרשאות</summary><div className="sec" style={{ gap: 18 }}>
      <LinkPicker links={v.links} onChange={(links) => upd({ links })} />
      <F label="שבוע רלוונטי" hint={v.week ? `שבוע שמתחיל ב-${fmtDate(v.week)}` : 'בחר יום כלשהו בשבוע'}><input type="date" value={v.week} onChange={(e) => upd({ week: e.target.value ? weekStart(e.target.value) : '' })} /></F>
      {(linkOnly || v.url) && <F label="קישור לאינטרנט"><input className="ltr" type="url" value={v.url} placeholder="https://" onChange={(e) => upd({ url: e.target.value })} /></F>}
      {boss && <AclEditor value={v.acl} onChange={(acl) => upd({ acl })} base="לפי התיקייה" />}
      {has(m, 'sensitive') && <><Check label="מידע רגיש" checked={v.sensitive} onChange={(sensitive) => upd({ sensitive })} />{v.sensitive && <p className="sub">קובץ רגיש נפתח רק למי שנבחר בשמו ברשימה למעלה, ולא דרך תיקייה או צוות. כששולחים אותו החוצה המנהל מקבל התראה.</p>}</>}
    </div></details>
    <Err>{err}</Err>
    <button className="btn main big" disabled={busy || p.busy}>{p.busy ? 'מכין את הקבצים…' : rec ? 'שמור' : p.list.length > 1 ? `העלה ${p.list.length} קבצים` : linkOnly ? 'שמור קישור' : 'העלה'}</button>
  </form>
}

/** מסמכים מהספרייה שמקושרים לפריט או לשבוע */
export function LinkedFiles({ id, week }: { id?: string; week?: string }) {
  const { records } = useStore(), list = [...records.values()].filter((r) => r.kind === 'file' && ((id && r.data.links?.includes(id)) || (week && r.data.week === week)))
  return list.length ? <Section title={`מסמכים קשורים (${list.length})`}><div className="card">{list.map((r) => <FileRow key={r.id} r={r} />)}</div></Section> : null
}
