import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { addDays, daysBetween, fmtDate, iso, parse, today, weekStart } from '../lib/dates'
import { access, isOpen, PRIORITIES, inTeam } from '../lib/model'
import { save, useStore } from '../lib/store'
import { byDue, load, mark, overloads, short, span, tone, TONES, type Tone } from '../lib/tasks'
import { isTask } from '../lib/metrics.ts'
import type { Rec } from '../lib/types'
import { range } from '../lib/week.ts'
import { go } from '../nav'
import { Chips, F, Pick, RecList, Section, toast, useMeta, useName } from '../ui'

interface Move { r: Rec; days: number }
export function GanttScreen({ query }: { query: URLSearchParams }) {
  const m = useMeta(), name = useName(), { records } = useStore(), now = today(), box = useRef<HTMLDivElement>(null)
  const [s, setS] = useState({ by: query.get('by') === 'month' ? 'month' : 'week', n: Number(query.get('n')) || 0, g: query.get('g') ?? (m.me.role === 'soldier' ? 'person' : 'team'), team: query.get('team') ?? '' })
  const upd = (p: Partial<typeof s>) => { const x = { ...s, ...p }; setS(x); setMove(null); history.replaceState(null, '', `#/gantt?by=${x.by}&n=${x.n}&g=${x.g}&team=${x.team}`) }
  const [move, setMove] = useState<Move | null>(null), drag = useRef<{ x: number; w: number; moved: boolean } | null>(null)
  const first = parse(now), month = new Date(first.getFullYear(), first.getMonth() + s.n, 1)
  const from = s.by === 'week' ? addDays(weekStart(now), s.n * 7) : iso(month), len = s.by === 'week' ? 7 : new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate(), days = Array.from({ length: len }, (_, i) => addDays(from, i)), to = days[len - 1]
  const all = [...records.values()].filter((r) => isTask(r) && r.status !== 'cancelled'), max = m.settings.tasks.value.max_per_day
  const inView = all.filter((r) => { const x = span(r); return x && x.from <= to && (x.lateTo ?? x.to) >= from && (!s.team || r.team_id === s.team || r.assignees.some((a) => m.people.find((p) => p.id === a)?.team_id === s.team)) }).sort(byDue)
  const undated = all.filter((r) => isOpen(r) && !r.due_date && (!s.team || r.team_id === s.team))
  const people = m.people.filter((p) => (!s.team || inTeam(p, s.team)) && inView.some((r) => r.assignees.includes(p.id)))
  const groups: { key: string; title: string; items: Rec[]; who?: string }[] = s.g === 'person' ? people.map((p) => ({ key: p.id, title: p.full_name, who: p.id, items: inView.filter((r) => r.assignees.includes(p.id)) }))
    : [...m.teams.map((t) => ({ key: t.id, title: t.name, items: inView.filter((r) => r.team_id === t.id) })), { key: '', title: 'ללא צוות', items: inView.filter((r) => !r.team_id) }].filter((g) => g.items.length)
  const over = overloads(all, people.map((p) => p.id), days, max), target = (x: Move) => addDays(x.r.due_date!, x.days)

  // בטלפון החודש רחב מהמסך, ולכן הוא נפתח על היום
  useEffect(() => { const b = box.current!, c = b.querySelector('.g-head .now'); if (c && len > 7) b.scrollLeft -= b.getBoundingClientRect().right - 128 - c.getBoundingClientRect().right - 40 }, [from, len])

  const can = (r: Rec) => isOpen(r) && ['full', 'own'].includes(access(m, r))
  const down = (e: PointerEvent, r: Rec) => { if (!can(r) || !e.isPrimary) return; drag.current = { x: e.clientX, w: box.current!.querySelector('.g-days')!.getBoundingClientRect().width / len, moved: false }; e.currentTarget.setPointerCapture(e.pointerId) }
  // מימין לשמאל: גרירה שמאלה היא מועד מאוחר יותר
  const drift = (e: PointerEvent, r: Rec) => { const d = drag.current; if (!d) return; const dx = d.x - e.clientX; if (Math.abs(dx) > 6) d.moved = true; if (d.moved) setMove({ r, days: Math.round(dx / d.w) }) }
  const up = (r: Rec) => { const d = drag.current; drag.current = null; if (!d) return; if (!d.moved) go('r/' + r.id); else if (!move?.days) setMove(null) }
  const nudge = (r: Rec, n: number) => setMove((x) => { const days = (x?.r.id === r.id ? x.days : 0) + n; return days ? { r, days } : null })
  const apply = async () => {
    const { r, days: n } = move!; setMove(null)
    await save(r.id, { due_date: addDays(r.due_date!, n), ...(r.on_date && { on_date: addDays(r.on_date, n) }) }, r).then(() => toast('המועד עודכן, והמבצעים מקבלים הודעה'), () => toast('לא הצלחנו לשמור במכשיר. נסה שוב.'))
  }
  const col = (d: string) => Math.max(0, Math.min(len, daysBetween(from, d)))
  const bar = (r: Rec) => {
    const x = span(r)!, n = move?.r.id === r.id ? move.days : 0, a = addDays(x.from, n), b = addDays(x.to, n), i = col(a), w = Math.max(1, daysBetween(from, b) + 1 - i), cut = Math.min(w, len - i)
    const t = tone(r), css = { insetInlineStart: `${(i / len) * 100}%`, width: `${(cut / len) * 100}%` } as CSSProperties
    if (b < from && !x.lateTo) return null
    return <>
      {x.lateTo && !n && <i className="g-late" style={{ insetInlineStart: `${(col(addDays(x.to, 1)) / len) * 100}%`, width: `${((col(addDays(x.lateTo, 1)) - col(addDays(x.to, 1))) / len) * 100}%` }} />}
      {b >= from && a <= to && <button className={`g-bar t-${t}${n ? ' moving' : ''}${can(r) ? ' drag' : ''}`} style={css} data-task={r.id} aria-label={`${r.title}, ${TONES[t]}, ${PRIORITIES[r.data.priority ?? 'normal']}, יעד ${fmtDate(r.due_date)}`}
        onPointerDown={(e) => down(e, r)} onPointerMove={(e) => drift(e, r)} onPointerUp={() => up(r)} onPointerCancel={() => { drag.current = null; setMove(null) }}
        onClick={(e) => { if (!can(r) || e.detail === 0) go('r/' + r.id) }} onKeyDown={(e) => { if (can(r) && ['ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault(); nudge(r, e.key === 'ArrowLeft' ? 1 : -1) } }}>{mark(r)}</button>}</>
  }
  const label = s.by === 'week' ? range({ from, to }) : month.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' })
  return <>
    <div className="two"><Chips label="תצוגה" options={[['week', 'שבוע'], ['month', 'חודש']]} value={s.by} onChange={(by) => upd({ by, n: 0 })} /><Chips label="לפי" options={[['team', 'צוות'], ['person', 'אדם']]} value={s.g} onChange={(g) => upd({ g })} /></div>
    {m.teams.length > 1 && <Pick label="צוות" value={s.team} onChange={(team) => upd({ team })} empty="כל הצוותים" options={m.teams.map((t) => [t.id, t.name])} />}
    <div className="pager"><button className="btn" onClick={() => upd({ n: s.n - 1 })}>קודם</button><b>{label}</b><button className="btn" onClick={() => upd({ n: s.n + 1 })}>הבא</button></div>
    {over.length > 0 && <div className="note"><b>עומס יתר (מעל {max} משימות ביום)</b>{over.slice(0, 5).map((x) => <span key={x.who + x.day}>{name(x.who)}, {fmtDate(x.day)}: {x.n} משימות</span>)}{over.length > 5 && <span>ועוד {over.length - 5}.</span>}</div>}
    <div className="g-legend">{(Object.keys(TONES) as Tone[]).map((t) => <span key={t}><i className={'g-key t-' + t} />{TONES[t]}</span>)}<span><b>!</b> גבוהה</span><span><b>‼</b> דחופה</span></div>
    <div className={'card gantt by-' + s.by} ref={box} style={{ '--n': len } as CSSProperties}><div className="g-in">
      <div className="g-row g-head"><span className="g-name" /><div className="g-days">{days.map((d) => <span key={d} className={(d === now ? 'now ' : '') + (parse(d).getDay() > 4 ? 'off' : '')}>{s.by === 'week' && <small>{parse(d).toLocaleDateString('he-IL', { weekday: 'narrow' })}</small>}<b>{+d.slice(8)}</b></span>)}</div></div>
      {groups.map((g) => <div key={g.key}><div className="g-row g-group"><span className="g-name">{g.who ? <button onClick={() => go('people/' + g.who)}>{g.title}</button> : g.title}</span><div className="g-days">{days.map((d) => { const n = g.who ? load(all, g.who, d).length : 0; return <span key={d} className={n > max ? 'over' : ''}>{n > 0 && (n > max ? `⚠${n}` : n)}</span> })}</div></div>
        {g.items.map((r) => <div className="g-row" key={r.id}><button className="g-name" onClick={() => go('r/' + r.id)}>{r.title}<small>{[r.data.due_time, s.g === 'team' && (r.data.whole_team ? 'כל הצוות' : r.assignees.map(name).join(', '))].filter(Boolean).join(' · ')}</small></button><div className="g-days g-area">{days.map((d) => <span key={d} className={(d === now ? 'now ' : '') + (parse(d).getDay() > 4 ? 'off' : '')} />)}{bar(r)}</div></div>)}</div>)}
      {!groups.length && <p className="empty">אין משימות עם תאריך יעד בתקופה הזו.</p>}</div></div>
    {move && move.days !== 0 && <div className="g-ask" role="dialog" aria-label="שינוי מועד"><span><b>{move.r.title}</b><br />מ-{short(move.r.due_date!)} ל-{fmtDate(target(move))}</span>
      <F label="או בחר תאריך"><input type="date" value={target(move)} onChange={(e) => e.target.value && setMove({ r: move.r, days: daysBetween(move.r.due_date!, e.target.value) })} /></F>
      <div className="btns"><button className="btn main" onClick={apply}>העבר ועדכן מבצעים</button><button className="btn" onClick={() => setMove(null)}>ביטול</button></div></div>}
    <p className="sub">גרור משימה ימינה או שמאלה כדי לשנות את המועד. לחיצה פותחת אותה.</p>
    {undated.length > 0 && <Section title={`בלי תאריך יעד (${undated.length})`}><RecList items={undated} empty="" max={5} /></Section>}
    <button className="btn" onClick={() => go(`print/plan?from=${weekStart(from < now && now <= to ? now : from)}&team=${s.team}`)}>תוכנית עבודה שבועית להדפסה ולייצוא</button>
  </>
}
