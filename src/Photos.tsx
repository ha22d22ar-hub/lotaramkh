import { useState } from 'react'
import { addPhoto } from './lib/photos'
import type { RecordData } from './lib/types'
import { PhotoView } from './screens/Textile'
import { Err } from './ui'

/** צירוף תמונות לפריט. `onData` מקבל רק את השדות שהשתנו. */
export function PhotoPicker({ rec, data, onData, label, max = 8 }: { rec: string; data: RecordData; onData: (d: RecordData) => void; label: string; max?: number }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), photos = data.photos ?? []
  const take = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true); setErr('')
    let list = photos, thumb = data.thumb
    try {
      for (const f of [...files].slice(0, max - list.length)) { const r = await addPhoto(f, 'product'); list = [...list, r.photo]; thumb ||= r.thumb }
    } catch (e) { console.error(e); setErr('לא הצלחנו לפתוח את התמונה. נסה לצלם שוב.') } finally { setBusy(false); if (list !== photos) onData({ photos: list, thumb }) }
  }
  return <fieldset className="f"><legend>{label}</legend>
    {photos.length > 0 && <div className="photos">{photos.map((p) => <div key={p.id}><PhotoView rec={p.rec ?? rec} id={p.id} label="" />
      <button type="button" className="link" onClick={() => { const rest = photos.filter((x) => x.id !== p.id); onData({ photos: rest, ...(!rest.length && { thumb: '' }) }) }}>הסר</button></div>)}</div>}
    {photos.length < max && <label className="btn file">{busy ? 'שומר תמונה…' : photos.length ? 'הוסף תמונה' : 'צלם תמונה'}<input type="file" accept="image/*" multiple disabled={busy} onChange={(e) => { void take(e.target.files); e.target.value = '' }} /></label>}
    <Err>{err}</Err></fieldset>
}
