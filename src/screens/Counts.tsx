import { missing } from '../lib/model'
import type { Count } from '../lib/types'

const num = (s: string) => (s === '' ? null : Math.max(0, Math.round(+s)))
export function CountTable({ list }: { list?: Count[] }) {
  if (!list?.length) return null
  const short = list.filter((c) => missing(c)), sum = short.reduce((n, c) => n + missing(c), 0)
  return <div className="count"><p className={'tag ' + (short.length ? 'bad' : 'ok')}>{short.length ? `חסרים ${sum} ${short.length === 1 ? 'בפריט אחד' : `ב-${short.length} פריטים`}` : 'אין חוסרים'}</p>
    <table><thead><tr><th>פריט</th><th>צריך</th><th>נספרו</th><th>חסר</th></tr></thead><tbody>{list.map((c, i) => <tr key={i}><td>{c.name}{c.note && <span className="sub">{c.note}</span>}</td><td>{c.want ?? ''}</td><td>{c.have ?? ''}</td><td className={missing(c) ? 'late' : ''}>{missing(c) || ''}</td></tr>)}</tbody></table></div>
}

/** עריכת ספירה: שורה לכל פריט */
export function CountEditor({ list, onChange }: { list: Count[]; onChange: (l: Count[]) => void }) {
  const put = (i: number, p: Partial<Count>) => onChange(list.map((c, j) => (j === i ? { ...c, ...p } : c)))
  return <fieldset className="f"><legend>מה נספר</legend><div className="sec" style={{ gap: 12 }}>
    {list.map((c, i) => <div key={i} className={'crow' + (missing(c) ? ' short' : '')}>
      <div className="cname"><input aria-label={`שם פריט ${i + 1}`} placeholder="שם הפריט" value={c.name} maxLength={120} onChange={(e) => put(i, { name: e.target.value })} /><button type="button" className="btn danger" aria-label={`הסר פריט ${i + 1}`} onClick={() => onChange(list.filter((_, j) => j !== i))}>הסר</button></div>
      <div className="nums"><label>צריך להיות<input type="number" inputMode="numeric" min={0} value={c.want ?? ''} onChange={(e) => put(i, { want: num(e.target.value) })} /></label>
        <label>נספרו<input type="number" inputMode="numeric" min={0} value={c.have ?? ''} onChange={(e) => put(i, { have: num(e.target.value) })} /></label></div>
      <input aria-label={`הערה לפריט ${i + 1}`} placeholder="הערה (לא חובה)" value={c.note ?? ''} maxLength={300} onChange={(e) => put(i, { note: e.target.value })} />
      {missing(c) > 0 && <b className="late">חסר {missing(c)}</b>}</div>)}
    <button type="button" className="btn" onClick={() => onChange([...list, { name: '', want: null, have: null }])}>הוסף פריט</button></div></fieldset>
}
