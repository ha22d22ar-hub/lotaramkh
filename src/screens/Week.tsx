import { useEffect, useMemo, useState } from 'react'
import { ApiError, call, message, sendWeek } from '../lib/api'
import { addDays, fmtTime, today, weekStart } from '../lib/dates'
import { has } from '../lib/model'
import { loadPhoto, usePhoto } from '../lib/photos'
import { noteExport, save, sync, useStore } from '../lib/store'
import { exportWeek } from '../lib/exportAll'
import { LinkedFiles } from './Library'
import { DAY, pct, STATE, type RoutineWeek } from '../lib/routines.ts'
import { trend } from '../lib/metrics.ts'
import { buildWeek, MAX_PHOTOS, range, slides, weekPhotos, type Line, type PhotoRef, type Slide, type SlideKey, type Snapshot } from '../lib/week.ts'
import type { Rec } from '../lib/types'
import { go } from '../nav'
import { DraftNote, Err, F, Section, toast, toggle, useDraft, useMeta, useName } from '../ui'

/** פותח את הסיכום של השבוע, או יוצר אותו אם עוד לא קיים */
export async function openWeek(day = today()) {
  try { const id = await call<string>('open_week', { p_day: day }); await sync(); go('r/' + id) } catch (e) { toast(e instanceof ApiError && e.code === 'NETWORK' ? 'צריך חיבור לאינטרנט כדי לפתוח סיכום חדש.' : message(e)) }
}
export const canWeek = (m: Parameters<typeof has>[0]) => has(m, 'report') && has(m, 'sensitive')

/** סיכום שנשלח מוצג כפי שנשלח. לפני השליחה הוא מתעדכן לפי המידע באפליקציה. */
function useWeek(r: Rec): Snapshot {
  const { records } = useStore(), m = useMeta(), name = useName(), t = m.settings.presentation_template.value
  return useMemo(() => (r.data.snapshot as Snapshot | undefined) ?? buildWeek(r, [...records.values()], name, t, today()), [r, records, m])
}
const tidy = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).filter(([, t]) => t.trim()))

