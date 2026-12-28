import { useRef, useState, type FormEvent } from 'react'
import { fmtDate, today } from '../lib/dates'
import { diffPatch } from '../lib/merge'
import { access, AVAIL, has, isOpen, KINDS, matches, PRIORITIES, REPEATS, inTeam, leads, taskGiver } from '../lib/model'
import { addFile } from '../lib/photos'
import { save, useStore } from '../lib/store'
import { availOn, load, quickDates, short, team } from '../lib/tasks'
import type { Patch, Rec, RecordData } from '../lib/types'
import { back, go } from '../nav'
import { PhotoPicker } from '../Photos'
import { useGuests } from '../Guests'
import { VoicePicker, voices, withVoice } from '../Voice'
import { Check, Chips, DraftNote, Err, F, Pick, toast, toggle, useDraft, useMeta, useName } from '../ui'

type V = Pick<Rec, 'title' | 'body' | 'team_id' | 'on_date' | 'due_date' | 'assignees' | 'shared_with' | 'sensitive' | 'data'> & { id: string; seen: Rec | null }

export function TaskForm({ rec, who, day }: { rec?: Rec; who?: string | null; day?: string | null }) {
  const m = useMeta(), name = useName(), { records } = useStore(), me = m.me, admin = has(m, 'task'), lead = me.role === 'team_lead', giver = taskGiver(m), can = admin || lead || giver
  const d = useDraft<V>(rec ? 'edit-' + rec.id : 'new-task' + (who ?? ''), () => rec ? { ...rec, seen: rec } : {
    id: crypto.randomUUID(), seen: null, title: '', body: '', team_id: me.team_id, on_date: null, due_date: day ?? null, assignees: who ? [who] : can ? [] : [me.id], shared_with: [], sensitive: false,
    data: { priority: 'normal', ...(can && { need_photo: true }) },
  })
  const v = d.value, [err, setErr] = useState(''), [item, setItem] = useState(''), [q, setQ] = useState(''), [busy, setBusy] = useState(false), [rec1, setRec1] = useState(false), live = useRef(v.data); live.current = v.data
  const data = (p: RecordData) => { live.current = { ...live.current, ...p }; d.set({ data: live.current }) }
  const guests = useGuests(v.data.guests ?? [], (g) => data({ guests: g }))
  if (rec && !['full', 'own'].includes(access(m, rec))) return <Err>אין לך הרשאה לערוך את המשימה הזו.</Err>

  const all = [...records.values()], whole = !!v.data.whole_team, max = m.settings.tasks.value.max_per_day, on = v.due_date ?? today()
  const teams = m.teams.filter((t) => t.active && (admin || leads(m, t.id))), members = whole && v.team_id ? team(m, v.team_id) : []
  const people = m.people.filter((p) => (p.active && (admin || (lead ? m.teams.some((t) => leads(m, t.id) && inTeam(p, t.id)) : p.team_id === me.team_id && p.role === 'soldier'))) || v.assignees.includes(p.id))
  const hint = (id: string) => { const p = m.people.find((x) => x.id === id)!, a = availOn(p, on), n = load(all, id, on).filter((r) => r.id !== v.id).length; return [a !== 'available' && AVAIL[a], n > 0 && `${n} באותו יום`].filter(Boolean).join(', ') }
  const chosen = whole ? members.map((p) => p.id) : v.assignees
  const warn = chosen.flatMap((id) => { const p = m.people.find((x) => x.id === id); if (!p) return []
    const a = availOn(p, on), n = load(all, id, on).filter((r) => r.id !== v.id).length + 1
    return [...(a !== 'available' ? [`${p.full_name} ${AVAIL[a]}${p.avail_until ? ` עד ${short(p.avail_until)}` : ''}.`] : []), ...(n > max ? [`ל${p.full_name} יהיו ${n} משימות ב-${short(on)}.`] : [])] })
  const reservists = chosen.filter((id) => m.people.find((p) => p.id === id)?.role === 'reservist' && !v.shared_with.includes(id))
  const links = v.data.links ?? [], list = v.data.checklist ?? []
  const found = q.trim().length > 1 ? all.filter((r) => ['inventory', 'doc', 'textile', 'report', 'file'].includes(r.kind) && !links.includes(r.id) && matches(r, q, name)).slice(0, 6) : []
  const addItem = () => { if (item.trim()) { data({ checklist: [...list, { id: crypto.randomUUID(), text: item.trim() }] }); setItem('') } }

  const files = async (fs: FileList | null) => {
    if (!fs?.length) return
    setBusy(true); setErr('')
    try { for (const f of fs) data({ files: [...(live.current.files ?? []), await addFile(f)] }) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!v.title.trim()) return setErr('חסרה כותרת המשימה.')
    const said = voices(v.data.files).length > 0
    if (!v.body.trim() && !said) return setErr('חסר תיאור המשימה. כתוב אותו או הקלט.')
    if (whole && !v.team_id) return setErr('בחר לאיזה צוות המשימה.')
    if (whole && !members.length) return setErr('אין אנשים פעילים בצוות הזה.')
    if (!chosen.length) return setErr(guests.all().length ? 'בחר גם מישהו מהאפליקציה שאחראי על המשימה, כדי שיהיה מי שיקבל אותה ויעדכן.' : 'בחר מי מבצע את המשימה.')
    const checklist = item.trim() ? [...list, { id: crypto.randomUUID(), text: item.trim() }] : list
    // משימה לאדם בצוות אחר שייכת לצוות שלו, כדי שהמפקד שלו יראה אותה
    const own = [...new Set(chosen.map((id) => m.people.find((p) => p.id === id)?.team_id ?? null))], one = own.length === 1 ? own[0] : null, team_id = whole || v.seen || !(admin || leads(m, one)) ? v.team_id : one
    const after: Patch = { title: v.title.trim(), body: v.body.trim() || 'ההנחיות בהקלטה', team_id, on_date: v.on_date, due_date: v.due_date, assignees: chosen, shared_with: v.shared_with, sensitive: v.sensitive,
      data: { ...v.data, ...(checklist.length || v.seen?.data.checklist ? { checklist } : {}), ...(guests.all().length || v.seen?.data.guests ? { guests: guests.all() } : { guests: undefined }), whole_team: whole, due_time: v.due_date ? v.data.due_time || null : null } }
    const patch = v.seen ? diffPatch(v.seen, after) : { ...after, kind: 'task' as const, status: 'open', done_date: null }
    if (v.seen && !Object.keys(patch).length) { d.done(); return back() }
    try { await save(v.id, patch, v.seen) } catch { return setErr('לא הצלחנו לשמור במכשיר. בדוק שיש מקום פנוי בטלפון ונסה שוב. הטיוטה שלך לא נמחקה.') }
    d.done(); toast(!navigator.onLine ? 'נשמר במכשיר. יישלח כשיחזור החיבור.' : v.seen ? 'נשמר' : 'המשימה נפתחה ונשלחת למבצעים')
    if (v.seen) back(); else go('r/' + v.id, true)
  }

  return <form onSubmit={submit} className="sec" style={{ gap: 16 }}>
    <DraftNote d={d} />
    <div className="card pad">
      <F label="כותרת המשימה"><input value={v.title} onChange={(e) => d.set({ title: e.target.value })} autoFocus={!rec} maxLength={200} placeholder="לדוגמה: לצבוע את הגשר" /></F>
      <F label="תיאור המשימה"><textarea value={v.body} onChange={(e) => d.set({ body: e.target.value })} /></F>
      <VoicePicker rec={v.id} value={voices(v.data.files)[0]} onChange={(f) => data({ files: withVoice(live.current.files, f) })} onBusy={setRec1} />
      {can && <>
        {!giver && <Chips label="למי?" options={[['people', 'לאנשים מסוימים'], ['team', 'לצוות שלם']]} value={whole ? 'team' : 'people'} onChange={(x) => { data({ whole_team: x === 'team' }); if (x === 'team' && !teams.some((t) => t.id === v.team_id)) d.set({ team_id: teams.length === 1 ? teams[0].id : null }) }} />}
        {whole ? <><Chips label="איזה צוות" options={teams.map((t) => [t.id, t.name])} value={v.team_id ?? ''} onChange={(team_id) => d.set({ team_id })} />
          {v.team_id && <p className="sub">{members.length ? `תישלח ל: ${members.map((p) => p.full_name).join(', ')}` : 'אין אנשים פעילים בצוות הזה.'}</p>}</>
          : <fieldset className="f"><legend>מי מבצע</legend><div className="chips">{people.map((p) => <button type="button" key={p.id} className="chip" aria-pressed={v.assignees.includes(p.id)} onClick={() => d.set({ assignees: toggle(v.assignees, p.id) })}>{p.full_name}{hint(p.id) && <small> · {hint(p.id)}</small>}</button>)}</div></fieldset>}
        {warn.length > 0 && <div className="note">{warn.slice(0, 4).map((x) => <span key={x}>{x}</span>)}{warn.length > 4 && <span>ועוד {warn.length - 4}.</span>}</div>}
        {reservists.length > 0 && <p className="sub">{admin ? `${reservists.map(name).join(', ')}: הצפייה במשימה הזו תיפתח עם השמירה.` : 'מילואימניק יקבל את המשימה רק אחרי שמנהל המחלקה יאשר לו צפייה.'}</p>}
      </>}
      {guests.el}
      <fieldset className="f"><legend>עד מתי?</legend><div className="chips">{quickDates().map(([t, x]) => <button type="button" key={t} className="chip" aria-pressed={v.due_date === x} onClick={() => d.set({ due_date: v.due_date === x ? null : x })}>{t}</button>)}</div></fieldset>
      <div className="two"><F label="תאריך יעד"><input type="date" value={v.due_date ?? ''} onChange={(e) => d.set({ due_date: e.target.value || null })} /></F>
        <F label="שעת יעד"><input type="time" disabled={!v.due_date} value={v.data.due_time ?? ''} onChange={(e) => data({ due_time: e.target.value })} /></F></div>
      <Chips label="דחיפות" options={Object.entries(PRIORITIES)} value={v.data.priority ?? 'normal'} onChange={(priority) => data({ priority })} />
    </div>

    <details className="card pad" open={!!rec}><summary>תמונות, קבצים, סעיפים, חזרה ועוד</summary><div className="sec" style={{ gap: 18 }}>
      <PhotoPicker rec={v.id} data={v.data} onData={data} label="תמונות" />
      <fieldset className="f"><legend>קבצים</legend>{v.data.files?.filter((f) => !f.voice).map((f) => <div key={f.id} className="line"><span className="grow">{f.name}</span><button type="button" className="link" onClick={() => data({ files: v.data.files!.filter((x) => x.id !== f.id) })}>הסר</button></div>)}
        <label className="btn file">{busy ? 'מצרף…' : 'צרף קובץ'}<input type="file" multiple disabled={busy} onChange={(e) => { void files(e.target.files).then(() => { e.target.value = '' }) }} /></label></fieldset>
      <fieldset className="f"><legend>תתי-משימות ורשימת בדיקה</legend>
        {list.map((c) => <div key={c.id} className="line"><input aria-label="סעיף" value={c.text} maxLength={300} onChange={(e) => data({ checklist: list.map((x) => (x.id === c.id ? { ...x, text: e.target.value } : x)) })} />
          {chosen.length > 1 && <select aria-label={'מי מבצע את ' + c.text} value={c.who ?? ''} onChange={(e) => data({ checklist: list.map((x) => (x.id === c.id ? { ...x, who: e.target.value || undefined } : x)) })}><option value="">כולם</option>{chosen.map((id) => <option key={id} value={id}>{name(id)}</option>)}</select>}
          <button type="button" className="link" aria-label={'הסר את ' + c.text} onClick={() => data({ checklist: list.filter((x) => x.id !== c.id) })}>הסר</button></div>)}
        <div className="line"><input aria-label="סעיף חדש" placeholder="סעיף חדש" value={item} maxLength={300} onChange={(e) => setItem(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addItem() } }} /><button type="button" className="btn" disabled={!item.trim()} onClick={addItem}>הוסף</button></div></fieldset>
      <fieldset className="f"><legend>קישור למלאי או לתיעוד</legend>{links.map((id) => <div key={id} className="line"><span className="grow">{records.get(id)?.title ?? 'פריט שלא פתוח לך'}</span><button type="button" className="link" onClick={() => data({ links: links.filter((x) => x !== id) })}>הסר</button></div>)}
        <input type="search" aria-label="חיפוש פריט לקישור" placeholder="חפש לפי שם, מק״ט או תוכן" value={q} onChange={(e) => setQ(e.target.value)} />
        {found.map((r) => <button type="button" key={r.id} className="chip" style={{ textAlign: 'start' }} onClick={() => { data({ links: [...links, r.id] }); setQ('') }}>{KINDS[r.kind].one}: {r.title}</button>)}</fieldset>
      <Pick label="משימה חוזרת" value={v.data.repeat ?? ''} onChange={(repeat) => data({ repeat })} empty="לא חוזרת" options={Object.entries(REPEATS)} />
      {v.data.repeat && <p className="sub">המשימה הבאה תיפתח לבד ותישלח למבצעים, לפי {v.on_date ? 'תאריך ההתחלה' : v.due_date ? 'תאריך היעד' : 'היום'}{(v.on_date ?? v.due_date) && ` (${fmtDate(v.on_date ?? v.due_date)})`}.</p>}
      <F label="תאריך התחלה" hint="לעבודה של כמה ימים. בגאנט היא תוצג מההתחלה ועד היעד."><input type="date" value={v.on_date ?? ''} max={v.due_date ?? undefined} onChange={(e) => d.set({ on_date: e.target.value || null })} /></F>
      {can && <Check label="חובה לצרף תמונה בסיום" checked={!!v.data.need_photo} onChange={(need_photo) => data({ need_photo })} />}
      {admin && teams.length > 0 && !whole && rec && <Pick label="צוות אחראי" value={v.team_id ?? ''} onChange={(x) => d.set({ team_id: x || null })} empty="ללא צוות" options={teams.map((t) => [t.id, t.name])} />}
      {has(m, 'sensitive') && <Check label="מידע רגיש: מוסתר ממפקד הצוות ומסגנים ללא הרשאה" checked={v.sensitive} onChange={(sensitive) => d.set({ sensitive })} />}
      {admin && <Chips label="לפתוח לצפייה גם ל" options={m.people.filter((p) => p.active && p.role !== 'manager' && !chosen.includes(p.id) || v.shared_with.includes(p.id)).map((p) => [p.id, p.full_name])} value={v.shared_with} onChange={(x) => d.set({ shared_with: toggle(v.shared_with, x) })} />}
    </div></details>
    <Err>{err}</Err>
    <button className="btn main big" disabled={busy || rec1}>{rec ? 'שמור' : can ? 'שלח משימה' : 'שמור'}</button>
    {rec && isOpen(rec) && <p className="sub">אם המועד ישתנה, המבצעים יקבלו הודעה.</p>}
  </form>
}
