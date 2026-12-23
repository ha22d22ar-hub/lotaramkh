import { useState } from 'react'
import { fmtDate } from '../lib/dates'
import { exportEverything, exportModule, MODULES, armsSheet, countSheet, reportSheet } from '../lib/exportAll'
import { exportSheets } from '../lib/inventory'
import { KINDS, REPORT_TYPES, reportList, reportParts } from '../lib/model'
import { loadPhoto } from '../lib/photos'
import { noteExport, useStore } from '../lib/store'
import { saveBlob } from '../lib/library'
import type { Slide } from '../lib/week.ts'
import type { Rec } from '../lib/types'
import { go } from '../nav'
import { Err, toast, useMeta, useName } from '../ui'
import { PrintPage } from './Inventory'
import { PhotoView } from './Textile'
import { CountTable } from './Counts'

export function ExportScreen() {
  const { records } = useStore(), m = useMeta(), name = useName(), all = [...records.values()], [busy, setBusy] = useState('')
  const run = async (k: string, f: () => Promise<unknown>) => { setBusy(k); try { await f(); toast('הקובץ ירד למכשיר') } catch (e) { console.error(e); toast('הייצוא נכשל. נסה שוב.') } finally { setBusy('') } }
  return <><p className="sub">קובץ Excel עם כל מה שפתוח לך לצפייה. כל ייצוא נרשם ביומן הייצוא. סיסמאות מהכספת לא מיוצאות.</p>
    <div className="card">{MODULES.map(([k, t]) => <button key={k} className="row" disabled={!!busy} onClick={() => run(k, () => exportModule(k, all, m, name))}><span className="grow"><b>{t}</b></span><span className="tag">{busy === k ? 'מכין…' : 'Excel'}</span></button>)}</div>
    <button className="btn main big" disabled={!!busy} onClick={() => run('all', () => exportEverything(all, m, name))}>{busy === 'all' ? 'מכין…' : 'כל הנתונים בקובץ אחד'}</button></>
}

const lines = (t: string) => t.split('\n').map((x) => x.trim()).filter(Boolean)
/** דוח כמצגת: שער, שקף לכל סעיף ותמונות */
async function reportDeck(r: Rec, name: string) {
  const [{ buildDeck }, { default: Pptx }] = await Promise.all([import('../lib/deck.ts'), import('pptxgenjs')]), PER = 8
  const list = [...(r.data.counts?.length ? [['ספירה', reportParts({ ...r, body: '', data: { counts: r.data.counts } }).map(([k, t]) => `${k}: ${t}`).join('\n')]] : []), ...reportParts({ ...r, data: { ...r.data, counts: [] } })].flatMap(([title, t]) => { const l = lines(t); return Array.from({ length: Math.ceil(l.length / PER) }, (_, i): Slide => ({ key: 'plan', title, type: 'list', lines: l.slice(i * PER, (i + 1) * PER).map((x) => ({ title: x })), more: 0 })) })
  const photos = (r.data.photos ?? []).filter((p) => p.type !== 'doc').slice(0, 6).map((p) => ({ rec: r.id, id: p.id, title: '' }))
  const blob = await buildDeck(Pptx, [{ key: 'open', title: r.title, type: 'cover', sub: `${name}, ${fmtDate(r.on_date)}` }, ...list, ...(photos.length ? [{ key: 'photos' as const, title: 'תמונות', type: 'photos' as const, photos }] : [])], async (p) => new Uint8Array(await (await loadPhoto(p.rec, p.id)).arrayBuffer()), 'blob')
  await noteExport('export', r.title + '.pptx'); saveBlob(blob, `${r.title}.pptx`)
}
export function ReportExport({ r }: { r: Rec }) {
  const name = useName(), [err, setErr] = useState(''), run = (f: () => Promise<unknown>) => { setErr(''); f().catch((e) => { console.error(e); setErr('הייצוא נכשל. אם יש בדוח תמונות, בדוק שיש חיבור ונסה שוב.') }) }
  return <><div className="btns"><button className="btn" onClick={() => go('print/rec?id=' + r.id)}>PDF או הדפסה</button>{r.kind === 'report' && <><button className="btn" onClick={() => run(() => exportSheets(`${r.title}.xlsx`, [r.data.report_type === 'tzelem' && r.data.counts?.length ? armsSheet(r, name) : r.data.counts?.length ? countSheet(r, name) : reportSheet([r], name)]))}>Excel</button><button className="btn" onClick={() => run(() => reportDeck(r, name(r.created_by)))}>מצגת</button></>}</div><Err>{err}</Err></>
}
export function RecPrint({ id }: { id: string }) {
  const r = useStore().records.get(id), name = useName(), m = useMeta(), order = reportList(m, r?.data.report_type)
  if (!r) return <div className="print"><p>הפריט לא נמצא.</p></div>
  return <PrintPage title={r.title} sub={[r.kind === 'report' ? REPORT_TYPES[r.data.report_type!] : KINDS[r.kind].one, fmtDate(r.on_date), name(r.created_by)].filter(Boolean).join(', ')}>
    {r.body && <p className="pre">{r.body}</p>}<CountTable list={r.data.counts} />{Object.entries(r.data.sections ?? {}).filter(([, t]) => t.trim()).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b)).map(([k, t]) => <section key={k}><h2>{k}</h2><p className="pre">{t}</p></section>)}
    {!!r.data.photos?.length && <div className="photos large">{r.data.photos.map((p) => <PhotoView key={p.id} rec={p.rec ?? r.id} id={p.id} label="" />)}</div>}</PrintPage>
}
