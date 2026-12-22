import { useState } from 'react'
import { fmtDate, PRESETS, preset, type Preset } from '../lib/dates'
import { activityDate, KINDS } from '../lib/model'
import { usePhoto } from '../lib/photos'
import { noteExport, useStore } from '../lib/store'
import { buckets, byPerson, emptyFilter, exportExcel, fromQuery, select, toQuery, totals, unitFor, type Filter, type Totals } from '../lib/textile'
import type { Rec } from '../lib/types'
import { go } from '../nav'
import { Chips, F, Pick, RecList, Section, toast, useMeta, useName } from '../ui'

const n = (x: number) => x.toLocaleString('he-IL')

export function TextileScreen({ query }: { query: URLSearchParams }) {
  const { records } = useStore(), m = useMeta(), name = useName()
  const [f, setF] = useState<Filter>(() => fromQuery(query)), [by, setBy] = useState<'week' | 'month' | 'person'>('week')
  const upd = (p: Partial<Filter>) => { const x = { ...f, ...p }; setF(x); history.replaceState(null, '', '#/list/textile?' + toQuery(x)) }
  const items = select(records.values(), f, name), t = totals(items), unit = unitFor(f)
  const rows = by === 'person' ? byPerson(items, name) : buckets(items, f, by).filter((b) => b.jobs)
  const excel = () => exportExcel(items, name, (id) => m.teams.find((x) => x.id === id)?.name ?? '', (r) => KINDS.textile.statuses[r.status], `תיעוד טקסטיל ${f.from} עד ${f.to}.xlsx`)
    .catch((e) => { console.error(e); toast('הייצוא נכשל. נסה שוב עם חיבור לאינטרנט.') })
  return <>
    <div className="hero" aria-live="polite">
      <p>{f.period || `${fmtDate(f.from)} עד ${fmtDate(f.to)}`}</p>
      <div className="tiles">
        <div className="tile"><b data-made>{n(t.made)}</b>פריטים יוצרו</div>
        <div className="tile"><b data-fixed>{n(t.fixed)}</b>תיקונים</div>
        <div className="tile"><b>{n(t.jobs)}</b>משימות</div>
      </div>
      {t.jobs > t.done && <p>הכמויות כוללות רק את {t.done} המשימות שהושלמו.</p>}
    </div>
    <div className="btns"><button className="btn main big" onClick={() => go('new/textile')}>תיעוד חדש</button><button className="btn" onClick={() => go('new/textile?scan=1')}>צילום טופס</button></div>

    <Chips label="תקופה" options={(['השבוע', 'החודש', 'הרבעון', 'השנה'] as Preset[]).map((p) => [p, p])} value={f.period} onChange={(p) => upd({ period: p, ...preset(p as Preset) })} />
    <input type="search" aria-label="חיפוש בכותרת ובתיאור" placeholder="חיפוש בכותרת ובתיאור" value={f.q} onChange={(e) => upd({ q: e.target.value })} />
    <details open={!!(f.who || f.team || f.type || f.status || !f.period)}><summary>סינון נוסף</summary><div className="two">
      <Pick label="מבצע" value={f.who} onChange={(who) => upd({ who })} empty="כולם" options={m.people.map((p) => [p.id, p.full_name])} />
      <Pick label="סוג עבודה" value={f.type} onChange={(type) => upd({ type })} empty="הכול" options={m.settings.work_types.value.map((x) => [x, x])} />
      <Pick label="סטטוס" value={f.status} onChange={(status) => upd({ status })} empty="הכול" options={Object.entries(KINDS.textile.statuses)} />
      <Pick label="צוות" value={f.team} onChange={(team) => upd({ team })} empty="כל הצוותים" options={m.teams.map((x) => [x.id, x.name])} />
      <Pick label="תקופה אחרת" value={f.period} onChange={(p) => p && upd({ period: p, ...preset(p as Preset) })} empty="תאריכים לבחירה" options={PRESETS.map((p) => [p, p])} />
      <F label="מתאריך"><input type="date" value={f.from} max={f.to} onChange={(e) => e.target.value && upd({ period: '', from: e.target.value })} /></F>
      <F label="עד תאריך"><input type="date" value={f.to} min={f.from} onChange={(e) => e.target.value && upd({ period: '', to: e.target.value })} /></F>
    </div><button className="link" onClick={() => upd(emptyFilter())}>נקה סינון</button></details>

    <Section title={`תפוקה לפי ${{ day: 'יום', week: 'שבוע', month: 'חודש' }[unit]}`}><Output data={buckets(items, f, unit)} /></Section>
    {items.length > 0 && <div className="card pad">
      <Chips label="סיכום לפי" options={[['week', 'שבוע'], ['month', 'חודש'], ['person', 'מבצע']]} value={by} onChange={(v) => setBy(v as typeof by)} />
      <Summary rows={rows} head={{ week: 'שבוע', month: 'חודש', person: 'מבצע' }[by]} />
      {by === 'person' && <p className="sub">תיעוד עם כמה מבצעים נספר אצל כל אחד מהם.</p>}
    </div>}
    <Section title={`תיעודים (${items.length})`}><RecList items={items} empty="אין תיעודים בתקופה ובסינון שנבחרו." /></Section>
    {items.length > 0 && <div className="btns"><button className="btn" onClick={excel}>ייצוא ל-Excel</button><button className="btn" onClick={() => go('print?' + toQuery(f))}>ייצוא ל-PDF</button></div>}
  </>
}

