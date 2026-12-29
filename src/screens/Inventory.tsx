import { useRef, useState, type FormEvent } from 'react'
import { addDays, fmtDate, fmtTime, today } from '../lib/dates'
import { applyMove, exportOrder, exportStock, movesFor, needsQty, orderFrom, orderText, type OrderLine } from '../lib/inventory'
import { available, isShort, MOVES, shortText } from '../lib/metrics.ts'
import { access, canCreate, canDelete, has, isCheckDue, KINDS, matches, place, teamChoice } from '../lib/model'
import { diffPatch } from '../lib/merge'
import { noteExport, save, useStore } from '../lib/store'
import type { Patch, Rec, RecordData } from '../lib/types'
import { moved } from '../lib/week.ts'
import { back, go } from '../nav'
import { PhotoPicker } from '../Photos'
import { ScanButton } from '../Scan'
import { Check, Chips, DraftNote, Err, F, Pick, RecList, Section, Status, toast, toggle, useDraft, useMeta, useName } from '../ui'
import { RecHistory } from './RecordView'
import { Photos } from './Textile'

const TYPES: [string, string][] = [['fixed', 'קבוע'], ['consumable', 'משתנה']]
const byTitle = (a: Rec, b: Rec) => a.title.localeCompare(b.title, 'he', { numeric: true })
const cats = (l: Rec[]) => [...new Set(l.map((r) => r.data.category || 'בלי קטגוריה'))].sort((a, b) => a.localeCompare(b, 'he'))
/** אילו קטגוריות פתוחות בכל מחלקה, כדי שחזרה מפריט תחזיר לאותו מקום */
const opened = new Map<string, string[]>()
const saved = (m: string) => toast(navigator.onLine ? m : m + '. יישלח כשיחזור החיבור.')

export function useStock() {
  const all = [...useStore().records.values()]
  return { items: all.filter((r) => r.kind === 'inventory').sort(byTitle), moves: all.filter((r) => r.kind === 'move').sort((a, b) => b.on_date!.localeCompare(a.on_date!) || b.created_at.localeCompare(a.created_at)) }
}

