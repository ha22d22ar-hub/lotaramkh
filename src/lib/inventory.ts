import { available, isShort, MOVES, shortText } from './metrics.ts'
import { KINDS, place } from './model'
import { noteExport } from './store'
import type { Rec } from './types'

/** הסוגים שמתאימים לפריט. הראשון הוא ברירת המחדל. */
export const movesFor = (r: Rec): string[] => {
  const fixed = r.data.type === 'fixed'
  return ['out', ...(fixed ? (r.data.holder ? ['back'] : []) : []), 'in', 'transfer', 'repair_out', ...(r.data.repair || r.status === 'repair' ? ['repair_in'] : []), ...(fixed ? ['service'] : []), 'count', 'scrap']
}
export const needsQty = (r: Rec, type: string) => ['in', 'repair_out', 'repair_in', 'scrap', 'count'].includes(type) || (type === 'out' && r.data.type !== 'fixed')

/** מראה מקומית של app.apply_move, לתצוגה עד שהשרת מאשר */
export function applyMove(it: Rec, m: Rec): Rec {
  const d = m.data, q = d.qty ?? 0, x = { ...it.data, qty: it.data.qty ?? 0, repair: it.data.repair ?? 0 }, fixed = x.type === 'fixed'
  let status = it.status
  switch (d.type) {
    case 'in': x.qty += q; break
    case 'out': if (fixed) x.holder = d.holder; else x.qty -= q; break
    case 'back': x.holder = null; break
    case 'transfer': Object.assign(x, { store: d.store ?? null, shelf: d.shelf ?? null, cabinet: d.cabinet ?? null }); break
    case 'repair_out': x.repair += q; if (x.repair >= x.qty) status = 'repair'; break
    case 'repair_in': x.repair = Math.max(x.repair - q, 0); if (status === 'repair') status = 'ok'; break
    case 'scrap': x.qty -= q; if (fixed && x.qty <= 0) status = 'retired'; break
    case 'count': x.qty = q; break
    case 'service': x.last_check = m.on_date; x.next_check = d.next_check ?? null; if (d.condition) status = d.condition
  }
  x.repair = Math.min(x.repair, Math.max(x.qty, 0))
  return { ...it, status, data: x }
}

export interface OrderLine { id: string; title: string; sku: string; have: number; unit: string; why: string; qty: number; on: boolean }
/** הצעה להזמנה: השלמה לכפול מהמינימום בציוד משתנה, ויחידה אחת לפריט חסר */
export const orderFrom = (items: Rec[]): OrderLine[] => items.filter(isShort).map((r) => ({
  id: r.id, title: r.title, sku: r.data.sku ?? '', have: available(r), unit: r.data.unit ?? '', why: shortText(r), on: r.status !== 'repair',
  qty: Math.max(1, r.data.type === 'consumable' && r.data.min_qty ? Math.ceil(r.data.min_qty * 2 - available(r)) : 1) }))
export const orderText = (o: OrderLine[]) => o.map((x) => `${x.title}${x.sku ? ` (${x.sku})` : ''}: ${x.qty} ${x.unit}`.trim()).join('\n')

const head = (t: string) => ({ value: t, fontWeight: 'bold' as const, backgroundColor: '#C8102E', textColor: '#FFFFFF' })
export const text = (s?: string | null) => (s ? { value: String(s), type: String, wrap: true } : null)
export const num = (n?: number | null) => (n == null ? null : { value: n, type: Number })
export const date = (s?: string | null) => (s ? { value: new Date(s.slice(0, 10) + 'T00:00:00Z'), type: Date, format: 'dd/mm/yyyy' } : null)
export type Sheet = [name: string, cols: [string, number][], rows: unknown[][]]
export async function exportSheets(file: string, sheets: Sheet[]) {
  await noteExport('export', file)
  const { default: write } = await import('write-excel-file/browser')
  await write(sheets.map(([sheet, cols, rows]) => ({ sheet, rightToLeft: true, stickyRowsCount: 1, columns: cols.map(([, width]) => ({ width })), data: [cols.map(([t]) => head(t)), ...rows] })) as never).toFile(file)
}
export const exportStock = (items: Rec[], moves: Rec[], name: (id: string) => string, file: string) => exportSheets(file, stockSheets(items, moves, name))
export function stockSheets(items: Rec[], moves: Rec[], name: (id: string) => string): Sheet[] {
  const st = KINDS.inventory.statuses
  return [
    ['מלאי', [['שם הפריט', 28], ['מק"ט / מספר סידורי', 20], ['קטגוריה', 16], ['סוג', 10], ['כמות', 10], ['בתיקון', 10], ['יחידה', 12], ['מינימום', 10], ['מיקום', 28], ['אחראי', 20], ['מחזיק', 20], ['מצב', 14], ['בדיקה אחרונה', 14], ['בדיקה הבאה', 14], ['הערות', 32]],
      items.map((r) => [text(r.title), text(r.data.sku), text(r.data.category), text(r.data.type === 'fixed' ? 'קבוע' : 'משתנה'), num(r.data.qty), num(r.data.repair), text(r.data.unit), num(r.data.min_qty), text(place(r.data)), text(r.assignees.map(name).join(', ')), text(r.data.holder && name(r.data.holder)), text(st[r.status]), date(r.data.last_check), date(r.data.next_check), text(r.body)])],
    ['תנועות', [['תאריך', 13], ['פריט', 28], ['תנועה', 18], ['לפני', 10], ['אחרי', 10], ['ביצע', 20], ['סיבה', 32]],
      moves.map((r) => [date(r.on_date), text(r.title), text(MOVES[r.data.type!]), num(r.data.before?.qty), num(r.data.after?.qty), text(name(r.created_by)), text(r.body)])],
  ]
}
export const exportOrder = (o: OrderLine[], file: string) => exportSheets(file, [['הזמנה', [['פריט', 30], ['מק"ט', 20], ['להזמין', 12], ['יחידה', 12], ['במלאי', 10], ['סיבה', 32]], o.map((x) => [text(x.title), text(x.sku), num(x.qty), text(x.unit), num(x.have), text(x.why)])]])
