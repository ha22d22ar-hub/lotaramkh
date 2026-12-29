export type Theme = 'red' | 'black'
const KEY = 'lotar-theme'
export const theme = (): Theme => (localStorage.getItem(KEY) === 'black' ? 'black' : 'red')
/** הבחירה נשמרת במכשיר. בפתיחה הבאה splash.js מחיל אותה לפני שמשהו מצויר. */
export function setTheme(t: Theme) {
  localStorage.setItem(KEY, t)
  if (t === 'black') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'black' ? '#18181a' : '#c8102e')
}