export function InventoryScreen({ query }: { query: URLSearchParams }) {
  const { items, moves } = useStock(), m = useMeta(), name = useName(), admin = has(m, 'inventory')
  const [f, setF] = useState({ q: '', cat: '', type: '', status: '', store: '', team: '', ...Object.fromEntries(query) }), upd = (p: Partial<typeof f>) => setF({ ...f, ...p })
  // מחלקות: מי שאחראי על המלאי רואה את כולן, גם ריקות. כל השאר רואים רק מחלקות שיש להם בהן פריטים.
  const used = items.filter((r) => r.status !== 'retired'), of = (id: string) => used.filter((r) => (r.team_id ?? 'none') === id)
  const teams = [...m.teams.filter((t) => t.active || of(t.id).length).map((t) => ({ id: t.id, name: t.name })), { id: 'none', name: 'ללא מחלקה' }].map((t) => ({ ...t, list: of(t.id) })).filter((t) => t.list.length || (admin && t.id !== 'none'))
  const team = f.team || (!admin && teams.length === 1 ? teams[0].id : ''), here = team === 'all' ? items : team ? items.filter((r) => (r.team_id ?? 'none') === team) : items
  const flat = !!(f.q || f.cat || f.type || f.status || f.store) || team === 'all'
  const found = here.filter((r) => (!f.cat || (r.data.category || 'בלי קטגוריה') === f.cat) && (!f.type || r.data.type === f.type) && (f.status ? r.status === f.status : r.status !== 'retired' || !!f.q)
    && (!f.store || r.data.store === f.store) && matches(r, f.q, name))
  const short = items.filter(isShort).length, asks = moves.filter((r) => r.status === 'requested'), checks = items.filter((r) => isCheckDue(r, addDays(today(), m.settings.inventory.value.check_days))).length
  const scan = (code: string) => { const hit = items.filter((r) => r.data.sku === code); if (hit.length === 1) go('r/' + hit[0].id); else { upd({ q: code }); if (!hit.length) toast('אין פריט עם המספר הזה') } }
  return <>
    <div className="search-row"><input type="search" aria-label="חיפוש במלאי" placeholder='שם, מק"ט, מספר סידורי, מיקום' value={f.q} onChange={(e) => upd({ q: e.target.value })} /><ScanButton onCode={scan} /></div>
    <div className="tiles light">
      <button className={'tile' + (short ? ' hot' : '')} onClick={() => go('shortages')}><b>{short}</b>חוסרים</button>
      <button className="tile" onClick={() => go('checks')}><b>{checks}</b>בדיקות קרובות</button>
      <button className="tile" onClick={() => go('list/move')}><b>{asks.length}</b>בקשות פתוחות</button>
    </div>
    {canCreate(m, 'inventory') && <button className="btn main big" onClick={() => go('new/inventory' + (m.teams.some((t) => t.id === team) ? '?team=' + team : ''))}>פריט חדש</button>}
    {!team && !flat ? <Section title="מחלקות"><div className="card">{teams.map((t) => { const n = t.list.filter(isShort).length
      return <button key={t.id} className="row" onClick={() => go('list/inventory?team=' + t.id)}><span className="grow"><b>{t.name}</b><span className="sub">{!t.list.length ? 'עוד אין פריטים' : t.list.length === 1 ? 'פריט אחד' : `${t.list.length} פריטים`}</span></span>{n > 0 && <span className="tag bad">{n === 1 ? 'חוסר אחד' : `${n} חוסרים`}</span>}</button> })}
      {teams.length > 1 && <button className="row" onClick={() => go('list/inventory?team=all')}><span className="grow"><b>כל המלאי</b><span className="sub">{used.length} פריטים</span></span></button>}{!teams.length && <p className="empty">עוד אין פריטים במלאי.</p>}</div></Section> : <>
    {teams.length > 1 && <Chips label="מחלקה" options={[...teams.map((t): [string, string] => [t.id, t.name]), ['all', 'הכול']]} value={team} onChange={(t) => (f.q ? upd({ team: t, cat: '' }) : go('list/inventory?team=' + t, true))} />}
    <Chips label="סוג ציוד" options={[['', 'הכול'], ...TYPES]} value={f.type} onChange={(type) => upd({ type })} />
    <details open={!!(f.cat || f.status || f.store)}><summary>סינון נוסף</summary><div className="two">
      <Pick label="קטגוריה" value={f.cat} onChange={(cat) => upd({ cat })} empty="הכול" options={cats(here).map((x) => [x, x])} />
      <Pick label="מצב" value={f.status} onChange={(status) => upd({ status })} empty="כל מה שבשימוש" options={Object.entries(KINDS.inventory.statuses)} />
      <Pick label="מחסן" value={f.store} onChange={(store) => upd({ store })} empty="כל המחסנים" options={[...new Set(items.map((r) => r.data.store).filter((x): x is string => !!x))].sort().map((x) => [x, x])} />
    </div></details>
    {flat || !found.length ? <Section title={`פריטים (${found.length})`}><RecList items={found} empty={here.length ? 'אין פריט שמתאים לחיפוש.' : 'עוד אין פריטים במחלקה הזאת.'} /></Section>
      : <Section title={`${teams.find((t) => t.id === team)?.name ?? 'פריטים'} (${found.length})`}><Groups key={team} id={team} items={found} /></Section>}
    {found.length > 0 && <div className="btns">
      <button className="btn" onClick={() => exportStock(found, moves.filter((x) => found.some((r) => r.id === x.data.item)), name, `דוח מלאי ${today()}.xlsx`).catch((e) => { console.error(e); toast('הייצוא נכשל. נסה שוב.') })}>דוח מלאי ל-Excel</button>
      <button className="btn" onClick={() => go('print/stock')}>דוח מלאי ל-PDF</button></div>}</>}
  </>
}

function Groups({ id, items }: { id: string; items: Rec[] }) {
  const all = cats(items), [open, setOpen] = useState(() => opened.get(id) ?? (items.length <= 20 ? all : [])), flip = (c: string) => { const x = toggle(open, c); opened.set(id, x); setOpen(x) }
  return <div className="card pad">{all.map((c) => { const l = items.filter((r) => (r.data.category || 'בלי קטגוריה') === c)
    return <div key={c} className="cgroup"><button type="button" className="ghead" aria-expanded={open.includes(c)} onClick={() => flip(c)}><b>{c}</b><span className="tag">{l.length}</span></button>{open.includes(c) && <RecList items={l} empty="" />}</div> })}</div>
}

