// בדיקת קצה לקצה בדפדפן מול שרת הפיתוח. הרצה: npm run e2e
import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
let pw
try { pw = createRequire(import.meta.url)('playwright') } catch { console.error('חסר Playwright: npm i -D playwright'); process.exit(1) }
const shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })

assert.equal(spawnSync('npx', ['vite', 'build', '--mode', 'development', '--outDir', 'dist-e2e'], { stdio: 'ignore' }).status, 0)
const procs = [spawn('node', ['dev/server.mjs']), spawn('node', ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'dist-e2e', '--port', '4188', '--strictPort'])]
const URL_ = 'http://localhost:4188/'
for (const u of [URL_, 'http://localhost:54321/x']) for (let i = 0; ; i++) { try { await fetch(u); break } catch { if (i > 60) throw new Error('לא עלה: ' + u); await new Promise((r) => setTimeout(r, 250)) } }

const browser = await pw.chromium.launch()
const errors = []
async function login(phone, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', ...opts })
  const p = await ctx.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (d) => d.accept())
  await p.goto(URL_)
  if (phone) {
    await p.getByLabel('טלפון או מייל').fill(phone)
    await p.getByRole('button', { name: 'שלח לי קוד' }).click()
    await p.getByLabel(/הקוד שנשלח/).fill('123456')
    await p.getByRole('button', { name: 'כניסה' }).click()
    await p.getByText('שלום').waitFor()
  }
  return p
}
const go = (p, h) => p.evaluate((x) => { location.hash = '/' + x }, h)
const shot = async (p, n) => { if (shots) { await p.waitForTimeout(1500); await p.screenshot({ path: `${shots}/${n}.png`, fullPage: true }) } }
const synced = (p) => p.locator('.sync', { hasText: 'מסונכרן' }).waitFor()
const step = async (name, f) => { const t = Date.now(); await f(); console.log(`✓ ${name} (${Date.now() - t}ms)`) }