export function WeekView({ r }: { r: Rec }) {
  const m = useMeta(), { records, online, pending } = useStore(), s = useWeek(r), [busy, setBusy] = useState(''), [err, setErr] = useState(''), can = canWeek(m) && r.version > 0
  const photos = weekPhotos([...records.values()], s.from, s.to), chosen = r.data.deck_photos ?? photos.slice(0, MAX_PHOTOS).map((p) => p.id), base = m.settings.presentation_template.value
  const d = useDraft('week-' + r.id, () => ({ greeting: r.data.greeting ?? '', sections: { ...r.data.sections } as Record<string, string>, titles: { ...base, ...r.data.titles }, photos: chosen })), v = d.value
  const store = async () => {
    const patch = { data: { greeting: v.greeting.trim(), sections: tidy(v.sections), titles: tidy(v.titles), deck_photos: v.photos } }
    await save(r.id, patch, r); d.done()
  }
  const run = async (what: string, f: () => Promise<void>) => { setBusy(what); setErr(''); try { await f() } catch (e) { console.error(e); setErr(message(e)) } finally { setBusy('') } }
  const send = () => run('שולח…', async () => { if (editing) await store(); await sync(); await sendWeek(r.id); await sync(); setEditing(false); toast('הסיכום נשלח במייל') })
  const [editing, setEditing] = useState(d.restored), sent = r.data.sent_at
  const pptx = () => run('מכין מצגת…', async () => {
    const [{ buildDeck }, { default: Pptx }] = await Promise.all([import('../lib/deck.ts'), import('pptxgenjs')])
    const blob = await buildDeck(Pptx, slides(s), async (p) => new Uint8Array(await (await loadPhoto(p.rec, p.id)).arrayBuffer()), 'blob')
    await noteExport('export', `סיכום שבוע ${s.from}.pptx`)
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `סיכום שבוע ${s.from}.pptx`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
  })
  return <>
    <div className="hero"><h2>{range(s)}</h2><p>{sent ? `נשלח ${fmtTime(sent)}${r.data.sent_to?.length ? `, אל ${r.data.sent_to.join(', ')}` : ''}` : 'עוד לא נשלח. המספרים מתעדכנים לפי מה שהוזן באפליקציה.'}</p></div>
    {pending.get(r.id)?.state === 'conflict' && <div className="note bad"><span>מישהו אחר שינה את הסיכום במקביל.</span><button className="btn" onClick={() => go('sync')}>טפל עכשיו</button></div>}
    <Err>{err}</Err>
    {can && <button className="btn main big" disabled={!!busy || !online} onClick={send}>{busy || (sent ? 'שלח שוב במייל' : 'שלח עכשיו במייל')}</button>}
    <div className="btns"><button className="btn" disabled={!!busy} onClick={pptx}>הורד מצגת</button><button className="btn" onClick={() => go('print/deck?id=' + r.id)}>מצגת כ-PDF</button><button className="btn" disabled={!!busy} onClick={() => run('מכין קובץ…', () => exportWeek(s))}>Excel</button>{can && !editing && !sent && <button className="btn" onClick={() => setEditing(true)}>ערוך</button>}</div>
    {editing && !sent && <form className="card pad" onSubmit={(e) => { e.preventDefault(); void run('שומר…', async () => { await store(); setEditing(false); toast('נשמר') }) }}><h2>עריכה לפני שליחה</h2><DraftNote d={d} />
      <F label="ברכה אישית"><textarea value={v.greeting} onChange={(e) => d.set({ greeting: e.target.value })} /></F>
      {m.settings.weekly_template.value.map((k) => <F key={k} label={k}><textarea value={v.sections[k] ?? ''} onChange={(e) => d.set({ sections: { ...v.sections, [k]: e.target.value } })} /></F>)}
      <fieldset className="f"><legend>תמונות במצגת ({v.photos.length} מתוך {MAX_PHOTOS})</legend>{photos.length ? <div className="photos">{photos.map((p) => <PickPhoto key={p.id} p={p} on={v.photos.includes(p.id)} full={v.photos.length >= MAX_PHOTOS} onClick={() => d.set({ photos: toggle(v.photos, p.id) })} />)}</div> : <p className="sub">לא צורפו תמונות לתיעודים ולדוחות השבוע.</p>}</fieldset>
      <details><summary>כותרות השקפים</summary><div className="sec" style={{ gap: 12 }}>{(Object.keys(base) as SlideKey[]).map((k) => <F key={k} label={base[k]}><input value={v.titles[k] ?? ''} maxLength={60} onChange={(e) => d.set({ titles: { ...v.titles, [k]: e.target.value } })} /></F>)}</div></details>
      <div className="btns"><button className="btn main" disabled={!!busy}>שמור</button><button type="button" className="btn" onClick={() => { d.reset(); setEditing(false) }}>בטל</button></div></form>}
    {!editing && s.greeting && <p className="card pad pre">{s.greeting}</p>}
    <Section title="מדדי השבוע"><div className="card pad"><table className="sum"><tbody>{s.metrics.map((x) => { const t = trend(x); return <tr key={x.key}><td>{x.label}{x.note && <small className="sub">{x.note}</small>}</td><td><b>{x.value === null ? 'אין נתון' : x.value + (x.unit ?? '')}</b></td><td className={'trend ' + t.tone}>{t.arrow} {t.text}</td></tr> })}</tbody></table></div></Section>
    {!editing && s.sections.map(([k, t]) => <Section key={k} title={k}><p className="card pad pre">{t}</p></Section>)}
    {!!s.routines?.rows.length && <Section title={`פעולות יומיות${s.routines.total.pct !== null ? `: ${pct(s.routines.total)} בוצעו` : ''}`} action={<button className="link" onClick={() => go('routines?v=week&d=' + s.from)}>לדוח המלא</button>}><div className="card pad"><RoutineTable rows={s.routines.rows} from={s.from} people={s.routines.people} /></div></Section>}
    <LinkedFiles id={r.id} week={s.from} />
    <Lines title="דוחות השבוע" lines={s.reports} none="לא הוגשו דוחות השבוע." /><Lines title="הושלמו השבוע" lines={s.done} none="לא נסגרו משימות השבוע." /><Lines title="עוברות לשבוע הבא" lines={s.open} none="אין משימות פתוחות." />
    <Lines title="חוסרים" lines={s.shortages} none="אין חוסרים פתוחים." /><Lines title="תנועות מלאי" lines={s.moves} none="לא היו תנועות מלאי השבוע." />
    <button className="btn" onClick={() => openWeek(addDays(weekStart(r.on_date!), -7))}>הסיכום של השבוע הקודם</button>
  </>
}
const Lines = ({ title, lines, none }: { title: string; lines: Line[]; none: string }) => <Section title={`${title} (${lines.length})`}><div className="card">{lines.map((l, i) => <button key={i} className="row" disabled={!l.id} onClick={() => go('r/' + l.id)}><span className="grow"><b>{l.title}</b><span className="sub">{l.note}</span></span></button>)}{!lines.length && <p className="empty">{none}</p>}</div></Section>
function PickPhoto({ p, on, full, onClick }: { p: PhotoRef; on: boolean; full: boolean; onClick: () => void }) {
  const { url } = usePhoto(p.rec, p.id)
  return <button type="button" className="pick" aria-pressed={on} disabled={!on && full} onClick={onClick}>{url ? <img src={url} alt={p.title} /> : <div className="ph">טוען…</div>}<small>{on ? 'נבחרה: ' : ''}{p.title}</small></button>
}

