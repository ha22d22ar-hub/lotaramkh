// בניית קובץ PowerPoint מהשקפים. הספרייה מועברת מבחוץ כי הדפדפן ו-Deno טוענים אותה אחרת.
import type { PhotoRef, Slide } from './week.ts'
import { trend } from './metrics.ts'
import { addDays } from './dates.ts'
import { DAY, pct, STATE } from './routines.ts'
import { day } from './week.ts'

const RED = 'C8102E', DEEP = '7A0616', INK = '1F1416', GRAY = '6B5A5D', SOFT = 'FBEFF0'
/** רוחב וגובה מתוך כותרת ה-JPEG, כדי למקם בלי למתוח */
export function jpegSize(b: Uint8Array): [number, number] {
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) { i++; continue }
    const m = b[i + 1]
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [(b[i + 7] << 8) | b[i + 8], (b[i + 5] << 8) | b[i + 6]]
    i += 2 + ((b[i + 2] << 8) | b[i + 3])
  }
  return [4, 3]
}
function toBase64(b: Uint8Array) { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s) }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function buildDeck<T extends 'blob' | 'base64'>(Pptx: new () => any, slides: Slide[], load: (p: PhotoRef) => Promise<Uint8Array>, output: T): Promise<T extends 'blob' ? Blob : string> {
  const x = new Pptx()
  x.layout = 'LAYOUT_WIDE'; x.rtlMode = true; x.theme = { headFontFace: 'Arial', bodyFontFace: 'Arial' }
  const he = { rtlMode: true, align: 'right', lang: 'he-IL', fontFace: 'Arial', color: INK, margin: 0 }
  for (const s of slides) {
    const p = x.addSlide()
    if (s.type === 'cover') {
      p.background = { color: RED }
      p.addShape('rect', { x: 0, y: 6.1, w: 13.33, h: 1.4, fill: { color: DEEP } })
      p.addText(s.title, { ...he, x: 0.9, y: 2.2, w: 11.5, h: 1.5, fontSize: 60, bold: true, color: 'FFFFFF', valign: 'bottom', fit: 'shrink' })
      p.addText(s.sub, { ...he, x: 0.9, y: 3.9, w: 11.5, h: 0.8, fontSize: 28, color: 'FFFFFF' })
      continue
    }
    p.addShape('rect', { x: 13.08, y: 0, w: 0.25, h: 7.5, fill: { color: RED } })
    p.addText(s.title, { ...he, x: 0.7, y: 0.4, w: 11.9, h: 0.9, fontSize: 34, bold: true, fit: 'shrink' })
    if (s.type === 'metrics') s.metrics.forEach((m, i) => {
      const col = i % 3, row = Math.floor(i / 3), W = 3.8, H = 1.75, X = 12.6 - W - col * (W + 0.25), Y = 1.6 + row * (H + 0.2), t = trend(m)
      p.addShape('roundRect', { x: X, y: Y, w: W, h: H, rectRadius: 0.12, fill: { color: SOFT } })
      p.addText(m.value === null ? 'אין נתון' : `${m.value.toLocaleString('he-IL')}${m.unit ?? ''}`, { ...he, x: X + 0.25, y: Y + 0.12, w: W - 0.5, h: 0.7, fontSize: m.value === null ? 20 : 34, bold: true, color: RED })
      p.addText(m.label, { ...he, x: X + 0.25, y: Y + 0.82, w: W - 0.5, h: 0.38, fontSize: 16, bold: true })
      p.addText([t.arrow, t.text].filter(Boolean).join(' '), { ...he, x: X + 0.25, y: Y + 1.22, w: W - 0.5, h: 0.34, fontSize: 12, color: GRAY })
    })
    if (s.type === 'photos') {
      const n = s.photos.length, cols = n === 1 ? 1 : n <= 4 ? 2 : 3, rows = Math.ceil(n / cols), W = 11.9 / cols, H = 5.7 / rows
      for (const [i, ph] of s.photos.entries()) {
        const b = await load(ph), [w, h] = jpegSize(b), k = Math.min((W - 0.25) / w, (H - 0.6) / h), X = 12.6 - ((i % cols) + 1) * W, Y = 1.5 + Math.floor(i / cols) * H
        p.addImage({ data: 'image/jpeg;base64,' + toBase64(b), x: X + (W - w * k) / 2, y: Y + (H - 0.6 - h * k) / 2, w: w * k, h: h * k, altText: ph.title })
        p.addText(ph.title, { ...he, align: 'center', x: X, y: Y + H - 0.55, w: W, h: 0.35, fontSize: 13, color: GRAY, fit: 'shrink' })
      }
    }
    if (s.type === 'routines') {
      // הטבלה נבנית משמאל לימין, ולכן העמודות הפוכות
      const cell = (text: string, o = {}) => ({ text, options: { ...he, align: 'center', valign: 'middle', fontSize: 11, margin: 0.04, border: { type: 'solid', pt: 1, color: 'EADCDE' }, ...o } })
      const H = 0.7, head = { bold: true, fontSize: 13, fill: { color: SOFT } }, paint = { done: { fill: { color: 'D9F2E4' } }, missed: { fill: { color: INK }, color: 'FFFFFF', bold: true }, late: { fill: { color: 'FFEEB8' } }, open: {} }
      p.addTable([[cell('ביצוע', head), ...DAY.map((d, i) => cell(`${d} ${day(addDays(s.from, i))}`, head)).reverse(), cell('פעולה', { ...head, align: 'right' })],
        ...s.rows.map((r) => [cell(pct(r), { bold: true, fontSize: 16, color: RED }), ...r.cells.map((c) => c ? cell([STATE[c.state], c.time, c.faults ? `תקלות: ${c.faults}` : '', clip(c.who, 16)].filter(Boolean).join('\n'), { fontSize: 9, ...paint[c.state] }) : cell('')).reverse(), cell(clip(r.name, 40), { bold: true, align: 'right', fontSize: 13 })])],
      { x: 0.7, y: 1.5, w: 11.9, colW: [0.95, ...Array(7).fill(1.2), 2.55], rowH: [0.45, ...s.rows.map(() => H)] })
      const who = s.people.filter((q) => q.total).map((q) => `${q.name} ${pct(q)}`).join(', ')
      if (who) p.addText('לפי אחראי: ' + clip(who, 150), { ...he, x: 0.7, y: 6.75, w: 11.9, h: 0.4, fontSize: 14, color: GRAY, fit: 'shrink' })
    }
    if (s.type === 'list') {
      s.lines.forEach((l, i) => {
        const Y = 1.55 + i * 0.66
        p.addShape('ellipse', { x: 12.42, y: Y + 0.2, w: 0.14, h: 0.14, fill: { color: RED } })
        p.addText([{ text: clip(l.title, l.note ? 70 : 110), options: { bold: true } }, ...(l.note ? [{ text: '  ' + clip(l.note, 50), options: { color: GRAY, fontSize: 15 } }] : [])], { ...he, x: 0.7, y: Y, w: 11.55, h: 0.55, fontSize: 20, valign: 'middle', fit: 'shrink' })
      })
      if (s.more) p.addText(`ועוד ${s.more} באפליקציה`, { ...he, x: 0.7, y: 6.9, w: 11.55, h: 0.35, fontSize: 14, color: GRAY })
    }
  }
  return x.write({ outputType: output })
}
export const clip = (t: string, n: number) => { const s = t.replace(/\s+/g, ' '); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s }
