import { useEffect, useState } from 'react'
import { call, message } from '../lib/api'
import { fmtTime } from '../lib/dates'
import { canMessage, inTeam, leads, soldierTo } from '../lib/model'
import { armSound, play, SOUNDS, type Sound } from '../lib/sound'
import { useSave } from './Settings'
import { sendFile } from '../lib/photos'
import type { FileRef } from '../lib/types'
import { VoicePicker, VoicePlay } from '../Voice'
import { ackPopup, sync, useStore } from '../lib/store'
import { go } from '../nav'
import { Chips, Err, F, Section, toast, toggle, useMeta } from '../ui'

interface Msg { voice?: FileRef | null; id: string; body: string; at: string; from: string; cmd?: boolean; ended_at: string | null; audience: string | null; mine: { acked_at: string | null } | null; people: { name: string; active: boolean; acked_at: string | null }[] | null }

/** ההודעה הראשונה שמחכה לאישור. מכסה את כל האפליקציה עד שמאשרים. */
export const usePopups = () => { const { meta, acked } = useStore(); return meta?.popups?.filter((x) => !acked.has(x.id)) ?? [] }
export function Popup() {
  const list = usePopups(), x = list[0], [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const { meta } = useStore(), hears = !!meta?.settings.cmd_sound?.value.people.includes(meta.me.id)
  useEffect(() => { if (hears) return armSound() }, [hears])
  useEffect(() => { if (x?.sound) return play(x.sound) }, [x?.id])
  if (!x) return null
  const ok = async () => { setBusy(true); setErr(''); try { await ackPopup(x.id) } catch (e) { console.error(e); setErr('לא הצלחנו לשמור את האישור במכשיר. נסה שוב.') } finally { setBusy(false) } }
  return <div className="popup"><div key={x.id} role="alertdialog" aria-modal="true" aria-labelledby="popup-t" aria-describedby="popup-b">
    <h2 id="popup-t">{x.cmd === false ? 'הודעה' : 'פקודה!'}</h2><p><b>הודעה מ{x.from}</b></p><p className="sub">{fmtTime(x.at)}{list.length > 1 && ` · עוד ${list.length - 1} אחריה`}</p>
    <p id="popup-b" className="pre">{x.body}</p>{x.voice && <VoicePlay rec={x.id} f={x.voice} />}<Err>{err}</Err>
    <button className="btn main big" autoFocus disabled={busy} onClick={ok}>קראתי ואישרתי</button></div></div>
}

export function MessageForm() {
  const m = useMeta(), boss = m.me.role === 'manager', [id] = useState(() => crypto.randomUUID()), [body, setBody] = useState(''), [to, setTo] = useState<string[]>([]), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [voice, setVoice] = useState<FileRef>(), [rec, setRec] = useState(false)
  if (!canMessage(m)) return <Err>אין לך הרשאה לשלוח הודעות.</Err>
  const teams = m.teams.filter((t) => t.active && (boss || leads(m, t.id))), people = m.people.filter((p) => p.active && p.id !== m.me.id && (boss || leads(m, p.team_id))), direct = soldierTo(m), head = boss || direct.length ? undefined : m.people.find((p) => p.id === m.head && p.active)
  const all = to.includes('all'), n = people.filter((p) => to.includes('p:' + p.id)).length
  const reach = m.people.filter((p) => p.active && p.id !== m.me.id && (to.includes('p:' + p.id) || (p.role !== 'reservist' && (all || teams.some((t) => to.includes('t:' + t.id) && inTeam(p, t.id)))))).length
  const flip = (k: string) => setTo(k === 'all' ? (all ? [] : ['all']) : to.includes(k) ? to.filter((x) => x !== k) : [...to.filter((x) => x !== 'all'), k])
  const send = async () => {
    setBusy(true); setErr('')
    const pick = (c: string) => to.filter((x) => x.startsWith(c)).map((x) => x.slice(2))
    try { if (voice) await sendFile(id, voice.id) } catch { setErr('ההקלטה לא נשלחה. בדוק שיש קליטה ונסה שוב.'); return setBusy(false) }
    try { await call('send_message', { ...(voice && { p_voice: voice }), p_id: id, p_body: body, p_all: all, p_teams: pick('t:'), p_people: pick('p:') }); toast('ההודעה נשלחה'); go('messages') } catch (e) { setErr(message(e)); setBusy(false) }
  }
  return <form className="card pad" onSubmit={(e) => { e.preventDefault(); void send() }}>
    <F label="מה ההודעה?" hint="ההודעה תקפוץ על המסך של כל נמען, ולא תיעלם עד שיאשר."><textarea rows={5} maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} /></F>
    <VoicePicker rec={id} value={voice} onChange={setVoice} onBusy={setRec} />
    <Chips label={boss ? 'לאיזה צוות?' : 'למי לשלוח?'} options={[...(boss ? [['all', 'כל המחלקה']] as [string, string][] : []), ...teams.map((t): [string, string] => ['t:' + t.id, t.name]), ...(head ? [head] : direct).map((p): [string, string] => ['p:' + p.id, p.full_name])]} value={to} onChange={flip} />
    {!all && people.length > 0 && <details open={n > 0 || undefined}><summary>לבחור אנשים בשם{n > 0 && ` (${n})`}</summary><Chips label="אנשים" options={people.map((p) => ['p:' + p.id, p.full_name + (p.role === 'reservist' ? ' (מילואים)' : '')])} value={to} onChange={flip} /></details>}
    <Err>{err}</Err>
    <button className="btn main big" disabled={busy || rec || !(body.trim() || voice) || !reach}>{busy ? 'שולח…' : reach === 1 ? 'שלח לאדם אחד' : reach ? `שלח ל-${reach} אנשים` : 'שלח הודעה'}</button>
  </form>
}

