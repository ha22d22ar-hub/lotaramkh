import { useState } from 'react'
import { addPhoto, thumbAfter } from './lib/photos'
import type { RecordData } from './lib/types'
import { PhotoView } from './screens/Textile'
import { Err } from './ui'

const FRESH = 10 * 60_000
/** צירוף תמונות לפריט. `onData` מקבל רק את השדות שהשתנו. עם `live` המצלמה נפתחת ישר, ותמונה ישנה נדחית. */
export function PhotoPicker({ rec, data, onData, label, max = 8, live }: { rec: string; data: RecordData; onData: (d: RecordData) => void; label: string; max?: number; live?: boolean }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), photos = data.photos ?? []
  const take = async (files: FileList | null) => {
    if (!files?.length) return
    if (live && [...files].some((f) => f.lastModified < Date.now() - FRESH)) return setErr('זו תמונה ישנה. צריך לצלם עכשיו.')
    setBusy(true); setErr('')
    let list = photos, thumb = data.thumb
    try {
      for (const f of [...files].slice(0, max - list.length)) { const r = await addPhoto(f, 'product'); list = [...list, r.photo]; thumb ||= r.thumb }
    } catch (e) { console.error(e); setErr('לא הצלחנו לפתוח את התמונה. נסה לצלם שוב.') } finally { setBusy(false); if (list !== photos) onData({ photos: list, thumb }) }
  }
  const drop = async (id: string) => {
    const rest = photos.filter((x) => x.id !== id)
    setBusy(true); const t = await thumbAfter(rec, photos, rest, data.thumb)
    setBusy(false); onData({ photos: rest, ...t })
  }
  return <fieldset className="f"><legend>{label}</legend>
    {photos.length > 0 && <div className="photos">{photos.map((p) => <div key={p.id}><PhotoView rec={p.rec ?? rec} id={p.id} label="" />
      <button type="button" className="link" disabled={busy} onClick={() => void drop(p.id)}>הסר</button></div>)}</div>}
    {photos.length < max && <label className="btn file">{busy ? 'שומר תמונה…' : photos.length ? 'הוסף תמונה' : 'צלם תמונה'}<input type="file" accept="image/*" multiple={!live} capture={live ? 'environment' : undefined} disabled={busy} onChange={(e) => { void take(e.target.files); e.target.value = '' }} /></label>}
    <Err>{err}</Err></fieldset>
}