export function ChecksScreen() {
  const { items } = useStock(), days = useMeta().settings.inventory.value.check_days, now = today()
  const due = items.filter((r) => isCheckDue(r, addDays(now, days))).sort((a, b) => a.data.next_check!.localeCompare(b.data.next_check!)), late = due.filter((r) => r.data.next_check! < now)
  const none = items.filter((r) => r.data.type === 'fixed' && r.status !== 'retired' && !r.data.next_check)
  return <>
    {late.length > 0 && <Section title={`המועד עבר (${late.length})`}><RecList items={late} empty="" /></Section>}
    <Section title={`ב-${days} הימים הקרובים`}><RecList items={due.filter((r) => !late.includes(r))} empty="אין בדיקות קרובות." /></Section>
    {none.length > 0 && <Section title={`ציוד קבוע בלי מועד בדיקה (${none.length})`}><RecList items={none} empty="" /></Section>}
    <button className="btn" onClick={() => go('print/checks')}>דוח בדיקות ל-PDF</button>
  </>
}

export function ShortScreen() {
  const { items } = useStock(), m = useMeta(), short = items.filter(isShort)
  const d = useDraft<{ order: OrderLine[] | null }>('order', () => ({ order: null })), order = d.value.order, set = (id: string, p: Partial<OrderLine>) => d.set({ order: order!.map((x) => (x.id === id ? { ...x, ...p } : x)) })
  const on = order?.filter((x) => x.on && x.qty > 0) ?? []
  const share = async () => { const text = 'רשימת הזמנה\n' + orderText(on); try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); toast('הרשימה הועתקה') } } catch { /* המשתמש ביטל */ } }
  const task = async () => {
    const id = crypto.randomUUID()
    try { await save(id, { kind: 'task', title: `הזמנת ציוד, ${on.length} פריטים`, body: orderText(on), status: 'open', team_id: m.me.team_id, assignees: [m.me.id], data: { priority: 'normal' } }, null) } catch { return toast('לא הצלחנו לשמור במכשיר. נסה שוב.') }
    d.done(); saved('נוצרה משימת הזמנה'); go('r/' + id)
  }
  if (order) return <>
    <p>בחר מה להזמין ותקן את הכמויות.</p>
    <div className="card">{order.map((x) => <div key={x.id} className="row order"><Check label={x.title} checked={x.on} onChange={(v) => set(x.id, { on: v })} /><span className="sub">{[x.sku, x.why].filter(Boolean).join(' · ')}</span>
      <label><input type="number" inputMode="decimal" min={0} step="any" aria-label={`כמות להזמנה, ${x.title}`} value={x.qty} disabled={!x.on} onChange={(e) => set(x.id, { qty: +e.target.value })} />{x.unit}</label></div>)}</div>
    <button className="btn main big" disabled={!on.length} onClick={share}>שלח או העתק רשימה</button>
    <div className="btns"><button className="btn" disabled={!on.length} onClick={() => go('print/order')}>PDF</button><button className="btn" disabled={!on.length} onClick={() => exportOrder(on, `הזמנה ${today()}.xlsx`).catch(() => toast('הייצוא נכשל. נסה שוב.'))}>Excel</button>
      {canCreate(m, 'task') && <button className="btn" disabled={!on.length} onClick={task}>שמור כמשימה</button>}</div>
    <button className="btn" onClick={d.reset}>חזרה לחוסרים</button>
  </>
  return <><RecList items={short} empty="אין חוסרים. כל הפריטים תקינים ומעל המינימום." />
    {short.length > 0 && <button className="btn main big" onClick={() => d.set({ order: orderFrom(short) })}>צור רשימת הזמנה</button>}</>
}