function SoundPick() {
  const m = useMeta(), s = m.settings.cmd_sound, [v, set] = useState(s.value), { save, err, busy } = useSave('cmd_sound', s.version, () => {})
  return <details className="card pad"><summary>צליל לפקודות שלי</summary><div className="sec" style={{ gap: 16 }}><p className="sub">מתנגן רק כשהאפליקציה פתוחה, רק אצל מי שנבחר, ורק בפקודה שאתה שולח.</p>
    <Chips label="איזה צליל (לחיצה משמיעה)" options={Object.entries(SOUNDS)} value={v.sound} onChange={(x) => { play(x as Sound); set({ ...v, sound: x as Sound }) }} />
    <Chips label="אצל מי" options={m.people.filter((p) => (p.active && p.id !== m.me.id) || v.people.includes(p.id)).map((p) => [p.id, p.full_name])} value={v.people} onChange={(x) => set({ ...v, people: toggle(v.people, x) })} />
    <Err>{err}</Err><button className="btn main" disabled={busy} onClick={() => void save(v)}>שמור</button></div></details>
}

function Item({ x, reload }: { x: Msg; reload: () => void }) {
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), wait = x.people?.filter((p) => !p.acked_at && p.active) ?? [], done = x.people?.filter((p) => p.acked_at) ?? []
  const run = async (fn: string, msg: string) => { setBusy(true); setErr(''); try { await call(fn, { p_id: x.id }); toast(msg); void sync(); reload() } catch (e) { setErr(message(e)) } finally { setBusy(false) } }
  return <div className="card pad"><div>{x.cmd !== false && <p className="cmd">פקודה!</p>}<p className="pre"><b>{x.body}</b></p><p className="sub">{x.from}, {fmtTime(x.at)}{x.audience && ` · אל: ${x.audience}`}</p>{x.voice && <VoicePlay rec={x.id} f={x.voice} />}</div>
    {x.mine && <p className="sub">{x.mine.acked_at ? `אישרת ב-${fmtTime(x.mine.acked_at)}` : 'עוד לא אישרת'}</p>}
    {x.people && <>
      <p className="chips"><span className={'tag ' + (wait.length ? 'bad' : 'ok')}>{wait.length ? `אישרו ${done.length} מתוך ${done.length + wait.length}` : 'כולם אישרו'}</span>{x.ended_at && <span className="tag">הופסקה</span>}</p>
      {wait.length > 0 && <p><b>עוד לא אישרו:</b> {wait.map((p) => p.name).join(', ')}</p>}
      {done.length > 0 && <details><summary>מי אישר ומתי</summary><dl>{done.map((p, i) => <div key={i} style={{ display: 'contents' }}><dt>{p.name}</dt><dd>{fmtTime(p.acked_at!)}</dd></div>)}</dl></details>}
      <Err>{err}</Err>
      {wait.length > 0 && !x.ended_at && <div className="btns"><button className="btn" disabled={busy} onClick={() => run('remind_message', 'התזכורת נשלחה')}>שלח תזכורת</button>
        <button className="btn" disabled={busy} onClick={() => { if (confirm('להפסיק את ההודעה? היא לא תקפוץ יותר למי שעוד לא אישר.')) void run('end_message', 'ההודעה הופסקה') }}>הפסק הודעה</button></div>}</>}
  </div>
}
export function Messages() {
  const m = useMeta(), { lastSync } = useStore(), [rows, setRows] = useState<Msg[]>(), [more, setMore] = useState(false), [err, setErr] = useState('')
  const load = async (before: string | null = null) => {
    try { const r = await call<Msg[]>('list_messages', { p_before: before }); setErr(''); setRows((o) => before ? [...(o ?? []), ...r] : [...r, ...(o ?? []).filter((x) => r.length === 30 && x.at < r[29].at)]); if (before || !rows || rows.length <= 30) setMore(r.length === 30) } catch (e) { setErr(message(e)) }
  }
  useEffect(() => { void load() }, [lastSync])
  return <>
    {canMessage(m) && <button className="btn main big" onClick={() => go('messages/new')}>הודעה חדשה</button>}
    {m.me.owner && m.settings.cmd_sound && <SoundPick key={m.settings.cmd_sound.version} />}
    <Err>{err}</Err>
    {rows ? rows.length ? <Section title="הודעות">{rows.map((x) => <Item key={x.id} x={x} reload={load} />)}</Section> : <p className="empty">אין הודעות.</p> : !err && <p className="empty">טוען…</p>}
    {more && <button className="btn" onClick={() => load(rows!.at(-1)!.at)}>הצג עוד</button>}
  </>
}
