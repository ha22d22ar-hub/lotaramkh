import { useEffect, useRef, useState } from 'react'
import { fmtDate, today } from '../lib/dates'
import { ARM_STATES, armTotals, missing } from '../lib/model'
import { useStore } from '../lib/store'
import type { Count } from '../lib/types'
import { go } from '../nav'
import { armDays, armsMonthSheet } from '../lib/exportAll'
import { exportSheets } from '../lib/inventory'
import { Err, Section, useName } from '../ui'

const num = (s: string) => (s === '' ? null : Math.max(0, Math.round(+s)))
export function CountTable({ list }: { list?: Count[] }) {
  if (!list?.length) return null
  if (list.some((c) => c.state !== undefined)) return <ArmsTable list={list} />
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

const Totals = ({ list }: { list: Count[] }) => <p className="totals">{armTotals(list).map(([s, n]) => <span key={s}>{s} <b>{n}</b></span>)}</p>
function ArmsTable({ list }: { list: Count[] }) {
  return <div className="count"><Totals list={list} /><table className="arms"><thead><tr><th>פריט</th><th>שם חתום</th><th>מס״ד</th><th>סטטוס</th></tr></thead><tbody>
    {list.map((c, i) => <tr key={i}><td>{c.name}{c.note && <span className="sub">{c.note}</span>}</td><td>{c.holder}</td><td><bdi>{c.serial}</bdi></td><td className={c.state === 'בפנים' ? '' : 'late'}>{c.state || 'לא סומן'}</td></tr>)}</tbody></table></div>
}

/** שורות שהועתקו מהגיליון: פריט, שם חתום, מס״ד, סטטוס. עמודות נוספות לא נקראות. */
export function pasteArms(t: string): Count[] {
  return t.split(/\r?\n/).map((l) => l.split('\t').map((x) => x.replace(/[\u200b-\u200f\ufeff]/g, '').trim().replace(/^"(.*)"$/s, '$1').replace(/""/g, '"')))
    .filter((c) => c[0] && c[0] !== 'פריט').map(([name, holder = '', serial = '', state = '']) => ({ name: name.slice(0, 120), holder: holder.slice(0, 80), serial: serial.slice(0, 60), state: state.slice(0, 20), want: null, have: null }))
}
/** ספירת צל״ם: נגיעה אחת לכל פריט */
export function ArmsEditor({ list, onChange }: { list: Count[]; onChange: (l: Count[]) => void }) {
  const [open, setOpen] = useState(-1), [paste, setPaste] = useState<string | null>(null), rows = pasteArms(paste ?? '')
  const put = (i: number, p: Partial<Count>) => onChange(list.map((c, j) => (j === i ? { ...c, ...p } : c)))
  return <fieldset className="f"><legend>פריטים ({list.length})</legend><div className="sec" style={{ gap: 0 }}><Totals list={list} />
    {list.map((c, i) => <div key={i} className="arm"><button type="button" className="armname" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)}><b>{c.name || 'פריט חדש'}</b><span className="sub">{[c.holder, c.serial && `מס״ד ${c.serial}`, c.note].filter(Boolean).join(' · ') || 'לחץ לעריכה'}</span></button>
      <div className="seg" role="group" aria-label={`סטטוס ${c.name}`}>{[...ARM_STATES, ...(c.state && !ARM_STATES.includes(c.state) ? [c.state] : [])].map((s) => <button key={s} type="button" aria-pressed={c.state === s} onClick={() => put(i, { state: c.state === s ? '' : s })}>{s}</button>)}</div>
      {open === i && <div className="armedit"><input aria-label="שם הפריט" placeholder="שם הפריט" value={c.name} maxLength={120} onChange={(e) => put(i, { name: e.target.value })} />
        <input aria-label="שם חתום" placeholder="שם חתום" value={c.holder ?? ''} maxLength={80} onChange={(e) => put(i, { holder: e.target.value })} /><input aria-label="מס״ד" placeholder="מס״ד" value={c.serial ?? ''} maxLength={60} onChange={(e) => put(i, { serial: e.target.value })} />
        <input aria-label="הערה" placeholder="הערה (לא חובה)" value={c.note ?? ''} maxLength={300} onChange={(e) => put(i, { note: e.target.value })} /><button type="button" className="btn danger" onClick={() => { onChange(list.filter((_, j) => j !== i)); setOpen(-1) }}>הסר מהרשימה</button></div>}</div>)}
    <div className="btns" style={{ marginTop: 12 }}><button type="button" className="btn" onClick={() => { onChange([...list, { name: '', holder: '', serial: '', state: '', want: null, have: null }]); setOpen(list.length) }}>הוסף פריט</button><button type="button" className="btn" onClick={() => setPaste(paste === null ? '' : null)}>הדבק מגיליון</button></div>
    {paste !== null && <div className="sec" style={{ gap: 8, marginTop: 12 }}><textarea aria-label="שורות מהגיליון" placeholder="סמן בגיליון את העמודות פריט, שם חתום, מס״ד וסטטוס, העתק והדבק כאן" value={paste} onChange={(e) => setPaste(e.target.value)} />
      <button type="button" className="btn main" disabled={!rows.length} onClick={() => { onChange([...list.filter((c) => c.name), ...rows]); setPaste(null) }}>{rows.length ? `הוסף ${rows.length} פריטים` : 'הוסף'}</button></div>}
  </div></fieldset>
}

