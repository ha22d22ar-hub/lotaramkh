import { useEffect, useState } from 'react'
import { ApiError, call, message } from '../lib/api'
import { fmtDate, fmtTime, parse, today } from '../lib/dates'
import { has } from '../lib/model'
import { DAYS } from '../lib/routines.ts'
import { sync } from '../lib/store'
import type { CleanDay, SettingsMap } from '../lib/types'
import { Check, Chips, DraftNote, Err, F, Pick, Section, toast, toggle, useDraft, useMeta } from '../ui'
import { useSave } from './Settings'

export const KIND = { small: 'מסדר קטן', big: 'מסדר גדול' }
export const WHO = { girls: 'בנות', boys: 'בנים', all: 'כולם' }
interface Past { day: string; kind: 'small' | 'big'; done: boolean; by: string | null; at: string | null; note: string | null; missed: string[] }
const lines = (s: string) => [...new Set(s.split('\n').map((x) => x.trim()).filter(Boolean))]
const info = (d: CleanDay) => [WHO[d.who], d.place].filter(Boolean).join(', ')

/** המסדר של היום, הסדר השבועי ומה היה בחודש האחרון */
export function Cleaning() {
  const m = useMeta(), s = m.settings.cleaning, now = m.cleaning, admin = has(m, 'settings'), [edit, setEdit] = useState(false), [past, setPast] = useState<Past[]>([]), [err, setErr] = useState('')
  useEffect(() => { call<Past[]>('list_cleanings', {}).then((x) => { setPast(x); setErr('') }, (e) => setErr(message(e))) }, [])
  if (!s) return null
  const c = s.value, dow = new Date().getDay(), d = now?.day === today() ? c.days[dow] : undefined, days = Object.keys(c.days).sort()
  if (edit) return <Edit key={s.version} close={() => setEdit(false)} />
  return <><Section title="המסדר של היום" action={admin ? <button className="link" onClick={() => setEdit(true)}>הגדרות</button> : undefined}>
      {d && now ? <Today key={now.day + (now.done?.at ?? '')} d={d} now={now} /> : <p className="empty">{days.length ? 'היום אין מסדר.' : 'עוד לא הוגדרו מסדרים.'}</p>}</Section>
    {days.length > 0 && <Section title="מסדרים בשבוע"><div className="card">{days.map((k) => { const x = c.days[k]; return <div key={k} className="row"><span className="grow"><b>יום {DAYS[+k]}: {KIND[x.kind]}</b><span className="sub">{info(x)}, עד {x.due}</span></span>{+k === dow && <span className="tag">היום</span>}</div> })}</div></Section>}
    <Err>{err}</Err>
    {past.length > 0 && <details><summary>מסדרים קודמים</summary><div className="card">{past.map((x) => <div key={x.day} className="row"><span className="grow"><b>{fmtDate(x.day)}, {KIND[x.kind]}</b><span className="sub">{x.done ? `סימון: ${x.by}, ${fmtTime(x.at)}` : 'לא סומן'}{x.missed.length > 0 && `. לא נעשה: ${x.missed.join(', ')}`}{x.note && `. ${x.note}`}</span></span><span className={'tag ' + (!x.done ? 'bad' : x.missed.length ? 'warn' : 'ok')}>{!x.done ? 'לא נעשה' : x.missed.length ? 'חלקי' : 'נעשה'}</span></div>)}</div></details>}
  </>
}