export function MoveRow({ r, link }: { r: Rec; link?: boolean }) {
  const name = useName(), m = useMeta(), it = useStore().records.get(r.data.item!), ask = r.status === 'requested', ok = ask && it && access(m, it) === 'full'
  const decide = (status: string, msg: string) => save(r.id, { status }, r).then(() => saved(msg), () => toast('לא הצלחנו לשמור במכשיר. נסה שוב.'))
  const to = r.data.type === 'out' && r.data.holder ? `אל ${name(r.data.holder)}` : r.data.type === 'transfer' ? `אל ${place(r.data)}` : r.data.type === 'state' && r.data.after ? KINDS.inventory.statuses[r.data.after.status!] : ''
  return <div className="row" style={{ flexWrap: 'wrap' }}><span className="grow"><b>{MOVES[r.data.type!]}{link && ': '}{link && <button className="link" onClick={() => go('r/' + r.data.item)}>{r.title}</button>}</b>
    <span className="sub">{[moved(r) || (ask && r.data.qty != null ? `כמות ${r.data.qty}` : ''), to, name(r.created_by), fmtDate(r.on_date), r.body].filter(Boolean).join(' · ')}</span></span>
    <Status r={r} />
    {ok && <div className="btns" style={{ width: '100%' }}><button className="btn main" onClick={() => decide('applied', 'התנועה אושרה')}>אשר</button><button className="btn" onClick={() => decide('rejected', 'הבקשה נדחתה')}>דחה</button></div>}</div>
}
export function MovesScreen() {
  const { moves } = useStock(), [type, setType] = useState(''), [n, setN] = useState(50), list = moves.filter((r) => r.status !== 'requested' && (!type || r.data.type === type)), asks = moves.filter((r) => r.status === 'requested')
  return <>
    {asks.length > 0 && <Section title={`ממתינות לאישור (${asks.length})`}><div className="card">{asks.map((r) => <MoveRow key={r.id} r={r} link />)}</div></Section>}
    <Pick label="סוג תנועה" value={type} onChange={setType} empty="הכול" options={Object.entries(MOVES)} />
    <div className="card">{list.slice(0, n).map((r) => <MoveRow key={r.id} r={r} link />)}{!list.length && <p className="empty">אין תנועות.</p>}{list.length > n && <button className="row link" onClick={() => setN(n + 50)}>הצג עוד</button>}</div>
  </>
}

