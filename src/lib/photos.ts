import { useEffect, useState } from 'react'
import { localPhoto, putPhoto } from './store'
import { supabase } from './api'
import type { FileRef, Photo } from './types'

const LIMITS = { doc: { side: 2200, q: 0.82 }, product: { side: 1600, q: 0.74 } }

async function draw(src: ImageBitmap, side: number, q: number) {
  const k = Math.min(1, side / Math.max(src.width, src.height)), c = document.createElement('canvas')
  c.width = Math.round(src.width * k); c.height = Math.round(src.height * k)
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
  return new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('canvas'))), 'image/jpeg', q))
}
const toDataUrl = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = no; r.readAsDataURL(b) })
export const toBase64 = async (b: Blob) => (await toDataUrl(b)).split(',')[1]

/** מכווץ ושומר במכשיר. מסמך נשמר ברזולוציה גבוהה יותר כדי שהכתב יישאר קריא. הקידוד מחדש גם מסיר את מיקום הצילום. */
export async function addPhoto(file: File, type: Photo['type']): Promise<{ photo: Photo; thumb: string; blob: Blob }> {
  const src = await createImageBitmap(file, { imageOrientation: 'from-image' }), { side, q } = LIMITS[type]
  let blob = await draw(src, side, q)
  if (blob.size > 3_500_000) blob = await draw(src, side, 0.55)
  const thumb = await toDataUrl(await draw(src, 112, 0.6))
  src.close()
  const photo: Photo = { id: crypto.randomUUID(), type }
  await putPhoto({ id: photo.id, blob, sent: false })
  return { photo, thumb, blob }
}
/** התמונה הממוזערת אחרי הסרה: של התמונה שמייצגת עכשיו את הפריט, ולא של זו שהוסרה */
export async function thumbAfter(rec: string, old: Photo[], rest: Photo[], thumb?: string): Promise<{ thumb?: string }> {
  const main = (l: Photo[]) => l.find((p) => p.type === 'product') ?? l[0], next = main(rest)
  if (!next) return { thumb: '' }
  if (!thumb || next.id === main(old).id) return {}
  try {
    const src = await createImageBitmap(await loadPhoto(next.rec ?? rec, next.id)), out = await toDataUrl(await draw(src, 112, 0.6))
    src.close(); return { thumb: out }
  } catch { return { thumb: '' } }
}
export async function loadPhoto(rec: string, id: string): Promise<Blob> {
  const local = await localPhoto(id)
  if (local) return local.blob
  const { data, error } = await supabase.storage.from('photos').download(`${rec}/${id}.jpg`)
  if (error) throw error
  await putPhoto({ id, blob: data, sent: true })
  return data
}
const MB = 1024 * 1024
export async function addFile(file: File): Promise<FileRef> {
  if (file.size > 10 * MB) throw new Error('הקובץ גדול מ-10MB. צרף קובץ קטן יותר או קישור.')
  // נשמר כסוג ניטרלי, כדי שקובץ מצורף לעולם לא ירוץ כדף באתר
  const f = { id: crypto.randomUUID(), name: file.name, size: file.size }
  await putPhoto({ id: f.id, blob: new Blob([await file.arrayBuffer()], { type: 'application/octet-stream' }), sent: false })
  return f
}
export async function loadFile(rec: string, f: FileRef): Promise<Blob> {
  const local = await localPhoto(f.id)
  if (local) return local.blob
  const { data, error } = await supabase.storage.from('files').download(`${f.rec ?? rec}/${f.id}`)
  if (error) throw error
  await putPhoto({ id: f.id, blob: data, sent: true })
  return data
}
export async function openFile(rec: string, f: FileRef) {
  const blob = await loadFile(rec, f)
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: f.name })
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}
export function usePhoto(rec: string, id: string) {
  const [s, set] = useState<{ url?: string; failed?: boolean }>({})
  useEffect(() => {
    let url = '', live = true
    loadPhoto(rec, id).then((b) => { if (live) { url = URL.createObjectURL(b); set({ url }) } }, () => live && set({ failed: true }))
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [rec, id])
  return s
}