function Today({ d, now }: { d: CleanDay; now: NonNullable<ReturnType<typeof useMeta>['cleaning']> }) {
  const m = useMeta(), c = m.settings.cleaning!.value, list = c[d.kind], done = now.done, group = d.who === 'all' ? [] : c[d.who].map((id) => m.people.find((p) => p.id === id && p.active)?.full_name).filter(Boolean)
  const draft = useDraft(`clean-${now.day}-${done?.at ?? ''}`, () => ({ ok: done?.items.filter((x) => x.ok).map((x) => x.t) ?? [] as string[], note: done?.note ?? '' })), v = draft.value
  const [open, setOpen] = useState(!done), [err, setErr] = useState(''), [busy, setBusy] = useState(false), ok = list.filter((x) => v.ok.includes(x)), left = list.length - ok.length, missed = done?.items.filter((x) => !x.ok).map((x) => x.t) ?? []
  const send = async () => {
    setBusy(true); setErr('')
    try { await call('mark_cleaning', { p_day: now.day, p_seen: done?.at ?? null, p_done: ok, p_note: v.note }); draft.done(); toast('המסדר סומן'); await sync() }
    catch (e) { if (e instanceof ApiError && e.code === 'CONFLICT') void sync(); setErr(message(e)) } finally { setBusy(false) }
  }
  return <div className="card pad"><h2>{KIND[d.kind]}</h2><p><b>{info(d)}</b>{group.length > 0 && <span className="sub"> ({group.join(', ')})</span>}</p>
    {done && !open ? <><p><span className={'tag ' + (missed.length ? 'warn' : 'ok')}>{missed.length ? 'נעשה חלקית' : 'נעשה'}</span></p>{missed.length > 0 && <p><b>לא נעשה:</b> {missed.join(', ')}</p>}{done.note && <p>{done.note}</p>}<p className="sub">{done.by}, {fmtTime(done.at)}</p>{now.mark && <button className="btn" onClick={() => setOpen(true)}>תיקון</button>}</>
      : now.mark ? <><p className="sub">סמן כל פרק שנעשה, ואז לחץ על הכפתור למטה. אם לא יסומן עד {d.due}, תישלח התראה למנהל.</p>
        <div className="cleanlist">{list.map((x) => <Check key={x} label={x} checked={v.ok.includes(x)} onChange={() => draft.set({ ok: toggle(v.ok, x) })} />)}</div>
        {left > 0 && <button className="btn" onClick={() => draft.set({ ok: list })}>סמן הכול</button>}
        <F label="הערה (לא חובה)"><textarea rows={2} maxLength={500} value={v.note} onChange={(e) => draft.set({ note: e.target.value })} /></F>
        <Err>{err}</Err><button className="btn main big" disabled={busy || !ok.length} onClick={() => void send()}>{busy ? 'שולח…' : left && ok.length ? `נעשה מסדר, חוץ מ-${left}` : 'נעשה מסדר'}</button></>
      : <><p className="sub">לסיים עד {d.due}. מה צריך לעשות:</p><ol className="cleanol">{list.map((x) => <li key={x}>{x}</li>)}</ol></>}</div>
}

function Edit({ close }: { close: () => void }) {
  const m = useMeta(), s = m.settings.cleaning!, d = useDraft('set-cleaning', () => ({ ...s.value, smallText: s.value.small.join('\n'), bigText: s.value.big.join('\n'), version: s.version })), v = d.value
  const { save, err, busy } = useSave('cleaning', v.version, () => { d.done(); close() })
  const people = (x: string[]) => m.people.filter((p) => p.active || x.includes(p.id)).map((p): [string, string] => [p.id, p.full_name])
  const day = (k: string, p: Partial<CleanDay> | null) => { const { [k]: old, ...rest } = v.days; d.set({ days: p ? { ...rest, [k]: { ...(old ?? { kind: 'small', who: 'all', place: '', remind: '18:00', due: '22:00' }), ...p } } : rest }) }
  const submit = () => save({ small: lines(v.smallText), big: lines(v.bigText), days: v.days, girls: v.girls, boys: v.boys, by: v.by, report_to: v.report_to, from: v.from ?? today() } satisfies SettingsMap['cleaning'])
  return <Section title="הגדרות מסדרים" action={<button className="link" onClick={close}>סגור</button>}><DraftNote d={d} />
    <div className="card pad"><Chips label="בנות" options={people(v.girls)} value={v.girls} onChange={(x) => d.set({ girls: toggle(v.girls, x), boys: v.boys.filter((y) => y !== x) })} />
      <Chips label="בנים" options={people(v.boys)} value={v.boys} onChange={(x) => d.set({ boys: toggle(v.boys, x), girls: v.girls.filter((y) => y !== x) })} />
      <Chips label="מי מסמן שנעשה מסדר" options={people(v.by)} value={v.by} onChange={(x) => d.set({ by: toggle(v.by, x) })} />
      <Pick label="למי מתריעים אם לא נעשה" value={v.report_to ?? ''} onChange={(x) => d.set({ report_to: x || null })} empty="מנהל המחלקה" options={people(v.report_to ? [v.report_to] : [])} /></div>
    {DAYS.map((n, i) => { const k = String(i), x = v.days[k]; return <div key={k} className="card pad"><Pick label={'יום ' + n} value={x?.kind ?? ''} onChange={(kind) => day(k, kind ? { kind: kind as CleanDay['kind'] } : null)} empty="אין מסדר" options={Object.entries(KIND)} />
      {x && <><Chips label="מי עושה" options={Object.entries(WHO)} value={x.who} onChange={(who) => day(k, { who: who as CleanDay['who'] })} /><F label="איפה"><input value={x.place} maxLength={80} onChange={(e) => day(k, { place: e.target.value })} /></F>
        <div className="two"><F label="תזכורת"><input type="time" value={x.remind} onChange={(e) => day(k, { remind: e.target.value })} /></F><F label="לסמן עד"><input type="time" value={x.due} onChange={(e) => day(k, { due: e.target.value })} /></F></div></>}</div> })}
    <div className="card pad"><F label="פרקים במסדר קטן" hint="כל פרק בשורה."><textarea rows={8} value={v.smallText} onChange={(e) => d.set({ smallText: e.target.value })} /></F>
      <F label="פרקים במסדר גדול" hint="כל פרק בשורה."><textarea rows={12} value={v.bigText} onChange={(e) => d.set({ bigText: e.target.value })} /></F></div>
    <Err>{err}</Err><button className="btn main big" disabled={busy} onClick={() => void submit()}>שמור</button></Section>
}

