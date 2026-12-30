import { useEffect, useRef, useState } from 'react'
import { ApiError, call, message, supabase } from '../lib/api'
import { CYCLE_KINDS, dayText, EVERY, isSelf, LOG, stateOf, warnText, type AmmoRow, type Board, type Cycle, type Run, type RunPage, type Stock } from '../lib/cycles'
import { addDays, fmtDate, fmtTime, today } from '../lib/dates'
import { FIELDS, seesClearance } from '../lib/model'
import { openFile } from '../lib/photos'
import { sync } from '../lib/store'
import type { FileRef, Meta } from '../lib/types'
import { go } from '../nav'
import { Err, F, Section, toast, useMeta } from '../ui'
import { show } from './Audit'
import { CycleForm, Posts } from './CycleAdmin'
import { Ask } from './RecordView'

const full = (d: string) => d.slice(0, 10).split('-').map(Number).reverse().join('.')
const Tag = ({ c, r }: { c: Cycle; r: Run }) => { const [t, k] = stateOf(c, r); return <span className={'tag ' + k}>{t}</span> }

/** מה שהתפספס. צבע קבוע שלא משתנה עם צבע האפליקציה, ונשאר עד שמטפלים. */
export function RedAlerts({ m }: { m: Meta }) {
  const l = m.cycles?.red ?? [], [all, setAll] = useState(false)
  if (!l.length) return null
  return <section className="redbox" role="alert" aria-label="באיחור"><h2>{l.length === 1 ? 'דבר אחד באיחור' : `${l.length} דברים באיחור`}</h2>
    {l.slice(0, all ? undefined : 4).map((x) => <button key={x.url} onClick={() => go(x.url)}><b>{x.title}</b><span>{x.text}</span></button>)}
    {l.length > 4 && !all && <button className="more" onClick={() => setAll(true)}>הצג את כל ה־{l.length}</button>}</section>
}
/** במסך הבית: האדום, ומתחתיו מה שמחכה */
export function CycleCards() {
  const m = useMeta(), c = m.cycles
  if (!c) return null
  return <><RedAlerts m={m} />
    {c.wait > 0 && <div className="ask"><b>ממתין לאישור שלך</b><span>{c.wait === 1 ? 'פריט אחד מחכה לאישור.' : `${c.wait} פריטים מחכים לאישור.`}</span><button className="btn main" onClick={() => go('cycles?v=wait')}>פתח ואשר</button></div>}
    {c.mine > 0 && <div className="ask"><b>דוחות ומשימות של התפקיד שלך</b><span>{c.mine === 1 ? 'דבר אחד לשבוע הקרוב.' : `${c.mine} דברים לשבוע הקרוב.`}</span><button className="btn main" onClick={() => go('cycles?v=mine')}>פתח</button></div>}
    {!!c.empty.length && <button className="note" style={{ width: '100%', textAlign: 'start' }} onClick={() => go('cycles?v=posts')}><span><b>תפקיד בלי מחזיק:</b> {c.empty.join(', ')}. עד שתבחר אדם, ההתראות מגיעות אליך.</span></button>}</>
}

function useBoard() {
  const [b, set] = useState<Board>(), [err, setErr] = useState('')
  const load = () => call<Board>('list_cycles', {}).then((x) => { set(x); setErr('') }, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [])
  return { b, err, load }
}
const byLate = (a: Run, b: Run) => Number(b.late) - Number(a.late) || a.due.localeCompare(b.due)
const content = (c: Cycle, r: Run) => !!c.auto || !!r.rec || !!r.files?.length || !!r.sent_note

