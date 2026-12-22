// גוף המייל השבועי. טבלאות ועיצוב בתוך התגים, כי תוכנות מייל לא תומכות ביותר מזה.
import { trend } from './metrics.ts'
import { range, type Line, type Snapshot } from './week.ts'

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
export const mailSubject = (s: Snapshot) => `סיכום שבועי ${range(s)}`
export function mailHtml(s: Snapshot, to: string, site: string, id: string) {
  const link = (l: Line) => (l.id && site ? `<a href="${esc(site)}#/r/${l.id}" style="color:#b00d28;font-weight:bold">${esc(l.title)}</a>` : `<b>${esc(l.title)}</b>`)
  const list = (title: string, lines: Line[], none: string, max = 30) => `<h2 style="font-size:19px;margin:28px 0 8px;color:#1f1416">${title}${lines.length ? ` (${lines.length})` : ''}</h2>` + (lines.length
    ? `<ul style="margin:0;padding:0 20px 0 0">${lines.slice(0, max).map((l) => `<li style="margin:6px 0">${link(l)}${l.note ? ` <span style="color:#6b5a5d">${esc(l.note)}</span>` : ''}</li>`).join('')}</ul>${lines.length > max ? `<p>ועוד ${lines.length - max} באפליקציה.</p>` : ''}` : `<p style="margin:0;color:#6b5a5d">${none}</p>`)
  const td = 'padding:10px 8px;border-bottom:1px solid #eadcde;text-align:right'
  return `<!doctype html><html dir="rtl" lang="he"><body style="margin:0;background:#faf4f5"><div dir="rtl" style="max-width:640px;margin:auto;font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#1f1416;text-align:right">
<div style="background:#c8102e;color:#fff;padding:26px 24px"><div style="font-size:26px;font-weight:bold">סיכום שבועי</div><div>${range(s)}</div></div>
<div style="background:#fff;padding:24px"><p style="margin:0 0 6px"><b>שלום ${esc(to)},</b></p><p style="margin:0;white-space:pre-line">${esc(s.greeting)}</p>
<h2 style="font-size:19px;margin:28px 0 8px">מדדי השבוע</h2><table role="presentation" width="100%" cellspacing="0" style="border-collapse:collapse">
${s.metrics.map((m) => { const t = trend(m); return `<tr><td style="${td}">${esc(m.label)}${m.note ? `<br><span style="color:#6b5a5d;font-size:14px">${esc(m.note)}</span>` : ''}</td><td style="${td};font-size:20px;font-weight:bold">${m.value === null ? 'אין נתון' : m.value.toLocaleString('he-IL') + (m.unit ?? '')}</td><td style="${td};font-size:14px;color:${{ good: '#17663a', bad: '#8a4b00' }[t.tone] ?? '#6b5a5d'}">${t.arrow} ${t.text}</td></tr>` }).join('')}</table>
${s.sections.map(([k, t]) => `<h2 style="font-size:19px;margin:28px 0 8px">${esc(k)}</h2><p style="margin:0;white-space:pre-line">${esc(t.trim())}</p>`).join('')}
${list('דוחות השבוע', s.reports, 'לא הוגשו דוחות השבוע.')}${list('הושלמו השבוע', s.done, 'לא נסגרו משימות השבוע.')}${list('עוברות לשבוע הבא', s.open, 'אין משימות פתוחות.')}${list('חוסרים', s.shortages, 'אין חוסרים פתוחים.')}${s.moves.length ? list('תנועות מלאי', s.moves, '', 15) : ''}
${site ? `<p style="margin:32px 0 0"><a href="${esc(site)}#/r/${id}" style="background:#c8102e;color:#fff;padding:13px 22px;border-radius:12px;text-decoration:none;font-weight:bold">פתיחת הסיכום באפליקציה</a></p>` : ''}</div></div></body></html>`
}