const SLOTS = [['am', 'בוקר'], ['noon', 'צהריים'], ['eve', 'ערב']] as const
/** הלו״ז השבועי הקבוע. שורה שמתחילה ב-! מודגשת. */
export function WeekPlan() {
  const m = useMeta(), s = m.settings.week_plan, dow = parse(today()).getDay(), [day, setDay] = useState(String(dow)), [edit, setEdit] = useState(false)
  if (!s) return <p className="empty">טוען…</p>
  const used = DAYS.map((_, i) => String(i)).filter((k) => +k < 5 || SLOTS.some(([t]) => s.value[k]?.[t]?.length)), at = used.includes(day) || day === 'all' ? day : used[0]
  if (edit) return <PlanEdit key={s.version} close={() => setEdit(false)} />
  return <><Chips label="יום" options={[...used.map((k): [string, string] => [k, DAYS[+k] + (+k === dow ? ' (היום)' : '')]), ['all', 'כל השבוע']]} value={at} onChange={setDay} />
    {(at === 'all' ? used : [at]).map((k) => <Section key={k} title={'יום ' + DAYS[+k]}><div className="card pad weekplan">{SLOTS.map(([t, n]) => <div key={t}><h3>{n}</h3>{s.value[k]?.[t]?.length ? <ul>{s.value[k][t]!.map((x, i) => <li key={i} className={x.startsWith('!') ? 'hot' : ''}>{x.replace(/^!\s*/, '')}</li>)}</ul> : <p className="sub">אין משהו קבוע</p>}</div>)}</div></Section>)}
    {has(m, 'settings') && <button className="btn" onClick={() => setEdit(true)}>עריכת הלו״ז</button>}</>
}
function PlanEdit({ close }: { close: () => void }) {
  const s = useMeta().settings.week_plan!, d = useDraft('set-week-plan', () => ({ text: Object.fromEntries(DAYS.flatMap((_, i) => SLOTS.map(([t]) => [i + t, (s.value[i]?.[t] ?? []).join('\n')]))) as Record<string, string>, version: s.version })), { text } = d.value
  const { save, err, busy } = useSave('week_plan', d.value.version, () => { d.done(); close() })
  return <><DraftNote d={d} /><p className="sub">כל פעולה בשורה. סימן ! בתחילת השורה מדגיש אותה.</p>
    {DAYS.map((n, i) => <details key={i} className="card pad" open={i === 0}><summary>יום {n}</summary>{SLOTS.map(([t, l]) => <F key={t} label={`${n}, ${l}`}><textarea rows={4} value={text[i + t]} onChange={(e) => d.set({ text: { ...text, [i + t]: e.target.value } })} /></F>)}</details>)}
    <Err>{err}</Err><div className="btns"><button className="btn main" disabled={busy} onClick={() => void save(Object.fromEntries(DAYS.map((_, i) => [String(i), Object.fromEntries(SLOTS.map(([t]) => [t, lines(text[i + t])]).filter(([, l]) => l.length))]).filter(([, x]) => Object.keys(x as object).length)))}>שמור</button><button className="btn" onClick={close}>ביטול</button></div></>
}
