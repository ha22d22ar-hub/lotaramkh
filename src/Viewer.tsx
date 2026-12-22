import { useEffect, useRef, useState } from 'react'
import { isImage, isVideo } from './lib/compress'

type Clean = (() => void) | void
/** מציירים לתוך אלמנט ריק. `all` מצייר הכול מיד, להדפסה. */
async function draw(box: HTMLElement, blob: Blob, ext: string, all: boolean): Promise<Clean> {
  if (ext === 'pdf') {
    const { openPdf } = await import('./lib/pdf'), doc = await openPdf(await blob.arrayBuffer()), width = Math.min(box.clientWidth || 360, 1100), k = all ? 2 : Math.min(devicePixelRatio || 1, 2)
    const paint = async (c: HTMLCanvasElement, n: number) => { const p = await doc.getPage(n), v = p.getViewport({ scale: 1 }), view = p.getViewport({ scale: (width / v.width) * k }); c.width = view.width; c.height = view.height; await p.render({ canvas: c, viewport: view }).promise }
    const first = (await doc.getPage(1)).getViewport({ scale: 1 })
    const pages = Array.from({ length: doc.numPages }, (_, i) => { const c = document.createElement('canvas'); c.dir = 'ltr'; c.style.aspectRatio = `${first.width} / ${first.height}`; c.setAttribute('aria-label', `עמוד ${i + 1} מתוך ${doc.numPages}`); c.setAttribute('role', 'img'); c.dataset.n = String(i + 1); return c })
    box.replaceChildren(...pages)
    if (all) for (const [i, c] of pages.entries()) { await paint(c, i + 1); c.style.aspectRatio = 'auto' }
    // רק העמודים שנראים מצוירים, כדי שמסמך ארוך לא ימלא את הזיכרון של הטלפון
    else {
      const o = new IntersectionObserver((es) => { for (const e of es) { const c = e.target as HTMLCanvasElement; if (e.isIntersecting && !c.dataset.on) { c.dataset.on = '1'; paint(c, Number(c.dataset.n)).then(() => { c.style.aspectRatio = 'auto' }, () => { delete c.dataset.on }) } else if (!e.isIntersecting && c.dataset.on && doc.numPages > 12) { c.style.aspectRatio = `${c.width} / ${c.height}`; c.width = c.height = 1; delete c.dataset.on } } }, { rootMargin: '900px' })
      pages.forEach((c) => o.observe(c))
      return () => { o.disconnect(); void doc.loadingTask.destroy() }
    }
    return () => void doc.loadingTask.destroy()
  }
  if (ext === 'pptx' || ext === 'ppsx') {
    const { PptxViewer, RECOMMENDED_ZIP_LIMITS } = await import('@aiden0z/pptx-renderer')
    const v = await PptxViewer.open(await blob.arrayBuffer(), box, { zipLimits: RECOMMENDED_ZIP_LIMITS, pdfjs: false, ...(all ? {} : { lazySlides: true, lazyMedia: true, listOptions: { windowed: true, initialSlides: 4, batchSize: 4 } }) })
    return () => v.destroy()
  }
  if (ext === 'docx') {
    const { renderAsync } = await import('docx-preview')
    await renderAsync(blob, box, undefined, { inWrapper: false, ignoreLastRenderedPageBreak: false, useBase64URL: true })
    // העמוד ברוחב A4, ובטלפון הוא מוקטן לרוחב המסך
    const fit = () => { const w = (box.firstElementChild?.nextElementSibling ?? box).scrollWidth || 794; box.style.setProperty('--z', String(all ? 1 : Math.min(1, box.clientWidth / Math.max(w, 1)))) }
    fit(); addEventListener('resize', fit)
    return () => removeEventListener('resize', fit)
  }
  if (ext === 'xlsx' || ext === 'csv') {
    const sheets = ext === 'csv' ? [{ sheet: '', data: csv(await blob.text()) }] : (await (await import('read-excel-file/browser')).default(blob as File)) as { sheet: string; data: unknown[][] }[]
    for (const s of sheets) {
      const t = document.createElement('table'), wrap = document.createElement('div'); wrap.className = 'sheet'
      if (sheets.length > 1) { const h = document.createElement('h2'); h.textContent = s.sheet; box.append(h) }
      for (const r of s.data.slice(0, all ? 5000 : 500)) { const tr = t.insertRow(); for (const c of r.slice(0, 60)) tr.insertCell().textContent = c == null ? '' : c instanceof Date ? c.toLocaleDateString('he-IL', { timeZone: 'UTC' }) : String(c) }
      wrap.append(t); box.append(wrap)
      if (!all && s.data.length > 500) { const p = document.createElement('p'); p.className = 'sub'; p.textContent = `מוצגות 500 שורות מתוך ${s.data.length}. הקובץ המלא בהורדה.`; box.append(p) }
    }
    return
  }
  if (ext === 'txt') { const p = document.createElement('p'); p.className = 'pre card pad'; p.dir = 'auto'; p.textContent = (await blob.text()).slice(0, 300_000); box.append(p); return }
  throw new Error('none')
}
function csv(t: string): string[][] {
  const rows: string[][] = [[]], sep = (t.split('\n')[0].match(/;/g)?.length ?? 0) > (t.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ','
  let cell = '', q = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') q = false; else cell += c }
    else if (c === '"') q = true
    else if (c === sep) { rows.at(-1)!.push(cell); cell = '' }
    else if (c === '\n') { rows.at(-1)!.push(cell.replace(/\r$/, '')); cell = ''; rows.push([]) }
    else cell += c
  }
  rows.at(-1)!.push(cell)
  return rows.filter((r) => r.some(Boolean))
}

