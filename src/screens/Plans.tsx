import { useEffect, useState } from 'react'
import { ApiError, call, message } from '../lib/api'
import { fmtDate, today } from '../lib/dates'
import { colValue, isDate, isFiled, MONTHS, nextRun, pastDue, runState, SHEETS, summary, type Col, type PlanRow, type SheetKey } from '../lib/plans'
import { Chips, Err, F, toast } from '../ui'

const TONE: Record<string, string> = { 'ירוק': 'ok', 'הושלם': 'ok', 'בזמן': 'ok', 'תקין': 'ok', 'נחתם': 'ok', 'צהוב': 'warn', 'בטיפול': 'warn', 'פג בתוך 30 יום': 'warn', 'אדום': 'bad', 'באיחור': 'bad', 'פג תוקף': 'bad' }
const show = (x: Col, r: PlanRow) => { const v = colValue(x, r); return v && isDate(x) ? fmtDate(v) : v }
const Tag = ({ v }: { v: string }) => (v ? <span className={'tag ' + (TONE[v] ?? '')}>{v}</span> : null)

/** תוכנית העבודה במבנה של האקסל. נטען מהשרת בכל פתיחה ולא נשמר במכשיר. */
export function PlansScreen({ only, first }: { only?: SheetKey; first?: string | null }) {
  const [rows, setRows] = useState<PlanRow[]>(), [err, setErr] = useState(''), [tab, setTab] = useState<'sum' | SheetKey>(only ?? (first && first in SHEETS ? first as SheetKey : 'projects')), [q, setQ] = useState(''), [f, setF] = useState(''), [table, setTable] = useState(false), [open, setOpen] = useState('')
  const load = () => call<PlanRow[]>('list_plan_rows', { p_year: 2027 }).then((x) => { setRows(x); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [])
  if (!rows) return err ? <Err>{err}</Err> : <p className="empty">טוען…</p>
  if (!rows.length) return <p className="empty">עוד לא הוכנסו תוכניות.</p>
  const tabs = !only && <Chips label="גיליון" options={[['sum', 'סיכום'], ...Object.entries(SHEETS).filter(([k]) => k !== 'people').map(([k, s]): [string, string] => [k, s.name])]} value={tab} onChange={(x) => { setTab(x as SheetKey); setQ(''); setF(''); setOpen('') }} />
  if (tab === 'sum') return <>{tabs}<div className="card pad wide-table"><h2>תוכנית עבודה 2027</h2><table className="sheet"><thead><tr><th>נושא</th><th>מדד</th><th>מצב</th></tr></thead><tbody>{summary(rows).map(([a, b, v]) => <tr key={b}><td>{a}</td><td>{b}</td><td><b><bdi>{v}</bdi></b></td></tr>)}</tbody></table></div></>

  if (tab === 'demos') return <>{tabs}<Err>{err}</Err><div className="sec">{rows.filter((r) => r.sheet === 'demos').map((r) => <Demo key={r.id + r.version} r={r} reload={load} />)}</div></>
  const s = SHEETS[tab], all = rows.filter((r) => r.sheet === tab), status = s.cols.find((x) => ['status', 'into'].includes(x.k) && x.options), late = (r: PlanRow) => (tab === 'routines' ? runState(r.cells) === 'באיחור' : pastDue(r))
  const list = all.filter((r) => (!f || (f === 'late' ? late(r) : r.cells[status!.k] === f)) && [r.title, r.section, ...s.cols.map((x) => show(x, r))].join(' ').includes(q.trim())), narrow = !!f || !!q.trim()
  const sections = [...new Set(list.map((r) => r.section))]
  const pick = (r: PlanRow) => { setTable(false); setQ(r.title); setOpen(r.id) }
  const one = (r: PlanRow) => <One key={r.id + r.version + (open === r.id)} r={r} start={open === r.id} reload={load} />
  return <>{tabs}{s.hint(all.length) && <p className="sub">{s.hint(all.length)}</p>}<Err>{err}</Err>
    <input type="search" aria-label="חיפוש בתוכניות" placeholder={`חיפוש ב${s.name}`} value={q} onChange={(e) => { setQ(e.target.value); setOpen('') }} />
    {status && <Chips label={status.label} options={[['', `הכול (${all.length})`], ...status.options!.map((x): [string, string] => [x, x]), ['late', tab === 'routines' ? 'באיחור' : 'עבר היעד']]} value={f} onChange={setF} />}
    <button className="btn" onClick={() => setTable(!table)}>{table ? 'תצוגת רשימה' : 'תצוגת טבלה, כמו באקסל'}</button>
    {table ? <div className="card wide-table" tabIndex={0} role="region" aria-label={s.name}><table className="sheet"><thead><tr><th>#</th><th>{s.title}</th>{s.cols.map((x) => <th key={x.k}>{x.label}</th>)}</tr></thead>
      {sections.map((t) => <tbody key={t}>{t && <tr className="sect"><th colSpan={s.cols.length + 2}>{t} · {list.filter((r) => r.section === t).length} {s.unit}</th></tr>}
        {list.filter((r) => r.section === t).map((r) => <tr key={r.id}><td>{r.n}</td><td><button className="link" onClick={() => pick(r)}>{r.title}</button></td>{s.cols.map((x) => <td key={x.k}>{TONE[colValue(x, r)] ? <Tag v={colValue(x, r)} /> : show(x, r)}</td>)}</tr>)}</tbody>)}</table></div>
      : sections.map((t) => { const l = list.filter((r) => r.section === t); return t ? <details key={tab + t + narrow} className="card pad" open={narrow}><summary><span>{t} <span className="sub">· {l.length} {s.unit}</span></span></summary><div className="sec">{l.map(one)}</div></details> : <div key={tab} className="card pad"><div className="sec">{l.map(one)}</div></div> })}
    {!list.length && <p className="empty">אין שורות שמתאימות.</p>}</>
}

/** שורות מהתוכנית שמוצגות במסך אחר. למי שאין הרשאה לא מוצג כלום. */
function usePlan(pick: (r: PlanRow) => boolean) {
  const [rows, setRows] = useState<PlanRow[]>(), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const load = () => call<PlanRow[]>('list_plan_rows', { p_year: 2027 }).then((x) => { setRows(x.filter(pick)); setErr('') }, (e) => { if (!(e instanceof ApiError && e.code === 'DENIED')) setErr(message(e)) })
  useEffect(() => { void load() }, [])
  const put = async (r: PlanRow, cells: Record<string, string>, done: string) => { setBusy(true); setErr(''); try { await call('save_plan_row', { p_id: r.id, p_base: r.version, p_cells: cells }); toast(done); await load() } catch (e) { const t = message(e); if (e instanceof ApiError && e.code === 'CONFLICT') await load(); setErr(t) } finally { setBusy(false) } }
  return { rows, err, busy, put }
}

const RUNS = { 'יומי': ['דוחות יומיים', (r: PlanRow) => r.cells.into === 'דוח' && r.cells.every === 'יומי'], 'דוח': ['דוחות קבועים', (r: PlanRow) => r.cells.into === 'דוח' && r.cells.every !== 'יומי'], 'מדד': ['מדדים קבועים', (r: PlanRow) => r.cells.into === 'מדד'] } as const
/** השגרות מהתוכנית לפי המקום שלהן: דוחות יומיים, דוחות או מדדים. לכל אחת שני תאריכים, מתי בוצעה ומתי הבאה. */
export function Runs({ into }: { into: keyof typeof RUNS }) {
  const [title, pick] = RUNS[into], { rows, err, busy, put } = usePlan((r) => r.sheet === 'routines' && pick(r))
  if (!rows?.length) return err ? <Err>{err}</Err> : null
  const late = rows.filter((r) => runState(r.cells) === 'באיחור').length
  return <section className="sec runs"><h2>{title} ({rows.length}) {late > 0 && <span className="tag bad">{late} באיחור</span>}</h2><Err>{err}</Err>
    <div className="card">{rows.map((r) => <div key={r.id} className="row"><span className="grow"><b>{r.title}</b>
      <span className="sub">{[r.cells.every, r.cells.owner].filter(Boolean).join(' · ')}</span><br /><span className="sub">בוצע לאחרונה: {r.cells.last ? fmtDate(r.cells.last) : 'עוד לא'}</span>{r.cells.last && <><br /><span className="sub">המועד הבא: {fmtDate(nextRun(r.cells))}</span></>}</span><Tag v={runState(r.cells)} />
      {r.cells.auto ? <span className="sub">מתעדכן לבד</span> : r.cells.last !== today() && <button className="btn" disabled={busy} onClick={() => void put(r, { last: today() }, 'סומן שבוצע היום')}>בוצע היום</button>}</div>)}</div></section>
}

/** המדדים החודשיים: בוחרים חודש וממלאים. filed: רק מה שמסמנים אם הוגש, ומוצג עם הדוחות. */
export function Monthly({ filed }: { filed: boolean }) {
  const { rows, err, busy, put } = usePlan((r) => r.sheet === 'metrics' && isFiled(r.cells) === filed), now = today(), [n, setN] = useState(now < '2027' ? 1 : now > '2028' ? 12 : Number(now.slice(5, 7))), k = 'm' + n
  if (!rows?.length) return err ? <Err>{err}</Err> : null
  const total = SHEETS.metrics.cols.find((x) => x.k === 'year')!
  return <section className="sec monthly"><h2>{filed ? 'דוחות חודשיים' : 'מדדים חודשיים'} ({rows.length})</h2>
    <div className="pager"><button className="btn" disabled={n === 1} onClick={() => setN(n - 1)}>הקודם</button><b>{MONTHS[n - 1]} 2027</b><button className="btn" disabled={n === 12} onClick={() => setN(n + 1)}>הבא</button></div><Err>{err}</Err>
    <div className="card">{rows.map((r) => <Month key={r.id + r.version + k} r={r} k={k} total={colValue(total, r)} busy={busy} put={put} />)}</div></section>
}
function Month({ r, k, total, busy, put }: { r: PlanRow; k: string; total: string; busy: boolean; put: (r: PlanRow, c: Record<string, string>, done: string) => Promise<void> }) {
  const was = r.cells[k] ?? '', [v, setV] = useState(was), info = [r.cells.goal && `יעד: ${r.cells.goal}`, total && `שנתי: ${total}`].filter(Boolean).join(' · ')
  return <div className="row"><span className="grow"><b>{r.title}</b>{info && <span className="sub">{info}</span>}</span>
    {isFiled(r.cells) ? <div className="btns">{['הוגש', 'לא הוגש'].map((x) => <button key={x} className={'btn' + (was === x ? ' main' : '')} aria-pressed={was === x} disabled={busy} onClick={() => void put(r, { [k]: was === x ? '' : x }, 'הסימון נשמר')}>{x}</button>)}</div>
      : <><input aria-label={r.title} inputMode="decimal" maxLength={12} style={{ width: 90 }} value={v} onChange={(e) => setV(e.target.value.replace(/[^\d.-]/g, ''))} />{v !== was && <button className="btn main" disabled={busy} onClick={() => void put(r, { [k]: v }, 'המדד נשמר')}>שמור</button>}</>}</div>
}

/** דמ״ץ: נושא וסטטוס, פתוחים לעדכון בלי לחיצה נוספת */
function Demo({ r, reload }: { r: PlanRow; reload: () => Promise<void> }) {
  const was = { topic: r.cells.topic ?? '', status: r.cells.status ?? '' }, [v, set] = useState(was), [err, setErr] = useState(''), [busy, setBusy] = useState(false), changed = v.topic !== was.topic || v.status !== was.status
  const save = async () => { setBusy(true); setErr(''); try { await call('save_plan_row', { p_id: r.id, p_base: r.version, p_cells: v }); toast('הדמ״ץ נשמר'); await reload() } catch (e) { setErr(message(e)); if (e instanceof ApiError && e.code === 'CONFLICT') { toast(message(e)); await reload() } } finally { setBusy(false) } }
  return <fieldset className="card pad" aria-label={r.title}><b>{r.title}</b>
    <div className="two"><F label="נושא"><input maxLength={300} value={v.topic} onChange={(e) => set({ ...v, topic: e.target.value })} /></F><F label="סטטוס"><input maxLength={300} value={v.status} onChange={(e) => set({ ...v, status: e.target.value })} /></F></div>
    <Err>{err}</Err>{changed && <button className="btn main" disabled={busy} onClick={() => void save()}>שמור</button>}</fieldset>
}

function One({ r, start, reload }: { r: PlanRow; start: boolean; reload: () => Promise<void> }) {
  const s = SHEETS[r.sheet], edit = s.cols.filter((x) => !['fix', 'calc'].includes(x.kind)), [v, set] = useState(() => Object.fromEntries(edit.map((x) => [x.k, r.cells[x.k] ?? '']))), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const save = async () => { setBusy(true); setErr(''); try { await call('save_plan_row', { p_id: r.id, p_base: r.version, p_cells: v }); toast('השורה נשמרה'); await reload() } catch (e) { setErr(message(e)); if (e instanceof ApiError && e.code === 'CONFLICT') { toast(message(e)); await reload() } } finally { setBusy(false) } }
  const put = (k: string) => (x: string) => set({ ...v, [k]: x }), facts = s.cols.filter((x) => ['fix', 'calc'].includes(x.kind)).map((x) => [x.label, show(x, r)]).filter(([, x]) => x)
  const state = r.sheet === 'people' || r.sheet === 'routines' ? colValue(s.cols.find((x) => x.k === 'state')!, r) : r.cells.status ?? '', sub = [r.cells.into && `נכנס ל${r.cells.into === 'מדד' ? 'מדדים' : 'דוחות'}`, r.cells.every, r.sheet === 'people' ? r.cells.coi && `ניגוד עניינים: ${r.cells.coi}` : r.cells.lead || r.cells.owner, r.cells.due && fmtDate(r.cells.due), r.sheet === 'metrics' && r.cells.goal].filter(Boolean).join(' · ')
  const field = (x: Col) => {
    const o = x.options ?? (x.kind === 'month' && isFiled(r.cells) ? ['הוגש', 'לא הוגש'] : undefined)
    if (o) return <Chips key={x.k} label={x.label} options={o.map((y) => [y, y])} value={v[x.k]} onChange={(y) => put(x.k)(y === v[x.k] ? '' : y)} />
    return <F key={x.k} label={x.label}>{x.kind === 'long' ? <textarea rows={2} maxLength={1000} value={v[x.k]} onChange={(e) => put(x.k)(e.target.value)} /> : x.kind === 'date' ? <input type="date" min="2020-01-01" max="2099-12-31" value={v[x.k]} onChange={(e) => put(x.k)(e.target.value)} />
      : x.kind === 'num' || x.kind === 'month' ? <input inputMode={x.kind === 'num' ? 'numeric' : 'decimal'} maxLength={12} value={v[x.k]} onChange={(e) => put(x.k)(e.target.value.replace(x.kind === 'num' ? /\D/g : /[^\d.-]/g, ''))} /> : <input maxLength={300} value={v[x.k]} onChange={(e) => put(x.k)(e.target.value)} />}</F>
  }
  return <details className="plan" open={start || undefined}><summary><span>{r.n}. {r.title} <Tag v={state} />{r.cells.urgent && <span className="tag bad">{r.cells.urgent}</span>}{pastDue(r) && <span className="tag bad">עבר היעד</span>}{sub && <span className="sub"> {sub}</span>}</span></summary>
    <div className="sec" style={{ gap: 14 }}>{facts.length > 0 && <dl>{facts.map(([k, x]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{x}</dd></div>)}</dl>}
      {r.sheet === 'metrics' ? <div className={isFiled(r.cells) ? 'sec' : 'two'}>{edit.map(field)}</div> : edit.map(field)}
      <Err>{err}</Err><button className="btn main" disabled={busy} onClick={() => void save()}>שמור</button></div></details>
}
