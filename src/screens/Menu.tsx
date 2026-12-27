import { appCfg, canMessage, desks, guestDesks, has, KINDS, REPORTS, seesClearance } from '../lib/model'
import type { Meta } from '../lib/types'
import { go } from '../nav'
import { Section, useMeta } from '../ui'
import { canControl } from './Control'

export const ICONS: Record<string, string> = {
  'new/report?type=infra': 'M3 20h18M5 20V9l7-5 7 5v11M9 20v-6h6v6', tzelem: 'M6 4h12v17H6zM9 2h6v4H9zM9 11h1M12 11h3M9 15h1M12 15h3', 'new/report?type=stock': 'M4 21V10l8-6 8 6v11zM8 21v-8h8v8M8 17h8', 'new/report?type=security': 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6zM9 12l2 2 4-4',
  schedule: 'M4 5h16v15H4zM4 10h16M8 3v4M16 3v4M12 13v3l2 1', clearances: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6zM12 8v4M12 15v1',
  guests: 'M5 3h14v18H5zM9 7h6M9 11h6M8 17c2-3 3 1 4-1s2 1 4 0', desk: 'M5 3h14v18H5zM9 7h6M9 11h6M8 17c2-3 3 1 4-1s2 1 4 0', signouts: 'M3 20h18M5 16l1-4L16 2l3 3L9 15zM14 4l3 3', messages: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5', 'messages/new': 'M4 10v4h3l8 5V5l-8 5zM18 9a4 4 0 0 1 0 6',
  'list/file': 'M3 6h6l2 3h10v10H3z', 'list/inventory': 'M12 3l9 5v8l-9 5-9-5V8zM3 8l9 5 9-5M12 13v8', routines: 'M4 6l2 2 3-3M4 15l2 2 3-3M13 7h7M13 16h7',
  people: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 3.500a4 4 0 0 1 0 7M19 14.500a5 5 0 0 1 3 4.500v2',
  control: 'M4 20a9 9 0 1 1 16 0M12 15l4-5M12 15h.010', 'list/meeting': 'M4 5h16v15H4zM4 10h16M8 3v4M16 3v4', musters: 'M5 5h14v16H5zM9 3h6v4H9zM9 14l2 2 4-4', gantt: 'M4 6h9M8 12h9M12 18h8', 'print/plan': 'M4 5h16v15H4zM4 10h16M10 10v10M15 10v10',
  'list/doc': 'M6 3h9l4 4v14H6zM9 11h7M9 15h7', 'list/textile': 'M8 3L3 7l3 4 2-1v11h8V10l2 1 3-4-5-4a4 4 0 0 1-8 0z', 'list/report': 'M5 3h14v18H5zM9 16v-3M12 16V8M15 16v-5', metrics: 'M4 20h16M7 16v-4M12 16V6M17 16V9',
  history: 'M4 12a8 8 0 1 0 3-6L4 8M4 3v5h5M12 8v4l3 2', export: 'M12 3v12M8 7l4-4 4 4M4 15v5h16v-5', users: 'M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM3 21v-2a5 5 0 0 1 5-5h4M18 14v6M15 17h6', safe: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4M12 15v2',
  'report-week': 'M5 3h14v18H5zM9 8h6M9 12l2 2 4-4M9 17h6',
  plans: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM14 17l2 2 4-4',
  'week-plan': 'M4 5h16v15H4zM4 10h16M8 3v4M16 3v4M8 14h3M13 14h3M8 17h3',
  releases: 'M4 5h16v15H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4', audit: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16.500 16.500L21 21M8 9h6M8 13h4', 'library/log': 'M12 3v12M8 11l4 4 4-4M4 19h16', account: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 21a7 7 0 0 1 14 0',
}
type Link = [string, string, number?]
type Group = [string, Link[]]
/** כל המסכים שמותרים למשתמש, בשמות המקוריים. חוסרים, בדיקות ותנועות נפתחים ממסך המלאי. */
export function allLinks(m: Meta): Group[] {
  const boss = m.me.role === 'manager', inside = m.me.role !== 'reservist', on = (ok: boolean, ...l: Link[]) => (ok ? l : [])
  return [
    ['יום יום', [...on(inside, ['signouts', 'חתימה על ציוד', m.signouts?.mine]), ...desks(m).map((t): Link => ['desk?t=' + t.id, 'החתמות ' + t.name]), ...guestDesks(m).map((t): Link => ['guests?t=' + t.id, 'החתמות חוץ, ' + t.name]),
      ['messages', 'הודעות'], ...on(canMessage(m), ['messages/new', boss ? 'הודעה לחיילים' : 'שליחת הודעה']), ['list/file', 'מסמכים'], ['list/inventory', 'מלאי'], ['routines', 'פעולות יומיות'], ['people', 'אנשים']]],
    ['משימות ותכנון', [['schedule', 'לו״ז אישי'], ...on(canControl(m), ['control', 'שליטה']), ['list/meeting', KINDS.meeting.many], ...on(inside, ['musters', 'מסדרים'], ['week-plan', 'לו״ז שבועי']), ...on(boss, ['plans', 'תוכניות 2027'], ['releases', 'שחרור וימי הולדת']), ['gantt', 'גאנט'], ['print/plan', 'תוכנית שבועית']]],
    ['דוחות', [...Object.entries(REPORTS).map(([k, t]): Link => [k === 'tzelem' ? k : 'new/report?type=' + k, t]), ...on(boss, ['report-week', 'סיכום דוחות']), ['list/report', 'דוחות שהוגשו']]],
    ['תיעוד ונתונים', [['list/doc', KINDS.doc.many], ['list/textile', KINDS.textile.many], ['metrics', 'מדדים'], ['history', 'היסטוריה'], ['export', 'ייצוא נתונים']]],
    ['ניהול וחשבון', [...on(!!m.me.owner, ['edit', 'עריכת האפליקציה']), ...on(has(m, 'users'), ['users', 'משתמשים']), ...on(seesClearance(m), ['clearances', 'סטטוס סיווגים']), ...on(boss, ['safe', 'כספת סיסמאות']), ...on(has(m, 'settings'), ['settings', 'הגדרות']), ...on(has(m, 'audit'), ['audit', 'יומן ביקורת']), ...on(boss, ['library/log', 'יומן ייצוא']), ['account', 'החשבון שלי']]],
  ]
}
/** מסכים שתמיד מוצגים, כדי שלא ננעלים בחוץ */
export const FIXED = ['edit', 'account']
export const sorted = (l: Link[], order: string[]) => { const at = (k: string) => { const i = order.indexOf(k); return i < 0 ? 999 : i }; return [...l].sort((a, b) => at(a[0]) - at(b[0])) }
const RANK = { lead: 1, manager: 2, owner: 3 }

export function Menu() {
  const m = useMeta(), a = appCfg(m), rank = m.me.owner ? 3 : m.me.role === 'manager' ? 2 : m.me.role === 'team_lead' || m.me.role === 'deputy' ? 1 : 0
  const groups = allLinks(m).map(([t, l]): Group => [a.names[t] || t, sorted(l, a.order).filter(([k]) => FIXED.includes(k) || !a.who[k] || rank >= RANK[a.who[k]])])
  return <>{groups.filter(([, l]) => l.length).map(([t, l]) => <Section key={t} title={t}><div className="menu">{l.map(([to, x, n]) => <button key={to} className="btn" onClick={() => go(to)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={ICONS[to] ?? ICONS[to.split('?')[0]]} /></svg>{a.names[to] || x}{!!n && <i aria-label={`${n} חתומים עליך`}>{n}</i>}</button>)}</div></Section>)}</>
}
