import { Taps } from './Taps'
import { lazy, Suspense, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { configured } from './lib/api'
import { desks, guestDesks, seesClearance, appCfg, has, KINDS, REPORTS, type NewReport } from './lib/model'
import { noticeTo, signOut, start, useStore } from './lib/store'
import type { Kind } from './lib/types'
import { back, go, useRoute } from './nav'
import { CodeGate } from './CodeGate'
import { PushGate, pushAsked } from './Push'
import { faceAsked, FaceGate, FaceLock } from './Face'
import { faceLocked, watchIdle } from './lib/face'
import { toastLater, Toast } from './ui'
import { FileForm, LibraryScreen } from './screens/Library'
import { ExportLog, FilePrint, FileView, LinksScreen, SharePage, TrashScreen } from './screens/FileView'
import { RoutineForm, RoutinesPrint, RoutinesScreen, RoutineView, RunView } from './screens/Routines'
import { MustersScreen } from './screens/Musters'
import { Cleaning, WeekPlan } from './screens/Cleaning'
import { ReleasesScreen } from './screens/Releases'
import { ReportWeekScreen } from './screens/ReportWeek'
import { PlansScreen } from './screens/Plans'
import { ClearancesScreen } from './screens/Clearances'
import { ScheduleScreen } from './screens/Schedule'
import { DeskScreen, SignoutsScreen } from './screens/Signouts'
import { MessageForm, Messages, Popup, usePopups } from './screens/Messages'
import { ExportScreen, RecPrint } from './screens/Export'
import { Bell, Inbox } from './screens/Inbox'
import { Login } from './screens/Login'
import { Home } from './screens/Home'
import { FaultForm, SoldierHome } from './screens/SoldierHome'
import { EditApp } from './screens/EditApp'
import { Account, Add, KindList } from './screens/Lists'
import { ArmsScreen } from './screens/Counts'
import { RecordForm } from './screens/RecordForm'
import { RecordView } from './screens/RecordView'
import { SearchScreen } from './screens/Search'
import { HistoryScreen } from './screens/History'
import { PrintView, TextileScreen } from './screens/Textile'
import { TextileForm } from './screens/TextileForm'
import { ChecksScreen, InventoryForm, InventoryScreen, ItemView, MovesScreen, ShortScreen, StockPrint } from './screens/Inventory'
import { MetricsScreen } from './screens/Metrics'
import { TaskForm } from './screens/TaskForm'
import { TaskView } from './screens/TaskView'
import { GanttScreen } from './screens/Gantt'
import { DatesGate } from './DatesGate'
import { PlanPrint } from './screens/Plan'
import { People, PersonCard } from './screens/People'
import { ControlScreen } from './screens/Control'
import { Users, UserForm } from './screens/Users'
import { SettingsScreen } from './screens/Settings'
import { Audit } from './screens/Audit'
import { SyncScreen } from './screens/Sync'

const SafeScreen = lazy(() => import('./screens/Safe').then((x) => ({ default: x.SafeScreen })))
const icon = (d: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
const NAV: [string, string, ReactNode][] = [
  ['', 'בית', icon('M4 11l8-7 8 7v9h-5v-6H9v6H4z')],
  ['list/task', 'משימות', icon('M4 6l2 2 3-4M4 14l2 2 3-4M13 6h7M13 14h7M13 20h7')],
  ['add', 'הוספה', icon('M12 5v14M5 12h14')],
  ['search', 'חיפוש', icon('M11 4a7 7 0 100 14 7 7 0 000-14zM16.5 16.5L21 21')],
  ['account', 'חשבון', icon('M12 12a4 4 0 100-8 4 4 0 000 8zM5 21a7 7 0 0114 0')],
]
const SOLDIER_NAV: typeof NAV = [NAV[0], NAV[1], ['messages', 'הודעות', icon('M5 5h14v11H9l-4 4z')], NAV[4]]

function SyncBadge() {
  const { pending, online, syncing, syncError } = useStore()
  const all = [...pending.values()], bad = all.filter((p) => p.state !== 'pending').length
  const [cls, text] = bad ? ['bad', `${bad} דורשים טיפול`] : syncError ? ['bad', 'שגיאת סנכרון']
    : all.length ? ['wait', `${all.length} ממתינים לשליחה`] : !online ? ['wait', 'לא מחובר'] : ['', syncing ? 'מסנכרן…' : 'מסונכרן']
  return <button className={'sync ' + cls} onClick={() => go('sync')}>{text}</button>
}

export function App() {
  const s = useStore(), { parts, query } = useRoute(), path = parts.join('/'), [, asked] = useState(0), popup = usePopups().length > 0
  useEffect(() => { void scrollTo(0, 0) }, [path])
  useEffect(() => noticeTo((t) => toastLater(t)), [])
  const logo = s.meta?.settings.logo?.value, ready = s.phase !== 'loading' || !!s.meta
  useEffect(() => { try { if (logo) localStorage.setItem('lotar-logo', logo); else if (logo === '') localStorage.removeItem('lotar-logo') } catch { /* האחסון מלא */ } }, [logo])
  useEffect(() => { if (ready) dispatchEvent(new Event('app-ready')) }, [ready])
  useEffect(() => watchIdle(() => asked((n) => n + 1)), [])
  if (!configured) return <div className="gate"><h1>האפליקציה עוד לא חוברה לשרת</h1><p>חסרות כתובת השרת והמפתח. ההוראות נמצאות בקובץ README.</p></div>
  // קישור חיצוני למסמך נפתח גם למי שאין לו חשבון
  if (parts[0] === 's' && parts[1]) return <SharePage key={parts[1]} token={parts[1]} />
  if (parts[0] === 'login' || s.phase === 'login') return <Login key={location.hash} token={query.get('t')} type={query.get('k')} invite={query.get('i')} />
  if (s.phase === 'locked') return <Locked />
  if (s.phase === 'code') return <CodeGate />
  if (faceLocked(s.uid)) return <FaceLock done={() => asked((n) => n + 1)} />
  if (!s.meta) return (
    <div className="gate"><h1>טוען את הנתונים שלך…</h1>
      {!s.syncing && <><p>{s.syncError ?? 'בפעם הראשונה צריך חיבור לאינטרנט. נסה שוב כשתהיה קליטה.'}</p><button className="btn main" onClick={() => start(s.uid!)}>נסה שוב</button></>}
    </div>
  )

  if (parts[0] !== 'print' && s.meta.me.need_dates && navigator.onLine) return <DatesGate need={s.meta.me.need_dates} />
  if (parts[0] !== 'print' && !faceAsked(s.uid!)) return <FaceGate uid={s.uid!} done={() => asked((n) => n + 1)} />
  if (parts[0] !== 'print' && !pushAsked(s.uid!)) return <PushGate uid={s.uid!} done={() => asked((n) => n + 1)} />

  const [a, b, c] = parts, soldier = s.meta.me.role === 'soldier', nav = soldier ? SOLDIER_NAV : NAV
  const rec = b ? s.records.get(b) : undefined
  const missing: [string, ReactNode] = ['לא נמצא', <div className="card"><p className="empty">הפריט לא נמצא. ייתכן שנמחק או שאין לך הרשאה לראות אותו.</p></div>]
  if (a === 'print' && b) return b === 'file' ? <FilePrint id={query.get('id') ?? ''} /> : b === 'rec' ? <RecPrint id={query.get('id') ?? ''} /> : b === 'routines' ? <RoutinesPrint from={query.get('d') ?? ''} /> : b === 'plan' ? <PlanPrint query={query} /> : <StockPrint what={b} />
  if (a === 'print') return <PrintView query={query} />
  const [title, body]: [string, ReactNode] = (() => {
    switch (a) {
      case undefined: return [appCfg(s.meta!).title || 'ניהול המחלקה', soldier ? <SoldierHome /> : <Home />]
      case 'fault': return ['יש תקלה או חסר', <FaultForm />]
      case 'list': if (b === 'textile') return [KINDS.textile.many, <TextileScreen key={s.uid} query={query} />]
        if (b === 'inventory') return ['מלאי', <InventoryScreen key={location.hash} query={query} />]
        if (b === 'file') return [KINDS.file.many, <LibraryScreen key={location.hash} query={query} />]
        if (b === 'routine') return ['פעולות יומיות', <RoutinesScreen query={new URLSearchParams('v=set')} />]
        if (b === 'move') return ['תנועות מלאי', <MovesScreen />]
        return b in KINDS ? [KINDS[b as Kind].many, <KindList key={location.hash} kind={b as Kind} initial={query.get('s')}/>] : missing
      case 'add': return ['מה להוסיף?', <Add />]
      case 'new': if (b === 'textile') return ['תיעוד טקסטיל', <TextileForm key={location.hash} copy={s.records.get(query.get('copy') ?? '')} scan={query.has('scan')} />]
        if (b === 'inventory') return ['פריט חדש', <InventoryForm key={location.hash} team={query.get('team')} />]
        if (b === 'file') return ['העלאה לספרייה', <FileForm key="new" folder={query.get('f')} />]
        if (b === 'routine') return ['פעולה חוזרת חדשה', <RoutineForm key="new" />]
        if (b === 'task') return ['משימה חדשה', <TaskForm key={location.hash} who={query.get('who')} day={query.get('day')} />]
        if (b === 'report') { const t = query.get('type') as NewReport; return t in REPORTS ? [REPORTS[t], <RecordForm key={location.hash} kind="report" reportType={t} />] : missing }
        return b in KINDS && b !== 'move' ? [KINDS[b as Kind].add, <RecordForm key={location.hash} kind={b as Kind} />] : missing
      case 'r': return !rec ? missing : c === 'edit' ? ['עריכת ' + KINDS[rec.kind].one, rec.kind === 'textile' ? <TextileForm key={b} rec={rec} /> : rec.kind === 'inventory' ? <InventoryForm key={b} rec={rec} /> : rec.kind === 'file' ? <FileForm key={b} rec={rec} /> : rec.kind === 'routine' ? <RoutineForm key={b} rec={rec} /> : rec.kind === 'task' ? <TaskForm key={b} rec={rec} /> : <RecordForm key={b} kind={rec.kind} rec={rec} />] : rec.kind === 'file' ? ['מסמך', <FileView key={b} r={rec} />] : rec.kind === 'routine' ? ['פעולה חוזרת', <RoutineView key={b} r={rec} />] : rec.data.routine ? ['פעולה יומית', <RunView key={b} r={rec} />] : rec.kind === 'inventory' ? ['פריט מלאי', <ItemView key={b} r={rec} />] : rec.kind === 'task' ? ['משימה', <TaskView key={b + query.get('ack')} r={rec} ack={query.has('ack')} />] : [KINDS[rec.kind].one, <RecordView key={b} r={rec} />]
      case 'library': return b === 'log' ? ['יומן ייצוא', <ExportLog />] : b === 'trash' ? ['סל מחזור', <TrashScreen />] : b === 'links' ? ['קישורים פעילים', <LinksScreen />] : missing
      case 'routines': return ['פעולות יומיות', <RoutinesScreen key={query.get('v')} query={query} />]
      case 'report-log': return has(s.meta!, 'audit') ? ['פעולות בדוחות', <Audit only="report" />] : missing
      case 'tzelem': return ['ספירת צל״ם', <ArmsScreen />]
      case 'export': return ['ייצוא נתונים', <ExportScreen />]
      case 'messages': return b === 'new' ? ['הודעה חדשה', <MessageForm />] : ['הודעות', <Messages />]
      case 'signouts': return ['חתימה על ציוד', <SignoutsScreen />]
      case 'schedule': return ['לו״ז אישי', <ScheduleScreen key={location.hash} query={query} />]
      case 'report-week': return s.meta!.me.role === 'manager' ? ['סיכום דוחות', <ReportWeekScreen key={location.hash} query={query} />] : missing
      case 'plans': return s.meta!.me.role === 'manager' ? ['תוכניות 2027', <PlansScreen />] : missing
      case 'clearances': return seesClearance(s.meta!) ? ['סטטוס סיווגים', <ClearancesScreen />] : missing
      case 'desk': { const t = desks(s.meta!).find((x) => x.id === query.get('t')); return t ? ['החתמות ' + t.name, <DeskScreen key={t.id} team={t} />] : missing }
      case 'guests': { const t = guestDesks(s.meta!).find((x) => x.id === query.get('t')); return t ? ['החתמות חוץ, ' + t.name, <DeskScreen key={'g' + t.id} team={t} guest />] : missing }
      case 'releases': return ['תאריכים אישיים', <ReleasesScreen />]
      case 'musters': return ['מסדרים', <><Cleaning />{(s.meta!.me.role === 'manager' || s.meta!.musters?.some((x) => x.mark)) && <MustersScreen />}</>]
      case 'week-plan': return ['לו״ז שבועי', <WeekPlan />]
      case 'inbox': return ['התראות', <Inbox />]
      case 'safe': return ['כספת סיסמאות', <Suspense fallback={<p className="empty">טוען…</p>}><SafeScreen /></Suspense>]
      case 'shortages': return ['חוסרים', <ShortScreen />]
      case 'checks': return ['בדיקות ציוד', <ChecksScreen />]
      case 'metrics': return ['מדדים', <MetricsScreen query={query} />]
      case 'search': return ['חיפוש', <SearchScreen />]
      case 'history': return ['היסטוריה וחקירה', <HistoryScreen />]
      case 'gantt': return ['גאנט', <GanttScreen key={query.toString()} query={query} />]
      case 'control': return ['שליטה במשימות', <ControlScreen key={query.toString()} query={query} />]
      case 'people': { const p = b && s.meta!.people.find((x) => x.id === b); return !b ? ['אנשים', <People />] : p ? ['כרטיס אישי', <PersonCard key={b} p={p} />] : missing }
      case 'users': return b ? [b === 'new' ? 'משתמש חדש' : 'עריכת משתמש', <UserForm key={b} id={b} />] : ['משתמשים', <Users />]
      case 'settings': return ['הגדרות', <SettingsScreen />]
      case 'audit': return ['יומן ביקורת', <Audit />]
      case 'sync': return ['מצב סנכרון', <SyncScreen />]
      case 'edit': return ['עריכת האפליקציה', <EditApp key={s.meta!.settings.app?.version} />]
      case 'more': case 'account': return ['החשבון שלי', <Account />]
      default: return missing
    }
  })()
  const at = nav.findIndex(([p]) => p === path)
  return <><Popup /><Taps list={s.meta.settings.taps?.value} />
    <div className="shell" inert={popup}>
      <header className="top">
        {a && !nav.some(([p]) => p === path) && <button className="back" aria-label="חזרה" onClick={back}>→</button>}
        <h1>{title}</h1><Bell /><SyncBadge />
      </header>
      <main key={path}>{body}</main>
      <nav aria-label="ראשי" style={{ '--n': nav.length } as CSSProperties}>{at >= 0 && <span className="blob" style={{ '--i': at } as CSSProperties} />}{nav.map(([p, t, i]) => <button key={p} className={p === 'add' ? 'plus' : ''} aria-current={path === p ? 'page' : undefined} onClick={() => go(p)}>{i}{t}</button>)}</nav>
      <Toast />
    </div>
  </>
}

function Locked() {
  const { lockReason, pending, uid } = useStore()
  return (
    <div className="gate"><h1>אין גישה כרגע</h1><p>{lockReason}</p>
      {pending.size > 0 && <div className="note">{pending.size} שינויים שלא נשלחו שמורים במכשיר הזה. הם יישלחו אם תתחבר שוב עם אותו משתמש.</div>}
      <button className="btn main big" onClick={() => signOut()}>כניסה מחדש</button>
      <button className="btn" onClick={() => start(uid!)}>בדוק שוב</button>
    </div>
  )
}
