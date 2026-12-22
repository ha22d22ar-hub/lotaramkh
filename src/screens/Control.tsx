import { useState } from 'react'
import { isTask } from '../lib/metrics.ts'
import { fmtDate, PRESETS, preset, today, type Preset } from '../lib/dates'
import { has, isLate, isOpen, matches, toApprove, unacked } from '../lib/model'
import { useStore } from '../lib/store'
import { byDue, overloads, perf, statusText } from '../lib/tasks'
import type { Meta, Rec } from '../lib/types'
import { go } from '../nav'
import { Chips, F, Pick, RecList, Section, useMeta, useName } from '../ui'

export const canControl = (m: Meta) => has(m, 'task') || m.me.role === 'team_lead'
const VIEWS: Record<string, [string, (r: Rec) => boolean]> = {
  open: ['פתוחות', isOpen], late: ['באיחור', isLate], today: ['להיום', (r) => isOpen(r) && r.due_date === today()], unacked: ['לא אישרו קבלה', (r) => unacked(r).length > 0], approve: ['לאישור ביצוע', toApprove],
}
export function ControlScreen({ query }: { query: URLSearchParams }) {
  const [s, setS] = useState({ tab: query.get('tab') ?? 'now', v: query.get('v') ?? 'open', by: query.get('by') ?? 'team', id: query.get('id') ?? '' })
  const upd = (p: Partial<typeof s>) => { const x = { ...s, ...p }; setS(x); history.replaceState(null, '', '#/control?' + new URLSearchParams(x)) }
  const m = useMeta(), { records } = useStore(), all = [...records.values()].filter((r) => isTask(r))
  if (!canControl(m)) return <p className="empty">המסך פתוח למנהלים ולמפקדי צוותים.</p>
  // כל משימה נספרת אצל כל מבצע, ובצוות שאחראי עליה
  const groups = s.by === 'team' ? [...m.teams.map((t) => ({ id: t.id, name: t.name })), { id: '-', name: 'ללא צוות' }].map((g) => ({ ...g, items: all.filter((r) => (r.team_id ?? '-') === g.id) }))
    : m.people.map((p) => ({ id: p.id, name: p.full_name, items: all.filter((r) => r.assignees.includes(p.id)) }))
  return <>
    <Chips label="שליטה במשימות" options={[['now', 'מה קורה עכשיו'], ['perf', 'ביצועים'], ['find', 'חיפוש בהיסטוריה']]} value={s.tab} onChange={(tab) => upd({ tab })} />
    {s.tab === 'now' && <Now all={all} groups={groups} s={s} upd={upd} />}
    {s.tab === 'perf' && <Performance groups={groups} all={all} by={s.by} setBy={(by) => upd({ by })} />}
    {s.tab === 'find' && <Find all={all} />}
  </>
}
type Group = { id: string; name: string; items: Rec[] }

function Now({ all, groups, s, upd }: { all: Rec[]; groups: Group[]; s: { v: string; by: string; id: string }; upd: (p: Partial<{ v: string; by: string; id: string }>) => void }) {
  const m = useMeta(), name = useName(), [title, test] = VIEWS[s.v] ?? VIEWS.open, rows = groups.map((g) => ({ ...g, n: (k: string) => g.items.filter(VIEWS[k][1]).length })).filter((g) => g.items.some((r) => isOpen(r) || toApprove(r))).sort((a, b) => b.n('late') - a.n('late') || b.n('open') - a.n('open'))
  const sel = s.id ? groups.find((g) => g.id === s.id) : undefined, items = (sel?.items ?? all).filter(test).sort(byDue), over = overloads(all, m.people.map((p) => p.id), [today()], m.settings.tasks.value.max_per_day)
  return <>
    <div className="kpis">{Object.entries(VIEWS).map(([k, [t, f]]) => <button key={k} className={'kpi' + (k === 'late' && all.some(f) ? ' hot' : '')} data-view={k} aria-pressed={s.v === k} onClick={() => upd({ v: k, id: '' })}><span>{t}</span><b>{all.filter(f).length}</b></button>)}</div>
    {over.length > 0 && <div className="note"><span><b>עומס יתר היום:</b> {over.map((x) => `${name(x.who)} (${x.n})`).join(', ')}</span></div>}
    <Chips label="חלוקה" options={[['team', 'לפי צוות'], ['person', 'לפי אדם']]} value={s.by} onChange={(by) => upd({ by, id: '' })} />
    <div className="card"><table className="ctl"><thead><tr><th>{s.by === 'team' ? 'צוות' : 'אדם'}</th><th>פתוחות</th><th>היום</th><th>באיחור</th></tr></thead><tbody>
      {rows.map((g) => <tr key={g.id} className={s.id === g.id ? 'on' : ''}><td><button className="link" onClick={() => upd({ id: s.id === g.id ? '' : g.id })}>{g.name}</button></td>
        {['open', 'today', 'late'].map((k) => <td key={k}><button aria-label={`${g.name}, ${VIEWS[k][0]}: ${g.n(k)}`} className={'cell' + (k === 'late' && g.n(k) ? ' hot' : '')} onClick={() => upd({ id: g.id, v: k })}>{g.n(k)}</button></td>)}</tr>)}
      {!rows.length && <tr><td colSpan={4}>אין משימות פתוחות.</td></tr>}</tbody></table></div>
    <Section title={`${title}${sel ? `, ${sel.name}` : ''} (${items.length})`} action={sel && <button className="link" onClick={() => upd({ id: '' })}>הצג הכול</button>}><RecList items={items} empty="אין משימות כאלה." max={15} /></Section>
    <div className="btns"><button className="btn" onClick={() => go('gantt')}>גאנט</button><button className="btn" onClick={() => go('print/plan')}>תוכנית עבודה</button><button className="btn" onClick={() => go('people')}>אנשים</button></div>
  </>
}

