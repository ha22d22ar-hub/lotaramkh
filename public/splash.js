// צבע האפליקציה שנבחר במכשיר
try { if (localStorage.getItem('lotar-theme') === 'black') { document.documentElement.dataset.theme = 'black'; document.querySelector('meta[name=theme-color]').content = '#18181a' } } catch { /* אין אחסון */ }
// מסך הטעינה: הלוגו נשמר במכשיר אחרי הכניסה הראשונה, ולכן לא נמצא בקוד של האתר
(() => {
  let src = null
  try { src = localStorage.getItem('lotar-logo') } catch { return }
  if (!src || !/^data:image\/(png;base64|svg\+xml),/.test(src) || location.hash.startsWith('#/s/') || location.hash.startsWith('#/print')) return
  const s = document.createElement('div'), img = new Image(), bar = document.createElement('i'), from = Date.now()
  s.id = 'splash'; s.setAttribute('role', 'status'); s.setAttribute('aria-label', 'טוען'); img.src = src; img.alt = ''; s.append(img, bar); document.body.append(s)
  let gone = false
  const hide = () => { if (gone) return; gone = true; setTimeout(() => { s.classList.add('out'); setTimeout(() => s.remove(), 400) }, Math.max(0, 1300 - (Date.now() - from))) }
  addEventListener('app-ready', hide, { once: true }); setTimeout(hide, 6000)
})()