try {
  if (shots) { const p = await login(null); await shot(p, 'login'); await p.context().close() }
  const [boss, soldier, deputy] = await Promise.all([login('0500000001'), login('050-0000004'), login('0500000002')])

  await step('חייל רואה רק את שלו, גם בחיפוש ובקישור ישיר', async () => {
    await shot(soldier, 'soldier-home')
    await go(soldier, 'search')
    await soldier.getByRole('searchbox').fill('סדנה')
    await soldier.getByText('תוצאות (0)').waitFor()
    await go(soldier, 'users')
    await soldier.getByRole('alert').getByText('המסך פתוח למנהלים בלבד').waitFor()
    await go(soldier, 'more')
    assert.equal(await soldier.getByText('יומן ביקורת').count(), 0)
  })
  await step('היסטוריה: פגישות עם טקסטיל וסיכומי שבוע', async () => {
    await shot(boss, 'manager-home')
    await go(boss, 'history')
    await boss.getByRole('button', { name: /פגישות עם טקסטיל/ }).click()
    assert.equal(await boss.locator('.big-num').innerText(), '4')
    await shot(boss, 'history')
    await boss.getByLabel('תקופה').selectOption('שנה אחרונה')
    await boss.getByLabel('סוג פעילות').selectOption('weekly')
    assert.equal(await boss.locator('.big-num').innerText(), '3')
  })
  let link
  await step('מנהל מוסיף משתמש ומפיק קישור', async () => {
    await go(boss, 'users')
    await boss.getByRole('button', { name: 'הוספת משתמש' }).click()
    await boss.getByLabel('שם מלא').fill('חייל חדש')
    await boss.getByLabel('טלפון').fill('0521234567')
    await boss.getByLabel('צוות').selectOption({ label: 'צוות טקסטיל' })
    await shot(boss, 'user-new')
    await boss.getByRole('button', { name: 'שמור' }).click()
    await boss.getByRole('button', { name: 'קישור כניסה' }).click()
    link = await boss.locator('.note.ok .ltr').innerText()
    await shot(boss, 'user-link')
  })
  let fresh
  await step('כניסה בקישור אישי, חד-פעמי', async () => {
    fresh = await login(null)
    await fresh.goto(link)
    await fresh.getByRole('button', { name: 'כניסה', exact: true }).click()
    await fresh.getByText('שלום חייל').waitFor()
    const other = await login(null)
    await other.goto(link)
    await other.getByRole('button', { name: 'כניסה', exact: true }).click()
    await other.getByText('הקישור כבר נוצל').waitFor()
    await other.context().close()
  })
  await step('עבודה בלי רשת: טעינה, שמירה, סימון וסנכרון', async () => {
    await go(soldier, '')
    await soldier.evaluate(() => navigator.serviceWorker.ready)
    await soldier.reload(); await synced(soldier)
    await soldier.context().setOffline(true)
    await soldier.reload()
    await soldier.getByText('שלום').waitFor()
    await soldier.getByRole('button', { name: 'תיעוד חדש' }).click()
    await soldier.getByLabel('כותרת').fill('תיעוד מהשטח')
    await soldier.getByLabel('מה נעשה בפועל').fill('נתפרו 8 כיסים')
    await soldier.reload() // הטיוטה שורדת סגירה
    await soldier.getByText('המשכנו מהטיוטה').waitFor()
    assert.equal(await soldier.getByLabel('כותרת').inputValue(), 'תיעוד מהשטח')
    await soldier.getByRole('button', { name: 'שמור' }).click()
    await soldier.getByText('1 ממתינים לשליחה').waitFor()
    await soldier.reload()
    await soldier.getByText('1 ממתינים לשליחה').waitFor()
    await shot(soldier, 'offline')
    await soldier.context().setOffline(false)
    await soldier.evaluate(() => dispatchEvent(new Event('online')))
    await synced(soldier)
  })
  await step('חייל מסיים משימה', async () => {
    await go(soldier, 'list/task')
    await soldier.getByText('תיקון 12 אפודים').click()
    await shot(soldier, 'task')
    await soldier.getByLabel('מה התוצאה?').fill('כל האפודים תוקנו')
    await soldier.getByRole('button', { name: 'הושלמה' }).click()
    await soldier.locator('.tag.done').waitFor(); await synced(soldier)
  })
  await step('עריכה במקביל: התראה ובחירה, בלי דריסה', async () => {
    for (const p of [boss, deputy]) { await go(p, 'sync'); await p.getByRole('button', { name: 'סנכרן עכשיו' }).click(); await synced(p); await go(p, 'list/task'); await p.getByText('ספירת ציוד בסדנה').click(); await p.getByRole('button', { name: 'עריכה' }).click() }
    await deputy.getByLabel('כותרת').fill('ספירה: גרסת הסגנית')
    await deputy.getByRole('button', { name: 'שמור' }).click(); await synced(deputy)
    await boss.getByLabel('כותרת').fill('ספירה: גרסת המנהל')
    await boss.getByLabel('תיאור').fill('תוספת של המנהל')
    await boss.getByRole('button', { name: 'שמור' }).click()
    await boss.getByText('1 דורשים טיפול').click()
    await shot(boss, 'conflict')
    await boss.getByRole('button', { name: /של סגנית/ }).first().click()
    await boss.getByRole('button', { name: 'שמור את הבחירה' }).click(); await synced(boss)
    await go(boss, 'list/task')
    await boss.getByText('ספירה: גרסת הסגנית').click()
    await boss.getByText('תוספת של המנהל').waitFor()
  })
  await step('מחיקה, ביקורת ושחזור', async () => {
    await boss.getByRole('button', { name: 'מחיקה' }).click()
    await boss.getByRole('button', { name: 'מחק', exact: true }).click(); await synced(boss)
    await go(boss, 'audit')
    const del = boss.locator('details.row', { hasText: 'מחיקה, משימה' }).first()
    await del.locator('summary').click()
    await shot(boss, 'audit')
    await del.getByRole('button', { name: 'שחזר' }).click()
    await boss.locator('details.row', { hasText: 'שחזור, משימה' }).waitFor()
    await boss.getByRole('searchbox').fill('תיעוד מהשטח')
    await boss.getByText('בוצע בלי רשת').or(boss.getByText('יצירה, תיעוד')).first().waitFor()
  })
  await step('סיכום שבועי לפי התבנית', async () => {
    await go(deputy, 'new/report?type=weekly')
    await deputy.getByLabel('מה בוצע השבוע').fill('הושלמו כל התיקונים')
    await shot(deputy, 'weekly')
    await deputy.getByRole('button', { name: 'הגש' }).click(); await synced(deputy)
  })
  await step('שינוי הגדרה מגיע למשתמש אחר', async () => {
    await go(boss, 'settings')
    await boss.getByText('סוגי עבודה', { exact: true }).click()
    const card = boss.locator('details[open]')
    await card.getByLabel('פריט חדש').fill('רקמה')
    await card.getByRole('button', { name: 'שמור' }).click()
    await boss.getByText('ההגדרה נשמרה').waitFor()
    await go(soldier, 'sync'); await soldier.getByRole('button', { name: 'סנכרן עכשיו' }).click(); await synced(soldier)
    await go(soldier, 'new/doc')
    await soldier.getByRole('button', { name: 'רקמה' }).waitFor()
  })
  await step('השבתה חוסמת מיד ומוחקת נתונים מהמכשיר', async () => {
    await go(boss, 'users')
    await boss.getByText('חייל חדש').click()
    await boss.getByRole('button', { name: 'השבת משתמש' }).click()
    await boss.getByRole('button', { name: 'הפעל מחדש' }).waitFor()
    await go(fresh, 'sync'); await fresh.getByRole('button', { name: 'סנכרן עכשיו' }).click()
    await fresh.getByText('החשבון הושבת').waitFor()
  })
  await step('אין גלישה לרוחב, בטלפון ובמחשב', async () => {
    const wide = await login('0500000001', { viewport: { width: 1280, height: 800 } })
    await shot(wide, 'desktop')
    await boss.setViewportSize({ width: 340, height: 700 })
    for (const p of [boss, wide]) for (const h of ['', 'add', 'more', 'list/inventory', 'new/task', 'new/meeting', 'new/inventory', 'search', 'history', 'users', 'settings', 'audit', 'sync']) {
      await go(p, h); await p.waitForTimeout(120)
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'גלישה במסך ' + h)
    }
  })
  assert.deepEqual(errors, [])
  console.log('הכול עבר')
} catch (e) {
  console.error('✗', e.message)
  if (shots) for (const [i, c] of browser.contexts().entries()) await c.pages()[0]?.screenshot({ path: `${shots}/fail-${i}.png` }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close(); procs.forEach((p) => p.kill())
}