export function CyclesScreen({ query }: { query: URLSearchParams }) {
  const m = useMeta(), { b, err, load } = useBoard(), v = query.get('v') ?? (m.cycles?.ok ? 'wait' : 'mine'), id = query.get('id')
  if (!b) return err ? <Err>{err}</Err> : <p className="empty">טוען…</p>
  const tabs: [string, string][] = [...(m.cycles?.ok ? [['wait', b.all ? 'ממתין לאישור' : 'לאישור שלי'] as [string, string]] : []), ['mine', 'המשימות שלי'], ['board', 'לוח מחזורי'], ...(b.admin ? [['posts', 'תפקידים'] as [string, string]] : [])]
  const noDate = b.cycles.filter((c) => c.active && !c.first_on)
  if (v === 'edit' && b.admin) return <CycleForm key={id ?? 'new'} c={b.cycles.find((c) => c.id === id)} posts={b.posts} />
  return <>
    <div className="chips" role="navigation" aria-label="מה להציג">{tabs.map(([k, t]) => <button key={k} className="chip" aria-pressed={k === v} onClick={() => go('cycles?v=' + k, true)}>{t}</button>)}</div>
    <Err>{err}</Err>
    {b.admin && noDate.length > 0 && v !== 'posts' && <div className="note"><span><b>עוד לא נקבע תאריך ל־{noDate.length === 1 ? 'פריט אחד' : noDate.length + ' פריטים'}.</b> עד שיש תאריך ראשון הם לא מתחילים לרוץ ולא שולחים התראות.</span><div className="chips">{noDate.map((c) => <button key={c.id} className="chip" onClick={() => go('cycles?v=edit&id=' + c.id)}>{c.title}</button>)}</div></div>}
    {v === 'wait' ? <Wait b={b} load={load} /> : v === 'mine' ? <Mine b={b} /> : v === 'posts' && b.admin ? <Posts b={b} load={load} /> : <Table b={b} />}
  </>
}

function Row({ c, r, load }: { c: Cycle; r: Run; load?: () => Promise<void> }) {
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), can = c.ok && (r.state === 'sent' || isSelf(c) && r.state === 'open' && r.due <= today())
  const ok = async () => {
    setBusy(true); setErr('')
    try { const x = await call<{ denied?: string }>('act_cycle', { p_id: r.id, p_base: r.version, p_do: 'ok', p_note: '', p_files: [] }); if (x.denied) setErr(x.denied); else toast('אושר'); void sync(); await load?.() } catch (e) { setErr(message(e)); if (e instanceof ApiError && e.code === 'CONFLICT') await load?.() } finally { setBusy(false) }
  }
  return <div className={'cyc' + (r.late && r.state !== 'done' ? ' late' : '')}>
    <button onClick={() => go('cycles/' + r.id)}><b>{c.title}</b><Tag c={c} r={r} />{r.why && <span className="why">{r.why}</span>}
      <span className="sub">{CYCLE_KINDS[c.kind]}, {c.owner_text}</span>
      <span className="sub">יעד: {full(r.due)}{c.due_time && ` בשעה ${c.due_time.slice(0, 5)}`}{r.sent_at && r.state !== 'open' && <>. {c.kind === 'report' ? 'הוגש' : 'סומן'}: {fmtTime(r.sent_at)}, {r.sent_by}</>}</span>
      {c.help_text && <span className="sub">{c.help_text}: {r.help_at ? `טופל, ${r.help_by}` : 'עוד לא'}</span>}
      {r.back_note && r.state === 'open' && <span className="sub">הוחזר לתיקון: {r.back_note}</span>}</button>
    <Err>{err}</Err>
    {load && can && (content(c, r) ? <button className="btn main" onClick={() => go('cycles/' + r.id)}>בדוק ואשר</button> : <button className="btn main" disabled={busy} onClick={() => void ok()}>{c.kind === 'report' ? 'אשר' : 'אשר ביצוע'}</button>)}
    {!load && (c.own && !isSelf(c) && r.state === 'open' || c.help && c.help_text && !r.help_at || c.own && isSelf(c) && r.state === 'open') && <button className="btn main" onClick={() => go('cycles/' + r.id)}>{c.kind === 'report' && !isSelf(c) ? 'הגש' : 'סמן ביצוע'}</button>}
  </div>
}
const pair = (b: Board, ok: (c: Cycle, r: Run) => boolean) => b.runs.map((r) => ({ r, c: b.cycles.find((c) => c.id === r.cycle)! })).filter((x) => x.c && x.r.state !== 'done' && ok(x.c, x.r)).sort((a, z) => byLate(a.r, z.r))

