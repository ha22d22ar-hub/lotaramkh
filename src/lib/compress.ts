// הקטנת קבצים לפני העלאה. כל שלב שנכשל או לא חוסך מספיק מחזיר את הקובץ המקורי.
import type { UnzipFileInfo } from 'fflate'
import type { PDFRawStream as RawStream } from 'pdf-lib'

export const EXT = ['pptx', 'ppt', 'ppsx', 'docx', 'doc', 'pdf', 'xlsx', 'xls', 'csv', 'txt', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'mp4', 'm4v', 'mov', 'webm']
export const isImage = (e: string) => ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic'].includes(e)
export const isVideo = (e: string) => ['mp4', 'm4v', 'mov', 'webm'].includes(e)
export const isOffice = (e: string) => ['pptx', 'ppsx', 'docx', 'xlsx'].includes(e)
export const extOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? ''
export const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`)

export interface Packed { blob: Blob; name: string; ext: string; text: string; thumb?: string }
type Progress = (t: string) => void
const canvas = (w: number, h: number) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) })
const encode = (c: HTMLCanvasElement, type: string, q?: number) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('canvas'))), type, q))
const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer())
const buf = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>

/** הקטנת תמונה אחת. תמונה עם שקיפות נשארת PNG. */
async function shrink(src: Blob, side: number, q: number, turn: ImageOrientation = 'from-image'): Promise<{ blob: Blob; w: number; h: number; opaque: boolean }> {
  const img = await createImageBitmap(src, { imageOrientation: turn }), k = Math.min(1, side / Math.max(img.width, img.height)), c = canvas(img.width * k, img.height * k), x = c.getContext('2d', { willReadFrequently: true })!
  x.drawImage(img, 0, 0, c.width, c.height); img.close()
  let opaque = src.type === 'image/jpeg'
  if (!opaque) { const d = x.getImageData(0, 0, c.width, c.height).data; opaque = true; for (let i = 3; i < d.length; i += 4) if (d[i] < 250) { opaque = false; break } }
  return { blob: await encode(c, opaque ? 'image/jpeg' : 'image/png', q), w: c.width, h: c.height, opaque }
}
async function turned(src: Blob) { const [a, b] = await Promise.all([createImageBitmap(src, { imageOrientation: 'from-image' }), createImageBitmap(src, { imageOrientation: 'none' })]), t = a.width !== b.width; a.close(); b.close(); return t }
const THUMB = 160
async function thumbOf(src: Blob) {
  const img = await createImageBitmap(src, { imageOrientation: 'from-image' }), k = THUMB / Math.max(img.width, img.height), c = canvas(img.width * k, img.height * k), x = c.getContext('2d')!
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height); img.close()
  return c.toDataURL('image/jpeg', 0.7)
}

/** מצגות, Word ו-Excel הם קובצי ZIP: מקטינים את התמונות שבתוכם ומשאירים את הטקסט והעיצוב */
async function office(file: Blob, ext: string, small: boolean, say: Progress): Promise<{ blob: Blob; text: string; thumb?: string }> {
  const { unzip, zip } = await import('fflate'), TEXT = ext.startsWith('pp') ? /^ppt\/slides\/slide\d+\.xml$/ : ext === 'docx' ? /^word\/(document|header\d*|footer\d*)\.xml$/ : /^xl\/sharedStrings\.xml$/
  const src = await bytes(file), open = (filter?: (f: UnzipFileInfo) => boolean) => new Promise<Record<string, Uint8Array>>((ok, no) => unzip(src, { filter }, (e, d) => (e ? no(e) : ok(d))))
  // קודם רק הטקסט, כדי שגם קובץ גדול ייקרא מהר
  const parts = await open((f) => (TEXT.test(f.name) && f.originalSize < 40e6) || /^docProps\/thumbnail\./.test(f.name)), dec = new TextDecoder(), num = (s: string) => Number(/\d+/.exec(s)?.[0] ?? 0)
  const text = Object.keys(parts).filter((k) => TEXT.test(k)).sort((a, b) => num(a) - num(b)).map((k) => dec.decode(parts[k]).replace(/<\/(a:p|w:p|si)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')).join('\n')
  const pic = Object.keys(parts).find((k) => k.startsWith('docProps/') && /jpe?g|png/i.test(k)), thumb = pic && await thumbOf(new Blob([buf(parts[pic])])).catch(() => undefined)
  if (!small) return { blob: file, text, thumb }

  const all = await open(), media = Object.keys(all).filter((k) => /\/media\/[^/]+\.(jpe?g|png)$/i.test(k) && all[k].length > 150_000), renamed: [string, string][] = []
  for (const [i, k] of media.entries()) {
    say(`מקטין תמונות: ${i + 1} מתוך ${media.length}`)
    try {
      const png = /png$/i.test(k), one = new Blob([buf(all[k])], { type: png ? 'image/png' : 'image/jpeg' })
      // צילום שהטלפון סימן כמסובב נשאר מקורי, כי כל תוכנה מפרשת את הסימון אחרת
      if (!png && await turned(one)) continue
      const r = await shrink(one, 1920, 0.8)
      if (r.blob.size > all[k].length * 0.9) continue
      const b = await bytes(r.blob)
      if (png && r.opaque) { const to = k.replace(/\.png$/i, '_c.jpg'); delete all[k]; all[to] = b; renamed.push([k.split('/').pop()!, to.split('/').pop()!]) } else all[k] = b
    } catch { /* תמונה בפורמט שהדפדפן לא מכיר נשארת כמו שהיא */ }
  }
  if (!media.length) return { blob: file, text, thumb }
  if (renamed.length) {
    const enc = new TextEncoder()
    for (const k of Object.keys(all)) if (k.endsWith('.rels')) { let s = dec.decode(all[k]); for (const [a, b] of renamed) s = s.replaceAll(`media/${a}"`, `media/${b}"`); all[k] = enc.encode(s) }
    const t = '[Content_Types].xml', s = dec.decode(all[t])
    if (!/Extension="jpg"/i.test(s)) all[t] = enc.encode(s.replace(/(<Types[^>]*>)/, '$1<Default Extension="jpg" ContentType="image/jpeg"/>'))
  }
  say('שומר את הקובץ המוקטן')
  // סוג הקובץ חייב להיות ראשון בתוך ה-ZIP
  const order = Object.keys(all).sort((a, b) => Number(b === '[Content_Types].xml') - Number(a === '[Content_Types].xml'))
  const out = await new Promise<Uint8Array>((ok, no) => zip(Object.fromEntries(order.map((k) => [k, [all[k], { level: /\.(jpe?g|png|gif|mp4|m4v|mov|mp3|m4a|wmv)$/i.test(k) ? 0 : 6 }]])), (e, d) => (e ? no(e) : ok(d))))
  return { blob: new Blob([buf(out)]), text, thumb }
}

/** הקטנת תמונות JPEG בתוך PDF. הטקסט והקווים לא משתנים. */
async function pdf(file: Blob, say: Progress): Promise<Blob> {
  const src = await bytes(file)
  // שינוי של מסמך חתום היה מבטל את החתימה
  if (new TextDecoder('latin1').decode(src).includes('/ByteRange')) return file
  const { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFArray, PDFDict } = await import('pdf-lib'), doc = await PDFDocument.load(src, { updateMetadata: false }), N = PDFName.of
  const list = doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.get(N('Subtype')) === N('Image') && o.contents.length > 120_000)
  let done = 0
  for (const [i, [ref, o]] of list.entries()) {
    say(`מקטין תמונות: ${i + 1} מתוך ${list.length}`)
    const s = o as RawStream, f = s.dict.lookup(N('Filter')), cs = s.dict.lookup(N('ColorSpace')), only = f instanceof PDFArray && f.size() === 1 ? f.lookup(0) : f
    const icc = cs instanceof PDFArray && cs.lookup(0) === N('ICCBased') ? cs.lookup(1) : null, channels = cs === N('DeviceRGB') ? 3 : cs === N('DeviceGray') ? 1 : icc instanceof PDFRawStream ? (icc.dict.lookup(N('N')) as { asNumber?: () => number })?.asNumber?.() : 0
    if (only !== N('DCTDecode') || s.dict.has(N('Decode')) || (channels !== 3 && channels !== 1)) continue
    try {
      const r = await shrink(new Blob([buf(s.contents)], { type: 'image/jpeg' }), 2000, 0.76, 'none')
      if (r.blob.size > s.contents.length * 0.85) continue
      const d = PDFDict.withContext(doc.context)
      for (const [k, v] of s.dict.entries()) if (![N('DecodeParms'), N('Length')].includes(k)) d.set(k, v)
      d.set(N('Filter'), N('DCTDecode')); d.set(N('ColorSpace'), N('DeviceRGB')); d.set(N('BitsPerComponent'), PDFNumber.of(8)); d.set(N('Width'), PDFNumber.of(r.w)); d.set(N('Height'), PDFNumber.of(r.h))
      doc.context.assign(ref, PDFRawStream.of(d, await bytes(r.blob))); done++
    } catch { /* תמונה שלא נפתחת נשארת כמו שהיא */ }
  }
  return done ? new Blob([buf(await doc.save())]) : file
}

async function video(file: Blob, say: Progress): Promise<Blob> {
  if (!('VideoEncoder' in window)) return file
  const { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output } = await import('mediabunny')
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() }), input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  const track = await input.getPrimaryVideoTrack(), tall = !!track && track.displayHeight > track.displayWidth, big = !!track && Math.max(track.displayHeight, track.displayWidth) > 1280
  const c = await Conversion.init({ input, output, video: { codec: 'avc', bitrate: 2_200_000, ...(big && (tall ? { height: 1280 } : { width: 1280 })) }, audio: { codec: 'aac', bitrate: 128_000 } })
  if (!c.isValid || c.discardedTracks.length) return file
  c.onProgress = (p) => say(`מקטין סרטון: ${Math.round(p * 100)}%`)
  await c.execute()
  return output.target.buffer ? new Blob([output.target.buffer], { type: 'video/mp4' }) : file
}

async function pdfInfo(file: Blob): Promise<{ text: string; thumb?: string }> {
  const { openPdf } = await import('./pdf'), doc = await openPdf(await file.arrayBuffer())
  try {
    let text = ''
    for (let i = 1; i <= Math.min(doc.numPages, 200) && text.length < 200_000; i++) { const t = await (await doc.getPage(i)).getTextContent(); text += t.items.map((x) => ('str' in x ? x.str + (x.hasEOL ? '\n' : ' ') : '')).join('') + '\n' }
    const p = await doc.getPage(1), v = p.getViewport({ scale: 1 }), view = p.getViewport({ scale: THUMB / Math.max(v.width, v.height) }), c = canvas(view.width, view.height)
    await p.render({ canvas: c, viewport: view }).promise
    return { text, thumb: c.toDataURL('image/jpeg', 0.7) }
  } finally { void doc.loadingTask.destroy() }
}

/** מכין קובץ להעלאה: הקטנה, חילוץ טקסט לחיפוש ותמונה ממוזערת */
export async function pack(file: File, small: boolean, say: Progress): Promise<Packed> {
  let ext = extOf(file.name), blob: Blob = file, text = '', thumb: string | undefined, name = file.name
  const attempt = async (f: () => Promise<void>) => { try { await f() } catch (e) { console.warn('compress', e) } }
  const better = (b: Blob, k = 0.93) => { if (b.size < file.size * k) { blob = b; return true } return false }
  if (isImage(ext)) await attempt(async () => {
    // HEIC מאייפון לא נפתח ברוב המכשירים, ולכן הוא תמיד מומר
    if (ext !== 'gif' && ((small && file.size > 1.2e6) || ext === 'heic')) {
      const r = await shrink(new Blob([file], { type: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg' }), 2600, 0.84)
      if (better(r.blob, ext === 'heic' ? 99 : undefined)) { const to = r.opaque ? 'jpg' : 'png'; if (to !== ext && !(ext === 'jpeg' && to === 'jpg')) { ext = to; name = name.replace(/\.[^.]+$/, '.' + to) } }
    }
    thumb = await thumbOf(blob)
  })
  if (isOffice(ext)) await attempt(async () => { const r = await office(file, ext, small, say); text = r.text; thumb = r.thumb; better(r.blob) })
  if (ext === 'pdf') { if (small && file.size > 1e6) await attempt(async () => { better(await pdf(file, say)) }); say('קורא את התוכן לחיפוש'); await attempt(async () => { ({ text, thumb } = await pdfInfo(blob)) }) }
  if (ext === 'txt' || ext === 'csv') await attempt(async () => { text = await file.text() })
  if (isVideo(ext) && small && file.size > 6e6) await attempt(async () => { if (better(await video(file, say)) && ext !== 'mp4') { ext = 'mp4'; name = name.replace(/\.[^.]+$/, '.mp4') } })
  // תווי null לא נשמרים במסד הנתונים
  return { blob, name, ext, text: text.replace(/\0/g, '').replace(/[ \t]+/g, ' ').slice(0, 200_000), thumb: thumb && thumb.length < 40_000 ? thumb : undefined }
}
