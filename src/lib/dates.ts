export const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const parse = (s: string) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d) }
export const today = () => iso(new Date())
export const clock = () => new Date().toTimeString().slice(0, 5)
export const daysBetween = (a: string, b: string) => Math.round((+parse(b) - +parse(a)) / 864e5)
export const addDays = (s: string, n: number) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d) }
/** השבוע מתחיל ביום ראשון */
export const weekStart = (s: string) => addDays(s, -parse(s).getDay())
export const fmtDate = (s: string | null | undefined) => {
  if (!s) return ''
  const diff = Math.round((+parse(s) - +parse(today())) / 864e5)
  if (diff === 0) return 'היום'
  if (diff === 1) return 'מחר'
  if (diff === -1) return 'אתמול'
  return parse(s).toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', year: '2-digit' })
}
export const fmtTime = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

export type Range = { from: string; to: string }
export const PRESETS = ['השבוע', 'החודש', 'הרבעון', '3 חודשים אחרונים', 'השנה', 'שנה אחרונה'] as const
export type Preset = (typeof PRESETS)[number]
export function preset(p: Preset, now = today()): Range {
  const d = parse(now), y = d.getFullYear(), m = d.getMonth()
  const from = {
    'השבוע': () => weekStart(now),
    'החודש': () => iso(new Date(y, m, 1)),
    'הרבעון': () => iso(new Date(y, m - (m % 3), 1)),
    '3 חודשים אחרונים': () => iso(new Date(y, m - 3, Math.min(d.getDate(), new Date(y, m - 2, 0).getDate()))),
    'השנה': () => iso(new Date(y, 0, 1)),
    'שנה אחרונה': () => addDays(now, -365),
  }[p]()
  return { from, to: now }
}