export function Viewer({ blob, ext, title, all, onReady }: { blob: Blob; ext: string; title: string; all?: boolean; onReady?: () => void }) {
  const box = useRef<HTMLDivElement>(null), [state, setState] = useState<'wait' | 'ok' | 'bad' | 'none'>('wait'), [url, setUrl] = useState(''), media = isImage(ext) || isVideo(ext)
  useEffect(() => {
    let live = true, clean: Clean
    if (media) { const u = URL.createObjectURL(blob); setUrl(u); return () => URL.revokeObjectURL(u) }
    // כל טעינה מקבלת אלמנט משלה, כדי שטעינה כפולה לא תצייר פעמיים
    const inner = document.createElement('div'); inner.className = 'doc-in ' + ext; box.current!.replaceChildren(inner)
    // בהדפסה מציירים ברוחב דף A4, לא ברוחב הטלפון
    if (all) inner.style.width = '688px'
    draw(inner, blob, ext, !!all).then((c) => { if (live) { clean = c; setState('ok'); onReady?.() } else c?.() }, (e) => { if (!live) return; inner.remove(); if (e?.message !== 'none') console.warn('viewer', e); setState(e?.message === 'none' ? 'none' : 'bad') })
    return () => { live = false; clean?.() }
  }, [blob, ext])
  const old = ['ppt', 'doc', 'xls'].includes(ext)
  if (media) return <div className="viewer">{url && state !== 'bad' ? isImage(ext) ? <img src={url} alt={title} onLoad={onReady} onError={() => setState('bad')} /> : <video src={url} controls playsInline onError={() => setState('bad')} /> : state === 'bad' && <p className="empty">הדפדפן הזה לא מציג את הקובץ. אפשר להוריד ולפתוח אותו במכשיר.</p>}</div>
  return <div className="viewer">{state === 'wait' && <p className="empty" role="status">פותח את המסמך…</p>}
    {(state === 'bad' || state === 'none') && <p className="empty">{old ? 'לקובץ בפורמט ישן אין תצוגה מקדימה. שמור אותו מחדש כ-' + ext + 'x והעלה כגרסה חדשה, או הורד אותו.' : state === 'none' ? 'לסוג הקובץ הזה אין תצוגה מקדימה.' : 'לא הצלחנו להציג את הקובץ. אפשר להוריד ולפתוח אותו במכשיר.'}</p>}
    <div ref={box} /></div>
}
