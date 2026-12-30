// בדיקת קצה לקצה בדפדפן מול שרת הפיתוח. הרצה: npm run e2e
// הבדיקה רצה בשמונה חלקים במקביל, כל אחד עם שרת ונתונים משלו. חלק יחיד: PART=1 npm run e2e
import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
let pw
try { pw = createRequire(import.meta.url)('playwright') } catch { console.error('חסר Playwright: npm i -D playwright'); process.exit(1) }
const build = () => assert.equal(spawnSync('npx', ['vite', 'build', '--mode', 'development', '--outDir', 'dist-e2e/base'], { stdio: 'ignore' }).status, 0)
const PART = Number(process.env.PART ?? 0)
if (!PART) {
  build()
  const codes = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map((n) => new Promise((ok) => spawn(process.execPath, [process.argv[1]], { env: { ...process.env, PART: String(n), BUILT: '1' }, stdio: 'inherit' }).on('exit', ok))))
  console.log(codes.every((c) => c === 0) ? 'כל החלקים עברו' : 'יש כישלון')
  process.exit(codes.every((c) => c === 0) ? 0 : 1)
}
const shots = process.env.SHOTS, BACK = 54320 + PART, FRONT = 4300 + PART, OUT = 'dist-e2e/' + PART
if (shots) mkdirSync(shots, { recursive: true })

if (process.env.PART && !process.env.BUILT) build()
rmSync(OUT, { recursive: true, force: true }); cpSync('dist-e2e/base', OUT, { recursive: true })
{ const f = OUT + '/index.html'; writeFileSync(f, readFileSync(f, 'utf8').replaceAll('localhost:54321', 'localhost:' + BACK)) }
for (const f of readdirSync(OUT + '/assets')) if (f.endsWith('.js')) { const t = readFileSync(`${OUT}/assets/${f}`, 'utf8'); if (t.includes('localhost:54321')) writeFileSync(`${OUT}/assets/${f}`, t.replaceAll('localhost:54321', 'localhost:' + BACK)) }
const procs = [spawn('node', ['dev/server.mjs'], { env: { ...process.env, PORT: String(BACK) } })]
process.on('exit', () => procs.forEach((p) => p.kill()))
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', mjs: 'text/javascript', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json', woff2: 'font/woff2' }
const web = createServer((q, r) => {
  const f = OUT + (q.url.split('?')[0] === '/' ? '/index.html' : q.url.split('?')[0])
  try { const b = readFileSync(f); r.writeHead(200, { 'content-type': TYPES[f.split('.').pop()] ?? 'application/octet-stream' }); r.end(b) } catch { r.writeHead(404); r.end() }
}).listen(FRONT)
const URL_ = `http://localhost:${FRONT}/`
for (const u of [URL_, `http://localhost:${BACK}/x`]) for (let i = 0; ; i++) { try { await fetch(u); break } catch { if (i > 60) throw new Error('לא עלה: ' + u); await new Promise((r) => setTimeout(r, 250)) } }

const browser = await pw.chromium.launch()
const errors = []
async function login(phone, opts = {}, ask) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', ...opts })
  const p = await ctx.newPage()
  p.setDefaultTimeout(8000)
  if (ask) await ask(p)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (d) => d.accept())
  await p.goto(URL_)
  if (phone) {
    await p.getByLabel('שם פרטי').fill(phone)
    await p.getByRole('button', { name: 'שלח לי קוד' }).click()
    await p.getByLabel(/הקוד שנשלח/).fill('123456')
    await p.getByRole('button', { name: 'כניסה' }).click()
    if (!ask) { await p.getByRole('button', { name: 'המשך בלי עדכונים הפעם' }).click(); await p.getByText('שלום').waitFor() }
  }
  return p
}
const go = (p, h) => p.evaluate((x) => { location.hash = '/' + x }, h)
const shot = async (p, n) => { if (shots) { await p.waitForTimeout(1500); await p.screenshot({ path: `${shots}/${n}.png`, fullPage: true }) } }
const synced = (p) => p.locator('.sync', { hasText: 'מסונכרן' }).waitFor()
const step = async (name, f) => { const t = Date.now(); await f(); console.log(`✓ [${PART}] ${name} (${Date.now() - t}ms)`) }