/** מסך המפקד: קודם האדום, אחר כך מה שמחכה, ובסוף מה שמתקרב */
function Wait({ b, load }: { b: Board; load: () => Promise<void> }) {
  const m = useMeta(), l = pair(b, (c) => c.ok || b.all && !!c.ok_post), late = l.filter((x) => x.r.late), wait = l.filter((x) => !x.r.late && (x.r.state === 'sent' || isSelf(x.c) && x.r.due <= today())), soon = l.filter((x) => !late.includes(x) && !wait.includes(x) && x.r.due <= addDays(today(), 14))
  const old = m.cycles!.red.filter((x) => x.url.startsWith('r/')), row = (x: typeof l[number]) => <Row key={x.r.id} {...x} load={load} />
  return <>
    {late.length + old.length > 0 && <Section title={`באיחור (${late.length + old.length})`}>{late.map(row)}{old.map((x) => <div key={x.url} className="cyc late"><button onClick={() => go(x.url)}><b>{x.title}</b><span className="tag red">באיחור</span><span className="sub">{x.text}</span></button><button className="btn main" onClick={() => go(x.url)}>בדוק ואשר</button></div>)}</Section>}
    <Section title={`ממתין לאישור (${wait.length})`}>{wait.map(row)}{!wait.length && <div className="card"><p className="empty">{late.length + old.length ? 'מעבר למה שבאיחור, אין מה לאשר.' : 'אין מה לאשר כרגע.'}</p></div>}</Section>
    {soon.length > 0 && <Section title="מתקרב בשבועיים הקרובים">{soon.map(row)}</Section>}</>
}
function Mine({ b }: { b: Board }) {
  const l = pair(b, (c) => c.own || c.help), idle = b.cycles.filter((c) => c.active && c.own && !c.first_on)
  const need = l.filter(({ c, r }) => r.state === 'open' && c.own || c.help && !!c.help_text && !r.help_at), rest = l.filter((x) => !need.includes(x))
  return <><Section title={`פתוח (${need.length})`}>{need.map((x) => <Row key={x.r.id} {...x} />)}{!need.length && <div className="card"><p className="empty">אין משימות פתוחות לתפקיד שלך.</p></div>}</Section>
    {rest.length > 0 && <Section title="בטיפול של אחרים">{rest.map((x) => <Row key={x.r.id} {...x} />)}</Section>}
    {idle.length > 0 && <Section title="עוד לא נקבע תאריך"><div className="card pad">{idle.map((c) => <span key={c.id}>{c.title}</span>)}</div></Section>}</>
}
function Table({ b }: { b: Board }) {
  const next = (c: Cycle) => b.runs.filter((r) => r.cycle === c.id && r.state !== 'done').sort((x, y) => x.due.localeCompare(y.due)), last = (c: Cycle) => b.runs.find((r) => r.cycle === c.id && r.state === 'done')
  return <><div className="card"><table className="board"><thead><tr>{['שם', 'אחראי', 'מאשר', 'תדירות', 'יום יעד', 'התראות', 'המועד הבא', 'סטטוס'].map((t) => <th key={t}>{t}</th>)}{b.admin && <th><span className="sr">עריכה</span></th>}</tr></thead>
    <tbody>{b.cycles.map((c) => { const l = next(c), r = l[0], coming = l.find((x) => x.due >= today()), d = last(c), at = r ?? d
      return <tr key={c.id} className={!c.active ? 'off' : r?.late ? 'late' : ''}>
        <td data-l="שם"><button className="link" disabled={!at} onClick={() => at && go('cycles/' + at.id)}>{c.title}</button><span className="sub">{CYCLE_KINDS[c.kind]}{c.secret && ', גישה מוגבלת'}{!c.active && ', כבוי'}</span></td>
        <td data-l="אחראי">{c.owner_text}{c.help_name && <span className="sub">מתריעים גם ל{c.help_name}</span>}</td><td data-l="מאשר">{c.ok_text ?? 'בלי אישור'}</td><td data-l="תדירות">{EVERY[c.every]}</td><td data-l="יום יעד">{dayText(c)}</td>
        <td data-l="התראות">{warnText(c.warn_owner) || 'אין'}{c.ok_post && !isSelf(c) && c.warn_ok.length > 0 && <span className="sub">למאשר: {warnText(c.warn_ok)}</span>}</td>
        <td data-l="המועד הבא">{coming ? full(coming.due) : r ? '' : 'עוד לא נקבע'}{l.filter((x) => x.late).map((x) => <span key={x.id} className="sub"><button className="link" onClick={() => go('cycles/' + x.id)}>פתוח מ־{full(x.due)}</button></span>)}</td>
        <td data-l="סטטוס">{r && <Tag c={c} r={r} />}{d && <span className="sub">אחרון: {c.ok_post ? 'אושר' : 'בוצע'}, {full(d.due)}</span>}</td>
        {b.admin && <td><button className="btn" aria-label={'עריכה: ' + c.title} onClick={() => go('cycles?v=edit&id=' + c.id)}>עריכה</button></td>}</tr> })}</tbody></table></div>
    {b.admin && <button className="btn" onClick={() => go('cycles?v=edit')}>הוסף פריט</button>}</>
}
/** באזור הדוחות: כל הדוחות המחזוריים ומצב המופע הקרוב */
export function CycleReports() {
  const { b, err } = useBoard()
  if (!b) return err ? <Err>{err}</Err> : null
  const l = b.cycles.filter((c) => c.active && c.kind === 'report' && c.open)
  return l.length ? <Section title="דוחות מחזוריים" action={<button className="link" onClick={() => go('cycles?v=board')}>לוח מחזורי</button>}><div className="card">{l.map((c) => { const r = b.runs.filter((x) => x.cycle === c.id).sort((x, y) => Number(x.state === 'done') - Number(y.state === 'done') || x.due.localeCompare(y.due))[0]
    return <button key={c.id} className="row" onClick={() => go(r ? 'cycles/' + r.id : 'cycles?v=board')}><span className="grow"><b>{c.title}</b><span className="sub">{c.owner_text}, {r ? `יעד ${full(r.due)}` : 'עוד לא נקבע תאריך'}</span></span>{r && <Tag c={c} r={r} />}</button> })}</div></Section> : null
}

