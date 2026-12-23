import type { SettingsMap } from '../lib/types'
import { DraftNote, Err, F, Section, useDraft, useMeta } from '../ui'
import { allLinks, FIXED, sorted } from './Menu'
import { useSave } from './Settings'

type App = SettingsMap['app']
/** עורכים כאן רק את מה שמוצג. ההרשאות עצמן נשארות בשרת. */
export function EditApp() {
  const m = useMeta()
  if (!m.me.owner) return <Err>העריכה פתוחה לבעלים בלבד.</Err>
  return <Editor />
}

function Editor() {
  const m = useMeta(), s = m.settings.app, d = useDraft('set-app', () => ({ ...s.value, version: s.version })), v = d.value, { save, err, busy } = useSave('app', v.version, d.done)
  const groups = allLinks(m).map(([t, l]) => [t, sorted(l, v.order)] as const)
  const name = (k: string, x: string) => { const { [k]: _, ...rest } = v.names; d.set({ names: x ? { ...rest, [k]: x } : rest }) }
  const who = (k: string, x: string) => { const { [k]: _, ...rest } = v.who; d.set({ who: x ? { ...rest, [k]: x as App['who'][string] } : rest }) }
  const move = (g: number, i: number, by: number) => {
    const all = groups.map(([, l]) => l.map((x) => x[0])), l = all[g];
    [l[i], l[i + by]] = [l[i + by], l[i]]; d.set({ order: all.flat() })
  }
  const put = (x: App) => void save({ title: x.title.trim(), banner: x.banner.trim(), names: Object.fromEntries(Object.entries(x.names).map(([k, t]) => [k, t.trim()]).filter(([, t]) => t)), who: x.who, order: x.order })
  return <div className="sec"><DraftNote d={d} />
    <div className="card pad"><F label="שם האפליקציה"><input value={v.title} maxLength={40} placeholder="ניהול המחלקה" onChange={(e) => d.set({ title: e.target.value })} /></F>
      <F label="הודעה קבועה במסך הבית" hint="כולם רואים אותה. ריק: לא מוצגת."><textarea rows={2} maxLength={300} value={v.banner} onChange={(e) => d.set({ banner: e.target.value })} /></F></div>
    {groups.map(([t, l], g) => <Section key={t} title={v.names[t] || t}><div className="card pad"><F label="שם הקבוצה"><input value={v.names[t] ?? ''} maxLength={40} placeholder={t} onChange={(e) => name(t, e.target.value)} /></F></div>
      {l.map(([k, x], i) => <fieldset key={k} className="card pad" aria-label={x}><div className="two"><F label={`שם הכפתור (${x})`}><input value={v.names[k] ?? ''} maxLength={40} placeholder={x} onChange={(e) => name(k, e.target.value)} /></F>
        {!FIXED.includes(k) && <F label="מי רואה"><select value={v.who[k] ?? ''} onChange={(e) => who(k, e.target.value)}><option value="">כל מי שמורשה</option><option value="lead">מפקדים ומעלה</option><option value="manager">מנהלים</option><option value="owner">רק אני</option></select></F>}</div>
        <div className="btns"><button className="btn" disabled={!i} aria-label={`הזז למעלה: ${x}`} onClick={() => move(g, i, -1)}>למעלה</button><button className="btn" disabled={i === l.length - 1} aria-label={`הזז למטה: ${x}`} onClick={() => move(g, i, 1)}>למטה</button></div></fieldset>)}</Section>)}
    <Err>{err}</Err><button className="btn main big" disabled={busy} onClick={() => put(v)}>שמור ופרסם לכולם</button>
    <button className="btn" disabled={busy} onClick={() => confirm('להחזיר את כל השמות, הסדר והתצוגה למקור?') && put({ title: '', banner: '', names: {}, who: {}, order: [] })}>החזר הכול למקור</button></div>
}
