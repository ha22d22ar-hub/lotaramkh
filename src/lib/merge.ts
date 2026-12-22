import type { Extras, Patch, Pending, Person, Rec } from './types'

/** פעולות שאינן שדות של הפריט */
export const OPS = ['deleted', 'approve', 'ack', 'log_add', 'checks', 'run']
export const extras = ({ ack, log_add, checks, run }: Patch): Extras => ({ ...(ack && { ack }), ...(log_add && { log_add }), ...(checks && { checks }), ...(run && { run }) })

export const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export function mergePatch(a: Patch, b: Patch): Patch {
  return { ...a, ...b, ...(a.data || b.data ? { data: { ...a.data, ...b.data } } : {}),
    ...(a.log_add || b.log_add ? { log_add: [...(a.log_add ?? []), ...(b.log_add ?? [])] } : {}), ...(a.checks || b.checks ? { checks: { ...a.checks, ...b.checks } } : {}) }
}
/** איך הפריט ייראה אחרי השמירה. מראה של app.check_task בשרת. */
export function applyPatch(rec: Rec, patch: Patch, me?: Pick<Person, 'id' | 'full_name'>, at = ''): Rec {
  const { deleted: _, approve: _a, ack, log_add, checks, run, data, ...rest } = patch
  const out: Rec = { ...rec, ...rest, data: { ...rec.data, ...data } }, d = out.data
  if (me && out.kind === 'file') {
    const u = d.upload, back = d.revert && d.versions?.find((x) => x.id === d.revert)
    if (u && !d.versions?.some((x) => x.id === u.id)) { const n = (d.versions?.length ?? 0) + 1, { text: _t, ...x } = u; Object.assign(d, { versions: [...(d.versions ?? []), { ...x, n, by: me.id, who: me.full_name, at }], cur: u.id, ver: n, ext: u.ext }) }
    else if (back) Object.assign(d, { cur: back.id, ver: back.n, ext: back.ext })
    delete d.upload; delete d.revert
  }
  if (!me || out.kind !== 'task') return out
  if (run) {
    const list = d.checklist?.map((c) => ({ ...c, ...run.items[c.id], done: true, by: me.id, at })), t = new Date(at), bad = (list?.filter((c) => c.ok === false).length ?? 0) + (run.fault ? 1 : 0)
    Object.assign(d, { checklist: list, faults: bad, done_by: me.id, done_time: t.toTimeString().slice(0, 5), missed: undefined, log: [...(d.log ?? []), { id: run.id, by: me.id, name: me.full_name, at, status: 'done', text: [run.note, run.fault && 'תקלה: ' + run.fault].filter(Boolean).join('\n'), photos: run.photos }] })
    return { ...out, status: 'done', done_date: t.toLocaleDateString('sv') }
  }
  const have = new Set(d.log?.map((x) => x.id)), add = (log_add ?? []).filter((x) => !have.has(x.id))
  if (add.length) d.log = [...(d.log ?? []), ...add.map((x) => ({ ...x, by: me.id, name: me.full_name, at }))]
  if (checks) d.checklist = d.checklist?.map((c) => (c.id in checks && !!c.done !== checks[c.id] ? { ...c, done: checks[c.id], by: me.id, at } : c))
  if (out.assignees.includes(me.id) && (ack || log_add || checks || patch.status)) { d.acks = { [me.id]: at, ...d.acks }; if (out.status === 'open' && rec.version) out.status = 'received' }
  return out
}
/** רק מה שהשתנה בפועל ביחס למה שהמשתמש ראה */
export function diffPatch(before: Rec, after: Patch): Patch {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(after)) {
    if (k === 'data') {
      const d = Object.fromEntries(Object.entries(v as object).filter(([dk, dv]) => !same(dv, before.data[dk as never])).map(([dk, dv]) => [dk, dv ?? null]))
      if (Object.keys(d).length) out.data = d
    } else if (!same(v, before[k as keyof Rec])) out[k] = v
  }
  return out as Patch
}
/** פירוק לשדות בודדים, לתצוגת התנגשות: 'title', 'data.qty' */
export function flatten(p: Partial<Rec> | Patch): Record<string, unknown> {
  const { data, ...rest } = p as Partial<Rec>
  return { ...rest, ...Object.fromEntries(Object.entries(data ?? {}).map(([k, v]) => ['data.' + k, v])) }
}
export function unflatten(f: Record<string, unknown>): Patch {
  const out: Record<string, unknown> = {}, data: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(f)) k.startsWith('data.') ? (data[k.slice(5)] = v) : (out[k] = v)
  return { ...out, ...(Object.keys(data).length ? { data } : {}) } as Patch
}
export interface FieldConflict { field: string; mine: unknown; theirs: unknown; clash: boolean }
export function conflictFields(p: Pending): FieldConflict[] {
  const theirs = flatten(p.server!), orig = flatten(p.orig ?? {})
  return Object.entries(flatten(p.patch)).filter(([k, v]) => !OPS.includes(k) && k !== 'data.thumb' && !same(v, theirs[k]))
    .map(([field, mine]) => ({ field, mine, theirs: theirs[field], 
      // התקדמות של מבצע לא מתנגשת עם התקדמות של מבצע אחר באותה משימה
      clash: !same(theirs[field], orig[field]) && !(p.kind === 'task' && field === 'status' && mine !== 'cancelled' && !['done', 'cancelled'].includes(theirs[field] as string)) }))
}