export function CyclePage({ id }: { id: string }) {
  const m = useMeta(), [p, set] = useState<RunPage>(), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [note, setNote] = useState(''), [files, setFiles] = useState<FileRef[]>([]), [ask, setAsk] = useState(''), [due, setDue] = useState(''), [dirty, setDirty] = useState(false), pick = useRef<HTMLInputElement>(null)
  const load = () => call<RunPage>('get_cycle_run', { p_id: id }).then((x) => { set(x); setErr(x.denied ?? '') }, (e) => setErr(message(e)))
  useEffect(() => { void load() }, [id])
  if (!p || p.denied) return err ? <Err>{err}</Err> : <p className="empty">טוען…</p>
  const { cycle: c, run: r } = p, self = isSelf(c), report = c.kind === 'report'
  const run = async (fn: string, args: Record<string, unknown>, msg: string) => {
    setBusy(true); setErr('')
    try { const x = await call<{ denied?: string } | null>(fn, { p_id: r.id, p_base: r.version, ...args }); if (x?.denied) { setErr(x.denied); return false } toast(msg); setNote(''); setFiles([]); setAsk(''); void sync(); await load(); return true }
    catch (e) { if (e instanceof ApiError && e.code === 'CONFLICT') await load(); setErr(message(e)); return false } finally { setBusy(false) }
  }
  const act = (d: string, msg: string, t = note) => run('act_cycle', { p_do: d, p_note: t, p_files: d === 'send' ? files : [] }, msg)
  const attach = async (l: FileList | null) => {
    setBusy(true); setErr('')
    try { for (const f of [...(l ?? [])]) { if (f.size > 10 * 1024 * 1024) throw new Error('הקובץ גדול מ-10MB. צרף קובץ קטן יותר.')
      const x = { id: crypto.randomUUID(), name: f.name.slice(-200), size: f.size }, { error } = await supabase.storage.from('files').upload(`${r.id}/${x.id}`, new Blob([await f.arrayBuffer()], { type: 'application/octet-stream' }), { contentType: 'application/octet-stream' })
      if (error) throw new Error('הקובץ לא עלה. בדוק את החיבור ונסה שוב.'); setFiles((o) => [...o, x]) } } catch (e) { setErr((e as Error).message) } finally { setBusy(false); if (pick.current) pick.current.value = '' }
  }
  const canSend = c.own && !self && r.state === 'open', canOk = c.ok && (r.state === 'sent' || self && r.state === 'open' && r.due <= addDays(today(), 7)), canHelp = c.help && !!c.help_text && !r.help_at
  const Files = ({ x }: { x: Run }) => <>{x.files?.map((f) => <button key={f.id} className="link" onClick={() => void openFile(x.id, f).catch(() => toast('הקובץ לא נפתח. בדוק את החיבור.'))}>{f.name}</button>)}</>
  return <>
    {p.late_text && <div className="redbox" role="alert"><h2>באיחור</h2><p>{p.late_text}</p></div>}
    <div className="card pad"><h2>{c.title}</h2><div className="chips"><Tag c={c} r={r} /><span className="tag">{EVERY[c.every]}</span>{c.secret && <span className="tag">גישה מוגבלת</span>}</div>
      <dl className="facts"><dt>אחראי</dt><dd>{c.owner_text}</dd><dt>מאשר</dt><dd>{c.ok_text ?? 'לא נדרש אישור'}</dd><dt>תאריך יעד</dt><dd>{full(r.due)}{c.due_time && ` בשעה ${c.due_time.slice(0, 5)}`}{r.due !== r.slot && `. הוזז מ־${full(r.slot)}`}</dd>
        {r.sent_at && r.state !== 'open' && <><dt>{report ? 'הוגש' : 'סומן ביצוע'}</dt><dd>{r.sent_by}, {fmtTime(r.sent_at)}</dd></>}{c.help_text && <><dt>{c.help_text}</dt><dd>{r.help_at ? `${r.help_by}, ${fmtTime(r.help_at)}` : `עוד לא. באחריות ${c.help_name}`}</dd></>}{r.ok_at && <><dt>אושר</dt><dd>{r.ok_by}, {fmtTime(r.ok_at)}</dd></>}
        {r.sent_note && <><dt>הערה</dt><dd>{r.sent_note}</dd></>}{r.ok_note && <><dt>הערת מאשר</dt><dd>{r.ok_note}</dd></>}</dl>
      {c.note && <p className="sub">{c.note}</p>}<Files x={r} />{r.rec && <button className="btn" onClick={() => go('r/' + r.rec)}>פתח את הדוח</button>}</div>
    {!c.open && <div className="note">התוכן של הדוח הזה פתוח רק למי שהוגדר לו. כאן רואים רק מצב ומועדים.</div>}
    {r.back_note && r.state === 'open' && <div className="note"><b>הוחזר לתיקון</b>{r.back_note}</div>}
    {p.stock && <StockView s={p.stock} done={r.state === 'done'} />}
    {c.auto === 'clear' && c.open && <Clear p={p} m={m} />}
    {p.sheet && <Sheet key={r.version} rows={p.sheet} edit={canSend} busy={busy} dirty={setDirty} save={(rows) => run('save_cycle_sheet', { p_rows: rows }, 'הספירה נשמרה')} />}
    <Err>{err}</Err>
    {(canSend || canOk || canHelp) && <div className="card pad">
      {c.auto && c.auto in KINDS_REPORT && canSend && <button className="btn" onClick={() => go('new/report?type=' + c.auto)}>מלא את הדוח באפליקציה</button>}
      {(canSend || canOk) && <F label="הערה (לא חובה)"><textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></F>}
      {canSend && !c.secret && <><input ref={pick} type="file" multiple hidden onChange={(e) => void attach(e.target.files)} />{files.map((f) => <span key={f.id}>{f.name} <button className="link" onClick={() => setFiles(files.filter((x) => x.id !== f.id))}>הסר</button></span>)}<button className="btn" disabled={busy || files.length >= 5} onClick={() => pick.current?.click()}>צרף קובץ</button><p className="sub">לא מצרפים ולא כותבים כאן מידע מסווג.</p></>}
      {canSend && dirty && <p className="sub">יש שינויים בספירה שעוד לא נשמרו. שמור לפני ההגשה.</p>}
      <div className="btns">{canHelp && <button className="btn main" disabled={busy} onClick={() => void act('help', 'סומן')}>{c.help_text}</button>}
        {canSend && <button className="btn main" disabled={busy || dirty} onClick={() => void act('send', report ? 'הדוח הוגש' : 'סומן שבוצע')}>{report ? 'הגש את הדוח' : 'סמן שבוצע'}</button>}
        {canOk && <button className="btn main" disabled={busy} onClick={() => void act('ok', 'אושר')}>{c.auto === 'clear' ? 'עברתי על הרשימה, אשר' : report ? 'אשר את הדוח' : 'אשר ביצוע'}</button>}
        {canOk && !self && <button className="btn" disabled={busy} onClick={() => setAsk('back')}>החזר לתיקון</button>}</div></div>}
    {ask === 'back' && <Ask label="מה צריך לתקן?" ok="החזר" onCancel={() => setAsk('')} onOk={(t) => void act('back', 'הוחזר לתיקון', t)} />}
    {p.admin && r.state !== 'done' && <details className="card pad"><summary>הזזת המועד הזה בלבד</summary><div className="sec" style={{ gap: 12 }}><F label="תאריך יעד חדש" hint="התדירות הקבועה לא משתנה."><input type="date" min={today()} value={due} onChange={(e) => setDue(e.target.value)} /></F><button className="btn" disabled={busy || !due} onClick={() => void run('move_cycle_run', { p_due: due }, 'המועד הוזז')}>הזז</button></div></details>}
    {p.log && <Section title="מה קרה בפריט הזה"><div className="card">{p.log.map((x, i) => <div key={i} className="row"><span className="grow"><b>{LOG[x.action] ?? x.action}</b><span className="sub">{x.by}{x.post && `, ${x.post}`}, {fmtTime(x.at)}{x.note && <><br />{x.note}</>}</span></span></div>)}{!p.log.length && <p className="empty">עוד לא נעשתה פעולה.</p>}</div></Section>}
    <Section title={`מועדים קודמים (${p.history.length})`}><div className="card">{p.history.map((x) => <details key={x.id} className="past"><summary><span className="grow">{full(x.due)}</span><Tag c={c} r={x} /></summary><div className="sec">
      {x.sent_by && <span>{report ? 'הוגש' : 'סומן ביצוע'}: {x.sent_by}, {fmtTime(x.sent_at)}</span>}{x.ok_by && <span>אושר: {x.ok_by}, {fmtTime(x.ok_at)}</span>}{x.help_by && <span>{c.help_text}: {x.help_by}</span>}{x.sent_note && <span>הערה: {x.sent_note}</span>}{x.ok_note && <span>הערת מאשר: {x.ok_note}</span>}<Files x={x} /><button className="link" onClick={() => go('cycles/' + x.id)}>פתח</button></div></details>)}{!p.history.length && <p className="empty">זה המועד הראשון.</p>}</div></Section>
    <button className="btn" onClick={() => go('cycles?v=board')}>לוח מחזורי</button>
  </>
}
const KINDS_REPORT: Record<string, true> = { infra: true, security: true }

