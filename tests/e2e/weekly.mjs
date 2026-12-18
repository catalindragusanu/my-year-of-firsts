// Wave 3 weekly workflow in a real browser: due dates and the weekly planner (F1), the
// next action on tiles (M4), journal photos (F4), weekly check-ins (M1), multi-step undo
// and redo (I11), earlier versions (RB05) and edits in two tabs (RB06). Synthetic data only.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'

const URL = 'http://127.0.0.1:4278/'
const browser = await chromium.launch({channel: 'chrome'})

const read = (page, store, key) => page.evaluate(([store, key]) => new Promise((resolve, reject) => {
  const open = indexedDB.open('vision-2027')
  open.onsuccess = () => {
    const db = open.result
    const s = db.transaction(store).objectStore(store)
    const req = key === undefined ? s.getAll() : s.get(key)
    req.onsuccess = () => { db.close(); resolve(req.result) }
    req.onerror = () => reject(req.error)
  }
  open.onerror = () => reject(open.error)
}), [store, key])
const clearOutput = page => page.evaluate(() => { document.querySelector('output').textContent = '' })
const announced = (page, pattern) => page.waitForFunction(([source, flags]) => new RegExp(source, flags).test(document.querySelector('output')?.textContent ?? ''), [pattern.source, pattern.flags])
const saved = page => announced(page, /saved/i)
const back = async page => { await page.click('.detailbar > a'); await page.locator('#detail').waitFor({state: 'hidden'}) }
const rows = page => page.locator('.milestones .row:has(label)')
const rowOf = (page, text) => page.locator('.milestones .row', {has: page.getByText(text, {exact: true})})
const goalByTitle = async (page, title) => (await read(page, 'goals')).find(g => g.title === title)
/** A JPEG drawn by the browser itself, as Playwright file input. */
const jpeg = async (page, colour = '#3a6') => ({
  name: 'moment.jpg', mimeType: 'image/jpeg',
  buffer: Buffer.from(await page.evaluate(async colour => {
    const c = document.createElement('canvas'); c.width = 80; c.height = 60
    const ctx = c.getContext('2d'); ctx.fillStyle = colour; ctx.fillRect(0, 0, 80, 60)
    return [...new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg'))).arrayBuffer())]
  }, colour)),
})

async function sample(page) {
  await page.goto(URL)
  await page.click('[data-choice=sample]')
  await saved(page)
}

async function scenario(name, run, options = {}) {
  const context = await browser.newContext({viewport: {width: 1280, height: 860}, ...options})
  const errors = []
  const watch = page => {
    page.setDefaultTimeout(10000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    page.on('request', r => { if (!/^(http:\/\/127\.0\.0\.1:4278\/|blob:|data:)/.test(r.url())) errors.push('external request ' + r.url()) })
    return page
  }
  try {
    await run(watch(await context.newPage()), context, async () => watch(await context.newPage()))
    assert.deepEqual(errors, [], name + ': page errors')
    console.log('✓', name)
  } finally { await context.close() }
}

try {
  await scenario('F1 M4 due dates and pins fill This week; finishing the pinned step shows the next one everywhere', async (page, context) => {
    // Wednesday 6 January 2027, 8 pm in New York, which is already 7 January in UTC.
    await context.clock.install({time: new Date('2027-01-06T20:00:00-05:00')})
    await sample(page)
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    const [first, second, third] = await rows(page).locator('label span').allTextContents()
    await clearOutput(page)
    await page.getByLabel('Due date: ' + second, {exact: true}).fill('2027-01-06')
    await announced(page, new RegExp(`${second} due .*Saved`))
    await page.getByLabel('Due date: ' + third, {exact: true}).fill('2027-01-05')
    await clearOutput(page)
    await page.getByRole('button', {name: 'Next action: ' + first, exact: true}).click()
    await announced(page, /pinned as the next action\. Saved/)
    assert.equal(await page.getByRole('button', {name: 'Next action: ' + first, exact: true}).getAttribute('aria-pressed'), 'true')
    const stored = await goalByTitle(page, 'My first tech job')
    assert.equal(stored.pinned, (await read(page, 'milestones')).find(m => m.text === first).id)

    await back(page)
    assert.match(await page.locator('.tile').first().getAttribute('aria-label'), new RegExp(`next: ${first}`))
    assert.equal(await page.locator('.tile').first().locator('.next').textContent(), '★ ' + first)
    await page.click('#week')
    await page.locator('.week h1').waitFor()
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'This week')
    const group = name => page.locator('.week-group', {has: page.getByRole('heading', {name: new RegExp('^' + name)})}).locator('label span').allTextContents()
    // Due "today" in local time stays in This week even though UTC has moved on.
    assert.deepEqual(await group('Overdue'), [third])
    assert.deepEqual(await group('This week'), [second, first])
    assert.deepEqual(await group('Done this week'), [])

    // Finishing the pinned step here moves it to Done and drops the pin.
    await clearOutput(page)
    await page.getByRole('checkbox', {name: first}).check()
    await announced(page, new RegExp(`Done: ${first}\\. Saved`))
    assert.deepEqual(await group('Done this week'), [first])
    assert.equal((await goalByTitle(page, 'My first tech job')).pinned, null)
    await page.click('.detailbar > a')
    await page.locator('#detail').waitFor({state: 'hidden'})
    // The next eligible step is now the overdue one, which is due soonest.
    assert.equal(await page.locator('.tile').first().locator('.next').textContent(), 'Next: ' + third)
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    assert(await rowOf(page, first).locator('input[type=checkbox]').isChecked())

    // After local midnight, the step due on Wednesday is overdue.
    await context.clock.fastForward('04:30:00')
    await page.goto(URL + '#/this-week')
    await page.locator('.week h1').waitFor()
    assert.deepEqual(await group('Overdue'), [third, second])
  }, {timezoneId: 'America/New_York'})

  await scenario('M1 one check-in per week, kept after reload; a missed week keeps past weeks', async (page, context) => {
    await context.clock.install({time: new Date('2027-01-06T12:00:00')})
    await sample(page)
    await page.goto(URL + '#/family')
    await page.locator('#notes').waitFor()
    const check = page.locator('.checkin button')
    assert.equal(await check.textContent(), 'Check in for this week')
    await clearOutput(page)
    await check.click()
    await announced(page, /Checked in for this week\. Saved/)
    assert.equal(await check.textContent(), '✓ Checked in this week')
    assert.equal(await check.getAttribute('aria-disabled'), 'true')
    await check.dispatchEvent('click') // a second press is ignored
    await new Promise(r => setTimeout(r, 300))
    assert.deepEqual((await goalByTitle(page, 'Laugh together')).checkins, ['2027-W01'])
    await context.clock.fastForward(14 * 24 * 3600 * 1000) // two weeks later: one week missed
    await page.reload()
    await page.locator('.checkin button').waitFor()
    assert.match(await page.textContent('#streak'), /0 weeks in a row · 1 week in total/)
    await page.click('.checkin button')
    await announced(page, /Checked in/)
    assert.match(await page.textContent('#streak'), /1 week in a row · 2 weeks in total/)
    assert.deepEqual((await goalByTitle(page, 'Laugh together')).checkins, ['2027-W01', '2027-W03'])
  })

  await scenario('F4 a finished step keeps its own photo after reordering and reloading; it is private', async page => {
    await sample(page)
    await page.goto(URL + '#/fitness')
    await page.locator('#notes').waitFor()
    const [first, second] = await rows(page).locator('label span').allTextContents()
    assert.equal(await rowOf(page, first).locator('.journal-add').count(), 0, 'photos only for finished steps')
    await rowOf(page, first).locator('input[type=checkbox]').check()
    await saved(page)
    await clearOutput(page)
    await rowOf(page, first).locator('.journal-add input').setInputFiles(await jpeg(page))
    await announced(page, new RegExp(`Photo added to ${first}\\. Saved`))
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'View photo: ' + first)
    // Move the step below the next one, then reload.
    await page.getByRole('button', {name: 'Move down: ' + first, exact: true}).click()
    await saved(page)
    await page.reload()
    await page.locator('#notes').waitFor()
    assert.deepEqual((await rows(page).locator('label span').allTextContents()).slice(0, 2), [second, first])
    assert.equal(await rowOf(page, first).locator('.journal-thumb').count(), 1)
    assert.equal(await rowOf(page, second).locator('.journal-thumb').count(), 0)
    await rowOf(page, first).locator('.journal-thumb').click()
    const viewer = page.locator('dialog.journal-viewer')
    assert.equal(await viewer.locator('img').getAttribute('alt'), first)
    assert.equal(await viewer.locator('img').evaluate(img => img.decode().then(() => img.naturalWidth)), 80, 'the photo loads')
    await page.keyboard.press('Escape')
    // Stored as a photo record linked from the milestone, kept by the start-up cleanup.
    const milestone = (await read(page, 'milestones')).find(m => m.text === first)
    assert.ok(milestone.photo)
    assert.deepEqual((await read(page, 'photos')).map(p => p.id), [milestone.photo])
    // Removing the photo lets the next start delete it.
    await rowOf(page, first).getByRole('button', {name: 'Remove photo: ' + first}).click()
    await saved(page)
    await page.reload()
    await page.locator('#notes').waitFor()
    await page.waitForFunction(async () => {
      const db = await new Promise(r => { const o = indexedDB.open('vision-2027'); o.onsuccess = () => r(o.result) })
      const n = await new Promise(r => { const q = db.transaction('photos').objectStore('photos').count(); q.onsuccess = () => r(q.result) })
      db.close(); return n === 0
    })
  })

  await scenario('I11 undo a deletion after a notes edit, redo it, and lose both lists on wipe', async page => {
    await sample(page)
    await page.goto(URL + '#/exams')
    await page.locator('#notes').waitFor()
    await page.fill('#notes', 'Revision plan')
    await page.locator('#notes').blur()
    await saved(page)
    await back(page)
    await page.click('#edit')
    await page.locator('.tile').nth(1).click()
    await page.getByRole('button', {name: 'Remove this goal'}).click()
    await page.getByRole('button', {name: 'Remove goal'}).click()
    await saved(page)
    assert.equal(await page.locator('.tile').count(), 3)
    await clearOutput(page)
    await page.click('#undo')
    await announced(page, /Change undone/)
    assert.equal(await page.locator('.tile').count(), 4)
    assert.ok(await goalByTitle(page, 'Laugh together'))
    await clearOutput(page)
    await page.click('#undo')
    await announced(page, /Change undone/)
    assert.deepEqual(await read(page, 'notes'), [], 'notes edit undone')
    assert.equal(await page.isVisible('#redo'), true, 'both steps can be redone')
    // Redo by keyboard, outside text fields.
    await page.locator('#edit').focus()
    await clearOutput(page)
    await page.keyboard.press('Control+y')
    await announced(page, /Change redone/)
    assert.deepEqual((await read(page, 'notes')).map(n => n.text), ['Revision plan'])
    await clearOutput(page)
    await page.click('#redo')
    await announced(page, /Change redone/)
    assert.equal(await page.locator('.tile').count(), 3)
    assert.equal(await page.isVisible('#redo'), false)
    assert.equal(await goalByTitle(page, 'Laugh together'), undefined)
    // Wipe: no history survives.
    await page.click('#settings')
    await page.getByRole('button', {name: 'Delete all data…'}).click()
    await page.getByRole('button', {name: 'Delete everything'}).click()
    await page.locator('.onboarding').waitFor()
    await page.click('[data-choice=blank]')
    assert.equal(await page.isVisible('#undo'), false)
    await page.keyboard.press('Control+z')
    assert.equal(await page.locator('.tile').count(), 0)
    assert.deepEqual(await read(page, 'history'), [])
  })

  await scenario('RB05 an earlier version of one goal comes back without reverting another', async page => {
    await sample(page)
    await page.click('#edit')
    await page.locator('.tile').first().click()
    await page.fill('#goal-caption', 'Renamed job goal')
    await page.click('.goal-editor-save')
    await saved(page)
    await page.click('#edit')
    // Another goal changes afterwards.
    await page.goto(URL + '#/family')
    await page.locator('#notes').waitFor()
    await rows(page).first().locator('input[type=checkbox]').check()
    await saved(page)
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    await page.locator('.versions summary').click()
    const item = page.locator('.versions li').first()
    await item.waitFor()
    assert.match(await item.textContent(), /My first tech job · suggested milestones/)
    await clearOutput(page)
    await item.getByRole('button').click()
    await announced(page, /Earlier version restored\. Saved/)
    assert.equal(await page.textContent('.hero h1'), 'My first tech job')
    assert.ok(await goalByTitle(page, 'My first tech job'))
    const family = await goalByTitle(page, 'Laugh together')
    assert.equal(family.customMilestones, true, 'the other goal keeps its change')
    assert.equal((await read(page, 'milestones')).filter(m => m.goalId === family.id && m.done).length, 1)
    // Restoring is itself kept, so it can be reversed.
    await page.locator('.versions summary').click()
    await page.locator('.versions li').first().waitFor()
    assert.match(await page.locator('.versions li').first().textContent(), /Renamed job goal/)
  })

  await scenario('RB06 another tab\'s change appears here; a conflicting edit asks before overwriting', async (a, context, open) => {
    await sample(a)
    const b = await open()
    await b.goto(URL)
    await b.locator('.tile').first().waitFor()
    // A changes notes; B, which is only viewing the board, updates by itself.
    await a.goto(URL + '#/career')
    await a.locator('#notes').waitFor()
    await a.fill('#notes', 'From tab A')
    await a.locator('#notes').blur()
    await saved(a)
    await announced(b, /Updated with changes from another tab/)
    await b.goto(URL + '#/career')
    await b.locator('#notes').waitFor()
    assert.equal(await b.inputValue('#notes'), 'From tab A')

    // Both edit the same notes. B is asked, and chooses A's version.
    await b.locator('#notes').focus()
    await clearOutput(a)
    await a.fill('#notes', 'Second from A')
    await a.locator('#notes').blur()
    await saved(a)
    await b.locator('#notes').pressSequentially(' and B')
    const dialog = b.locator('dialog.conflict')
    await dialog.waitFor()
    // Typing carried on after the dialog opened, and none of it chose an option.
    assert.equal(await b.evaluate(() => document.activeElement?.textContent), 'Changed in another tab')
    await dialog.getByRole('button', {name: 'Use the other tab\'s version'}).click()
    await b.waitForFunction(() => document.querySelector('#notes')?.value === 'Second from A')
    await new Promise(r => setTimeout(r, 800))
    assert.deepEqual((await read(b, 'notes')).map(n => n.text), ['Second from A'])

    // Again, and this time B keeps its own.
    await b.locator('#notes').focus()
    await clearOutput(a)
    await a.fill('#notes', 'Third from A')
    await a.locator('#notes').blur()
    await saved(a)
    await clearOutput(a)
    await b.locator('#notes').pressSequentially('!')
    await dialog.waitFor()
    await dialog.getByRole('button', {name: 'Keep my changes'}).click()
    await b.locator('#notes').blur()
    await b.waitForFunction(async () => {
      const db = await new Promise(r => { const o = indexedDB.open('vision-2027'); o.onsuccess = () => r(o.result) })
      const all = await new Promise(r => { const q = db.transaction('notes').objectStore('notes').getAll(); q.onsuccess = () => r(q.result) })
      db.close(); return all[0]?.text === 'Second from A!'
    })
    await announced(a, /Updated with changes from another tab/)
  })
  console.log('Weekly workflow checks passed')
} finally { await browser.close() }