function Performance({ groups, all, by, setBy }: { groups: Group[]; all: Rec[]; by: string; setBy: (x: string) => void }) {
  const [p, setP] = useState<Preset | ''>('החודש'), [r, setR] = useState(preset('החודש')), pick = (x: string) => { setP(x as Preset); if (x) setR(preset(x as Preset)) }
  const total = perf(all, r), rows = groups.map((g) => ({ ...g, ...perf(g.items, r) })).filter((g) => g.due || g.done).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || b.done - a.done)
  return <>
    <div className="card pad"><div className="two"><Pick label="תקופה" value={p} onChange={pick} empty="תאריכים לבחירה" options={PRESETS.map((x) => [x, x])} />
      <F label="מתאריך"><input type="date" value={r.from} max={r.to} onChange={(e) => { setP(''); if (e.target.value) setR({ ...r, from: e.target.value }) }} /></F><F label="עד תאריך"><input type="date" value={r.to} max={today()} onChange={(e) => { setP(''); if (e.target.value) setR({ ...r, to: e.target.value }) }} /></F></div></div>
    <div className="card pad"><div><span className="big-num" data-ontime>{total.pct === null ? '–' : total.pct + '%'}</span> <b>הושלמו בזמן</b></div><p className="sub">{total.due ? `${total.ontime} מתוך ${total.due} משימות שמועדן הגיע בתקופה.` : 'אין בתקופה הזו משימות שמועדן הגיע.'} סך הכול הושלמו {total.done}.</p></div>
    <Chips label="חלוקה" options={[['team', 'לפי צוות'], ['person', 'לפי אדם']]} value={by} onChange={setBy} />
    <div className="card pad">{rows.map((g) => <div key={g.id} className="pbar"><b>{g.name}</b><span>{g.pct === null ? 'אין נתון' : `${g.pct}%`}</span><i><i style={{ width: `${g.pct ?? 0}%` }} /></i><small>{g.ontime} מתוך {g.due} בזמן, הושלמו {g.done}{g.late > 0 && `, ${g.late} באיחור עכשיו`}</small></div>)}{!rows.length && <p className="empty">אין נתונים בתקופה הזו.</p>}</div>
  </>
}

function Find({ all }: { all: Rec[] }) {
  const m = useMeta(), name = useName(), [f, setF] = useState({ q: '', who: '', team: '', st: '', p: '' }), [n, setN] = useState(30), set = (x: Partial<typeof f>) => { setF({ ...f, ...x }); setN(30) }
  const day = (s: string) => new Date(s).toLocaleDateString('sv'), r = f.p ? preset(f.p as Preset) : null, hit = (d: string | null) => !r || (!!d && d >= r.from && d <= r.to)
  const items = all.filter((x) => (!f.who || x.assignees.includes(f.who)) && (!f.team || x.team_id === f.team) && (!f.st || (f.st === 'open' ? isOpen(x) : f.st === 'late' ? isLate(x) : x.status === f.st)) && (hit(day(x.created_at)) || hit(x.done_date)) && matches(x, f.q, name)).sort((a, b) => b.created_at.localeCompare(a.created_at))
  return <>
    <input type="search" aria-label="חיפוש במשימות" placeholder="מה הוטל? חפש מילה, שם או הערה" value={f.q} onChange={(e) => set({ q: e.target.value })} />
    <div className="two"><Pick label="על מי" value={f.who} onChange={(who) => set({ who })} empty="כולם" options={m.people.map((p) => [p.id, p.full_name])} />{m.teams.length > 1 && <Pick label="צוות" value={f.team} onChange={(team) => set({ team })} empty="כל הצוותים" options={m.teams.map((t) => [t.id, t.name])} />}
      <Pick label="מצב" value={f.st} onChange={(st) => set({ st })} empty="הכול" options={[['done', 'הושלמו'], ['open', 'פתוחות'], ['late', 'באיחור'], ['cancelled', 'בוטלו']]} /><Pick label="נפתחו או הושלמו ב" value={f.p} onChange={(p) => set({ p })} empty="כל הזמן" options={PRESETS.map((p) => [p, p])} /></div>
    <p aria-live="polite"><b>{items.length} משימות</b></p>
    <div className="card">{items.slice(0, n).map((x) => <button key={x.id} className="row" onClick={() => go('r/' + x.id)}><span className="grow"><b>{x.title}</b><span className="sub">{x.assignees.map(name).join(', ')}</span>
      <span className="sub">נפתחה {fmtDate(day(x.created_at))} על ידי {name(x.created_by)}{x.done_date ? `. הושלמה ${fmtDate(x.done_date)} ${x.data.done_time ?? ''}` : `. ${statusText(x)}`}</span></span></button>)}
      {!items.length && <p className="empty">לא נמצאו משימות.</p>}{items.length > n && <button className="row link" onClick={() => setN(n + 50)}>הצג עוד ({items.length - n})</button>}</div>
  </>
}
