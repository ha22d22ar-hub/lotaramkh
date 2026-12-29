const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** גל לחיצה על כל כפתור */
addEventListener('pointerdown', (e) => {
  const b = (e.target as Element).closest?.<HTMLElement>('.btn, .chip, .tile, button.row, nav button')
  if (!b || calm()) return
  const r = b.getBoundingClientRect(), size = Math.max(r.width, r.height) * 2, i = document.createElement('i')
  i.className = 'rip'
  Object.assign(i.style, { width: size + 'px', height: size + 'px', left: e.clientX - r.left - size / 2 + 'px', top: e.clientY - r.top - size / 2 + 'px' })
  b.append(i)
  setTimeout(() => i.remove(), 700)
})

/** פיצוץ חגיגי כשמשימה הושלמה */
export function celebrate() {
  if (calm()) return
  navigator.vibrate?.([20, 40, 30])
  const black = document.documentElement.dataset.theme === 'black', colors = [black ? '#18181a' : '#c8102e', black ? '#6a6a70' : '#ff3b4e', '#ffcf33', '#14080a', '#ff8a3d']
  for (let n = 0; n < 46; n++) {
    const s = document.createElement('i'), a = Math.random() * Math.PI * 2, d = 110 + Math.random() * 240
    s.className = 'spark'
    s.style.cssText = `left:50%;top:45%;background:${colors[n % 5]};--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d}px;--a:${Math.random() * 720}deg`
    document.body.append(s)
    setTimeout(() => s.remove(), 1100)
  }
}
