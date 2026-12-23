import { useState } from 'react'
import { PRESETS, preset, today, type Preset } from '../lib/dates'
import { ACTIVITIES, countBy, dateOf, investigate, type Activity } from '../lib/history'
import { has } from '../lib/model'
import { useStore } from '../lib/store'
import { Chips, F, Pick, RecList, Section, useMeta, useName } from '../ui'

export function HistoryScreen() {
  const { records } = useStore(), m = useMeta(), name = useName(), partners = m.settings.meeting_partners.value
  const textile = partners.find((p) => p.includes('טקסטיל')) ?? ''
  const [activity, setActivity] = useState<Activity>('meetings'), [partner, setPartner] = useState(''), [team, setTeam] = useState(''), [who, setWho] = useState('')
  const [period, setPeriod] = useState<Preset | ''>('החודש'), [range, setRange] = useState(preset('החודש')), [by, setBy] = useState('month')
  const pick = (p: string) => { setPeriod(p as Preset); if (p) setRange(preset(p as Preset)) }
  const ask = (a: Activity, p: Preset, x: { partner?: string; by?: string } = {}) => { setActivity(a); pick(p); setPartner(x.partner ?? ''); setTeam(''); setWho(''); setBy(x.by ?? 'month') }

  const found = investigate(records.values(), { activity, ...range, partner, team, who })
  const teamName = (id: string | null) => m.teams.find((t) => t.id === id)?.name ?? 'ללא צוות'
  const groups = by === 'team' ? countBy(found, (r) => [teamName(r.team_id)]).sort((a, b) => b[1] - a[1])
    : by === 'person' ? countBy(found, (r) => (r.kind !== 'report' && r.assignees.length ? r.assignees : [r.created_by]).map(name)).sort((a, b) => b[1] - a[1])
      : countBy(found, (r) => [dateOf(activity, r).slice(0, 7)]).sort().map(([k, n]): [string, number] => [new Date(k + '-02').toLocaleDateString('he-IL', { month: 'long', year: 'numeric' }), n])
  const limited = m.me.role !== 'manager' && !(['meeting', 'task', 'report', 'doc'].every((k) => has(m, k)))

  return <>
    <Section title="שאלות נפוצות"><div className="chips">
      {textile && <button className="chip" onClick={() => ask('meetings', '3 חודשים אחרונים', { partner: textile })}>פגישות עם טקסטיל ב-3 חודשים אחרונים</button>}
      <button className="chip" onClick={() => ask('infra', 'השנה')}>סיורים בתשתיות השנה</button>
      <button className="chip" onClick={() => ask('tasks_done', 'החודש', { by: 'team' })}>משימות שהושלמו החודש לפי צוות</button>
    </div></Section>
    <div className="card pad">
      <div className="two">
        <Pick label="סוג פעילות" value={activity} onChange={(v) => setActivity(v as Activity)} options={Object.entries(ACTIVITIES)} />
        <Pick label="תקופה" value={period} onChange={pick} empty="תאריכים לבחירה" options={PRESETS.map((p) => [p, p])} />
        <F label="מתאריך"><input type="date" value={range.from} max={range.to} onChange={(e) => { setPeriod(''); setRange({ ...range, from: e.target.value || range.from }) }} /></F>
        <F label="עד תאריך"><input type="date" value={range.to} max={today()} onChange={(e) => { setPeriod(''); setRange({ ...range, to: e.target.value || range.to }) }} /></F>
        {activity === 'meetings' && <Pick label="עם מי" value={partner} onChange={setPartner} empty="כולם" options={partners.map((p) => [p, p])} />}
        {m.teams.length > 1 && <Pick label="צוות" value={team} onChange={setTeam} empty="כל הצוותים" options={m.teams.map((t) => [t.id, t.name])} />}
        <Pick label="מבצע" value={who} onChange={setWho} empty="כולם" options={m.people.map((p) => [p.id, p.full_name])} />
      </div>
    </div>
    <div className="card pad" aria-live="polite">
      <div><span className="big-num">{found.length}</span> <b>{ACTIVITIES[activity]}{partner && activity === 'meetings' ? ` עם ${partner}` : ''}</b></div>
      {limited && <p className="sub">המספר כולל רק פריטים שפתוחים לך לצפייה.</p>}
      {found.length > 0 && <>
        <Chips label="חלוקה לפי" options={[['month', 'חודש'], ['team', 'צוות'], ['person', 'אדם']]} value={by} onChange={setBy} />
        <table><tbody>{groups.map(([k, n]) => <tr key={k}><td>{k}</td><td>{n}</td></tr>)}</tbody></table></>}
    </div>
    <Section title="הרשימה המלאה"><RecList items={found} empty="לא נמצאה פעילות כזו בתקופה שנבחרה." showKind /></Section>
  </>
}