export function ItemView({ r }: { r: Rec }) {
  const m = useMeta(), name = useName(), { pending } = useStore(), { moves } = useStock(), p = pending.get(r.id), d = r.data, full = access(m, r) === 'full', [asking, setAsking] = useState(false)
  const mine = moves.filter((x) => x.data.item === r.id), locked = mine.some((x) => !x.data.opening)
  const facts = ([['סוג ציוד', TYPES.find(([k]) => k === d.type)?.[1]], ['מק"ט / סידורי', d.sku && <span className="ltr">{d.sku}</span>], ['קטגוריה', d.category], ['מיקום', place(d)], ['אחראי', r.assignees.map(name).join(', ')], ['מחזיק עכשיו', d.type === 'fixed' && (d.holder ? name(d.holder) : 'במחסן')],
    ['בתיקון', d.repair || ''], ['מינימום', d.type === 'consumable' && d.min_qty], ['נבדק לאחרונה', fmtDate(d.last_check)], ['בדיקה הבאה', d.next_check && <span className={d.next_check < today() ? 'late' : ''}>{fmtDate(d.next_check)}</span>], ['צוות', m.teams.find((t) => t.id === r.team_id)?.name], ['הערות', r.body]] as [string, React.ReactNode][])
    .filter(([, v]) => v !== '' && v != null && v !== false)
  return <>
    {p && p.state !== 'pending' && <div className="note bad"><span>{p.error ?? 'מישהו אחר שינה את הפריט במקביל.'}</span><button className="btn" onClick={() => go('sync')}>טפל עכשיו</button></div>}
    <div className="card pad">
      {!!d.photos?.length && <Photos r={r} />}
      <div><h1>{r.title}</h1><p className="chips" style={{ marginTop: 8 }}><span className={'tag ' + r.status}>{KINDS.inventory.statuses[r.status]}</span>{isShort(r) && r.status === 'ok' && <span className="tag bad">{shortText(r)}</span>}{r.sensitive && <span className="tag bad">מידע רגיש</span>}</p></div>
      <div><span className="big-num">{available(r)}</span> <b>{d.unit}</b></div>
      <dl>{facts.map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    </div>
    {r.status !== 'retired' && r.version > 0 && <MoveForm r={r} full={full} />}
    {full && <div className="btns"><button className="btn" onClick={() => go(`r/${r.id}/edit`)}>עריכת פרטים ומצב</button>{canDelete(m, r) && !locked && <button className="btn danger" onClick={() => setAsking(true)}>מחיקה</button>}</div>}
    {asking && <div className="note bad"><span>למחוק את "{r.title}"? המנהל יוכל לשחזר מיומן הביקורת.</span><div className="btns"><button className="btn danger" onClick={() => { save(r.id, { deleted: true }, r).catch(() => toast('לא הצלחנו לשמור במכשיר. נסה שוב.')); go('list/inventory', true) }}>מחק</button><button className="btn" onClick={() => setAsking(false)}>השאר</button></div></div>}
    <Section title={`היסטוריית תנועות וטיפולים (${mine.length})`}><div className="card">{mine.map((x) => <MoveRow key={x.id} r={x} />)}{!mine.length && <p className="empty">עוד אין תנועות.</p>}</div></Section>
    <p className="sub">נוצר על ידי {name(r.created_by)}, {fmtTime(r.created_at)}. עודכן על ידי {name(r.updated_by)}, {fmtTime(r.updated_at)}.</p>
    {r.version > 0 && <RecHistory id={r.id} />}
  </>
}

function MoveForm({ r, full }: { r: Rec; full: boolean }) {
  const m = useMeta(), kinds = movesFor(r), fixed = r.data.type === 'fixed'
  const d = useDraft('move-' + r.id, () => ({ type: kinds[0], qty: fixed ? 1 : null as number | null, body: '', holder: m.me.id, store: r.data.store ?? '', shelf: r.data.shelf ?? '', cabinet: r.data.cabinet ?? '', next: '', condition: r.status })), v = d.value, [err, setErr] = useState('')
  const type = kinds.includes(v.type) ? v.type : kinds[0], qty = needsQty(r, type)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('')
    if (qty && (v.qty === null || (type === 'count' ? v.qty < 0 : v.qty <= 0))) return setErr('חסרה כמות.')
    if (((type === 'out' && !fixed) || type === 'repair_out') && v.qty! > available(r)) return setErr(`זמינים רק ${available(r)}.`)
    if (type === 'scrap' && v.qty! > (r.data.qty ?? 0)) return setErr(`במלאי יש רק ${r.data.qty}.`)
    if (!v.body.trim()) return setErr('חסרה סיבה. כתוב בכמה מילים למה.')
    const data: RecordData = { item: r.id, type, ...(qty && { qty: v.qty }), ...(type === 'out' && fixed && { holder: v.holder }), ...(type === 'transfer' && { store: v.store.trim(), shelf: v.shelf.trim(), cabinet: v.cabinet.trim() }), ...(type === 'service' && { next_check: v.next || null, condition: v.condition }) }
    if (type === 'transfer' && place(data) === place(r.data)) return setErr('המיקום החדש זהה לקיים.')
    try { await save(crypto.randomUUID(), { kind: 'move', title: r.title, body: v.body.trim(), status: full ? 'applied' : 'requested', on_date: today(), team_id: r.team_id, data }, null) } catch { return setErr('לא הצלחנו לשמור במכשיר. נסה שוב.') }
    d.reset(); saved(full ? 'התנועה נרשמה' : 'הבקשה נשלחה לאישור')
  }
  const after = full && qty && v.qty !== null && type !== 'repair_out' && type !== 'repair_in' ? applyMove(r, { ...r, data: { type, qty: v.qty } }).data.qty : null
  return <form className="card pad" onSubmit={submit}><h2>{full ? 'תנועה חדשה' : 'בקשה לתנועה'}</h2>
    {!full && <p className="sub">הכמות תתעדכן אחרי שמורשה מלאי יאשר.</p>}
    <Chips label="מה קרה" options={kinds.map((k) => [k, MOVES[k]])} value={type} onChange={(t) => { setErr(''); d.set({ type: t }) }} />
    {qty && <fieldset className="f"><legend>{type === 'count' ? 'כמה יש בפועל' : 'כמות'}</legend><div className="step">
      <button type="button" className="btn" aria-label="פחות" onClick={() => d.set({ qty: Math.max(0, (v.qty ?? 0) - 1) })}>−</button>
      <input type="number" inputMode="decimal" min={0} step="any" aria-label="כמות" value={v.qty ?? ''} onChange={(e) => d.set({ qty: e.target.value === '' ? null : +e.target.value })} />
      <button type="button" className="btn" aria-label="יותר" onClick={() => d.set({ qty: (v.qty ?? 0) + 1 })}>+</button></div>{after != null && after >= 0 && <small>אחרי העדכון יהיו {after} {r.data.unit}</small>}</fieldset>}
    {type === 'out' && fixed && <Pick label="מי לוקח" value={v.holder} onChange={(holder) => d.set({ holder })} options={m.people.filter((p) => p.active).map((p) => [p.id, p.full_name])} />}
    {type === 'transfer' && <Place v={v} set={d.set} />}
    {type === 'service' && <><Pick label="מצב אחרי הבדיקה" value={v.condition} onChange={(condition) => d.set({ condition })} options={Object.entries(KINDS.inventory.statuses)} /><F label="מועד הבדיקה הבאה"><input type="date" min={today()} value={v.next} onChange={(e) => d.set({ next: e.target.value })} /></F></>}
    <F label={type === 'service' ? 'מה נבדק או טופל' : 'סיבה'}><input value={v.body} maxLength={300} onChange={(e) => d.set({ body: e.target.value })} /></F>
    <Err>{err}</Err><button className="btn main big">{full ? 'רשום תנועה' : 'שלח לאישור'}</button></form>
}
function Place({ v, set }: { v: { store: string; shelf: string; cabinet: string }; set: (p: { store?: string; shelf?: string; cabinet?: string }) => void }) {
  const { items } = useStock()
  return <div className="three"><F label="מחסן"><input list="stores" value={v.store} onChange={(e) => set({ store: e.target.value })} /></F><datalist id="stores">{[...new Set(items.map((r) => r.data.store).filter(Boolean))].map((x) => <option key={x} value={x!} />)}</datalist>
    <F label="מדף"><input value={v.shelf} onChange={(e) => set({ shelf: e.target.value })} /></F><F label="ארון"><input value={v.cabinet} onChange={(e) => set({ cabinet: e.target.value })} /></F></div>
}