const Summary = ({ rows, head }: { rows: ({ key: string; long: string } & Totals)[]; head: string }) =>
  <table className="sum"><thead><tr><th>{head}</th><th>יוצרו</th><th>תיקונים</th><th>משימות</th></tr></thead>
    <tbody>{rows.map((r) => <tr key={r.key}><td>{r.long}</td><td>{n(r.made)}</td><td>{n(r.fixed)}</td><td>{n(r.jobs)}</td></tr>)}</tbody></table>

/** עמודות ייצור ותיקונים לאורך זמן. הזמן מתקדם מימין לשמאל, ככיוון הקריאה. */
function Output({ data }: { data: ReturnType<typeof buckets> }) {
  const [on, setOn] = useState<number | null>(null)
  const max = Math.max(...data.map((d) => Math.max(d.made, d.fixed)), 0)
  if (!max) return <div className="card"><p className="empty">עוד אין תפוקה שהושלמה בתקופה הזו.</p></div>
  const p = 10 ** Math.floor(Math.log10(max)), top = [1, 2, 4, 5, 10].map((k) => k * p).find((x) => x >= max)!, ticks = top % 2 ? [top, 0] : [top, top / 2, 0]
  const every = Math.ceil(data.length / 7), d = on === null ? null : data[on]
  return <div className="card pad chart" onPointerLeave={() => setOn(null)}>
    <div className="legend"><span><i className="s1" />פריטים שיוצרו</span><span><i className="s2" />תיקונים</span></div>
    <p className="tip" aria-live="polite">{d ? <><b>{d.long}:</b> {n(d.made)} יוצרו, {n(d.fixed)} תיקונים</> : 'גע בעמודה כדי לראות מספרים'}</p>
    <div className="plot">
      <div className="grid" aria-hidden>{ticks.map((t) => <span key={t}><em>{n(t)}</em></span>)}</div>
      <div className="cols">{data.map((x, i) => <button key={x.key} className={on === i ? 'on' : ''} aria-label={`${x.long}: ${x.made} יוצרו, ${x.fixed} תיקונים`} onPointerEnter={() => setOn(i)} onFocus={() => setOn(i)} onClick={() => setOn(i)}>
        <span className="pair"><i className="s1" style={{ height: `${(x.made / top) * 100}%` }} /><i className="s2" style={{ height: `${(x.fixed / top) * 100}%` }} /></span>
        <small>{i % every === 0 ? x.label : ''}</small></button>)}</div>
    </div>
  </div>
}