/** המצגת כדפים לרוחב, לשמירה כ-PDF */
export function DeckPrint({ id }: { id: string }) {
  const r = useStore().records.get(id)
  useEffect(() => { document.body.classList.add('wide-print'); const s = document.createElement('style'); s.textContent = '@page { size: 338mm 190mm; margin: 0 }'; document.head.append(s); return () => { s.remove(); document.body.classList.remove('wide-print') } }, [])
  return r ? <Deck r={r} /> : <p className="empty">הסיכום לא נמצא.</p>
}
function Deck({ r }: { r: Rec }) {
  const s = useWeek(r)
  return <div className="deck"><div className="btns noprint"><button className="btn" onClick={() => history.back()}>חזרה</button><button className="btn main" onClick={() => { void noteExport('print', `מצגת סיכום שבוע ${s.from}`); print() }}>שמור כ-PDF או הדפס</button></div>{slides(s).map((x, i) => <SlideView key={i} s={x} />)}</div>
}
function RoutineTable({ rows, from, people }: { rows: RoutineWeek['rows']; from: string; people: RoutineWeek['people'] }) {
  const who = people.filter((p) => p.total)
  return <><div className="rt-wrap"><table className="rt"><thead><tr><th>פעולה</th>{DAY.map((d, i) => <th key={d}>{d} {short(addDays(from, i))}</th>)}<th>ביצוע</th></tr></thead><tbody>{rows.map((r, i) => <tr key={i}><td>{r.name}</td>{r.cells.map((c, j) => <td key={j} className={c ? 'run-' + c.state : ''}>{c && <>{STATE[c.state]}{c.time && <><br />{c.time}</>}<br />{c.who}{!!c.faults && <><br />תקלות: {c.faults}</>}</>}</td>)}<td>{pct(r)}</td></tr>)}</tbody></table></div>
    {who.length > 0 && <p><small>לפי אחראי: {who.map((p) => `${p.name} ${pct(p)}`).join(', ')}</small></p>}</>
}
const short = (d: string) => { const [, m, x] = d.split('-'); return `${+x}.${+m}` }
function SlideView({ s }: { s: Slide }) {
  if (s.type === 'cover') return <section className="slide cover"><h1>{s.title}</h1><p>{s.sub}</p></section>
  return <section className="slide"><h1>{s.title}</h1>
    {s.type === 'metrics' && <div className="g">{s.metrics.map((x) => { const t = trend(x); return <div key={x.key}><b>{x.value === null ? 'אין נתון' : x.value.toLocaleString('he-IL') + (x.unit ?? '')}</b><span>{x.label}</span><small>{t.arrow} {t.text}</small></div> })}</div>}
    {s.type === 'routines' && <RoutineTable rows={s.rows} from={s.from} people={s.people} />}
    {s.type === 'photos' && <div className={'ph-grid n' + Math.min(s.photos.length, 5)}>{s.photos.map((p) => <SlidePhoto key={p.id} p={p} />)}</div>}
    {s.type === 'list' && <><ul>{s.lines.map((l, i) => <li key={i}><b>{l.title}</b> <span>{l.note}</span></li>)}</ul>{s.more > 0 && <small>ועוד {s.more} באפליקציה</small>}</>}</section>
}
const SlidePhoto = ({ p }: { p: PhotoRef }) => { const { url } = usePhoto(p.rec, p.id); return <figure>{url && <img src={url} alt="" />}<figcaption>{p.title}</figcaption></figure> }