const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
/** לשונית לכל חודש, כמו בגיליון. ריק: כל החודשים, רק כשיש all */
export function MonthTabs({ value, onChange, all }: { value: string; onChange: (m: string) => void; all?: boolean }) {
  const now = today().slice(0, 7), [year, setYear] = useState(+(value || now).slice(0, 4)), ref = useRef<HTMLDivElement>(null)
  useEffect(() => { const el = ref.current?.querySelector<HTMLElement>('[aria-pressed=true]'); if (el && ref.current) ref.current.scrollLeft += el.getBoundingClientRect().left - ref.current.getBoundingClientRect().left - 60 }, [year])
  const key = (y: number, i: number) => `${y}-${String(i + 1).padStart(2, '0')}`
  const turn = (n: number) => { const y = year + n; setYear(y); if (value) { const k = `${y}-${value.slice(5)}`; onChange(k > now ? now : k) } }
  return <div className="sec" style={{ gap: 8 }}><div className="pager"><button type="button" className="btn" aria-label="השנה הקודמת" onClick={() => turn(-1)}>{year - 1}</button><b>{year}</b><button type="button" className="btn" aria-label="השנה הבאה" disabled={year >= +now.slice(0, 4)} onClick={() => turn(1)}>{year + 1}</button></div>
    <div className="months" ref={ref} role="group" aria-label="חודש">{all && <button type="button" className="chip" aria-pressed={!value} onClick={() => onChange('')}>הכול</button>}
      {MONTHS.map((t, i) => <button type="button" key={t} className="chip" aria-pressed={value === key(year, i)} disabled={key(year, i) > now} onClick={() => onChange(key(year, i))}>{t}</button>)}</div></div>
}

/** ספירת צל״ם לפי חודשים: הרשימה האחרונה של החודש, ותיקוף לכל יום */
export function ArmsScreen() {
  const { records } = useStore(), name = useName(), now = today(), [month, setMonth] = useState(now.slice(0, 7)), [err, setErr] = useState('')
  const all = [...records.values()].filter((r) => r.kind === 'report' && r.data.report_type === 'tzelem').sort((a, b) => a.on_date!.localeCompare(b.on_date!) || a.created_at.localeCompare(b.created_at))
  const days = armDays(all, month).filter((d) => d.day <= now), last = days.findLast((d) => d.r)?.r, done = days.filter((d) => d.r).length, year = month.slice(0, 4)
  const excel = () => { setErr(''); const sheets = MONTHS.map((t, i) => ({ t, k: `${year}-${String(i + 1).padStart(2, '0')}` })).filter(({ k }) => all.some((r) => r.on_date!.startsWith(k))).map(({ t, k }) => armsMonthSheet(t, armDays(all, k), name)); exportSheets(`ספירת צל״ם ${year}.xlsx`, sheets).catch((e) => { console.error(e); setErr('הייצוא נכשל. נסה שוב.') }) }
  return <><button className="btn main big" onClick={() => go('new/report?type=tzelem')}>ספירה להיום</button>
    <MonthTabs value={month} onChange={setMonth} />
    {last ? <Section title={`הספירה האחרונה, ${fmtDate(last.on_date)}`}><div className="card pad"><CountTable list={last.data.counts} /></div></Section> : <p className="empty">אין ספירות בחודש הזה.</p>}
    <Section title={`תיקוף יומי: ${done} מתוך ${days.length} ימים`}><div className="card pad"><table className="arms"><thead><tr><th>תאריך</th><th>תיקוף</th><th>שם מתקף</th><th>בחוץ</th></tr></thead><tbody>
      {days.map(({ day, r }) => <tr key={day}><td>{+day.slice(8)}.{+day.slice(5, 7)}</td><td>{r ? <button className="link" onClick={() => go('r/' + r.id)}>בוצע</button> : <span className="sub">לא בוצע</span>}</td><td>{r && name(r.created_by)}</td><td>{r && ((r.data.counts ?? []).filter((c) => c.state === 'בחוץ').length || '')}</td></tr>)}</tbody></table></div></Section>
    <Err>{err}</Err><button className="btn" disabled={!all.some((r) => r.on_date!.startsWith(year))} onClick={excel}>Excel לכל {year}, לשונית לחודש</button></>
}