type V = Pick<Rec, 'title' | 'body' | 'status' | 'team_id' | 'assignees' | 'shared_with' | 'sensitive' | 'data'> & { id: string; seen: Rec | null }
export function InventoryForm({ rec, team }: { rec?: Rec; team?: string | null }) {
  const m = useMeta(), me = m.me, { items } = useStock(), admin = has(m, 'inventory')
  const d = useDraft<V>(rec ? 'edit-' + rec.id : 'new-inventory', () => rec ? { ...rec, seen: rec } : { id: crypto.randomUUID(), seen: null, title: '', body: '', status: 'ok', team_id: team && teamChoice(m, admin, null).some(([t]) => t === team) ? team : me.team_id, assignees: [me.id], shared_with: [], sensitive: false, data: { type: 'consumable', qty: null, unit: 'יחידות' } })
  const v = d.value, [err, setErr] = useState(''), live = useRef(v.data), data = (p: RecordData) => { live.current = { ...live.current, ...p }; d.set({ data: live.current }) }, fixed = v.data.type === 'fixed'
  live.current = v.data
  if (rec ? access(m, rec) !== 'full' : !canCreate(m, 'inventory')) return <Err>רק מורשה מלאי יכול לערוך פריטים.</Err>
  const people = m.people.filter((p) => p.active || v.assignees.includes(p.id)), twin = v.data.sku?.trim() && items.find((r) => r.id !== v.id && r.data.sku === v.data.sku!.trim())
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('')
    if (!v.title.trim()) return setErr('חסר שם הפריט.')
    if (!v.seen && !v.data.photos?.length) return setErr('חסרה תמונה. צלם את הפריט.')
    if (!v.seen && v.data.qty == null) return setErr('חסרה כמות במלאי.')
    const after: Patch = { title: v.title.trim(), body: v.body, status: v.status, team_id: v.team_id, assignees: v.assignees, shared_with: v.shared_with, sensitive: v.sensitive, data: { ...v.data, sku: v.data.sku?.trim() } }
    const patch = v.seen ? diffPatch(v.seen, after) : { ...after, kind: 'inventory' as const }
    if (v.seen && !Object.keys(patch).length) { d.done(); return back() }
    try { await save(v.id, patch, v.seen) } catch { return setErr('לא הצלחנו לשמור במכשיר. נסה שוב. הטיוטה לא נמחקה.') }
    d.done(); saved('הפריט נשמר'); if (v.seen) back(); else go('r/' + v.id, true)
  }
  return <form className="sec" style={{ gap: 16 }} onSubmit={submit}><DraftNote d={d} />
    <div className="card pad">
      <PhotoPicker rec={v.id} data={v.data} onData={data} label="תמונת הפריט" max={4} />
      <F label="שם הפריט"><input value={v.title} maxLength={200} onChange={(e) => d.set({ title: e.target.value })} /></F>
      <Chips label="סוג ציוד" options={[['fixed', 'קבוע: מכשיר או כלי שנשאר'], ['consumable', 'משתנה: נגמר או נשחק']]} value={v.data.type ?? ''} onChange={(type) => data({ type })} />
      <div className="search-row"><F label={'מק"ט או מספר סידורי'}><input className="ltr" value={v.data.sku ?? ''} onChange={(e) => data({ sku: e.target.value })} /></F><ScanButton onCode={(sku) => data({ sku })} /></div>
      {twin && <div className="note"><span>המספר הזה כבר רשום על "{twin.title}".</span><button type="button" className="btn" onClick={() => go('r/' + twin.id)}>פתח אותו</button></div>}
      <Chips label="קטגוריה" options={[...new Set([...items.filter((r) => v.team_id && r.team_id === v.team_id).map((r) => r.data.category), v.data.category, ...m.settings.inventory_categories.value].filter((x): x is string => !!x))].map((x) => [x, x])} value={v.data.category ?? ''} onChange={(category) => data({ category })} />
      <div className="two">
        {!v.seen && <F label="כמות במלאי"><input type="number" inputMode="decimal" min={0} step="any" value={v.data.qty ?? ''} onChange={(e) => data({ qty: e.target.value === '' ? null : +e.target.value })} /></F>}
        <F label="יחידת מידה"><input value={v.data.unit ?? ''} onChange={(e) => data({ unit: e.target.value })} /></F>
        {!fixed && <F label="התראה מתחת לכמות"><input type="number" inputMode="decimal" min={0} step="any" value={v.data.min_qty ?? ''} onChange={(e) => data({ min_qty: e.target.value === '' ? null : +e.target.value })} /></F>}
        {fixed && <><F label="בדיקה אחרונה"><input type="date" value={v.data.last_check ?? ''} onChange={(e) => data({ last_check: e.target.value || null })} /></F><F label="בדיקה הבאה"><input type="date" value={v.data.next_check ?? ''} onChange={(e) => data({ next_check: e.target.value || null })} /></F></>}
      </div>
      {!v.seen ? <Place v={{ store: v.data.store ?? '', shelf: v.data.shelf ?? '', cabinet: v.data.cabinet ?? '' }} set={data} /> : <p className="sub">כמות ומיקום מעדכנים במסך הפריט, דרך "תנועה חדשה".</p>}
      <Chips label="מצב" options={Object.entries(KINDS.inventory.statuses)} value={v.status} onChange={(status) => d.set({ status })} />
      <Pick label="אחראי" value={v.assignees[0] ?? ''} onChange={(x) => d.set({ assignees: x ? [x] : [] })} empty="ללא אחראי" options={people.map((p) => [p.id, p.full_name])} />
      {teamChoice(m, admin, v.team_id).length > 0 && <Pick label="צוות" value={v.team_id ?? ''} onChange={(x) => d.set({ team_id: x || null })} empty={admin ? 'ללא צוות' : undefined} options={teamChoice(m, admin, v.team_id)} />}
      <F label="הערות"><textarea value={v.body} onChange={(e) => d.set({ body: e.target.value })} /></F>
      {admin && <details open={v.shared_with.length > 0}><summary>מי עוד רואה את הפריט</summary><Chips label="לפתוח לצפייה גם ל" options={people.filter((p) => p.role !== 'manager').map((p) => [p.id, p.full_name])} value={v.shared_with} onChange={(x) => d.set({ shared_with: toggle(v.shared_with, x) })} /></details>}
    </div><Err>{err}</Err><button className="btn main big">שמור</button></form>
}

