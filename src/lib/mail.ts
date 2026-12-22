// גוף המייל השבועי. טבלאות ועיצוב בתוך התגים, כי תוכנות מייל לא תומכות ביותר מזה.
import { trend } from './metrics.ts'
import { addDays } from './dates.ts'
import { DAY, pct, STATE, type RoutineWeek } from './routines.ts'
import { day, range, type Line, type Snapshot } from './week.ts'

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
export const mailSubject = (s: Snapshot) => `סיכום שבועי ${range(s)}`
export function mailHtml(s: Snapshot, to: string, site: string, id: string) {
  const link = (l: Line) => (l.id && site ? `<a href="${esc(site)}#/r/${l.id}" style="color:#b00d28;font-weight:bold">${esc(l.title)}</a>` : `<b>${esc(l.title)}</b>`)
  const list = (title: string, lines: Line[], none: string, max = 30) => `<h2 style="font-size:19px;margin:28px 0 8px;color:#1f1416">${title}${lines.length ? ` (${lines.length})` : ''}</h2>` + (lines.length
    ? `<ul style="margin:0;padding:0 20px 0 0">${lines.slice(0, max).map((l) => `<li style="margin:6px 0">${link(l)}${l.note ? ` <span style="color:#6b5a5d">${esc(l.note)}</span>` : ''}</li>`).join('')}</ul>${lines.length > max ? `<p>ועוד ${lines.length - max} באפליקציה.</p>` : ''}` : `<p style="margin:0;color:#6b5a5d">${none}</p>`)
  const mark = { done: '#d9f2e4', missed: '#1f1416', late: '#ffeeb8', open: '#f4ecec' }
  const routines = (w: RoutineWeek) => `<h2 style="font-size:19px;margin:28px 0 8px;color:#1f1416">פעולות יומיות${w.total.pct !== null ? `: ${pct(w.total)} בוצעו` : ''}</h2>` + w.rows.map((r) => `<p style="margin:14px 0 4px"><b>${esc(r.name)}</b> ${r.total ? `<span style="color:#6b5a5d">${r.done} מתוך ${r.total}, ${pct(r)}</span>` : ''}</p><table role="presentation" width="100%" cellspacing="2" style="table-layout:fixed;font-size:12px"><tr>${r.cells.map((c, i) => `<td style="text-align:center;vertical-align:top;padding:6px 2px;border-radius:6px;background:${c ? mark[c.state] : '#fff'};color:${c?.state === 'missed' ? '#fff' : '#1f1416'}"><b>${DAY[i]} ${day(addDays(s.from, i))}</b><br>${c ? `${STATE[c.state]}${c.time ? '<br>' + c.time : ''}<br>${esc(c.who)}${c.faults ? `<br>תקלות: ${c.faults}` : ''}` : ''}</td>`).join('')}</tr></table>`).join('')
    + `<p style="margin:12px 0 0"><b>לפי אחראי:</b> ${w.people.filter((p) => p.total).map((p) => `${esc(p.name)} ${pct(p)} (${p.done} מתוך ${p.total})`).join(', ') || 'אין נתונים עדיין'}</p>`
  const td = 'padding:10px 8px;border-bottom:1px solid #eadcde;text-align:right'
  return `<!doctype html><html dir="rtl" lang="he"><body style="margin:0;background:#faf4f5"><div dir="rtl" style="max-width:640px;margin:auto;font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#1f1416;text-align:right">
<div style="background:#c8102e;color:#fff;padding:26px 24px"><div style="font-size:26px;font-weight:bold">סיכום שבועי</div><div>${range(s)}</div></div>
<div style="background:#fff;padding:24px"><p style="margin:0 0 6px"><b>שלום ${esc(to)},</b></p><p style="margin:0;white-space:pre-line">${esc(s.greeting)}</p>
<h2 style="font-size:19px;margin:28px 0 8px">מדדי השבוע</h2><table role="presentation" width="100%" cellspacing="0" style="border-collapse:collapse">
${s.metrics.map((m) => { const t = trend(m); return `<tr><td style="${td}">${esc(m.label)}${m.note ? `<br><span style="color:#6b5a5d;font-size:14px">${esc(m.note)}</span>` : ''}</td><td style="${td};font-size:20px;font-weight:bold">${m.value === null ? 'אין נתון' : m.value.toLocaleString('he-IL') + (m.unit ?? '')}</td><td style="${td};font-size:14px;color:${{ good: '#17663a', bad: '#8a4b00' }[t.tone] ?? '#6b5a5d'}">${t.arrow} ${t.text}</td></tr>` }).join('')}</table>
${s.sections.map(([k, t]) => `<h2 style="font-size:19px;margin:28px 0 8px">${esc(k)}</h2><p style="margin:0;white-space:pre-line">${esc(t.trim())}</p>`).join('')}
${s.routines?.rows.length ? routines(s.routines) : ''}
${list('דוחות השבוע', s.reports, 'לא הוגשו דוחות השבוע.')}${list('הושלמו השבוע', s.done, 'לא נסגרו משימות השבוע.')}${list('עוברות לשבוע הבא', s.open, 'אין משימות פתוחות.')}${list('חוסרים', s.shortages, 'אין חוסרים פתוחים.')}${s.moves.length ? list('תנועות מלאי', s.moves, '', 15) : ''}
${site ? `<p style="margin:32px 0 0"><a href="${esc(site)}#/r/${id}" style="background:#c8102e;color:#fff;padding:13px 22px;border-radius:12px;text-decoration:none;font-weight:bold">פתיחת הסיכום באפליקציה</a></p>` : ''}</div></div></body></html>`
}
