import type { Patch, Pending, Rec } from './types'

export const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export function mergePatch(a: Patch, b: Patch): Patch {
  return { ...a, ...b, ...(a.data || b.data ? { data: { ...a.data, ...b.data } } : {}) }
}
export function applyPatch(rec: Rec, patch: Patch): Rec {
  const { deleted: _, approve: _a, data, ...rest } = patch
  return { ...rec, ...rest, data: { ...rec.data, ...data } }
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
  return Object.entries(flatten(p.patch)).filter(([k, v]) => !['deleted', 'approve', 'data.thumb'].includes(k) && !same(v, theirs[k]))
    .map(([field, mine]) => ({ field, mine, theirs: theirs[field], clash: !same(theirs[field], orig[field]) }))
}