export function StockPrint({ what }: { what: string }) {
  const { items } = useStock(), m = useMeta(), name = useName(), now = today(), d = useDraft<{ order: OrderLine[] | null }>('order', () => ({ order: null })), day = (s?: string | null) => (s ? s.split('-').reverse().join('.') : '')
  const order = d.value.order?.filter((x) => x.on && x.qty > 0) ?? [], live = items.filter((r) => r.status !== 'retired'), checks = items.filter((r) => isCheckDue(r, addDays(now, m.settings.inventory.value.check_days))).sort((a, b) => a.data.next_check!.localeCompare(b.data.next_check!))
  const pic = (r?: Rec) => <td>{r?.data.thumb && <img src={r.data.thumb} alt="" />}</td>
  return <PrintPage title={{ stock: 'דוח מלאי', checks: 'בדיקות קרובות לציוד קבוע', order: 'רשימת הזמנה' }[what] ?? 'מלאי'} sub={day(now)}>
    {what === 'order' ? <table className="list"><thead><tr><th></th><th>פריט</th><th>מק"ט</th><th>להזמין</th><th>במלאי</th><th>סיבה</th></tr></thead><tbody>{order.map((x) => <tr key={x.id}>{pic(items.find((r) => r.id === x.id))}<td><b>{x.title}</b></td><td>{x.sku}</td><td><b>{x.qty} {x.unit}</b></td><td>{x.have}</td><td>{x.why}</td></tr>)}</tbody></table>
      : what === 'checks' ? <table className="list"><thead><tr><th></th><th>פריט</th><th>מספר סידורי</th><th>מיקום</th><th>נבדק</th><th>בדיקה הבאה</th></tr></thead><tbody>{checks.map((r) => <tr key={r.id}>{pic(r)}<td><b>{r.title}</b></td><td>{r.data.sku}</td><td>{place(r.data)}</td><td>{day(r.data.last_check)}</td><td><b>{day(r.data.next_check)}</b>{r.data.next_check! < now && ', המועד עבר'}</td></tr>)}</tbody></table>
        : <><div className="nums"><div><b>{live.length}</b>פריטים</div><div><b>{live.filter(isShort).length}</b>חוסרים</div><div><b>{checks.length}</b>בדיקות קרובות</div></div>
          <table className="list"><thead><tr><th></th><th>פריט</th><th>מק"ט / סידורי</th><th>כמות</th><th>מיקום</th><th>אחראי</th><th>מצב</th></tr></thead><tbody>{live.map((r) => <tr key={r.id}>{pic(r)}<td><b>{r.title}</b><br />{r.data.category}</td><td>{r.data.sku}</td><td>{r.data.qty} {r.data.unit}</td><td>{place(r.data)}{r.data.holder && <><br />אצל {name(r.data.holder)}</>}</td><td>{r.assignees.map(name).join(', ')}</td><td>{isShort(r) ? shortText(r) : KINDS.inventory.statuses[r.status]}</td></tr>)}</tbody></table></>}
  </PrintPage>
}
export function PrintPage({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  const m = useMeta()
  return <div className="print"><div className="btns noprint"><button className="btn" onClick={() => history.back()}>חזרה</button><button className="btn main" onClick={() => { void noteExport('print', title); print() }}>שמור כ-PDF או הדפס</button></div>
    <p className="noprint sub">בחלון שייפתח בחר "שמירה כ-PDF" בתור המדפסת.</p><header><h1>{title}</h1><p>{sub}</p></header>{children}
    <footer>הופק על ידי {m.me.full_name}, {new Date().toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })}</footer></div>
}