export function Photos({ r, large }: { r: Rec; large?: boolean }) {
  return <div className={'photos' + (large ? ' large' : '')}>{r.data.photos?.map((p) => <PhotoView key={p.id} rec={p.rec ?? r.id} id={p.id} label={r.kind !== 'textile' ? '' : p.type === 'doc' ? 'צילום המסמך' : 'צילום המשימה או התוצר'} />)}</div>
}
export function PhotoView({ rec, id, label }: { rec: string; id: string; label: string }) {
  const { url, failed } = usePhoto(rec, id)
  return <figure>{url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={label || 'תמונה'} /></a> : <div className="ph">{failed ? 'התמונה תיטען כשיהיה חיבור' : 'טוען…'}</div>}<figcaption>{label}</figcaption></figure>
}

export function PrintView({ query }: { query: URLSearchParams }) {
  const { records } = useStore(), m = useMeta(), name = useName(), id = query.get('id'), one = id ? records.get(id) : undefined
  const f = fromQuery(query), items = one ? [one] : select(records.values(), f, name), team = (r: Rec) => m.teams.find((t) => t.id === r.team_id)?.name ?? ''
  const day = (s: string | null) => (s ? s.split('-').reverse().join('.') : ''), t = totals(items)
  const facts = (r: Rec): [string, string][] => ([['סוג עבודה', r.data.work_type], ['כמות', r.data.qty != null ? n(r.data.qty) : ''], ['סטטוס', KINDS.textile.statuses[r.status]], ['מבצעים', r.assignees.map(name).join(', ')], ['צוות אחראי', team(r)],
    ['תאריך התחלה', day(r.on_date)], ['תאריך סיום', day(r.done_date)], ['חומרים שנצרכו', (r.data.materials ?? []).map((x) => [x.name, x.qty, x.unit].filter(Boolean).join(' ')).join(', ')], ['הערות', r.data.notes],
    ['אושר על ידי', r.approved_by ? `${name(r.approved_by)}, ${new Date(r.approved_at!).toLocaleDateString('he-IL')}` : '']] as [string, string | undefined][]).filter((x): x is [string, string] => !!x[1])
  return <div className="print">
    <div className="btns noprint"><button className="btn" onClick={() => history.back()}>חזרה</button><button className="btn main" onClick={() => { void noteExport('print', one ? one.title : 'דוח טקסטיל'); print() }}>שמור כ-PDF או הדפס</button></div>
    <p className="noprint sub">בחלון שייפתח בחר "שמירה כ-PDF" בתור המדפסת.</p>
    <header><h1>{one ? one.title : 'תיעוד ביצוע משימות, מחלקת טקסטיל'}</h1><p>{one ? 'תיעוד ביצוע משימה, מחלקת טקסטיל' : `${day(f.from)} עד ${day(f.to)}`}</p></header>
    {one ? <><p className="pre">{one.body}</p><dl>{facts(one).map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl><Photos r={one} large /></> : <>
      <div className="nums"><div><b>{n(t.made)}</b>פריטים יוצרו</div><div><b>{n(t.fixed)}</b>תיקונים</div><div><b>{n(t.jobs)}</b>משימות</div></div>
      <Summary rows={byPerson(items, name)} head="מבצע" />
      <table className="list"><thead><tr><th></th><th>משימה</th><th>סוג</th><th>כמות</th><th>מבצעים</th><th>תאריך</th><th>סטטוס</th></tr></thead><tbody>
        {items.map((r) => <tr key={r.id}><td>{r.data.thumb && <img src={r.data.thumb} alt="" />}</td><td><b>{r.title}</b><br />{r.body}</td><td>{r.data.work_type}</td><td>{r.data.qty != null && n(r.data.qty)}</td><td>{r.assignees.map(name).join(', ')}</td><td>{day(activityDate(r))}</td><td>{KINDS.textile.statuses[r.status]}</td></tr>)}</tbody></table></>}
    <footer>הופק על ידי {m.me.full_name}, {new Date().toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })}</footer>
  </div>
}
