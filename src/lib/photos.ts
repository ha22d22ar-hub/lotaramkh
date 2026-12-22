import { useEffect, useState } from 'react'
import { localPhoto, putPhoto } from './store'
import { supabase } from './api'
import type { Photo } from './types'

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
export async function loadPhoto(rec: string, id: string): Promise<Blob> {
  const local = await localPhoto(id)
  if (local) return local.blob
  const { data, error } = await supabase.storage.from('photos').download(`${rec}/${id}.jpg`)
  if (error) throw error
  await putPhoto({ id, blob: data, sent: true })
  return data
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