try {
  if (shots && PART === 1) { const p = await login(null); await shot(p, 'login'); await p.context().close() }
  const [boss, soldier, deputy] = await Promise.all([login('0500000001'), login('050-0000004'), login('0500000002')])

  const jpg = await (await browser.newPage({ viewport: { width: 1200, height: 1600 } })).screenshot({ type: 'jpeg' })
  const pic = { name: 'a.jpg', mimeType: 'image/jpeg', buffer: jpg }

  if (PART === 1) {
  await step('בכניסה כל משתמש מאשר קבלת עדכונים', async () => {
    const q = await login('0500000005', {}, async (p) => {
      await p.route('**/rpc/push_key', (r) => r.fulfill({ json: 'AAAA', headers: { 'access-control-allow-origin': '*' } }))
      await p.addInitScript(() => {
        let state = 'default'; Object.defineProperty(Notification, 'permission', { get: () => state }); Notification.requestPermission = async () => (state = 'granted')
        Object.defineProperty(navigator, 'serviceWorker', { value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => null, subscribe: async () => ({ toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/e2e', keys: { p256dh: 'a', auth: 'b' } }) }) } }), addEventListener() {}, register: async () => ({}) } })
      })
    })
    await q.getByRole('heading', { name: 'אישור קבלת עדכונים' }).waitFor(); assert.equal(await q.getByRole('button').count(), 1); await shot(q, 'push-gate')
    const saved = q.waitForResponse((r) => r.url().includes('save_push')); await q.getByRole('button', { name: 'אישור ומעבר לאפליקציה' }).click(); assert.ok((await saved).ok()); await q.getByText('שלום').waitFor(); await q.context().close()
    const no = await login('0500000005', {}, async () => {}); await no.getByText('העדכונים חסומים במכשיר הזה').waitFor(); await shot(no, 'push-blocked'); await no.context().close()
  })
  await step('חייל רואה רק את שלו, גם בחיפוש ובקישור ישיר', async () => {
    await shot(soldier, 'soldier-home')
    const hi = soldier.locator('.hero h2'), say = soldier.getByRole('alertdialog', { name: 'כיתוב לבדיקה' }), word = (await soldier.evaluate(() => document.querySelector('.hero h2').textContent)).trim()
    // הברכה מציגה שם פרטי בלבד, ולכן הבדיקה משלימה אותו לשם המלא
    await hi.evaluate((e) => { e.textContent = 'שלום חייל א׳' }); for (let i = 0; i < 9; i++) await hi.click(); await soldier.waitForTimeout(1700); await hi.click(); assert.equal(await say.count(), 0)
    for (let i = 0; i < 9; i++) await hi.click(); await say.waitFor(); await shot(soldier, 'taps'); await say.getByRole('button', { name: 'הבנתי' }).click(); assert.equal(await say.count(), 0); assert.ok(word.startsWith('שלום'))
    await soldier.evaluate(() => { window.barks = 0; const f = AudioContext.prototype.createBufferSource; AudioContext.prototype.createBufferSource = function () { window.barks++; return f.call(this) }; document.querySelector('.hero h2').textContent = 'חייל ב׳׳׳' })
    for (let i = 0; i < 10; i++) await hi.click(); assert.equal(await soldier.evaluate(() => window.barks), 0); await hi.evaluate((e) => { e.textContent = 'שלום חייל ב׳' })
    for (let i = 0; i < 10; i++) await hi.click(); await soldier.waitForFunction(() => window.barks === 3); assert.equal(await soldier.locator('.tap-say').count(), 0)
    await go(soldier, 'search')
    await soldier.getByRole('searchbox').fill('סדנה')
    await soldier.getByText('תוצאות (0)').waitFor()
    await go(soldier, 'users')
    await soldier.getByRole('alert').getByText('המסך פתוח למנהלים בלבד').waitFor()
    await go(soldier, '')
    assert.equal(await soldier.getByText('יומן ביקורת').count(), 0)
  })
  await step('מסך הבית של חייל: רק מה ששלו, סיום בלחיצה, ביטול, ודיווח תקלה', async () => {
    const nav = soldier.getByRole('navigation', { name: 'ראשי' }); assert.deepEqual(await nav.getByRole('button').allInnerTexts(), ['בית', 'משימות', 'חשבון'])
    for (const x of ['מדדים', 'ייצוא נתונים', 'היסטוריה', 'אנשים', 'מסמכים', 'סיור בתשתיות', 'ספירת צל״ם']) assert.equal(await soldier.getByRole('button', { name: x, exact: true }).count(), 0, x)
    const job = soldier.locator('.job', { hasText: 'תיקון 12 אפודים' }); await job.getByLabel(/^צלם תמונה/).setInputFiles(pic); await job.locator('.cam i').waitFor(); await job.getByRole('button', { name: 'ביצעתי' }).click()
    const done = soldier.locator('.note.ok', { hasText: 'תיקון 12 אפודים: בוצע' }); await done.getByText('העדכון נשלח').waitFor(); await synced(soldier); await shot(soldier, 'soldier-done')
    await done.getByRole('button', { name: /^ביטול/ }).click(); await job.getByRole('button', { name: 'ביצעתי' }).waitFor(); await synced(soldier)
    await soldier.getByRole('button', { name: 'יש תקלה או חסר' }).click(); assert.equal(await soldier.getByRole('button', { name: /הקלט/ }).count(), 0); await soldier.getByRole('button', { name: 'שלח למפקדים' }).click(); await soldier.getByText('כתוב במשפט אחד').waitFor()
    await soldier.getByLabel(/מה התקלה/).fill('חסרים חוטים במתפרה'); await soldier.locator('main input[type=file]').setInputFiles(pic); await soldier.locator('.photos img').waitFor(); await shot(soldier, 'fault'); await soldier.getByRole('button', { name: 'שלח למפקדים' }).click(); await soldier.getByText('שלום').waitFor(); await synced(soldier)
    const l = await login('0500000003'); await go(l, 'inbox'); await l.getByText('תקלה או חסר: חייל א׳').first().click(); await l.getByRole('heading', { name: 'תקלה או חסר: חסרים חוטים במתפרה' }).waitFor(); await l.context().close()
    const b = await login('0500000005'); await shot(b, 'soldier2-home'); assert.equal(await b.getByRole('button', { name: 'תיעוד חדש' }).count(), 0); await b.context().close()
  })
  await step('היסטוריה: פגישות עם טקסטיל וסיכומי שבוע', async () => {
    await shot(boss, 'manager-home')
    await go(boss, 'history')
    await boss.getByRole('button', { name: /פגישות עם טקסטיל/ }).click()
    assert.equal(await boss.locator('.big-num').innerText(), '4')
    await shot(boss, 'history')
    await boss.getByLabel('תקופה').selectOption('שנה אחרונה')
    await boss.getByLabel('סוג פעילות').selectOption('infra')
    assert.equal(await boss.locator('.big-num').innerText(), '4')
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
    await fresh.getByLabel('תאריך לידה').fill('2005-05-20'); await fresh.getByLabel('תאריך שחרור').fill('2027-08-01'); await fresh.getByRole('button', { name: 'שמור והמשך' }).click(); 
    await fresh.getByRole('button', { name: 'המשך בלי עדכונים הפעם' }).click(); await fresh.getByText('שלום חייל').waitFor()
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
    await go(soldier, 'new/doc')
    await soldier.getByLabel('כותרת').fill('תיעוד מהשטח')
    await soldier.getByLabel('מה נעשה בפועל').fill('נתפרו 8 כיסים')
    await soldier.reload() // הטיוטה שורדת סגירה
    await soldier.getByText('המשכנו מהטיוטה').waitFor()
    assert.equal(await soldier.getByLabel('כותרת').inputValue(), 'תיעוד מהשטח')
    await soldier.getByRole('button', { name: 'בביצוע', exact: true }).click()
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
    await soldier.getByLabel('מה בוצע?').fill('כל האפודים תוקנו')
    await soldier.getByRole('button', { name: 'הושלמה', exact: true }).click()
    await soldier.locator('.tag.done').waitFor(); await synced(soldier)
  })
  await step('עריכה במקביל: התראה ובחירה, בלי דריסה', async () => {
    for (const p of [boss, deputy]) { await go(p, 'sync'); await p.getByRole('button', { name: 'סנכרן עכשיו' }).click(); await synced(p); await go(p, 'list/task'); await p.getByText('ספירת ציוד בסדנה').click(); await p.getByRole('button', { name: 'עריכה' }).click() }
    await deputy.getByLabel('כותרת המשימה').fill('ספירה: גרסת הסגנית')
    await deputy.getByRole('button', { name: 'שמור' }).click(); await synced(deputy)
    await boss.getByLabel('כותרת המשימה').fill('ספירה: גרסת המנהל')
    await boss.getByLabel('תיאור המשימה').fill('תוספת של המנהל')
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
  await step('דוח ניהול אבטחה', async () => {
    await go(deputy, 'new/report?type=security')
    await deputy.getByRole('button', { name: 'הגש' }).click(); await deputy.getByText('הדוח ריק').waitFor()
    await deputy.getByLabel('מצב האבטחה').fill('הכול תקין')
    await shot(deputy, 'security')
    await deputy.getByRole('button', { name: 'הגש' }).click(); await synced(deputy)
  })
  await step('שינוי הגדרה מגיע למשתמש אחר', async () => {
    await go(boss, 'settings')
    await boss.getByText('סוגי עבודה', { exact: true }).click()
    const card = boss.locator('details[open]')
    await card.getByLabel('פריט חדש').fill('רקמה')
    await card.getByRole('button', { name: 'שמור' }).click()
    await card.waitFor({ state: 'detached' }) // נסגר אחרי השמירה. הודעה נכנסת יכולה להחליף את "נשמרה".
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
  }

  if (PART === 2) {
  await step('טקסטיל: תיעוד עם תמונה, גם בלי רשת', async () => {
    await go(soldier, '')
    await soldier.getByRole('button', { name: 'תיעוד חדש' }).click()
    await soldier.getByLabel('כותרת המשימה').fill('תפירת נרתיקים')
    await soldier.getByLabel('מה נעשה בפועל').fill('נתפרו נרתיקים מבד עבה')
    await soldier.getByRole('button', { name: 'ייצור', exact: true }).click()
    await soldier.getByRole('button', { name: 'שמור תיעוד' }).click()
    await soldier.getByText('חסרה כמות וגם תמונה').waitFor()
    await soldier.context().setOffline(true)
    await soldier.getByLabel('כמות פריטים').fill('30')
    await soldier.getByLabel('תמונת המשימה').setInputFiles(pic)
    await soldier.locator('.photos img').waitFor()
    await shot(soldier, 'textile-form')
    await soldier.getByRole('button', { name: 'שמור תיעוד' }).click()
    await soldier.getByText('1 ממתינים לשליחה').waitFor()
    await soldier.context().setOffline(false)
    await soldier.evaluate(() => dispatchEvent(new Event('online')))
    await synced(soldier); await soldier.locator('.tag.done').waitFor()
    await shot(soldier, 'textile-view')
  })
  await step('טקסטיל: צילום טופס ממלא שדות (תשובה מדומה)', async () => {
    await go(soldier, 'new/textile?scan=1')
    await soldier.getByLabel('צילום טופס ומילוי אוטומטי').setInputFiles(pic)
    await soldier.getByText('הטופס נקרא').waitFor()
    assert.equal(await soldier.getByLabel('כותרת המשימה').inputValue(), 'תיקון תיקי גב')
    assert.equal(await soldier.getByLabel('כמות פריטים').inputValue(), '15')
    await shot(soldier, 'textile-scan')
    await soldier.getByRole('button', { name: 'שמור תיעוד' }).click(); await synced(soldier)
  })
  await step('טקסטיל: שכפול ושליחה לאישור, אישור חריג', async () => {
    await soldier.getByRole('button', { name: 'שכפל' }).click()
    await soldier.getByLabel('כמות פריטים').fill('4')
    await soldier.getByRole('button', { name: 'שמור תיעוד' }).click()
    await soldier.getByRole('button', { name: 'שלח לאישור מנהל' }).click(); await synced(soldier)
    await go(boss, 'sync'); await boss.getByRole('button', { name: 'סנכרן עכשיו' }).click(); await synced(boss)
    await go(boss, '')
    const sec = boss.locator('section', { hasText: 'שממתינים לאישור (1)' })
    await sec.locator('.row').first().click()
    await boss.getByRole('button', { name: 'אשר כחריג' }).click(); await synced(boss)
    await boss.getByText('חריגה, באישור מנהל').waitFor()
  })
  await step('טקסטיל: סיכום שבועי בלחיצה, גרף וייצוא', async () => {
    await go(boss, '')
    assert.match((await boss.locator('.week', { hasText: 'פריטים יוצרו' }).innerText()).replace(/\s+/g, ' '), /54 פריטים יוצרו 26 תיקונים/)
    await boss.locator('.week', { hasText: 'פריטים יוצרו' }).click()
    assert.equal(await boss.locator('[data-made]').innerText(), '54')
    await boss.locator('.cols button').last().focus()
    await boss.getByRole('button', { name: 'הרבעון' }).click()
    await boss.locator('img.thumb').first().waitFor()
    await boss.locator('.cols button').last().click()
    await shot(boss, 'textile-list')
    const [file] = await Promise.all([boss.waitForEvent('download'), boss.getByRole('button', { name: 'ייצוא ל-Excel' }).click()])
    if (shots) await file.saveAs(shots + '/export.xlsx')
    await boss.getByRole('button', { name: 'ייצוא ל-PDF' }).click()
    await boss.getByRole('heading', { name: /תיעוד ביצוע משימות/ }).waitFor()
    if (shots) { await boss.waitForTimeout(500); await boss.pdf({ path: shots + '/export.pdf', preferCSSPageSize: true }) }
    await boss.getByRole('button', { name: 'חזרה' }).click()
    await boss.locator('[data-made]').waitFor()
  })
  }

  if (PART === 3) {
  await step('מלאי: פריט חדש עם תמונה, חיפוש ותנועה בלי רשת', async () => {
    await go(boss, 'new/inventory')
    await boss.getByLabel('שם הפריט').fill('ראשי דיסק למשחזת')
    await boss.getByRole('button', { name: 'שמור' }).click()
    await boss.getByText('חסרה תמונה').waitFor()
    await boss.getByLabel('צלם תמונה').setInputFiles(pic)
    await boss.locator('.photos img').waitFor()
    // הסרת התמונה הראשונה מחליפה את התמונה ברשימות לזו שנשארה
    const pic2 = { ...pic, buffer: await (await browser.newPage({ viewport: { width: 1600, height: 900 } })).screenshot({ type: 'jpeg' }) }, thumb = () => boss.evaluate(() => { for (const k of Object.keys(localStorage)) { const t = k.startsWith('lotar-draft-') && JSON.parse(localStorage[k])?.data?.thumb; if (t) return t } })
    const first = await thumb(); await boss.getByLabel('הוסף תמונה').setInputFiles(pic2); await boss.locator('.photos img').nth(1).waitFor(); assert.equal(await thumb(), first)
    await boss.getByRole('button', { name: 'הסר' }).first().click(); await boss.locator('.photos img').nth(1).waitFor({ state: 'detached' }); assert.ok(await thumb()); assert.notEqual(await thumb(), first)
    await boss.getByLabel(/מק"ט/).fill('7290009876543')
    await boss.getByLabel('כמות במלאי').fill('20')
    await boss.getByLabel('התראה מתחת לכמות').fill('10')
    await boss.getByLabel('מחסן').fill('מחסן ב')
    await shot(boss, 'inv-form')
    await boss.getByRole('button', { name: 'שמור' }).click(); await boss.locator('.big-num').waitFor(); await synced(boss)
    await go(boss, 'list/inventory')
    await boss.getByRole('searchbox').fill('6543')
    await boss.locator('.row').first().click()
    await boss.context().setOffline(true)
    await boss.getByLabel('כמות', { exact: true }).fill('14')
    await boss.getByLabel('סיבה').fill('עבודה בסדנה')
    await boss.getByRole('button', { name: 'רשום תנועה' }).click()
    await boss.getByText('1 ממתינים לשליחה').waitFor()
    assert.equal(await boss.locator('.big-num').innerText(), '6')
    await boss.context().setOffline(false); await boss.evaluate(() => dispatchEvent(new Event('online'))); await synced(boss)
    await boss.getByText('מ-20 ל-6').waitFor()
    await shot(boss, 'inv-item')
    await go(boss, 'list/inventory'); await shot(boss, 'inv-teams'); assert.equal(await boss.locator('.row', { hasText: 'ראשי דיסק למשחזת' }).count(), 0)
    await boss.locator('.row', { hasText: 'צוות טקסטיל' }).click(); await boss.getByRole('heading', { name: /^צוות טקסטיל \(/ }).waitFor(); await shot(boss, 'inv-list')
    await boss.locator('.ghead').first().click(); assert.equal(await boss.locator('.ghead').first().getAttribute('aria-expanded'), 'false'); await boss.locator('.ghead').first().click()
    await boss.locator('.cgroup .row').first().click(); await boss.getByRole('button', { name: 'חזרה' }).click(); await boss.getByRole('heading', { name: /^צוות טקסטיל \(/ }).waitFor()
    await boss.getByRole('button', { name: 'פריט חדש' }).click(); assert.equal(await boss.getByLabel(/^צוות/).evaluate((x) => x.selectedOptions[0].text), 'צוות טקסטיל')
    await go(boss, 'list/inventory?team=all'); await boss.locator('.row', { hasText: 'ראשי דיסק למשחזת' }).waitFor()
  })
  await step('מלאי: בקשה של לא מורשה ואישור, חוסרים והזמנה', async () => {
    const other = await login('0500000005')
    await go(other, 'list/inventory')
    await other.getByText('דיסק חיתוך').click()
    await other.getByLabel('כמות', { exact: true }).fill('5')
    await other.getByLabel('סיבה').fill('נגמרו בעמדה')
    await other.getByRole('button', { name: 'שלח לאישור' }).click(); await synced(other)
    assert.equal(await other.locator('.big-num').innerText(), '40')
    await go(boss, 'sync'); await boss.getByRole('button', { name: 'סנכרן עכשיו' }).click(); await synced(boss)
    await go(boss, 'list/move')
    await boss.getByRole('button', { name: 'אשר', exact: true }).click(); await synced(boss)
    await boss.getByText('מ-40 ל-35').waitFor()
    await go(boss, 'shortages')
    await boss.locator('.row').nth(1).waitFor()
    await boss.getByRole('button', { name: 'צור רשימת הזמנה' }).click()
    assert.equal(await boss.getByLabel('כמות להזמנה, ראשי דיסק למשחזת').inputValue(), '14')
    await shot(boss, 'order')
    await boss.getByRole('button', { name: 'PDF' }).click()
    await boss.getByRole('heading', { name: 'רשימת הזמנה' }).waitFor()
    await go(boss, 'print/stock'); await boss.getByRole('heading', { name: 'דוח מלאי' }).waitFor(); await shot(boss, 'stock-print')
    await other.context().close()
  })
  await step('סיור בתשתיות עם תמונה', async () => {
    await go(soldier, 'new/report?type=infra')
    await soldier.getByLabel('איפה היה הסיור').fill('מתקן א')
    await soldier.getByLabel('ליקויים ותקלות').fill('ציר שבור')
    await soldier.getByLabel('צלם תמונה').setInputFiles(pic)
    await soldier.locator('.photos img').waitFor()
    await shot(soldier, 'infra')
    await soldier.getByRole('button', { name: 'הגש' }).click(); await soldier.locator('main h1').waitFor(); await synced(soldier)
    await go(soldier, 'list/report')
    await soldier.getByLabel('חיפוש ברשימה').fill('ציר'); await soldier.getByText('1 דוחות').waitFor(); await shot(soldier, 'report-list')
  })
  await step('ספירות: חוסר מחושב, והפריטים חוזרים בספירה הבאה', async () => {
    await go(boss, 'new/report?type=tzelem'); await boss.getByRole('button', { name: 'הדבק מגיליון' }).click()
    await boss.getByLabel('שורות מהגיליון').fill('פריט\tשם חתום\tמס"ד\tסטטוס\nמשקפת\tחייל לדוגמה\t000111\tבפנים\t\t\n"""כוונת"" א"\t\t222\t\u200b\nאמצעי ג\tמפקד לדוגמה\t\tבלוץ\n\t\t\t\u200b'); await boss.getByRole('button', { name: 'הוסף 3 פריטים' }).click()
    await boss.getByRole('group', { name: 'סטטוס "כוונת" א' }).getByRole('button', { name: 'בחוץ' }).click(); await shot(boss, 'tzelem')
    await boss.getByRole('button', { name: 'הגש' }).click(); await boss.getByRole('cell', { name: '000111' }).waitFor(); await synced(boss); await shot(boss, 'tzelem-view')
    const [f] = await Promise.all([boss.waitForEvent('download'), boss.getByRole('button', { name: 'מצגת' }).click()]); assert.equal(readFileSync(await f.path()).subarray(0, 2).toString(), 'PK')
    const [x] = await Promise.all([boss.waitForEvent('download'), boss.getByRole('button', { name: 'Excel' }).click()]); assert.equal(readFileSync(await x.path()).subarray(0, 2).toString(), 'PK'); if (shots) await x.saveAs(shots + '/arms.xlsx')
    await boss.getByRole('button', { name: 'כל הספירות לפי חודשים' }).click(); await boss.getByRole('button', { name: 'בוצע', exact: true }).waitFor(); await shot(boss, 'tzelem-month')
    const [y] = await Promise.all([boss.waitForEvent('download'), boss.getByRole('button', { name: /^Excel לכל/ }).click()]); assert.equal(readFileSync(await y.path()).subarray(0, 2).toString(), 'PK'); if (shots) await y.saveAs(shots + '/year.xlsx')
    await boss.getByRole('button', { name: 'השנה הקודמת' }).click(); await boss.getByText('אין ספירות בחודש הזה').waitFor()
    await go(boss, 'list/report'); await shot(boss, 'report-months'); await boss.getByRole('button', { name: 'מי עשה מה' }).click(); await boss.getByText(/יצירה, דוח "סיור בתשתיות אימון/).first().waitFor(); await shot(boss, 'report-log')
    await go(boss, 'new/report?type=tzelem'); assert.equal(await boss.locator('.arm').count(), 3); assert.equal(await boss.locator('.seg [aria-pressed=true]').count(), 0); await boss.getByText('כבר הגשת').waitFor(); await boss.getByRole('button', { name: 'הגש' }).click(); await boss.getByText('הספירה ריקה').waitFor()
    await go(boss, 'settings'); const tz = boss.locator('details', { hasText: 'מי שולט בספירת צל״ם' }); await tz.locator('summary').click(); await tz.getByRole('button', { name: 'מפקד צוות טקסטיל' }).click(); await tz.getByRole('button', { name: 'שמור' }).click(); await boss.getByText('ההגדרה נשמרה').waitFor()
    const lead = await login('0500000003'); await go(lead, 'tzelem'); await lead.getByRole('button', { name: 'בוצע', exact: true }).click(); await lead.getByRole('button', { name: 'מחיקה' }).waitFor(); await lead.getByRole('button', { name: 'עריכה' }).click(); await lead.getByRole('group', { name: 'סטטוס משקפת' }).getByRole('button', { name: 'בחוץ' }).click(); await shot(lead, 'tzelem-lead-edit')
    await lead.getByRole('button', { name: /^(שמור|הגש)/ }).last().click(); await synced(lead); await lead.getByRole('button', { name: 'אשר', exact: true }).click(); await lead.getByText('אושר').first().waitFor(); await synced(lead); await shot(lead, 'tzelem-lead'); await lead.context().close()
    await go(boss, 'new/report?type=stock'); assert.ok(await boss.locator('.arm').count() >= 1)
    await go(boss, 'settings'); await boss.locator('summary', { hasText: 'רשימת הציוד של בינוי מבצעי' }).click(); const box = boss.locator('details[open]')
    for (const [n, w, g] of [['פטיש', '4', 'כלי יד'], ['מברגה', '2', 'כלי יד'], ['ברגים', '100', 'חיבור']]) { await box.getByRole('button', { name: 'הוסף פריט', exact: true }).click(); await box.getByLabel('שם הפריט').fill(n); await box.getByLabel('צריך להיות').fill(w); await box.getByLabel('קבוצה').fill(g) }
    await shot(boss, 'stock-setup'); await box.getByRole('button', { name: 'שמור' }).click(); await box.waitFor({ state: 'detached' })
    await go(boss, 'new/report?type=stock'); await boss.getByRole('button', { name: 'הכול קיים: פטיש' }).click(); await boss.getByLabel('נספרו: מברגה').fill('1'); await boss.getByText('חסר 1').waitFor(); await shot(boss, 'stock-count')
    await boss.getByRole('button', { name: 'הגש' }).click(); await boss.getByText('חסר 1 בפריט אחד').waitFor(); await boss.getByText('פריט אחד לא נספר').waitFor(); await synced(boss); await shot(boss, 'stock-view')
    const [z] = await Promise.all([boss.waitForEvent('download'), boss.getByRole('button', { name: 'Excel' }).click()]); assert.equal(readFileSync(await z.path()).subarray(0, 2).toString(), 'PK')
    await go(boss, 'new/report?type=stock'); assert.equal(await boss.getByLabel('נספרו: פטיש').inputValue(), '')
  })
  await step('מדדים: השוואה ופירוט', async () => {
    await go(boss, 'sync'); await boss.getByRole('button', { name: 'סנכרן עכשיו' }).click(); await synced(boss)
    await go(boss, 'metrics')
    assert.equal(await boss.locator('[data-metric=made] b').innerText(), '24')
    await boss.locator('[data-metric=short]').click()
    await boss.getByText('חוסרים פתוחים: מה עומד').waitFor()
    await shot(boss, 'metrics')
  })
  }

  if (PART === 4) {
  await step('כניסה עם שם פרטי בלבד', async () => {
    const p = await login(null)
    await p.getByLabel('שם פרטי').fill('אלמוני'); await p.getByRole('button', { name: 'כניסה' }).click()
    await p.getByText('השם לא מוכר').waitFor()
    await p.getByLabel('שם פרטי').fill('דוגמה'); await p.getByRole('button', { name: 'כניסה' }).click(); await p.getByRole('heading', { name: 'בחר קוד אישי' }).waitFor()
    await go(boss, 'users'); await boss.getByText('עוד לא בחרו קוד (1)').waitFor(); await shot(boss, 'waiting')
    await boss.evaluate(() => { navigator.share = async (x) => { window.sent = x.text } }); await boss.getByRole('button', { name: 'שלח קישור לכולם' }).click(); assert.equal((await boss.evaluate(() => window.sent)).split('\n').at(-1), await boss.evaluate(() => location.origin + location.pathname))
    await p.getByRole('heading', { name: 'בחר קוד אישי' }).waitFor(); await p.getByLabel('קוד בן 6 ספרות').fill('482913'); await p.getByLabel('אותו קוד שוב').fill('482914'); await p.getByRole('button', { name: 'שמור קוד' }).click(); await p.getByText('לא זהים').waitFor(); await shot(p, 'code-set')
    await p.getByLabel('אותו קוד שוב').fill('482913'); await p.getByRole('button', { name: 'שמור קוד' }).click()
    await p.getByLabel('תאריך לידה').fill('2005-05-20'); await p.getByLabel('תאריך שחרור').fill('2027-08-01'); await shot(p, 'dates'); await p.getByRole('button', { name: 'שמור והמשך' }).click(); 
    await p.getByRole('button', { name: 'המשך בלי עדכונים הפעם' }).click(); await p.getByText('שלום דוגמה').waitFor(); await p.context().close()
    const q = await login(null); await q.getByLabel('שם פרטי').fill('דוגמה'); await q.getByRole('button', { name: 'כניסה' }).click(); await q.getByLabel('הקוד האישי שלך').fill('000001'); await q.getByRole('button', { name: 'כניסה', exact: true }).click(); await q.getByText('הקוד שגוי').waitFor(); await shot(q, 'code-ask')
    await q.getByLabel('הקוד האישי שלך').fill('482913'); await q.getByRole('button', { name: 'כניסה', exact: true }).click(); await q.getByRole('button', { name: 'המשך בלי עדכונים הפעם' }).click(); await q.getByText('שלום דוגמה').waitFor(); await q.context().close()
  })
  const other = await login('0500000005'), refresh = async (p) => { await go(p, 'sync'); await p.getByRole('button', { name: 'סנכרן עכשיו' }).click(); await synced(p) }
  await step('משימה לצוות: פתיחה מהירה, הודעה לאנשי הצוות בלבד', async () => {
    await go(boss, 'new/task')
    await boss.getByRole('button', { name: 'שלח משימה' }).click(); await boss.getByText('חסרה כותרת').waitFor()
    await boss.getByLabel('כותרת המשימה').fill('לצבוע את הגשר')
    await boss.getByLabel('תיאור המשימה').fill('שתי שכבות, צבע לבן')
    await boss.getByRole('button', { name: 'לצוות שלם' }).click(); await boss.getByRole('button', { name: 'צוות טקסטיל' }).click()
    await boss.getByText('תישלח ל:').waitFor()
    await boss.getByLabel('תאריך גמר ביצוע').fill('2030-01-02'); await shot(boss, 'task-form-short'); await boss.getByText('עוד אפשרויות').click()
    await boss.getByLabel('שעת גמר').fill('15:00'); await boss.getByRole('button', { name: 'דחופה' }).click()
    for (const x of ['לנקות', 'לצבוע']) { await boss.getByLabel('סעיף חדש').fill(x); await boss.getByRole('button', { name: 'הוסף', exact: true }).click() }
    await boss.getByLabel('חיפוש פריט לקישור').fill('חוט'); await boss.getByRole('button', { name: /חוט ניילון/ }).click()
    await boss.getByLabel('צרף קובץ').setInputFiles({ name: 'הוראות.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-שלום') }); await boss.getByText('הוראות.pdf').waitFor()
    await shot(boss, 'task-form')
    await boss.getByRole('button', { name: 'שלח משימה' }).click(); await boss.getByText('יומן ביצוע').waitFor(); await synced(boss)
    for (const p of [soldier, other]) await refresh(p)
    await go(other, ''); await other.getByText('שלום').waitFor(); assert.equal(await other.getByText('לצבוע את הגשר').count(), 0)
  })
  await step('אישור קבלה, סימון סעיף, חובת תמונה וסיום', async () => {
    await go(soldier, ''); await shot(soldier, 'task-home')
    const card = soldier.locator('.job', { hasText: 'לצבוע את הגשר' }); await card.getByRole('button', { name: 'פתח וסמן סעיפים' }).click()
    // כך נפתחת המשימה מכפתור האישור שבהתראה
    await soldier.evaluate(() => { location.hash += '?ack=1' }); await soldier.getByText('✓ אישר קבלה').waitFor()
    const [file] = await Promise.all([soldier.waitForEvent('download'), soldier.getByRole('button', { name: 'הוראות.pdf' }).click()])
    assert.equal(readFileSync(await file.path(), 'utf8'), '%PDF-שלום')
    await soldier.getByLabel('לנקות').click(); await soldier.locator('input[type=checkbox]:checked').waitFor()
    await soldier.getByRole('button', { name: 'התחלתי' }).click(); await soldier.locator('.tag.in_progress').waitFor()
    // אחרי שמירת הערה, מה שכותבים אחר כך נשמר כטיוטה גם אם יוצאים מהמסך
    await soldier.getByLabel('מה בוצע?').fill('הגיע החומר'); await soldier.getByRole('button', { name: 'שמור הערה בלי לסיים' }).click(); await soldier.locator('.tl-e', { hasText: 'הגיע החומר' }).waitFor()
    await soldier.getByLabel('מה בוצע?').fill('חצי גשר'); const here = await soldier.evaluate(() => location.hash.slice(2)); await go(soldier, ''); await soldier.getByText('שלום').waitFor(); await go(soldier, here)
    await soldier.getByLabel('מה בוצע?').waitFor(); assert.equal(await soldier.getByLabel('מה בוצע?').inputValue(), 'חצי גשר')
    await soldier.getByRole('button', { name: 'הושלמה', exact: true }).click(); await soldier.getByText('חסרה תמונת סיום').waitFor()
    await soldier.getByLabel('מה בוצע?').fill('הגשר נצבע'); const old = `${tmpdir()}/old-${process.pid}.jpg`; writeFileSync(old, jpg); utimesSync(old, 1e9, 1e9); assert.equal(await soldier.getByLabel('צלם תמונה').getAttribute('capture'), 'environment'); await soldier.getByLabel('צלם תמונה').setInputFiles(old); await soldier.getByText('זו תמונה ישנה').waitFor()
    await soldier.getByLabel('צלם תמונה').setInputFiles(pic); await soldier.locator('.photos img').waitFor()
    await shot(soldier, 'task-work')
    await soldier.getByRole('button', { name: 'הושלמה', exact: true }).click(); await soldier.locator('.tag.done').waitFor(); await synced(soldier)
    await soldier.locator('.tl-e').nth(3).waitFor(); await shot(soldier, 'task-done')
  })
  await step('המנהל מחזיר עם הערה, ואז מאשר', async () => {
    await refresh(boss); await go(boss, ''); await boss.locator('section', { hasText: 'ממתינים לאישורך' }).locator('.row').first().click()
    await boss.getByRole('button', { name: 'החזר עם הערה' }).click(); await boss.getByLabel('מה צריך לתקן?').fill('חסרה שכבה'); await boss.getByRole('button', { name: 'החזר למבצע' }).click(); await synced(boss)
    const id = await boss.evaluate(() => location.hash.slice(2)); await refresh(soldier); await go(soldier, id); await soldier.locator('.note.bad', { hasText: 'חסרה שכבה' }).waitFor()
    await soldier.getByRole('button', { name: 'הושלמה', exact: true }).click(); await soldier.locator('.tag.done').waitFor(); await synced(soldier)
    await refresh(boss); await go(boss, id); await boss.getByRole('button', { name: 'אשר ביצוע' }).click(); await boss.locator('.tag', { hasText: 'אושרה' }).waitFor(); await synced(boss)
  })
  await step('שליטה, אנשים, תוכנית עבודה וזמינות', async () => {
    await go(boss, 'control'); await boss.locator('[data-view=late]').click(); await boss.locator('.row', { hasText: 'ספירת ציוד' }).waitFor(); await shot(boss, 'control')
    await boss.getByRole('button', { name: 'ביצועים' }).click(); await boss.locator('[data-ontime]').waitFor(); await shot(boss, 'perf')
    await boss.getByRole('button', { name: 'חיפוש בהיסטוריה' }).click(); await boss.getByLabel('חיפוש במשימות').fill('שתי שכבות'); await boss.getByText('1 משימות').waitFor()
    await go(boss, 'people'); await shot(boss, 'people'); await boss.locator('.row', { hasText: 'חייל א' }).click()
    await boss.getByText('עדכון זמינות').click(); await boss.getByRole('button', { name: 'לא זמין', exact: true }).click(); await boss.getByLabel('הערה').fill('חופשה'); await boss.getByRole('button', { name: 'שמור זמינות' }).click()
    await boss.locator('.tag.av-away').waitFor(); await shot(boss, 'person')
    await go(boss, 'print/plan'); await boss.getByRole('heading', { name: /תוכנית עבודה/ }).waitFor()
    const [x] = await Promise.all([boss.waitForEvent('download'), boss.getByRole('button', { name: 'ייצוא ל-Excel' }).click()]); assert.equal(readFileSync(await x.path()).subarray(0, 2).toString(), 'PK')
    if (shots) await boss.pdf({ path: shots + '/plan.pdf', preferCSSPageSize: true })
  })
  }

  if (PART === 5) {
  // תמונה מלאת רעש, כדי שהקובץ יהיה באמת כבד
  const noise = Buffer.from(await boss.evaluate(async () => { const c = Object.assign(document.createElement('canvas'), { width: 3000, height: 2000 }), x = c.getContext('2d'), d = x.createImageData(3000, 2000); for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data[i] = v; d.data[i + 1] = v * .6; d.data[i + 2] = 90; d.data[i + 3] = 255 } x.putImageData(d, 0, 0); return c.toDataURL('image/jpeg', .95).split(',')[1] }), 'base64')
  const { default: Pptx } = await import('pptxgenjs'), deck = new Pptx(); deck.layout = 'LAYOUT_WIDE'
  for (const t of ['נוהל בטיחות בירי', 'דגשים למפקדים']) { const s = deck.addSlide(); s.addText(t, { x: 1, y: .5, w: 11, h: 1, fontSize: 32, rtlMode: true, align: 'right' }); s.addImage({ data: 'image/jpeg;base64,' + noise.toString('base64'), x: 2, y: 2, w: 7, h: 4.6 }) }
  const pptxFile = { name: 'מצגת בטיחות.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: await deck.write({ outputType: 'nodebuffer' }) }
  const paper = await (await browser.newContext()).newPage(); await paper.setContent(`<html dir="rtl"><h1>נוהל שמירה</h1><p>המילה פלמינגו מופיעה רק כאן</p><img style="width:500px" src="data:image/jpeg;base64,${noise.toString('base64')}">`); await paper.waitForTimeout(500)
  const pdfFile = { name: 'נוהל.pdf', mimeType: 'application/pdf', buffer: await paper.pdf() }; await paper.context().close()
  const saved = async (p, click) => { const [x] = await Promise.all([p.waitForEvent('download'), click()]); return readFileSync(await x.path()) }
  let link = ''
  await step('ספרייה: תיקייה עם הרשאות והעלאת מצגת מהטלפון', async () => {
    await go(boss, 'list/file'); await boss.getByRole('button', { name: 'תיקייה חדשה' }).click(); await boss.getByLabel('שם התיקייה').fill('בטיחות'); await boss.getByRole('button', { name: 'שמור תיקייה' }).click()
    await boss.locator('.folder', { hasText: 'בטיחות' }).click(); await boss.locator('main p b', { hasText: 'בטיחות' }).waitFor() // המסך מתחלף אחרי הלחיצה
    await boss.locator('.drop input').setInputFiles(pptxFile)
    await boss.getByText(/הוקטן מ-.*MB/).waitFor({ timeout: 30000 }); console.log('   ', await boss.getByText(/הוקטן מ-/).innerText())
    await boss.getByLabel('תגיות').fill('בטיחות, ירי'); await shot(boss, 'file-form')
    await boss.getByRole('button', { name: 'העלה', exact: true }).click()
    await boss.locator('.doc-in.pptx').getByText('נוהל בטיחות בירי').waitFor({ timeout: 20000 }); await synced(boss); await shot(boss, 'file-pptx')
  })
  await step('PDF: הקטנה, תצוגה וחיפוש בתוכן', async () => {
    await go(boss, 'new/file'); await boss.locator('.drop input').setInputFiles(pdfFile); await boss.getByText(/הוקטן מ-/).waitFor({ timeout: 30000 }); console.log('   ', await boss.getByText(/הוקטן מ-/).innerText())
    await boss.getByRole('button', { name: 'העלה', exact: true }).click(); await boss.locator('.doc-in canvas').first().waitFor({ timeout: 20000 }); await synced(boss); await boss.waitForTimeout(800); await shot(boss, 'file-pdf')
    for (const at of ['list/file', 'search']) { await go(boss, at); await boss.getByRole('searchbox').fill('פלמינגו'); await boss.locator('.row', { hasText: 'נוהל' }).waitFor() }
    await go(boss, 'list/file'); await boss.getByRole('searchbox').fill('ירי'); await boss.locator('.row', { hasText: 'מצגת בטיחות' }).waitFor(); await shot(boss, 'library')
  })
  await step('הורדה, גרסה חדשה וחזרה לקודמת', async () => {
    await boss.locator('.row', { hasText: 'מצגת בטיחות' }).click(); assert.equal((await saved(boss, () => boss.getByRole('button', { name: 'הורדה', exact: true }).click())).subarray(0, 2).toString(), 'PK')
    await boss.getByRole('button', { name: 'גרסה חדשה' }).click(); await boss.locator('.drop input').setInputFiles(pic); await boss.getByLabel('מה השתנה').fill('הוחלפה בתמונה'); await boss.getByRole('button', { name: 'העלה גרסה' }).click()
    await boss.locator('.viewer > img').waitFor({ timeout: 15000 }); await synced(boss); await boss.getByText('גרסה 2 (נוכחית)').waitFor()
    await boss.getByRole('button', { name: 'חזור אליה' }).click(); await boss.getByText('גרסה 1 (נוכחית)').waitFor(); await synced(boss); await boss.locator('.doc-in.pptx').waitFor()
  })
  await step('קישור מוגבל בזמן עם סיסמה למי שאין לו חשבון, וביטול', async () => {
    await boss.getByRole('button', { name: 'קישור או וואטסאפ' }).click(); await boss.getByLabel(/סיסמה, לא חובה/).fill('סוד12'); await boss.getByRole('button', { name: 'צור קישור' }).click()
    link = await boss.getByLabel('הקישור', { exact: true }).inputValue(); await shot(boss, 'share-panel')
    const guest = await login(null); await guest.goto('about:blank'); await guest.goto(link)
    await guest.getByLabel(/מה הסיסמה/).fill('1234'); await guest.getByRole('button', { name: 'פתח' }).click(); await guest.getByText('הסיסמה לא נכונה').waitFor()
    await guest.getByLabel(/מה הסיסמה/).fill('סוד12'); await guest.getByRole('button', { name: 'פתח' }).click(); await guest.locator('.doc-in.pptx').getByText('נוהל בטיחות בירי').waitFor({ timeout: 15000 }); await shot(guest, 'share-guest')
    assert.equal((await saved(guest, () => guest.getByRole('button', { name: /הורדה/ }).click())).subarray(0, 2).toString(), 'PK')
    await boss.getByRole('button', { name: 'בטל קישור' }).click(); await boss.getByLabel('הקישור', { exact: true }).waitFor({ state: 'detached' })
    await guest.reload(); await guest.getByText('הקישור בוטל').waitFor(); await guest.context().close()
  })
  await step('שליחה במייל, ZIP, הדפסה ויומן ייצוא', async () => {
    await boss.getByRole('button', { name: 'שליחה במייל' }).click(); await boss.getByLabel('כתובת מייל').fill('dana@example.com'); await boss.getByRole('button', { name: 'שלח עם הקובץ' }).click(); await boss.getByText('המייל נשלח').waitFor()
    const { mails } = await (await fetch(`http://localhost:${BACK}/dev/outbox`)).json(); assert.equal(mails.at(-1).to, 'dana@example.com'); assert.ok(mails.at(-1).attachment.base64.startsWith('UEs'))
    await boss.getByRole('button', { name: 'הדפסה', exact: true }).click(); await boss.getByRole('button', { name: 'הדפס', exact: true }).click({ timeout: 20000 }); if (shots) await boss.pdf({ path: shots + '/file-print.pdf', preferCSSPageSize: true })
    await go(boss, 'list/file'); await boss.getByRole('searchbox').fill('נוהל'); await boss.getByRole('button', { name: 'בחר כמה' }).click(); for (const c of await boss.locator('.card input[type=checkbox]').all()) await c.click()
    assert.equal((await saved(boss, () => boss.getByRole('button', { name: /כ-ZIP/ }).click())).subarray(0, 2).toString(), 'PK')
    await go(boss, 'export'); assert.equal((await saved(boss, () => boss.locator('.row', { hasText: 'מלאי' }).click())).subarray(0, 2).toString(), 'PK'); assert.equal((await saved(boss, () => boss.getByRole('button', { name: 'כל הנתונים' }).click())).subarray(0, 2).toString(), 'PK'); await synced(boss)
    await go(boss, 'library/log'); for (const t of ['הורדה:', 'שליחה במייל:', 'הדפסה:', 'הורדה ב-ZIP:', 'קישור נפתח:', 'הורדה דרך קישור:', 'ביטול קישור:', 'ייצוא נתונים: מלאי']) await boss.locator('.row', { hasText: t }).first().waitFor(); await shot(boss, 'export-log')
    await go(soldier, 'library/log'); await soldier.getByText('פתוח למנהל המחלקה בלבד').waitFor()
  })
  await step('סל מחזור, שחזור ומחיקה סופית', async () => {
    await go(boss, 'list/file'); await boss.getByRole('searchbox').fill('פלמינגו'); await boss.locator('.row', { hasText: 'נוהל' }).click(); await boss.getByRole('button', { name: 'מחיקה' }).click(); await boss.getByRole('button', { name: 'העבר לסל' }).click(); await synced(boss)
    await go(boss, 'library/trash'); await boss.getByRole('button', { name: 'שחזר' }).click(); await boss.getByText('סל המחזור ריק').waitFor()
    await go(boss, 'list/file'); await boss.locator('.row', { hasText: 'נוהל' }).first().click(); await boss.getByRole('button', { name: 'מחיקה' }).click(); await boss.getByRole('button', { name: 'העבר לסל' }).click(); await synced(boss)
    await go(boss, 'library/trash'); await shot(boss, 'trash'); await boss.getByRole('button', { name: 'מחק סופית' }).click(); await boss.getByText('סל המחזור ריק').waitFor()
  })
  }

  if (PART === 6) {
  await step('הגדרת פעולה חוזרת עם רשימת בדיקה', async () => {
    await go(boss, 'new/routine'); await boss.getByLabel('שם הפעולה').fill('בדיקת מצלמות המתחם'); for (const d of ['שישי', 'שבת']) await boss.getByRole('button', { name: d, exact: true }).click()
    await boss.getByLabel(/שעת ביצוע/).fill('00:01'); await boss.getByLabel(/לא יאוחר מ/).fill('23:59'); await boss.locator('fieldset', { hasText: 'מי אחראי' }).getByRole('button', { name: 'חייל א' }).click()
    await boss.getByLabel('סעיפים חדשים').fill('שער ראשי\nחניון\nגדר צפונית'); await boss.getByRole('button', { name: 'הוסף לרשימה' }).click(); await shot(boss, 'routine-form')
    await boss.getByRole('button', { name: 'שמור', exact: true }).click(); await boss.getByText('תורנות לשבועיים הקרובים').waitFor(); await synced(boss); await shot(boss, 'routine')
  })
  await step('האחראי מאשר ביצוע עם תקלה, והמנהל מקבל התראה באפליקציה', async () => {
    await go(soldier, ''); await soldier.reload(); await soldier.locator('.job', { hasText: 'בדיקת מצלמות המתחם' }).waitFor(); await shot(soldier, 'run-home'); await soldier.getByRole('button', { name: 'לביצוע ואישור' }).click()
    await soldier.getByRole('button', { name: 'ביצעתי' }).click(); await soldier.getByText('נשארו 3 סעיפים').waitFor()
    await soldier.getByRole('group', { name: 'חניון' }).getByRole('button', { name: 'תקול' }).click(); await soldier.getByLabel('מה התקלה?').fill('אין תמונה במסך'); await soldier.locator('.run-item input[type=file]').setInputFiles(pic); await soldier.locator('.run-item img').waitFor()
    await soldier.getByRole('button', { name: 'כל השאר תקין' }).click(); await shot(soldier, 'run'); await soldier.getByRole('button', { name: 'ביצעתי' }).click(); await synced(soldier); await soldier.locator('.tag.run-done').waitFor(); await shot(soldier, 'run-done')
    await go(boss, ''); await boss.reload(); await boss.getByRole('button', { name: /התראות, \d+ חדשות/ }).click(); await boss.locator('.row', { hasText: 'בוצע: בדיקת מצלמות המתחם' }).waitFor(); await shot(boss, 'inbox')
    await boss.locator('.row', { hasText: 'בוצע: בדיקת מצלמות המתחם' }).click(); await boss.locator('.row', { hasText: 'תקלה: חניון' }).click(); await boss.getByText('אין תמונה במסך').first().waitFor(); await boss.locator('.photos img').first().waitFor(); await shot(boss, 'fault')
  })
  await step('דוח יומי: מה נעשה ומה לא', async () => {
    await go(boss, 'routines'); await boss.locator('.row', { hasText: 'בדיקת מצלמות המתחם' }).getByText('נעשה', { exact: true }).waitFor(); await boss.locator('.row', { hasText: 'דוח צל״ם' }).waitFor(); await shot(boss, 'day-report')
    await boss.getByRole('button', { name: 'הקודם' }).click(); await boss.locator('.row', { hasText: 'דוח צל״ם' }).getByText('לא נעשה', { exact: true }).waitFor(); await shot(boss, 'day-report-before')
  })
  await step('דוח פעולות שבועי והיסטוריה', async () => {
    await go(boss, 'routines?v=week'); await boss.getByText('1 מתוך 1 פעולות בוצעו').waitFor(); await shot(boss, 'routines-week')
    const [x] = await Promise.all([boss.waitForEvent('download'), boss.getByRole('button', { name: 'Excel' }).click()]); assert.equal(readFileSync(await x.path()).subarray(0, 2).toString(), 'PK')
    await go(boss, 'routines?v=history'); await boss.getByText('1 מתוך 1 בוצעו').waitFor(); await shot(boss, 'routines-history')
  })
  await step('כספת: קוד, הצגה זמנית, העתקה, נעילה, יומן והתראה', async () => {
    await boss.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await go(boss, 'safe'); await boss.getByLabel(/^קוד חדש/).fill('123456'); await boss.getByLabel('הקוד החדש שוב').fill('123456'); await boss.getByRole('button', { name: 'שמור קוד' }).click(); await boss.getByText('רצף כמו 123456 לא מתאים').waitFor()
    await boss.getByLabel(/^קוד חדש/).fill('ארז4471'); await boss.getByLabel('הקוד החדש שוב').fill('ארז4471'); await boss.getByRole('button', { name: 'שמור קוד' }).click()
    await boss.getByRole('button', { name: 'הוסף סיסמה או קוד' }).click(); await boss.getByLabel('שם', { exact: true }).fill('אזעקה מחסן'); await boss.getByLabel('הסיסמה או הקוד').fill('ZX-9087'); await boss.getByLabel('מיקום').fill('מחסן א'); await boss.getByLabel('קטגוריה').selectOption('אזעקות'); await boss.getByRole('button', { name: 'שמור', exact: true }).click()
    await boss.getByText('אזעקה מחסן').waitFor(); assert.equal(await boss.getByText('ZX-9087').count(), 0); await boss.getByRole('button', { name: 'העתק' }).click(); await boss.getByText('הועתק, בלי להציג').waitFor(); assert.equal(await boss.evaluate(() => navigator.clipboard.readText()), 'ZX-9087'); assert.equal(await boss.getByText('ZX-9087').count(), 0)
    await boss.getByRole('button', { name: 'הצג' }).click(); await boss.getByText('ZX-9087').waitFor(); await shot(boss, 'safe'); await boss.getByText('ZX-9087').waitFor({ state: 'detached', timeout: 13000 })
    await boss.getByRole('button', { name: 'יומן גישה' }).click(); for (const t of ['צפייה: אזעקה מחסן', 'העתקה: אזעקה מחסן']) await boss.getByText(t).waitFor(); await shot(boss, 'safe-log')
    await go(boss, 'search'); await boss.getByRole('searchbox').fill('אזעקה'); await boss.getByText('תוצאות (0)').waitFor()
    await go(boss, 'safe'); await boss.getByLabel('קוד הכספת').fill('לא נכון'); await boss.getByRole('button', { name: 'פתח כספת' }).click(); await boss.getByText('הקוד שגוי').waitFor()
    await go(soldier, ''); await soldier.getByRole('button', { name: 'חשבון', exact: true }).waitFor(); assert.equal(await soldier.getByText('כספת').count(), 0); await go(soldier, 'safe'); await soldier.getByText('אין לך הרשאה לכספת').waitFor(); await shot(soldier, 'safe-denied')
    await go(boss, ''); await boss.reload(); await boss.getByRole('button', { name: /התראות/ }).click(); await boss.locator('.row', { hasText: 'ניסיון גישה לכספת' }).first().waitFor()
    // שום סיסמה לא נשמרת במכשיר
    assert.ok(!(await boss.evaluate(async () => { let t = JSON.stringify(localStorage); for (const { name } of await indexedDB.databases()) t += await new Promise((ok) => { const r = indexedDB.open(name); r.onsuccess = () => { const d = r.result, out = []; let n = d.objectStoreNames.length; if (!n) ok(''); for (const s of d.objectStoreNames) { const g = d.transaction(s).objectStore(s).getAll(); g.onsuccess = () => { out.push(JSON.stringify(g.result)); if (!--n) { d.close(); ok(out.join()) } } } } }); return t })).includes('ZX-9087'))
  })
  }

  if (PART === 3) await step('מפקד של שני צוותים פותח משימה לצוות הנוסף', async () => {
    await go(boss, 'users'); await boss.locator('.row', { hasText: 'מפקד צוות טקסטיל' }).click(); await boss.getByRole('group', { name: 'מפקד גם על' }).getByRole('button', { name: 'צוות סדנה' }).click(); await shot(boss, 'lead-user'); await boss.getByRole('button', { name: 'שמור', exact: true }).click(); await boss.getByText('המשתמש נשמר').waitFor()
    const lead = await login('0500000003'); await go(lead, 'people'); await lead.getByText(/צוות סדנה \(/).waitFor(); await shot(lead, 'lead-people')
    await go(lead, 'new/task'); await lead.getByLabel('כותרת המשימה').fill('סידור הסדנה'); await lead.getByLabel('תיאור המשימה').fill('לסדר מדפים'); await lead.getByRole('button', { name: /חייל ב׳/ }).click(); await lead.getByRole('button', { name: 'שלח משימה' }).click()
    await lead.getByText('נפתחה על ידי').waitFor(); await synced(lead); await lead.context().close()
  })

  if (PART === 3) await step('שעון וברכה אישית במסך הבית', async () => {
    const p = await login('0500000005'); await go(boss, ''); assert.match(await boss.locator('.clock').innerText(), /^\d\d:\d\d$/); await shot(p, 'greet-ask')
    await p.getByRole('button', { name: 'מלכה' }).click(); await p.getByText('מה קורה מלכה?').waitFor(); await p.getByText('איך לפנות אליך?').waitFor({ state: 'detached' }); await shot(p, 'greet')
    await go(p, 'account'); await shot(p, 'more-soldier'); await shot(p, 'more-account'); await p.getByRole('button', { name: 'מלך', exact: true }).click(); await synced(p); await go(p, ''); await p.getByText('מה קורה יא מלך?').waitFor(); await p.context().close()
  })

  if (PART === 2) await step('כל המסכים נפתחים ממסך הבית', async () => {
    await go(boss, ''); await shot(boss, 'more-boss'); await boss.getByRole('button', { name: 'ניהול מלאי', exact: true }).click(); await boss.getByRole('heading', { name: 'ניהול מלאי', exact: true }).waitFor()
    await go(boss, ''); await boss.getByRole('button', { name: 'יומן ביקורת', exact: true }).click(); await boss.getByRole('heading', { name: 'יומן ביקורת', exact: true }).waitFor()
    await go(boss, ''); await boss.getByRole('button', { name: 'אנשים', exact: true }).click(); await boss.getByRole('navigation', { name: 'באותו נושא' }).getByRole('button', { name: 'משתמשים' }).click(); await boss.waitForFunction(() => location.hash === '#/users')
    for (const [at, n] of [['schedule', 3], ['list/report', 3], ['list/inventory', 2], ['metrics', 4], ['people', 3]]) { await go(boss, at); const tabs = boss.getByRole('navigation', { name: 'באותו נושא' }); assert.equal(await tabs.getByRole('button').count(), n, at); await shot(boss, 'hub-' + at.replace('/', '-')) }
  })

  if (PART === 2) await step('חתימה על ציוד והחזרה', async () => {
    const p = await login('0500000005'); await go(p, ''); await p.getByRole('button', { name: /^הציוד שלי/ }).click(); await p.getByRole('button', { name: 'חתימה חדשה' }).click()
    await p.getByLabel('איזה ציוד').fill('מכשיר קשר לבדיקה'); await p.getByLabel('מספר סידורי').fill('K-77'); await p.getByRole('button', { name: 'עוד פריט' }).click(); await p.getByLabel('ציוד 2').fill('סוללה לבדיקה'); await p.getByLabel('כמות').nth(1).fill('4')
    await p.getByLabel('הציוד שייך למחלקה').selectOption({ index: 1 }); await p.getByRole('button', { name: 'חתום ושלח' }).click(); await p.getByText('חסרה חתימה').waitFor()
    const pad = p.getByLabel('מקום לחתימה'); await pad.scrollIntoViewIfNeeded(); const b = await pad.boundingBox(); await p.mouse.move(b.x + 60, b.y + 80); await p.mouse.down(); for (let i = 1; i <= 24; i++) await p.mouse.move(b.x + 60 + i * 9, b.y + 60 + 30 * Math.sin(i / 2)); await p.mouse.up()
    await shot(p, 'sign-new'); await p.getByRole('button', { name: 'חתום ושלח' }).click(); await p.getByText('סוללה לבדיקה ×4').waitFor(); await p.getByText('הצג חתימה').first().click(); await shot(p, 'sign-mine')
    await p.getByRole('button', { name: 'החזרתי: סוללה לבדיקה' }).click(); await p.getByText('ממתין לאישור החזרה').waitFor()
    await go(boss, 'sync'); await boss.getByRole('button', { name: 'סנכרן עכשיו' }).click(); await synced(boss); await go(boss, ''); await boss.getByText('פריט אחד ממתין').waitFor(); await shot(boss, 'sign-home'); await boss.getByRole('button', { name: 'בדוק ואשר' }).click(); await shot(boss, 'sign-boss')
    await boss.getByRole('button', { name: 'אישור, הציוד אצלי' }).click(); await boss.getByText(/אישר קבלה: מנהל/).waitFor(); await boss.getByRole('button', { name: 'הוחזר: מכשיר קשר לבדיקה' }).click(); await boss.getByText('חתימות שנסגרו').waitFor()
    await go(boss, 'settings'); await boss.locator('summary', { hasText: 'חתימה על ציוד' }).click(); await shot(boss, 'sign-settings'); await p.context().close()
  })

  if (PART === 5) await step('פרופיל מלא, בלי עגלה וכרטיס נסיעה', async () => {
    await go(boss, ''); for (const x of ['יציאה לעגלה', 'כרטיס נסיעה', 'בקשות']) assert.equal(await boss.getByRole('button', { name: x, exact: true }).count(), 0)
    await shot(boss, 'home-reports'); await go(boss, 'people'); await boss.getByRole('button', { name: /חייל ב׳/ }).first().click(); await boss.getByText('מסדרים בשנה האחרונה').waitFor()
    await go(boss, 'settings'); await boss.locator('summary', { hasText: 'רשימת הציוד של בינוי מבצעי' }).click(); await shot(boss, 'report-settings')
  })

  if (PART === 5) await step('בעלים: עריכת האפליקציה', async () => {
    await go(boss, 'edit'); await boss.getByText('העריכה פתוחה לבעלים בלבד').waitFor(); await fetch(`http://localhost:${BACK}/dev/owner`)
    await go(boss, 'sync'); await boss.getByRole('button', { name: 'סנכרן עכשיו' }).click(); await synced(boss); await go(boss, ''); await boss.getByRole('button', { name: 'עריכת האפליקציה' }).click()
    await boss.getByLabel('שם האפליקציה').fill('המחלקה שלי'); await boss.getByLabel('הודעה קבועה במסך הבית').fill('ברוכים הבאים'); await boss.getByLabel('שם הכפתור (אנשים)').fill('החיילים שלנו'); await boss.getByRole('button', { name: 'הזז למעלה: פעולות יומיות' }).click()
    await boss.getByRole('group', { name: 'מדדים', exact: true }).getByLabel('מי רואה').selectOption({ label: 'רק אני' }); await shot(boss, 'edit-app'); await boss.getByRole('button', { name: 'שמור ופרסם לכולם' }).click(); await boss.getByText('ההגדרה נשמרה').waitFor()
    // שינוי הגדרה עם טקסט פשוט הפיל בעבר את כל היומן
    await go(boss, 'audit'); await boss.locator('details.row', { hasText: 'הגדר' }).first().locator('summary').click(); await shot(boss, 'audit-settings'); assert.equal(await boss.getByText('המסך הזה לא נטען').count(), 0)
    await go(boss, ''); await boss.getByRole('heading', { name: 'המחלקה שלי' }).waitFor(); await boss.getByRole('button', { name: 'מדדים' }).waitFor(); await shot(boss, 'edit-home')
    const p = await login('0500000003'); await go(p, ''); await p.getByRole('button', { name: 'החיילים שלנו' }).waitFor(); await p.getByText('ברוכים הבאים').waitFor(); assert.equal(await p.getByRole('button', { name: 'מדדים' }).count(), 0); assert.equal(await p.getByRole('button', { name: 'עריכת האפליקציה' }).count(), 0); await p.context().close()
  })

  if (PART === 2) await step('לו״ז אישי: מפקד מוסיף לחייל, והחייל רואה', async () => {
    const l = await login('0500000003'); await go(l, 'schedule'); await l.getByLabel('הלו״ז של').selectOption({ label: 'חייל א׳' }); await l.getByRole('button', { name: 'אירוע חדש' }).click(); await l.getByLabel('מה האירוע?').fill('פגישת בדיקה'); await l.getByLabel('משעה (לא חובה)').fill('09:00'); await shot(l, 'event-new'); await l.getByRole('button', { name: 'שמור' }).click(); await l.getByText('פגישת בדיקה').waitFor(); await shot(l, 'schedule')
    const a = await login('0500000004'); await go(a, 'schedule'); assert.equal(await a.getByRole('button', { name: /פגישת בדיקה/ }).isDisabled(), true); assert.equal(await a.getByLabel('הלו״ז של').count(), 0); await a.context().close()
    await l.getByRole('button', { name: /פגישת בדיקה/ }).click(); await l.getByRole('button', { name: 'בטל אירוע' }).click(); await l.getByText('פגישת בדיקה').waitFor({ state: 'detached' }); await l.context().close()
  })

  if (PART === 6) await step('מסך טעינה: הלוגו מגיע מהשרת, מוצג בפתיחה הבאה', async () => {
    const p = await login('0500000005'), saved = () => p.evaluate(() => localStorage.getItem('lotar-logo')), mark = process.env.LOGO ? readFileSync(process.env.LOGO, 'utf8') : 'data:image/png;base64,' + readFileSync('public/icon-192.png').toString('base64')
    assert.equal(await saved(), null); await p.reload(); await p.getByText('שלום').waitFor(); assert.equal(await p.locator('#splash').count(), 0)
    await p.route('**/rpc/sync_pull', async (r) => { const q = r.request().postDataJSON(), a = await r.fetch({ postData: JSON.stringify({ ...q, p_meta: '' }) }), j = await a.json(); if (j.meta) j.meta.settings.logo = { value: mark, version: 2 }; await r.fulfill({ response: a, json: j }) })
    await p.reload(); await p.waitForFunction(() => localStorage.getItem('lotar-logo')); assert.equal(await saved(), mark)
    await p.reload({ waitUntil: 'commit' }); await p.locator('#splash img').waitFor(); assert.ok(await p.locator('#splash img').evaluate((i) => i.decode().then(() => i.naturalWidth > 0)))
    if (shots) { await p.waitForTimeout(750); await p.screenshot({ path: shots + '/splash.png' }) }
    await p.locator('#splash').waitFor({ state: 'detached' }); await p.getByText('שלום').waitFor(); await p.context().close()
  })
  if (PART === 6) await step('תוכניות 2027: אותם גיליונות, פרקים ועמודות כמו באקסל', async () => {
    await go(boss, 'plans'); await boss.getByRole('group', { name: 'גיליון' }).waitFor(); assert.deepEqual(await boss.getByRole('group', { name: 'גיליון' }).getByRole('button').allInnerTexts(), ['סיכום', 'פרויקטים', 'משימות - מפה פרויקטאלית', 'שגרות', 'מדדים', 'דמצים'])
    const tab = (x) => boss.getByRole('group', { name: 'גיליון' }).getByRole('button', { name: x, exact: true }).click(), row = (x) => boss.locator('details.plan', { hasText: x }), done = async (c) => { await c.getByRole('button', { name: 'שמור' }).click(); await boss.getByText('השורה נשמרה').waitFor(); await boss.getByText('השורה נשמרה').waitFor({ state: 'detached' }) }
    await boss.locator('summary', { hasText: 'פרק לדוגמה · 2 פרויקטים' }).click(); await shot(boss, 'plans'); const c = row('פרויקט ראשון'); await c.locator('summary').click(); await c.getByRole('button', { name: 'צהוב' }).click(); await c.getByLabel('מוביל').fill('מוביל לבדיקה'); await shot(boss, 'plan-one'); await done(c)
    await boss.getByLabel('חיפוש בתוכניות').fill('מוביל לבדיקה'); await boss.locator('details.plan .tag', { hasText: 'צהוב' }).waitFor(); assert.equal(await row('פרויקט שני').count(), 0); await boss.getByLabel('חיפוש בתוכניות').fill('')
    await boss.getByRole('button', { name: /^תצוגת טבלה/ }).click(); assert.deepEqual((await boss.locator('.sheet thead th').allInnerTexts()), ['#', 'פרויקט', 'סוג', 'אשכול', 'עדיפות', 'מוביל', 'אבן הדרך הבאה', 'תאריך יעד', 'ימים תכנון', 'ימים בפועל', 'סטטוס', 'מה צריך / חסם']); await shot(boss, 'plans-table'); assert.ok(await boss.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await boss.getByRole('button', { name: 'תצוגת רשימה' }).click()
    await tab('שגרות'); const s = row('שגרה לדוגמה'); await s.locator('summary').click(); await s.getByRole('button', { name: 'מדד', exact: true }).click(); await s.getByLabel('בוצע לאחרונה').fill('2026-01-01'); await done(s); await s.getByText('באיחור').first().waitFor()
    await tab('מדדים'); const x = row('מדד לדוגמה'); await x.locator('summary').click(); await x.getByLabel('ינואר').fill('70'); await x.getByLabel('פברואר').fill('90'); await done(x); await x.locator('summary').click(); await x.locator('dd', { hasText: /^80$/ }).waitFor()
    await tab('סיכום'); await boss.locator('tr', { hasText: 'שגרות באיחור' }).locator('td', { hasText: /^1$/ }).waitFor(); await boss.locator('tr', { hasText: 'בצהוב' }).locator('td', { hasText: /^1$/ }).waitFor(); await shot(boss, 'plans-sum')
    await tab('דמצים'); const z = boss.getByRole('group', { name: 'פריט לדוגמה' }); await z.getByLabel('נושא').fill('נושא לבדיקה'); await z.getByLabel('סטטוס').fill('בטיפול'); await shot(boss, 'demos'); await z.getByRole('button', { name: 'שמור' }).click(); await boss.getByText('הדמ״ץ נשמר').waitFor(); await z.getByRole('button', { name: 'שמור' }).waitFor({ state: 'detached' }); assert.equal(await z.getByLabel('נושא').inputValue(), 'נושא לבדיקה')
    // שגרה שנכנסת למדדים מופיעה במסך המדדים, עם שני התאריכים, ונסגרת בלחיצה אחת
    await go(boss, 'metrics'); const y = boss.locator('.runs', { hasText: 'מדדים קבועים' }); await y.getByText('1 באיחור').waitFor(); await y.getByText(/בוצע לאחרונה: .*1\.1\.26/).waitFor(); await y.getByText(/המועד הבא: .*8\.1\.26/).waitFor(); await shot(boss, 'runs-metrics')
    await y.getByRole('button', { name: 'בוצע היום' }).click(); await y.locator('.tag', { hasText: 'בזמן' }).waitFor(); assert.equal(await y.getByRole('button', { name: 'בוצע היום' }).count(), 0)
    // המדדים החודשיים ממולאים ישר במסך המדדים, והדוחות החודשיים במסך הדוחות
    const mo = boss.locator('.monthly'), to = async (n) => { while (!(await mo.locator('.pager b').innerText()).startsWith(n)) await mo.getByRole('button', { name: 'הקודם' }).click() }; await to('ינואר'); await mo.getByLabel('מדד לדוגמה').fill('50'); await mo.getByRole('button', { name: 'שמור' }).click(); await mo.getByText('שנתי: 70').waitFor(); assert.equal(await mo.getByText('דוח לדוגמה').count(), 0)
    await go(boss, 'list/report'); const fx = boss.locator('.runs', { hasText: 'דוחות קבועים' }); await fx.getByText('סיור לדוגמה').waitFor(); assert.equal(await fx.getByText('יומי לדוגמה').count(), 0); assert.equal(await fx.getByText('שגרה לדוגמה').count(), 0)
    await to('ינואר'); await mo.getByRole('button', { name: 'הוגש', exact: true }).click(); await mo.getByText('שנתי: 1 / 12').waitFor(); assert.equal(await mo.getByText('מדד לדוגמה').count(), 0); await shot(boss, 'runs-reports')
    await go(boss, 'routines'); const dy = boss.locator('.runs', { hasText: 'דוחות יומיים' }); await dy.getByText('יומי לדוגמה').waitFor(); assert.equal(await dy.locator('.row').count(), 1); await dy.getByRole('button', { name: 'בוצע היום' }).click(); await dy.locator('.tag', { hasText: 'בזמן' }).waitFor(); await shot(boss, 'runs-daily')
    await go(boss, 'clearances'); const w = row('אדם לדוגמה'); await w.locator('summary').click(); await w.getByLabel('תוקף רישיון נהיגה').fill('2030-01-01'); await shot(boss, 'licences'); await done(w)
    const a = await login('0500000004'); await go(a, 'plans'); await a.waitForTimeout(300); assert.equal(await a.getByText('פרק לדוגמה').count(), 0); await a.context().close()
  })

  if (PART === 2) await step('סיכום דוחות שבועי למנהל', async () => {
    await go(boss, 'list/report'); await boss.getByText('דוחות הוגשו').waitFor(); await shot(boss, 'report-week'); await boss.getByRole('button', { name: 'שבוע קודם' }).click(); assert.equal(await boss.getByRole('button', { name: 'שבוע הבא' }).isDisabled(), false)
  })

  if (PART === 2) await step('סיווגים: מנהל ממלא, חייל לא רואה', async () => {
    await go(boss, 'clearances'); await boss.getByRole('button', { name: 'סטטוס סיווג' }).click(); const c = boss.locator('details', { hasText: 'חייל א׳' }).first(); await c.locator('summary').click(); await c.getByRole('button', { name: 'מאושר' }).click(); await c.getByLabel('רמת סיווג').fill('רמה 1'); await shot(boss, 'clearances'); await c.getByRole('button', { name: 'שמור' }).click(); await boss.getByText('הסיווג נשמר').waitFor(); await boss.locator('summary', { hasText: 'רמה 1' }).waitFor()
    const a = await login('0500000004'); await go(a, 'clearances'); await a.waitForTimeout(300); assert.equal(await a.getByText('רמה 1').count(), 0); await a.context().close()
  })

  if (PART === 5) await step('החתמות נפרדות לצוות', async () => {
    await go(boss, 'settings'); const box = boss.locator('details', { hasText: 'החתמות נפרדות לצוות' }); await box.locator('summary').click(); await box.getByRole('group', { name: 'באיזה צוותים' }).getByRole('button', { name: 'צוות טקסטיל' }).click(); await box.getByRole('group', { name: 'מי מחתים בצוות טקסטיל' }).getByRole('button', { name: 'חייל א׳' }).click(); await box.scrollIntoViewIfNeeded(); await shot(boss, 'desk-settings'); await box.getByRole('button', { name: 'שמור' }).click(); await boss.getByText('ההגדרה נשמרה').waitFor()
    const a = await login('0500000004'); await a.getByRole('button', { name: 'החתמות צוות טקסטיל' }).first().click(); await a.getByRole('button', { name: 'החתמה חדשה' }).click(); await a.getByLabel('מי לוקח את הציוד').selectOption({ label: 'חייל ב׳' }); await a.getByLabel('איזה ציוד').fill('רובוט לבדיקה')
    await a.getByRole('button', { name: 'חתום ושלח' }).click(); await a.getByText('חסרה חתימה').waitFor()
    const pad = a.getByLabel('מקום לחתימה'); await pad.scrollIntoViewIfNeeded(); const b = await pad.boundingBox(); await a.mouse.move(b.x + 60, b.y + 80); await a.mouse.down(); for (let i = 1; i <= 24; i++) await a.mouse.move(b.x + 60 + i * 9, b.y + 60 + 30 * Math.sin(i / 2)); await a.mouse.up()
    await shot(a, 'desk-new'); await a.getByRole('button', { name: 'חתום ושלח' }).click(); await a.getByText('רובוט לבדיקה').waitFor(); await shot(a, 'desk')
    await a.getByRole('button', { name: 'הציוד הוחזר' }).click(); await a.getByText('אין ציוד חתום כרגע.').waitFor(); await a.context().close()
  })

  if (PART === 1) await step('החתמת חייל שלא מהמחלקה', async () => {
    await go(boss, 'settings'); const box = boss.locator('details', { hasText: 'החתמת חיילים שלא מהמחלקה' }); await box.locator('summary').click(); await box.getByRole('group', { name: 'באיזה צוותים' }).getByRole('button', { name: 'צוות טקסטיל' }).click(); await box.getByRole('button', { name: 'שמור' }).click(); await boss.getByText('ההגדרה נשמרה').waitFor()
    const a = await login('0500000003'); await go(a, 'list/inventory'); await a.getByRole('button', { name: 'החתמות חוץ, צוות טקסטיל' }).first().click(); await a.getByRole('button', { name: 'החתמה חדשה' }).click(); await a.getByLabel('איזה ציוד').fill('פטיש לבדיקה')
    await a.getByRole('button', { name: 'חתום ושלח' }).click(); await a.getByText('המספר האישי צריך להיות').waitFor(); await a.getByLabel('מספר אישי').fill('7654321'); await a.getByLabel('שם פרטי').fill('אורח'); await a.getByLabel('שם משפחה').fill('לבדיקה'); await a.getByLabel('מספר טלפון').fill('052-7654321')
    const pad = a.getByLabel('מקום לחתימה'); await pad.scrollIntoViewIfNeeded(); const b = await pad.boundingBox(); await a.mouse.move(b.x + 60, b.y + 80); await a.mouse.down(); for (let i = 1; i <= 24; i++) await a.mouse.move(b.x + 60 + i * 9, b.y + 60 + 30 * Math.sin(i / 2)); await a.mouse.up()
    await shot(a, 'guest-new'); await a.getByRole('button', { name: 'חתום ושלח' }).click(); await a.getByText('פטיש לבדיקה').waitFor(); await a.getByText('052').first().waitFor(); await shot(a, 'guest'); await a.getByRole('button', { name: 'החתמה חדשה' }).click(); await a.getByLabel('מספר אישי').fill('7654321'); assert.equal(await a.getByLabel('שם פרטי').inputValue(), 'אורח'); await a.getByRole('button', { name: 'ביטול' }).click()
    await a.getByRole('button', { name: 'הציוד הוחזר' }).click(); await a.getByText('אין ציוד חתום כרגע.').waitFor(); await a.context().close()
  })

  if (PART === 5) await step('חייל מצרף חיילים מהצוות למשימה', async () => {
    await go(boss, 'new/task'); await boss.getByLabel('כותרת המשימה').fill('פריקת משאית'); await boss.getByLabel('תיאור המשימה').fill('לפרוק למחסן'); await boss.locator('fieldset .chip', { hasText: 'חייל ב' }).first().click(); await boss.getByRole('button', { name: 'שלח משימה' }).click(); await boss.getByText('יומן ביצוע').waitFor(); await synced(boss)
    const url = await boss.evaluate(() => location.hash.slice(2)), g = await login('0500000005'); await go(g, url); await g.getByRole('button', { name: 'אישור קבלה' }).click(); await synced(g); await g.getByText('הוספת חיילים למשימה').click(); await g.getByRole('group', { name: 'את מי לצרף' }).getByRole('button', { name: 'דוגמה' }).click(); await g.getByRole('button', { name: 'חייל א׳, צוות טקסטיל' }).click(); assert.equal(await g.getByRole('button', { name: /מפקד|מנהל/ }).count(), 0); await shot(g, 'add-mates'); await g.getByRole('button', { name: 'צרף למשימה' }).click(); await g.locator('.who', { hasText: 'דוגמה' }).waitFor(); await synced(g); assert.equal(await g.getByText('הוספת חיילים למשימה').count(), 0)
    await go(g, 'new/task'); const w = g.getByRole('group', { name: 'משתתפים', exact: true }); assert.equal(await w.getByRole('button', { name: 'חייל ב׳' }).isDisabled(), true); await w.getByRole('button', { name: 'דוגמה' }).click(); await shot(g, 'soldier-new-task'); await g.getByLabel('כותרת המשימה').fill('סידור רכב'); await g.getByLabel('תיאור המשימה').fill('לשטוף'); await g.locator('main form button.big').click(); await g.locator('.who', { hasText: 'דוגמה' }).waitFor(); await synced(g); await g.context().close()
  })

  if (PART === 7) await step('צבע האפליקציה: אדום או שחור, ונשאר אחרי טעינה', async () => {
    const bg = () => boss.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand').trim()); await go(boss, 'account'); assert.equal(await bg(), '#c8102e')
    await boss.getByRole('button', { name: 'שחור' }).click(); const dark = await bg(); assert.notEqual(dark, '#c8102e'); await boss.reload(); await boss.getByRole('button', { name: 'שחור', pressed: true }).waitFor(); assert.equal(await bg(), dark)
    for (const h of ['account', '', 'list/task', 'metrics', 'tzelem', 'list/inventory']) { await go(boss, h); await shot(boss, 'black-' + (h.replace('/', '-') || 'home')) }
    await go(boss, 'account'); await boss.getByRole('button', { name: 'אדום' }).click(); assert.equal(await bg(), '#c8102e'); await go(boss, '')
  })

  if (PART === 7) await step('צ׳אט של שניים, ואף אחד אחר לא רואה אותו', async () => {
    const other = await login('0500000002'), lead = await login('0500000003'); await fetch(`http://localhost:${BACK}/dev/pair`)
    for (const p of [boss, lead, other]) { await go(p, ''); await p.reload(); await p.locator('.sync').waitFor(); await synced(p) }
    await boss.getByRole('button', { name: 'בדיקת אפליקציה' }).click(); await boss.locator('.check-row').first().waitFor(); assert.equal(await boss.locator('.check-row').count(), 6); await boss.getByText(/השרת ענה/).waitFor(); await boss.getByText(/הכל נשלח/).waitFor(); await boss.locator('.check-row').first().dblclick(); await boss.waitForTimeout(300); assert.match(boss.url(), /app-check$/); await boss.locator('.check-row').last().click(); await boss.waitForTimeout(900); assert.match(boss.url(), /app-check$/); await boss.locator('.check-row').last().dblclick(); await boss.getByText('עוד אין הודעות').waitFor(); await boss.getByLabel(/^הודעה ל/).fill('שלום\nמה המצב?'); await boss.getByRole('button', { name: 'שלח', exact: true }).click(); await boss.locator('.bubble.mine', { hasText: 'נשלח' }).waitFor(); assert.equal(await boss.getByLabel(/^הודעה ל/).inputValue(), '')
    await lead.reload(); const pop = lead.getByRole('alertdialog'); await pop.getByText('מה המצב?').waitFor(); await shot(lead, 'dm-popup'); await pop.getByRole('button', { name: 'קראתי ואישרתי' }).click(); await pop.waitFor({ state: 'detached' }); await synced(lead); await lead.reload(); await lead.locator('.sync').waitFor(); await synced(lead); await lead.waitForTimeout(500); assert.equal(await pop.count(), 0); await go(lead, 'app-check'); await lead.locator('.check-row').last().waitFor(); await lead.waitForTimeout(700); await lead.locator('.check-row').last().dblclick(); await lead.getByText('מה המצב?').waitFor(); await lead.getByLabel(/^הודעה ל/).fill('הכל טוב'); await lead.getByRole('button', { name: 'שלח', exact: true }).click(); await lead.locator('.bubble.mine').waitFor()
    await boss.locator('.bubble:not(.mine)', { hasText: 'הכל טוב' }).waitFor({ timeout: 15000 }); await boss.locator('.bubble.mine', { hasText: 'נקרא' }).waitFor(); await shot(boss, 'dm')
    assert.ok(await boss.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.equal(await other.getByText('בדיקת אפליקציה').count(), 0); assert.equal(await other.getByRole('alertdialog').count(), 0); await go(other, 'app-check'); await other.getByText('הפריט לא נמצא').waitFor(); await go(other, ''); await other.getByText('שלום').waitFor(); await go(other, 'dm'); await other.getByText('הפריט לא נמצא').waitFor()
    await lead.context().close(); await other.context().close(); await go(boss, '')
  })

  if (PART === 8) await step('מערך מחזורי: אדום, הגשה, אישור, לוח והחלפת מחזיק תפקיד', async () => {
    await fetch(`http://localhost:${BACK}/dev/cycles`); const lead = await login('0500000003'), wide = await login('0500000001', { viewport: { width: 1280, height: 900 } }), all = [boss, soldier, deputy, lead]
    for (const p of all) { await go(p, ''); await p.reload(); await synced(p) }
    const fits = async (p) => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'גלישה: ' + await p.evaluate(() => location.hash))
    // המפקד רואה אדום בבית ובעדכונים, והוא לא נעלם בצבע שחור
    await boss.locator('.redbox', { hasText: 'שטיפת רכבים' }).getByText(/עוד לא סימן ביצוע/).waitFor(); await fits(boss); await shot(boss, 'cyc-home'); await go(boss, 'inbox'); await boss.locator('.redbox', { hasText: 'שטיפת רכבים' }).waitFor()
    // החייל מגיש את מה שבאיחור, עם הערה וקובץ
    await soldier.locator('.redbox button', { hasText: 'שטיפת רכבים' }).click(); await soldier.getByText('חרגת מהזמן. עוד לא סימנת ביצוע').waitFor(); await soldier.getByLabel('הערה (לא חובה)').fill('נשטפו כולם')
    await soldier.locator('input[type=file]').setInputFiles({ name: 'ok.txt', mimeType: 'text/plain', buffer: Buffer.from('ok') }); await soldier.getByText('ok.txt').waitFor(); await shot(soldier, 'cyc-send'); await fits(soldier); await soldier.getByRole('button', { name: 'סמן שבוצע' }).click(); await soldier.getByText('בוצע').first().waitFor(); await soldier.getByText('הגשה או סימון ביצוע').waitFor()
    // האדום נשאר אצל המפקד עד שהוא מאשר
    await go(boss, 'cycles?v=wait'); const card = boss.locator('.cyc.late', { hasText: 'שטיפת רכבים' }); await card.getByText('משימה, רכבים (חייל א׳)').waitFor(); await card.getByText(/אבל עוד לא אישרת/).waitFor(); await shot(boss, 'cyc-wait'); await fits(boss); await card.getByRole('button', { name: 'בדוק ואשר' }).click(); await boss.getByText('נשטפו כולם').first().waitFor()
    { const [d] = await Promise.all([boss.waitForEvent('download'), boss.getByRole('button', { name: 'ok.txt' }).first().click()]); assert.equal(d.suggestedFilename(), 'ok.txt') }
    await boss.getByRole('button', { name: 'אשר ביצוע' }).click(); await boss.locator('.facts').getByText('אושר').waitFor(); await shot(boss, 'cyc-page'); await go(boss, ''); await boss.locator('.hero').waitFor(); await boss.locator('.redbox', { hasText: 'שטיפת רכבים' }).waitFor({ state: 'detached' })
    // הלוח, בטלפון ובמחשב
    await go(boss, 'cycles?v=board'); await boss.locator('.board tbody tr').nth(6).waitFor(); await fits(boss); await shot(boss, 'cyc-board'); await go(wide, 'cycles?v=board'); await wide.reload(); await wide.locator('.board tbody tr').nth(6).waitFor(); await fits(wide); await shot(wide, 'cyc-board-wide')
    await go(boss, 'list/report'); await boss.getByText('דוחות מחזוריים').waitFor(); await fits(boss); await shot(boss, 'cyc-reports'); await boss.locator('.row', { hasText: 'מלאי מול מצאי' }).click(); await boss.getByRole('heading', { name: 'מלאי מול מצאי' }).first().waitFor(); await boss.locator('.board').waitFor(); await fits(boss); await shot(boss, 'cyc-stock')
    // הלשכה מסמנת שנקבע זמן, והמפקד רואה
    await go(deputy, 'cycles?v=mine'); await deputy.locator('.cyc', { hasText: 'שיחה רחבה' }).first().getByRole('button', { name: 'סמן ביצוע' }).click(); await deputy.getByRole('button', { name: 'נקבע זמן בלו״ז', exact: true }).click(); await deputy.getByText(/סגנית לדוגמה,/).first().waitFor()
    // ספירה רגישה: האחראי ממלא ומגיש, מנהל האפליקציה רואה רק מצב
    { const p = await login('0500000005'); await go(p, 'cycles?v=mine'); await p.locator('.cyc', { hasText: 'דוח ספירות' }).first().getByRole('button', { name: 'הגש' }).click(); await p.getByRole('button', { name: 'הוסף פריט' }).click(); await p.getByLabel('פריט', { exact: true }).fill('פריט א'); await p.getByLabel('צריך להיות').fill('10'); await p.getByLabel('נספרו').fill('9')
      assert.ok(await p.getByRole('button', { name: 'הגש את הדוח' }).isDisabled()); await p.getByRole('button', { name: 'שמור ספירה' }).click(); await p.getByText('הספירה נשמרה').waitFor(); await fits(p); await shot(p, 'cyc-sheet'); await p.getByRole('button', { name: 'הגש את הדוח' }).click(); await p.getByText('הוגש, ממתין לאישור').waitFor(); const h = await p.evaluate(() => location.hash.slice(2))
      await go(lead, h); await lead.getByText('פתוח רק למי שהוגדר לו').waitFor(); assert.equal(await lead.getByText('פריט א').count(), 0); await go(deputy, h); await deputy.getByText('הניסיון נרשם').waitFor(); await p.context().close() }
    // מנהל האפליקציה: החלפת מחזיק, שינוי תדירות והזזת מועד
    await go(lead, 'cycles?v=posts'); { const c = lead.locator('details', { hasText: 'לשכה' }); await shot(lead, 'cyc-posts'); await c.locator('summary').click(); await c.getByLabel('מי מחזיק בתפקיד').selectOption({ label: 'חייל א׳' }); await c.getByRole('button', { name: 'שמור' }).click(); await lead.locator('details', { hasText: 'לשכה' }).locator('summary', { hasText: 'חייל א׳' }).waitFor(); await fits(lead) }
    await go(soldier, ''); await soldier.reload(); await synced(soldier); await go(soldier, 'cycles?v=mine'); await soldier.locator('.cyc', { hasText: 'דוח חודשי' }).first().waitFor()
    await go(lead, 'cycles?v=board'); await lead.getByRole('button', { name: 'עריכה: דוח חודשי' }).click(); await lead.getByLabel('שם', { exact: true }).fill('דוח חודשי חדש'); await lead.getByRole('button', { name: 'אחת לשבועיים' }).click(); await fits(lead); await shot(lead, 'cyc-edit'); await lead.getByRole('button', { name: 'שמור' }).click(); await lead.locator('.board tr', { hasText: 'דוח חודשי חדש' }).getByText('אחת לשבועיים').waitFor()
    await wide.context().close(); await lead.context().close(); await go(boss, '')
  })

  if (PART === 5) await step('חייל שנבחר עורך את המלאי של הצוות שלו', async () => {
    await go(boss, 'settings'); { const c = boss.locator('details', { hasText: 'חיילים שנותנים משימות' }); await c.locator('summary').click(); await c.getByRole('button', { name: 'חייל ב׳' }).click(); await c.getByRole('button', { name: 'שמור' }).click(); await boss.getByText('ההגדרה נשמרה').waitFor(); await boss.getByText('ההגדרה נשמרה').waitFor({ state: 'detached' })
      const g = await login('0500000005'); await shot(g, 'giver-home'); await g.getByRole('button', { name: 'משימה לחיילים' }).click(); const who = g.getByRole('group', { name: 'משתתפים', exact: true }); assert.deepEqual((await who.getByRole('button').allInnerTexts()).map((x) => x.split(' · ')[0].trim()).sort(), ['דוגמה', 'חייל א׳, צוות טקסטיל', 'חייל ב׳']); assert.equal(await g.getByText('לצוות שלם').count(), 0)
      await g.getByLabel('כותרת המשימה').fill('סידור מדפים'); await g.getByLabel('תיאור המשימה').fill('לסדר לפי הרשימה'); await who.getByRole('button', { name: 'דוגמה' }).click(); await shot(g, 'giver-form'); await g.getByRole('button', { name: 'שלח משימה' }).click(); await synced(g); await g.locator('nav').getByRole('button', { name: 'משימות' }).click(); await g.getByText('סידור מדפים').first().waitFor(); await shot(g, 'giver-list')
      await g.getByText('סידור מדפים').first().click(); await g.getByRole('button', { name: 'שינוי המועד או פרטים' }).click(); await g.getByLabel('תאריך גמר ביצוע').fill('2030-05-01'); await g.getByLabel('שעת גמר').fill('14:30'); await g.getByRole('button', { name: 'שמור' }).click(); await g.getByText('14:30').first().waitFor(); await synced(g); await shot(g, 'giver-task'); await g.context().close() }
    await go(boss, ''); await go(boss, 'settings'); await boss.getByText('חיילים שעורכים מלאי').click(); await boss.getByRole('group', { name: 'צוות טקסטיל' }).getByRole('button', { name: 'חייל א׳' }).click(); await shot(boss, 'stock-editors'); await boss.locator('details', { hasText: 'חיילים שעורכים מלאי' }).getByRole('button', { name: 'שמור' }).click(); await boss.getByText('ההגדרה נשמרה').waitFor()
    const a = await login('0500000004'), b = await login('0500000005'); await go(a, 'list/inventory'); await a.getByRole('button', { name: 'פריט חדש' }).waitFor(); await shot(a, 'stock-editor'); await go(b, 'list/inventory'); await b.getByLabel('חיפוש במלאי').waitFor(); assert.equal(await b.getByRole('button', { name: 'פריט חדש' }).count(), 0); await a.context().close(); await b.context().close()
  })

  if (PART === 4) await step('מסדר ניקיון: הגדרה, סימון ותיקון, ולו״ז שבועי', async () => {
    await go(boss, 'musters'); await boss.locator('section', { hasText: 'המסדר של היום' }).getByRole('button', { name: 'הגדרות' }).first().click(); const day = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'][await boss.evaluate(() => new Date().getDay())]
    await boss.getByRole('group', { name: 'בנות' }).getByRole('button', { name: 'חייל ב׳' }).click(); await boss.getByRole('group', { name: 'מי מסמן' }).getByRole('button', { name: 'מנהל לדוגמה' }).click()
    const card = boss.locator('.card', { has: boss.getByLabel(new RegExp('^יום ' + day)) }); await boss.getByLabel(new RegExp('^יום ' + day)).selectOption('big'); await card.getByRole('button', { name: 'בנות' }).click(); await card.getByLabel('איפה').fill('מתחם א'); await card.getByLabel('תזכורת').fill('00:00'); await card.getByLabel('לסמן עד').fill('23:45')
    await boss.getByLabel(/^פרקים במסדר גדול/).fill('חלונות\nרצפה\nפחים'); await shot(boss, 'clean-edit'); await boss.getByRole('button', { name: 'שמור', exact: true }).click(); await boss.getByLabel('חלונות').waitFor(); await shot(boss, 'clean-mark')
    await go(boss, ''); await boss.getByText('היום מסדר גדול').waitFor(); await shot(boss, 'clean-home'); await boss.getByRole('button', { name: 'פתח את המסדר' }).click()
    await boss.getByLabel('חלונות').check(); await boss.getByRole('button', { name: 'נעשה מסדר, חוץ מ-2' }).click(); await boss.getByText('רצפה, פחים').waitFor()
    await boss.getByRole('button', { name: 'תיקון' }).first().click(); await boss.getByRole('button', { name: 'סמן הכול' }).click(); await boss.getByRole('button', { name: 'נעשה מסדר', exact: true }).click(); await boss.locator('.tag.ok', { hasText: 'נעשה' }).waitFor(); await shot(boss, 'clean-done')
    await go(boss, 'week-plan'); await boss.getByRole('button', { name: 'עריכת הלו״ז' }).click(); await boss.getByLabel('ראשון, בוקר').fill('!ספירה\nהגעה מהבית'); await boss.getByRole('button', { name: 'שמור', exact: true }).click(); await boss.getByRole('button', { name: 'כל השבוע' }).click(); await boss.locator('li.hot', { hasText: 'ספירה' }).waitFor(); await shot(boss, 'week-plan')
    const p = await login('0500000005'); await p.getByText('היום מסדר גדול').click(); await p.getByText('חייל ב׳').waitFor(); assert.equal(await p.getByRole('button', { name: 'תיקון' }).count(), 0); await go(p, 'week-plan'); await p.getByRole('button', { name: 'כל השבוע' }).click(); await p.getByText('הגעה מהבית').waitFor(); await p.context().close()
  })
  if (PART === 3) await step('אנשים שלא באפליקציה: במשימה ובפגישה', async () => {
    const guest = boss.getByLabel('שם של מי שלא באפליקציה'), kind = boss.getByLabel('חייל או מילואימניק')
    await go(boss, 'new/task'); await boss.getByLabel('כותרת המשימה').fill('הובלה'); await boss.getByLabel('תיאור המשימה').fill('להעביר ציוד'); await guest.fill('משה כהן'); await kind.selectOption('reservist'); await guest.press('Enter'); await boss.getByRole('button', { name: 'הסר את משה כהן' }).waitFor()
    await boss.getByRole('button', { name: 'שלח משימה' }).click(); await boss.getByText('בחר גם מישהו מהאפליקציה').waitFor(); await boss.locator('fieldset .chip', { hasText: 'חייל ב׳' }).first().click(); await guest.fill('דנה לוי'); await kind.selectOption('soldier'); await shot(boss, 'guests-form')
    await boss.getByRole('button', { name: 'שלח משימה' }).click(); await boss.getByRole('heading', { name: 'הובלה' }).waitFor(); await boss.getByText('משה כהן מילואימניק, לא באפליקציה').waitFor(); await boss.getByText('דנה לוי חייל, לא באפליקציה').waitFor(); await shot(boss, 'guests-task')
    await go(boss, 'new/meeting'); await boss.getByLabel('כותרת', { exact: true }).fill('תיאום הובלה'); await guest.fill('משה כהן'); assert.equal(await kind.inputValue(), 'reservist', 'שם מוכר זוכר את הסוג'); await boss.getByRole('button', { name: 'הוסף שם' }).click(); await shot(boss, 'guests-meeting-form')
    await boss.getByRole('button', { name: 'שמור', exact: true }).click(); await boss.getByText('משה כהן (מילואימניק, לא באפליקציה)').waitFor(); await shot(boss, 'guests-meeting')
    await go(boss, 'list/meeting'); await boss.locator('.row', { hasText: 'תיאום הובלה' }).getByText('משה כהן').waitFor()
  })
  if (PART === 1) await step('תאריכי שחרור: מילוי, שמירה ופתיחה מחדש', async () => {
    await go(boss, ''); await boss.getByRole('button', { name: 'אנשים', exact: true }).click(); assert.equal(await boss.getByRole('button', { name: 'שחרור וימי הולדת' }).count(), 0)
    const row = boss.getByRole('button', { name: /חייל ב׳/ }).first(); await row.getByText(/שחרור: 1.1.2030.*יום הולדת: 15.6/).waitFor(); await row.click(); const f = boss.getByLabel('תאריך שחרור'); await f.fill('2027-08-15'); const url = boss.url().split('#/')[1]
    await go(boss, ''); await go(boss, url); await f.waitFor(); assert.equal(await f.inputValue(), '2027-08-15'); await boss.getByLabel('תאריך לידה').fill('2005-03-04'); await boss.getByRole('button', { name: 'שמור תאריכים' }).click(); await boss.getByText('התאריכים נשמרו').waitFor()
    await boss.reload(); await f.waitFor(); assert.equal(await f.inputValue(), '2027-08-15'); await shot(boss, 'person-dates')
    await go(boss, 'releases'); await row.getByText(/שחרור: 15.8.2027.*יום הולדת: 4.3/).waitFor(); await shot(boss, 'people-dates'); await boss.getByLabel('הצג').selectOption('release'); assert.match(await boss.locator('main .row').first().innerText(), /חייל ב׳/, 'הקרוב ביותר ראשון'); await boss.getByLabel('הצג').selectOption('lack'); await row.waitFor({ state: 'detached' })
    const p = await login('0500000005'); await go(p, 'people'); await p.getByRole('button', { name: /חייל ב׳/ }).first().waitFor(); await p.waitForTimeout(400); assert.equal(await p.getByText(/שחרור|יום הולדת/).count(), 0); await go(p, url); await p.getByText('עומס בשבוע הקרוב').waitFor(); assert.equal(await p.getByLabel('תאריך שחרור').count(), 0); await p.context().close()
  })
  if (PART === 1) await step('מסדר: הגדרה, סימון מי לא הגיע ותיקון', async () => {
    await go(boss, 'musters'); await boss.getByRole('button', { name: 'מסדר חדש' }).click(); await boss.getByLabel('שם המסדר').fill('מסדר ציוד'); await boss.getByLabel(/^יום/).selectOption(String(await boss.evaluate(() => new Date().getDay())))
    await boss.getByRole('group', { name: 'מי מסמן' }).getByRole('button', { name: 'מנהל לדוגמה' }).click(); await boss.getByLabel('למי נשלחת התוצאה').selectOption({ label: 'סגנית לדוגמה' }); await shot(boss, 'muster-edit'); await boss.getByRole('button', { name: 'שמור מסדר' }).click()
    await boss.getByText('לחץ רק על מי שלא הגיע').waitFor(); await go(boss, 'sync'); await synced(boss); await go(boss, ''); await boss.getByText('צריך לסמן מי לא הגיע').waitFor(); await shot(boss, 'muster-home'); await boss.getByRole('button', { name: 'סמן מי לא הגיע' }).click()
    await boss.getByRole('button', { name: /חייל ב׳/ }).click(); await shot(boss, 'muster-mark'); await boss.getByRole('button', { name: 'שלח: אחד לא הגיע' }).click(); await boss.getByText(/נשלח על ידי מנהל/).waitFor(); await shot(boss, 'muster-sent')
    await boss.getByRole('button', { name: 'תיקון' }).click(); await boss.getByRole('button', { name: /חייל ב׳/ }).click(); await boss.getByRole('button', { name: 'שלח: כולם הגיעו' }).click(); await boss.locator('.tag.ok', { hasText: 'כולם הגיעו' }).waitFor()
    const p = await login('0500000005'); await p.getByText('היום יש מסדר ציוד').waitFor(); await go(p, 'musters'); await p.getByRole('heading', { name: 'המסדר של היום' }).waitFor(); assert.equal(await p.getByRole('button', { name: 'מסדר חדש' }).count(), 0); await p.context().close()
  })

  if (PART === 2) await step('זיהוי פנים או אצבע: הפעלה, נעילה וכניסה', async () => {
    const p = await login('0500000005'), cdp = await p.context().newCDPSession(p); await cdp.send('WebAuthn.enable')
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
    await p.reload(); await p.getByRole('heading', { name: /^כניסה עם/ }).waitFor(); await shot(p, 'face-gate'); await p.getByRole('button', { name: 'הפעל', exact: true }).click(); await p.getByText('שלום').first().waitFor()
    await p.evaluate(() => sessionStorage.removeItem('lotar-face-ok')); await p.reload(); await p.getByText('האפליקציה נעולה').waitFor(); await shot(p, 'face-lock')
    await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false }); await p.getByRole('button', { name: /^פתח עם/ }).click(); await p.getByText('הזיהוי בוטל').waitFor()
    await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true }); await p.getByRole('button', { name: /^פתח עם/ }).click(); await p.locator('.sync').waitFor()
    await p.evaluate(() => sessionStorage.removeItem('lotar-face-ok')); await p.reload(); await p.getByRole('button', { name: 'כניסה עם שם וקוד' }).click(); await p.getByLabel('שם פרטי').waitFor(); await shot(p, 'face-login')
    await p.getByRole('button', { name: /^חייל, כניסה עם/ }).click(); await p.locator('.sync').waitFor(); await synced(p)
    await go(p, 'account'); await p.getByText('פעילה במכשיר הזה').waitFor(); await shot(p, 'face-card'); await p.getByRole('button', { name: 'בטל במכשיר הזה' }).click(); await p.getByRole('button', { name: 'הפעל', exact: true }).waitFor(); await p.context().close()
  })
  if (PART === 2) await step('אין גלישה לרוחב, בטלפון ובמחשב', async () => {
    const wide = await login('0500000001', { viewport: { width: 1280, height: 800 } })
    await shot(wide, 'desktop')
    await boss.setViewportSize({ width: 340, height: 700 })
    for (const h of ['', 'fault', 'account', 'list/task']) { await go(soldier, h); await soldier.waitForTimeout(150); assert.ok(await soldier.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'גלילה לרוחב: ' + h) }
    for (const p of [boss, wide]) for (const h of ['', 'add', 'account', 'list/inventory', 'list/inventory?team=all', 'list/doc', 'new/doc', 'shortages', 'checks', 'list/move', 'metrics', 'list/report', 'new/report?type=infra', 'new/report?type=stock', 'tzelem', 'report-log', 'releases', 'plans', 'app-check', 'report-week', 'musters', 'week-plan', 'new/task', 'list/task', 'clearances', 'signouts', 'library/log', 'export', 'control', 'control?tab=perf', 'control?tab=find', 'people', 'print/plan', 'new/meeting', 'new/inventory', 'search', 'history', 'users', 'settings', 'audit', 'sync', 'list/file', 'new/file', 'library/log', 'library/trash', 'library/links', 'routines', 'routines?v=week', 'routines?v=history', 'routines?v=set', 'new/routine', 'export', 'inbox', 'safe']) {
      await go(p, h); await p.waitForTimeout(120)
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'גלישה במסך ' + h)
    }
  })
  assert.deepEqual(errors, [])
  console.log(`חלק ${PART} עבר`)
} catch (e) {
  console.error(`✗ [${PART}]`, e.message)
  if (shots) for (const [i, c] of browser.contexts().entries()) await c.pages()[0]?.screenshot({ path: `${shots}/fail-${PART}-${i}.png` }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close(); procs.forEach((p) => p.kill()); web.close(); web.closeAllConnections()
}