function Clear({ p, m }: { p: RunPage; m: Meta }) {
  const say = (k: string, v: unknown) => { try { return show(m, k, v, 'plans') } catch { return String(v ?? 'ריק') } }
  return <Section title={p.since ? `מה השתנה מאז האישור של ${fmtDate(p.since)}` : 'מה השתנה ב־30 הימים האחרונים'}>
    {seesClearance(m) && <button className="btn main" onClick={() => go('clearances')}>פתח את הרשימה ועדכן</button>}
    <div className="card">{p.changes?.map((x, i) => <div key={i} className="row"><span className="grow"><b>{x.name}</b>{Object.keys({ ...x.old, ...x.new }).map((k) => <span key={k} className="sub">{FIELDS[k] ?? k}: {say(k, x.old?.[k])} ← {say(k, x.new?.[k])}</span>)}<span className="sub">{x.by}, {fmtTime(x.at)}</span></span></div>)}
      {!p.changes?.length && <p className="empty">{p.changes ? 'אין שינויים.' : 'הפרטים פתוחים רק למי שמורשה לראות סיווגים.'}</p>}</div></Section>
}
function StockView({ s, done }: { s: Stock; done: boolean }) {
  const sum = s.teams.reduce((n, t) => n + t.items, 0), counted = s.teams.reduce((n, t) => n + t.counted, 0)
  return <Section title="מלאי מול מצאי">
    <p className="sub">{done ? `המצב כפי שאושר, ${fmtTime(s.at)}.` : 'נלקח עכשיו מרשימות המלאי באפליקציה.'} {counted ? `נספרו ${counted} מתוך ${sum} פריטים מתחילת החודש הקודם.` : 'עוד לא נעשתה ספירה, ולכן אין מצאי להשוות אליו. סופרים בכרטיס הפריט, "ספירה".'}</p>
    <div className="card"><table className="board"><thead><tr>{['צוות', 'פריטים', 'כמות במלאי', 'בתיקון', 'חתומים', 'נספרו', 'הפרשים'].map((t) => <th key={t}>{t}</th>)}</tr></thead><tbody>{s.teams.map((t) => <tr key={t.team}><td data-l="צוות"><b>{t.team}</b></td><td data-l="פריטים">{t.items}</td><td data-l="כמות במלאי">{t.qty}</td><td data-l="בתיקון">{t.repair}</td><td data-l="חתומים">{t.signed}</td><td data-l="נספרו">{t.counted}</td><td data-l="הפרשים">{t.counted ? t.diff : 'לא נספר'}</td></tr>)}</tbody></table></div>
    {s.diff.length > 0 && <><h3>הפרשים בספירה</h3><div className="card">{s.diff.map((x) => <button key={x.id} className="row" onClick={() => go('r/' + x.id)}><span className="grow"><b>{x.title}</b><span className="sub">במלאי {x.book}, נספרו {x.have} {x.unit}. {fmtDate(x.on)}</span></span><span className="tag warn">{x.have - x.book > 0 ? `עודף ${x.have - x.book}` : `חסר ${x.book - x.have}`}</span></button>)}</div></>}
    {s.fixed && <><h3>ציוד קבוע, ספירה מ־{fmtDate(s.fixed.on)}</h3><div className="card">{s.fixed.short.map((x, i) => <div key={i} className="row"><span className="grow"><b>{x.title}</b><span className="sub">צריך {x.book}, נספרו {x.have}</span></span></div>)}{!s.fixed.short.length && <p className="empty">אין הפרשים.</p>}</div></>}
  </Section>
}
const num = (s: string) => (s === '' ? null : Math.max(0, Math.round(+s)))
/** לא נשמרת טיוטה במכשיר ואין ייצוא. מה שלא נשמר בשרת נעלם ביציאה. */
function Sheet({ rows, edit, busy, dirty, save }: { rows: AmmoRow[]; edit: boolean; busy: boolean; dirty: (v: boolean) => void; save: (r: AmmoRow[]) => Promise<boolean> }) {
  const [l, set] = useState(rows), put = (i: number, p: Partial<AmmoRow>) => { set(l.map((x, j) => (j === i ? { ...x, ...p } : x))); dirty(true) }
  useEffect(() => { dirty(false) }, [])
  const gap = (x: AmmoRow) => (x.want == null || x.have == null ? '' : x.have === x.want ? 'תואם' : x.have < x.want ? `חסר ${x.want - x.have}` : `עודף ${x.have - x.want}`)
  return <Section title="ספירה"><p className="sub">כל צפייה, עריכה ואישור נרשמים עם שם ושעה. אין ייצוא. לא רושמים כאן מידע מסווג.</p>
    <div className="card"><table className="board"><thead><tr>{['פריט', 'צריך להיות', 'נספרו', 'מצב', 'הערה'].map((t) => <th key={t}>{t}</th>)}{edit && <th><span className="sr">הסרה</span></th>}</tr></thead><tbody>{l.map((x, i) => <tr key={i}>
      {edit ? <><td data-l="פריט"><input aria-label="פריט" value={x.name} maxLength={120} onChange={(e) => put(i, { name: e.target.value })} /></td><td data-l="צריך להיות"><input aria-label="צריך להיות" type="number" inputMode="numeric" min={0} value={x.want ?? ''} onChange={(e) => put(i, { want: num(e.target.value) })} /></td><td data-l="נספרו"><input aria-label="נספרו" type="number" inputMode="numeric" min={0} value={x.have ?? ''} onChange={(e) => put(i, { have: num(e.target.value) })} /></td></>
        : <><td data-l="פריט"><b>{x.name}</b></td><td data-l="צריך להיות">{x.want}</td><td data-l="נספרו">{x.have}</td></>}
      <td data-l="מצב">{gap(x) && <span className={'tag ' + (gap(x) === 'תואם' ? 'ok' : 'warn')}>{gap(x)}</span>}</td><td data-l="הערה">{edit ? <input aria-label="הערה" value={x.note ?? ''} maxLength={200} onChange={(e) => put(i, { note: e.target.value })} /> : x.note}</td>
      {edit && <td><button className="link" onClick={() => { set(l.filter((_, j) => j !== i)); dirty(true) }}>הסר</button></td>}</tr>)}</tbody></table>{!l.length && <p className="empty">{edit ? 'הוסף את הפריטים שסופרים. בחודש הבא הרשימה תופיע לבד.' : 'עוד לא מולאה ספירה.'}</p>}</div>
    {edit && <div className="btns"><button className="btn" onClick={() => { set([...l, { name: '', want: null, have: null, note: '' }]); dirty(true) }}>הוסף פריט</button><button className="btn main" disabled={busy || !l.length} onClick={() => void save(l)}>שמור ספירה</button></div>}</Section>
}
