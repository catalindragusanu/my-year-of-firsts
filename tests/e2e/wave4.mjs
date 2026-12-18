// Wave 4 in a real browser: trackers (F2a–F2d), reminders (M3), countdowns (F5), calendar
// files (F6), reflections (F7), templates (F8), archives (DB11), badges (M2), display
// options (RA05, RD05, RD07, RP09), photos (RD01, RF02, RF09, RP07), backups (RP05),
// search (F12) and the engine and update work (RI03, RI07, RI08, RI09, RI10).
// Synthetic data only: every photo is drawn by the browser during the test.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {readFile, writeFile} from 'node:fs/promises'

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
const downloadText = async download => (await readFile(await download.path())).toString('utf8')

/** Waits for the board's countdown; a failure says what it showed instead, and the page's time. */
async function countdownSays(page, text) {
  try { await page.locator('#countdown', {hasText: text}).waitFor() } catch (error) {
    const shown = await page.locator('#countdown').textContent().catch(() => 'no countdown')
    const now = await page.evaluate(() => new Date().toString()).catch(() => '?')
    throw new Error(`Countdown shows "${shown}", expected "${text}", page time ${now}, page ${page.url()}`, {cause: error})
  }
}
/** Waits until a goal holding `match` is stored, so a reload cannot outrun the save. */
async function stored(page, match) {
  for (let i = 0; i < 100; i++) {
    if ((await read(page, 'goals')).some(g => JSON.stringify(g).includes(match))) return
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error(`Nothing holding "${match}" was saved`)
}
async function sample(page) {
  await page.goto(URL)
  await page.click('[data-choice=sample]')
  await saved(page)
}
async function setting(page, change) {
  await page.click('#settings')
  await page.locator('.settings-dialog').waitFor()
  await change()
  await page.click('.settings-close')
}
async function more(page, name) {
  // The menu is in the board's header.
  if (await page.locator('#more').isHidden()) { await page.goto(URL); await page.locator('#more').waitFor() }
  await page.click('#more')
  await page.locator('#more-menu').getByText(name, {exact: true}).click()
}
/** Opens the editor for the tile at `index`, runs `change`, saves and leaves edit mode. */
async function editTile(page, index, change) {
  await page.goto(URL)
  await page.click('#edit')
  await page.locator('.tile').nth(index).click()
  await page.locator('.goal-editor').waitFor()
  await change()
  await page.click('.goal-editor-save')
  await saved(page)
  await page.click('#edit')
}
const makePrivate = page => page.check('.goal-editor-private input')

async function scenario(name, run, options = {}) {
  if (process.env.ONLY && !name.startsWith(process.env.ONLY)) return
  // The page uses the same timezone as these tests, so dates written here mean the same there.
  const context = await browser.newContext({viewport: {width: 1280, height: 860}, acceptDownloads: true, timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone, ...options})
  const errors = []
  const watch = page => {
    page.setDefaultTimeout(10000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    page.on('request', r => { if (!/^(http:\/\/127\.0\.0\.1:4278\/|blob:|data:|about:)/.test(r.url())) errors.push('external request ' + r.url()) })
    return page
  }
  try {
    await run(watch(await context.newPage()), context)
    assert.deepEqual(errors, [], name + ': page errors')
    console.log('✓', name)
  } finally { await context.close() }
}

try {
  await scenario('F2a M3 moving one interview date changes only its own reminder; private wording; denied notifications', async (page, context) => {
    await context.clock.install({time: new Date('2027-03-03T09:00:00')})
    await sample(page)
    await page.goto(URL + '#/career')
    await page.locator('.tracker-career').waitFor()
    for (const role of ['Junior developer', 'Data analyst']) {
      await page.getByLabel('Role', {exact: true}).fill(role)
      await page.getByRole('button', {name: 'Add application'}).click()
      await page.locator('.tracker-item strong', {hasText: role}).waitFor()
    }
    await page.getByLabel('Stage: Junior developer').selectOption('interview')
    await page.getByLabel('Next interview or follow-up: Junior developer').fill('2027-03-04')
    await page.getByLabel('Next interview or follow-up: Data analyst').fill('2027-03-03')
    await saved(page)
    assert.match(await page.textContent('.tracker-summary'), /Interview 1/)

    // Reminders on: this browser refuses notifications, so they stay in the app.
    await page.goto(URL)
    await page.locator('.tile').first().waitFor()
    await page.click('#settings')
    await page.check('.settings-check:has-text("Remind me") input')
    await page.waitForFunction(() => /in the app only/.test(document.querySelector('.settings-status').textContent))
    await page.click('.settings-close')
    const banner = page.locator('.reminder-banner')
    await banner.waitFor()
    assert.match(await banner.textContent(), /Follow up: Data analyst \(My first tech job\) is due today/)
    assert.match(await banner.textContent(), /Interview: Junior developer \(My first tech job\) is due tomorrow/)

    // Move only the interview: its row changes, the other keeps its key and text.
    const [junior, analyst] = (await goalByTitle(page, 'My first tech job')).log
    await page.goto(URL + '#/this-week')
    await page.locator('.week-range').waitFor()
    const before = await page.locator(`[data-entry="e:${analyst.id}"]`).textContent()
    await page.goto(URL + '#/career')
    await page.getByLabel('Next interview or follow-up: Junior developer').fill('2027-03-05')
    await saved(page)
    await page.goto(URL + '#/this-week')
    await page.locator('.week-range').waitFor()
    assert.match(await page.locator(`[data-entry="e:${junior.id}"]`).textContent(), /5/)
    assert.equal(await page.locator(`[data-entry="e:${analyst.id}"]`).textContent(), before)
    await page.goto(URL)
    await banner.waitFor()
    assert.doesNotMatch(await banner.textContent(), /Junior developer/, 'no longer due by tomorrow')

    // A private goal's reminder never names it or its step.
    await editTile(page, 0, () => makePrivate(page))
    await page.waitForFunction(() => /private goal is due today/.test(document.querySelector('.reminder-banner')?.textContent ?? ''))
    assert.doesNotMatch(await banner.textContent(), /Data analyst|tech job/)
    // Hide for today keeps it hidden after a reload, on the same day.
    await banner.getByRole('button', {name: 'Hide for today'}).click()
    await page.reload()
    await page.locator('.tile').first().waitFor()
    assert.equal(await banner.count(), 0)
  })

  await scenario('F2c a full week reviewed without any weight; weights only on request', async (page, context) => {
    await context.clock.install({time: new Date('2027-03-03T09:00:00')})
    await sample(page)
    await page.goto(URL + '#/fitness')
    await page.locator('.tracker-fitness').waitFor()
    for (const [date, minutes, weight] of [['2027-03-01', '30', '72.5'], ['2027-03-02', '45', ''], ['2027-03-03', '20', '']]) {
      await page.getByLabel('Date', {exact: true}).fill(date)
      await page.getByLabel('Minutes', {exact: true}).fill(minutes)
      if (weight) { await page.click('.tracker-private summary'); await page.getByLabel('Weight in kg').fill(weight) }
      await page.getByRole('button', {name: 'Log activity'}).click()
      await announced(page, new RegExp(`${minutes} minutes`))
    }
    assert.equal(await page.textContent('.tracker-fitness .tracker-summary'), 'This week: 3 activities, 95 minutes on 3 days.')
    assert.doesNotMatch(await page.locator('.tracker-fitness .tracker-list').textContent(), /kg/)
    await page.getByRole('button', {name: 'Show weights'}).click()
    assert.match(await page.locator('.tracker-fitness .tracker-list').textContent(), /72\.5 kg/)
    await page.goto(URL + '#/this-week')
    await page.locator('.week-range').waitFor()
    assert.doesNotMatch(await page.textContent('#detail'), /kg|72\.5/)
  })

  await scenario('F2d a free indoor outing is found and scheduled on the right day of the week', async (page, context) => {
    await context.clock.install({time: new Date('2027-03-03T09:00:00')})
    await sample(page)
    await page.goto(URL + '#/family')
    await page.locator('.tracker-family').waitFor()
    const add = async (title, hours, budget, where) => {
      await page.getByLabel('Idea', {exact: true}).fill(title)
      await page.getByLabel('Hours', {exact: true}).fill(hours)
      await page.locator('.tracker-form').getByLabel('Budget').selectOption(budget)
      await page.locator('.tracker-form').getByLabel('Where').selectOption(where)
      await page.getByRole('button', {name: 'Add idea'}).click()
      await page.locator('.tracker-item strong', {hasText: title}).waitFor()
    }
    await add('Museum afternoon', '3', 'free', 'indoor')
    await add('Beach day', '6', 'low', 'outdoor')
    await add('Bowling', '2', 'medium', 'indoor')
    await page.locator('.tracker-filters').getByLabel('Budget').selectOption('free')
    await page.locator('.tracker-filters').getByLabel('Weather').selectOption('indoor')
    assert.equal(await page.textContent('section.tracker-family .tracker-summary'), '1 of 3 ideas match.')
    assert.equal(await page.locator('.tracker-family .tracker-list li').count(), 1)
    await page.getByLabel('Schedule: Museum afternoon').fill('2027-03-06')
    await saved(page)
    await page.goto(URL + '#/this-week')
    await page.locator('.week-range').waitFor()
    const expected = new Date('2027-03-06T12:00').toLocaleDateString(undefined, {weekday: 'short', day: 'numeric', month: 'short'})
    const row = await page.locator('.week-dates li', {hasText: 'Museum afternoon'}).locator('span').first().textContent()
    assert.ok(row.includes('Family outing: Museum afternoon'), row)
    assert.ok(row.includes(await page.evaluate(() => new Date('2027-03-06T12:00').toLocaleDateString(undefined, {weekday: 'short', day: 'numeric', month: 'short'}))), `${row} on ${expected}`)
  })

  await scenario('F2b F5 the countdown turns at midnight; a sat exam is distinct from a pass', async (page, context) => {
    await context.clock.install({time: new Date('2027-05-31T23:58:00')})
    await sample(page)
    await page.goto(URL + '#/exams')
    await page.locator('section.tracker-exams').waitFor()
    await page.getByLabel('Subject', {exact: true}).fill('Maths')
    await page.getByLabel('Exam date (optional)').fill('2027-06-01')
    await page.getByRole('button', {name: 'Add exam'}).click()
    await page.locator('.exam-state', {hasText: '1 day to go'}).waitFor()
    await stored(page, '"subject":"Maths"')
    await page.goto(URL)
    await countdownSays(page, '1 day to Maths exam')
    await context.clock.runFor(3 * 60_000)
    await page.reload()
    await countdownSays(page, 'Maths exam is today')
    await page.goto(URL + '#/exams')
    const result = page.getByLabel('Result: Maths')
    assert.equal(await result.isDisabled(), true, 'no result before sitting it')
    await page.locator('.tracker-check', {hasText: 'I sat this exam'}).locator('input').check()
    await page.locator('.exam-state', {hasText: 'Waiting for the result'}).waitFor()
    await page.getByLabel('Result: Maths').fill('Grade 7')
    await page.getByLabel('Result: Maths').press('Tab')
    await page.locator('.exam-state', {hasText: 'Result: Grade 7'}).waitFor()
    // A sat exam no longer counts down; the board falls back to the end of the year.
    await page.goto(URL)
    await page.locator('#countdown', {hasText: 'to the end of 2027'}).waitFor()
    // Unticking "sat" removes the result too.
    await page.goto(URL + '#/exams')
    await page.locator('.tracker-check', {hasText: 'I sat this exam'}).locator('input').uncheck()
    await saved(page)
    const exam = (await goalByTitle(page, 'All exams taken')).log.find(e => e.kind === 'exam')
    assert.deepEqual([exam.sat, exam.result], [false, ''])
  })

  await scenario('F6 the calendar file has whole-day events, escaped text and no private dates unless asked', async (page, context) => {
    await context.clock.install({time: new Date('2027-03-03T09:00:00')})
    await sample(page)
    await page.goto(URL + '#/career')
    await page.getByLabel('Role', {exact: true}).fill('Tester; QA, nights')
    await page.getByRole('button', {name: 'Add application'}).click()
    await page.getByLabel('Next interview or follow-up: Tester; QA, nights').fill('2027-12-31')
    await saved(page)
    await page.goto(URL + '#/family')
    await page.getByLabel('Idea', {exact: true}).fill('Secret party')
    await page.getByRole('button', {name: 'Add idea'}).click()
    await page.getByLabel('Schedule: Secret party').fill('2027-03-10')
    await saved(page)
    await editTile(page, 1, () => makePrivate(page))
    await page.goto(URL + '#/this-week')
    await page.locator('.week-range').waitFor()
    await page.click('.week-calendar')
    const dialog = page.locator('.calendar-dialog')
    assert.equal(await dialog.getByText(/Secret party/).count(), 0, 'private dates are not even listed')
    assert.equal(await dialog.getByRole('button', {name: 'Download calendar file'}).isDisabled(), true, 'nothing chosen by default')
    await dialog.locator('label', {hasText: 'Tester'}).locator('input').check()
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', {name: 'Download calendar file'}).click()])
    const ics = await downloadText(download)
    assert.match(ics, /^BEGIN:VCALENDAR\r\n/)
    assert.match(ics, /DTSTART;VALUE=DATE:20271231\r\nDTEND;VALUE=DATE:20280101\r\n/)
    assert.match(ics.replace(/\r\n /g, ''), /SUMMARY:Follow up: Tester\\; QA\\, nights \(My first tech job\)/)
    assert.doesNotMatch(ics, /Secret/)
    await dialog.locator('.calendar-private input').check()
    assert.equal(await dialog.getByText(/Secret party/).count(), 1)
  })

  await scenario('F7 a skipped month, an edit, chronological order; reflections never in exports', async page => {
    await sample(page)
    await more(page, 'Monthly reflections')
    await page.locator('.reflection-form').waitFor()
    for (const [month, highlight] of [['2027-03', 'Spring walk'], ['2027-01', 'New start']]) {
      await page.getByLabel('Month', {exact: true}).fill(month)
      await page.getByLabel('Highlight of the month').fill(highlight)
      await page.locator('.reflection-form button[type=submit]').click()
      await page.locator('.timeline-month', {hasText: highlight}).waitFor()
    }
    assert.deepEqual(await page.locator('.timeline-month').evaluateAll(els => els.map(e => e.dataset.month)), ['2027-01', '2027-03'])
    await page.getByRole('button', {name: /Edit the reflection for March 2027/}).click()
    await page.getByLabel('Highlight of the month').fill('Spring walk by the river')
    await page.locator('.reflection-form button[type=submit]').click()
    await page.locator('.timeline-month', {hasText: 'by the river'}).waitFor()
    await page.reload()
    await page.locator('.timeline-month').first().waitFor()
    assert.equal(await page.locator('.timeline-month').count(), 2)
    const stored = await read(page, 'meta', 'reflections')
    assert.deepEqual(stored.map(r => [r.month, r.highlight]), [['2027-01', 'New start'], ['2027-03', 'Spring walk by the river']])
    await page.goto(URL)
    await page.click('#export')
    await page.locator('.export-description:not([disabled])').waitFor()
    const [text] = await Promise.all([page.waitForEvent('download'), page.click('.export-description')])
    assert.doesNotMatch(await downloadText(text), /Spring|New start/)
  })

  await scenario('F8 two copies of one template are independent and saved goals stay as they were', async page => {
    await sample(page)
    const before = await read(page, 'goals')
    await more(page, 'Templates')
    await page.locator('.template-card').first().waitFor()
    await page.getByRole('button', {name: 'Add “Graduate” to my board'}).click()
    await saved(page)
    await page.getByRole('button', {name: 'Add “Graduate” to my board'}).click()
    await page.locator('.tracker-status', {hasText: 'goal 6'}).waitFor()
    assert.equal(await page.getByRole('button', {name: 'Add “Travel” to my board'}).isDisabled(), true, 'the board is full at six')
    await saved(page)
    const goals = await read(page, 'goals')
    const copies = goals.filter(g => g.title === 'Graduate with grades I am proud of')
    assert.equal(copies.length, 2)
    assert.notEqual(copies[0].id, copies[1].id)
    const steps = await read(page, 'milestones')
    const [a, b] = copies.map(c => steps.filter(m => m.goalId === c.id))
    assert.ok(a.length > 0 && a.length === b.length)
    assert.equal(a.filter(m => b.some(n => n.id === m.id)).length, 0, 'no shared step records')
    for (const old of before) assert.deepEqual(goals.find(g => g.id === old.id), old)
    // Ticking a step of one copy leaves the other alone.
    await page.goto(URL)
    await page.locator('.tile').nth(4).click()
    await page.locator('.milestones input[type=checkbox]').first().check()
    await saved(page)
    assert.equal((await read(page, 'milestones')).filter(m => m.done).length, 1)
  })

  await scenario('DB11 M2 archiving keeps an intact read-only copy; editing the next board never changes it', async page => {
    await sample(page)
    await page.goto(URL + '#/fitness')
    await page.locator('.milestones input[type=checkbox]').first().check()
    await announced(page, /Badge earned: First step/)
    await page.locator('.my-photos-add input').setInputFiles(await jpeg(page, '#a33'))
    await page.locator('.my-photos-grid li').waitFor()
    await page.locator('#notes').fill('Personal training notes')
    await page.locator('#notes').blur()
    await saved(page)
    // A correction and a redo: the badge is announced only once.
    await page.locator('.milestones input[type=checkbox]').first().uncheck()
    await saved(page)
    await page.locator('.milestones input[type=checkbox]').first().check()
    await saved(page)
    await clearOutput(page)
    await page.waitForTimeout(1800)
    assert.doesNotMatch(await page.textContent('output'), /Badge/)
    assert.deepEqual(await read(page, 'meta', 'badges'), ['first-step'])

    await more(page, 'My boards and archives')
    await page.getByRole('button', {name: 'Archive this board and start the next…'}).click()
    await page.getByLabel('Name for the archived board').fill('Synthetic 2027')
    for (const label of await page.locator('.archive-carry label').all())
      await label.locator('input').setChecked(/Feel fitter/.test(await label.textContent()))
    await page.getByRole('button', {name: 'Archive and start the next board'}).click()
    await page.locator('.archive-item', {hasText: 'Synthetic 2027'}).waitFor()
    const [archive] = await read(page, 'archives')
    assert.equal(archive.goals.length, 4)
    assert.ok(archive.goals.every(g => g.notes === ''), 'no notes in the archive')
    assert.equal(archive.photos.length, 1)
    const goals = await read(page, 'goals')
    assert.deepEqual(goals.map(g => g.title), ['Feel fitter'])
    assert.equal((await read(page, 'notes'))[0].text, 'Personal training notes', 'the carried goal keeps its notes')
    assert.deepEqual(await read(page, 'meta', 'badges'), [])

    // Edit the next board: rename the goal and remove its photo.
    await editTile(page, 0, () => page.fill('#goal-caption', 'Run a 10k'))
    await page.locator('.tile').first().click()
    await page.locator('.my-photos-grid button', {hasText: 'Remove'}).click()
    await saved(page)
    await page.goto(URL + '#/boards/' + archive.id)
    await page.locator('.archive-goal').first().waitFor()
    assert.equal(await page.locator('.archive-goal').count(), 4)
    assert.ok((await page.locator('.archive-goal h2').allTextContents()).includes('Feel fitter'))
    const [after] = await read(page, 'archives')
    assert.equal(after.photos.length, 1, 'the archive keeps its own photo')
    assert.equal(after.goals.find(g => g.id === goals[0].id).title, 'Feel fitter')
    await page.goto(URL)
    await page.locator('.tile').first().waitFor()
    assert.equal(await page.evaluate(() => document.querySelectorAll('img[src^="blob:"]').length), 0, 'archive photo URLs are released')
  })

  await scenario('RA05 RD05 the list shares order and progress; focus mode returns to the same place', async page => {
    await sample(page)
    await page.goto(URL + '#/career')
    await page.locator('.milestones input[type=checkbox]').first().check()
    await saved(page)
    await page.goto(URL)
    await page.locator('.tile').first().waitFor()
    const order = await page.locator('.tile').evaluateAll(t => t.map(x => x.dataset.goal + ' ' + x.getAttribute('aria-label')))
    await setting(page, () => page.check('.settings-check:has-text("Plain list") input'))
    assert.equal(await page.locator('#board.as-list').count(), 1)
    assert.equal(await page.locator('.tile img').count(), 0, 'no photos in the list')
    assert.deepEqual(await page.locator('.tile').evaluateAll(t => t.map(x => x.dataset.goal + ' ' + x.getAttribute('aria-label'))), order)
    assert.match(await page.locator('.tile').first().locator('.list-progress').textContent(), /^1 of \d+ done$/)
    await setting(page, () => page.uncheck('.settings-check:has-text("Plain list") input'))

    await page.setViewportSize({width: 600, height: 500})
    await page.evaluate(() => window.scrollTo(0, 200))
    const scroll = await page.evaluate(() => window.scrollY)
    await page.click('#more')
    await page.getByRole('button', {name: 'Focus on one goal'}).click()
    assert.equal(await page.locator('.tile.focused').count(), 1)
    assert.equal(await page.locator('.tile.receded').count(), 3)
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.tile.receded').count(), 0)
    assert.equal(await page.evaluate(() => window.scrollY), scroll)
    assert.equal(await page.evaluate(() => document.activeElement.id), 'more')
    await page.click('#more')
    await page.getByRole('button', {name: 'Focus on one goal'}).click()
    await page.getByRole('button', {name: 'Show all goals'}).click()
    assert.equal(await page.locator('#board.focusing').count(), 0)
  })

  await scenario('RD07 F5 long titles fit every size and lettering; the countdown carries its date', async page => {
    await sample(page)
    await editTile(page, 0, () => page.fill('#goal-caption', 'Finish the long and winding certification course before the summer'))
    await page.goto(URL + '#/career')
    await page.locator('.goal-wallpaper').first().click()
    const dialog = page.locator('.export-dialog')
    await dialog.locator('.export-download:not([disabled])').waitFor()
    for (const style of ['bold', 'serif', 'hand']) {
      await dialog.locator('.type-style').selectOption(style)
      for (const value of await dialog.locator('#export-format option').evaluateAll(o => o.map(x => x.value))) {
        await dialog.locator('#export-format').selectOption(value)
        await dialog.locator('.export-download:not([disabled])').waitFor()
        assert.equal(await dialog.locator('canvas').getAttribute('data-title-fit'), 'yes', `${style} ${value}`)
      }
    }
    await dialog.locator('.add-countdown').check()
    await dialog.locator('.export-download:not([disabled])').waitFor()
    assert.match(await dialog.locator('.export-style').textContent(), /to the end of 2\d{3}|Last day of 2\d{3}/)
  })

  await scenario('RF09 RP07 RI03 RI10 album photos in the picker; covers hide pixels; cancel; canvases released', async page => {
    await sample(page)
    await page.goto(URL + '#/career')
    await page.locator('.my-photos-add input').setInputFiles(await jpeg(page, '#ffffff'))
    await page.getByLabel('Caption for photo 1').fill('Office visit')
    await page.getByLabel('Caption for photo 1').press('Tab')
    await announced(page, /Caption saved/)
    const stored = (await read(page, 'photos'))[0]
    await page.goto(URL)
    await page.click('#export')
    const dialog = page.locator('.export-dialog')
    await dialog.locator('.export-download:not([disabled])').waitFor()
    const career = dialog.locator('.photo-options').first()
    await career.locator('button[title="Office visit"]').click()
    await dialog.locator('.export-download:not([disabled])').waitFor()
    // Cover the middle of the white photo: the exported pixels there are solid dark.
    await dialog.locator('.export-cover').first().click()
    const covers = page.locator('.cover-dialog')
    await covers.getByRole('button', {name: 'Add a cover'}).click()
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight')
    await covers.getByRole('button', {name: 'Use these covers'}).click()
    await dialog.locator('.export-download:not([disabled])').waitFor()
    assert.match(await dialog.locator('.export-review summary').textContent(), /1 area covered/)
    const rects = JSON.parse(await dialog.locator('canvas').getAttribute('data-covers'))
    assert.equal(rects.length, 1)
    const pixel = await dialog.locator('canvas').evaluate((c, r) => [...c.getContext('2d').getImageData(Math.round(r.x + r.w / 2), Math.round(r.y + r.h / 2), 1, 1).data], rects[0])
    assert.ok(pixel[0] < 40 && pixel[1] < 40 && pixel[2] < 40, 'covered pixels are dark: ' + pixel)
    const original = (await read(page, 'photos')).find(p => p.id === stored.id)
    assert.equal(original.blob.size, stored.blob.size, 'the stored photo is unchanged')

    // Cancel a full-size download, then change the photo at once: no file appears.
    let downloads = 0
    page.on('download', () => downloads++)
    await dialog.locator('.export-download').click()
    await dialog.locator('.export-cancel').click({timeout: 2000}).catch(() => {})
    await career.locator('button').first().click()
    await dialog.locator('.export-download:not([disabled])').waitFor()
    await page.waitForTimeout(800)
    assert.equal(downloads, 0, 'the cancelled or abandoned download never arrives')
    assert.match(await dialog.locator('.export-status').textContent(), /included\. Your image is ready/)

    // Closing releases the preview canvas and the picker thumbnails.
    await page.evaluate(() => { window.__canvas = document.querySelector('.export-dialog canvas'); window.__thumbs = [...document.querySelectorAll('.export-dialog .photo-options img')] })
    await dialog.locator('.export-close').click()
    await dialog.waitFor({state: 'detached'})
    assert.deepEqual(await page.evaluate(() => [window.__canvas.width, window.__canvas.height, window.__thumbs.filter(i => i.getAttribute('src')).length]), [0, 0, 0])
  })

  await scenario('RD01 RF02 dragging the divider changes neither crop; the memory wallpaper can hide its date', async page => {
    await sample(page)
    await page.goto(URL + '#/fitness')
    await page.locator('.milestones input[type=checkbox]').first().check()
    await saved(page)
    await page.locator('.journal-add input').first().setInputFiles(await jpeg(page, '#36c'))
    await page.locator('.compare').waitFor()
    const crops = () => page.locator('.compare img').evaluateAll(imgs => imgs.map(i => getComputedStyle(i).objectPosition + ' ' + getComputedStyle(i).objectFit))
    const before = await crops()
    await page.locator('.compare').scrollIntoViewIfNeeded()
    const box = await page.locator('.compare').boundingBox()
    await page.mouse.move(box.x + box.width * .5, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * .2, box.y + box.height / 2, {steps: 5})
    await page.mouse.up()
    assert.equal(await page.locator('.compare-slider input').inputValue(), '20')
    assert.deepEqual(await crops(), before)
    await page.locator('.compare-slider input').fill('80')
    assert.deepEqual(await crops(), before)

    await page.getByRole('button', {name: 'Download goal and memory wallpaper'}).click()
    const dialog = page.locator('.export-dialog')
    await dialog.locator('.export-download:not([disabled])').waitFor()
    assert.equal(await dialog.locator('h2').first().textContent(), 'Goal and memory wallpaper')
    assert.equal(await dialog.locator('.photo-options').count(), 2, 'a vision picker and a real picker')
    assert.match(await dialog.locator('.export-review').textContent(), /Real photo, dated/)
    await dialog.locator('.export-show-date input').uncheck()
    await dialog.locator('.export-download:not([disabled])').waitFor()
    assert.match(await dialog.locator('.export-review').textContent(), /without its date/)
    const [file] = await Promise.all([page.waitForEvent('download'), dialog.locator('.export-download').click()])
    assert.match(file.suggestedFilename(), /^my-2027-memory-\d+x\d+\.png$/)
  })

  await scenario('RP09 public mode replaces private wording everywhere it is shown', async page => {
    await sample(page)
    await editTile(page, 1, async () => { await page.fill('#goal-caption', 'Secret family plan'); await page.fill('#goal-public', 'Family time'); await makePrivate(page) })
    await editTile(page, 2, () => makePrivate(page))
    await setting(page, () => page.check('.settings-check:has-text("Public mode") input'))
    const visible = () => page.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label')).join(' ') + ' ' + document.title)
    for (const path of ['', '#/this-week', '#/family', '#/fitness', '#/reflections']) {
      await page.goto(URL + path)
      await page.waitForTimeout(300)
      assert.doesNotMatch(await visible(), /Secret family plan|Feel fitter/, 'at ' + (path || 'the board'))
    }
    await page.goto(URL)
    const captions = await page.locator('.tile .caption').allTextContents()
    assert.ok(captions.includes('Family time') && captions.includes('Private goal'), captions.join())
    await page.click('#export')
    const dialog = page.locator('.export-dialog')
    await dialog.locator('.export-goal').first().waitFor()
    assert.doesNotMatch(await dialog.textContent(), /Secret family plan|Feel fitter/)
    await dialog.locator('.export-close').click()
    await page.goto(URL + '#/search')
    await page.fill('#search-query', 'Secret')
    await page.locator('.search-status', {hasText: /match/}).waitFor()
    assert.doesNotMatch(await page.textContent('.search-results'), /Secret family plan/)
  })

  await scenario('RP05 a protected backup reveals nothing; a wrong passphrase opens nothing', async page => {
    await sample(page)
    await page.goto(URL + '#/career')
    await page.locator('#notes').fill('Synthetic secret note')
    await page.locator('#notes').blur()
    await saved(page)
    await page.goto(URL)
    await page.click('#settings')
    await page.check('.settings-check:has-text("Protect this backup") input')
    await page.fill('.settings-pass input', 'short')
    await page.getByRole('button', {name: 'Download backup'}).click()
    await page.locator('.settings-status', {hasText: 'at least 12'}).waitFor()
    await page.fill('.settings-pass input', 'correct horse battery')
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', {name: 'Download backup'}).click()])
    assert.match(download.suggestedFilename(), /-protected\.vision$/)
    const content = await downloadText(download)
    assert.doesNotMatch(content, /Synthetic secret note|My first tech job|\/9j\//, 'no readable notes, titles or JPEG data')
    const path = await download.path()
    await page.click('.settings-close')

    const fresh = await browser.newContext()
    try {
      const other = await fresh.newPage()
      await other.goto(URL)
      await other.click('[data-choice=blank]')
      await other.click('#settings')
      await other.setInputFiles('.settings-file input', path)
      await other.locator('.settings-unlock').waitFor()
      await other.fill('.settings-unlock input', 'wrong horse battery')
      await other.getByRole('button', {name: 'Open backup'}).click()
      await other.locator('.settings-status', {hasText: 'does not open this backup'}).waitFor()
      assert.doesNotMatch(await other.textContent('.settings-dialog'), /My first tech job/)
      await other.fill('.settings-unlock input', 'correct horse battery')
      await other.getByRole('button', {name: 'Open backup'}).click()
      await other.getByRole('button', {name: 'Replace my board'}).click()
      await other.locator('.settings-status', {hasText: 'Board restored'}).waitFor()
      await other.click('.settings-close')
      await other.goto(URL + '#/career')
      assert.equal(await other.locator('#notes').inputValue(), 'Synthetic secret note')
    } finally { await fresh.close() }
  })

  await scenario('F12 search finds notes and steps; edited and deleted items disappear at once', async page => {
    await sample(page)
    await page.goto(URL + '#/career')
    await page.locator('#notes').fill('Ask about the zebra project')
    await page.locator('#notes').blur()
    await saved(page)
    await more(page, 'Search')
    await page.fill('#search-query', 'ZEBRA')
    await page.locator('.search-hit', {hasText: 'Notes'}).waitFor()
    await page.locator('.search-hit a').first().click()
    await page.locator('#notes').fill('Ask about the project')
    await page.locator('#notes').blur()
    await saved(page)
    await page.goto(URL + '#/search')
    assert.equal(await page.inputValue('#search-query'), 'ZEBRA', 'the search is kept')
    await page.locator('.search-status', {hasText: 'No matches.'}).waitFor()
    await editTile(page, 0, async () => {
      await page.getByRole('button', {name: 'Remove this goal'}).click()
      await page.getByRole('button', {name: 'Remove goal'}).click()
    }).catch(() => {})
    await page.goto(URL + '#/search')
    await page.fill('#search-query', 'tech job')
    await page.locator('.search-status', {hasText: 'No matches.'}).waitFor()
  })

  await scenario('RI09 a goal page opened directly never loads the 3D engine; the gallery does', async page => {
    await sample(page)
    const scripts = []
    page.on('request', r => { if (r.url().endsWith('.js')) scripts.push(r.url()) })
    const fresh = await page.context().newPage()
    fresh.on('request', r => { if (r.url().endsWith('.js')) scripts.push(r.url()) })
    await page.close()
    await fresh.goto(URL + '#/career')
    await fresh.locator('#notes').waitFor()
    await fresh.waitForTimeout(600)
    assert.equal(scripts.filter(u => /three-|room-/.test(u)).length, 0, 'not loaded on a goal page: ' + scripts.join(' '))
    await fresh.click('.detailbar > a')
    await fresh.waitForFunction(() => ['webgl', 'fallback'].includes(document.querySelector('#room').dataset.scene))
    assert.ok(scripts.some(u => /three-/.test(u)), 'loaded on return to the gallery')
  }, {serviceWorkers: 'block'})

  await scenario('RI07 notes and scroll position survive the graphics being lost and restored', async page => {
    await sample(page)
    await page.waitForFunction(() => ['webgl', 'fallback'].includes(document.querySelector('#room').dataset.scene))
    if (await page.evaluate(() => document.querySelector('#room').dataset.scene) !== 'webgl') { console.log('  (WebGL unavailable: recovery check skipped)'); return }
    await page.setViewportSize({width: 700, height: 500})
    await page.goto(URL + '#/career')
    await page.locator('#notes').fill('Draft during a graphics reset')
    await page.evaluate(() => window.scrollTo(0, 400))
    const scroll = await page.evaluate(() => window.scrollY)
    await page.evaluate(() => {
      const canvas = document.querySelector('#room')
      window.__lose = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')).getExtension('WEBGL_lose_context')
      window.__lose.loseContext()
    })
    await page.waitForFunction(() => document.querySelector('#room').dataset.scene === 'fallback')
    await page.evaluate(() => window.__lose.restoreContext())
    await page.waitForFunction(() => document.querySelector('#room').dataset.scene === 'webgl')
    assert.equal(await page.locator('#notes').inputValue(), 'Draft during a graphics reset')
    assert.equal(await page.evaluate(() => window.scrollY), scroll)
    await page.locator('#notes').blur()
    await saved(page)
  })

  await scenario('RI08 an update during editing waits for the person, then keeps the draft', async page => {
    const swPath = new globalThis.URL('../../dist/sw.js', import.meta.url)
    const original = await readFile(swPath, 'utf8')
    try {
      await sample(page)
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {timeout: 15000})
      await page.goto(URL + '#/career')
      await page.locator('#notes').fill('Typed before the update')
      // A new version appears while the person is typing.
      await writeFile(swPath, original + '\n// synthetic update ' + Date.now() + '\n')
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()))
      const banner = page.locator('.update-banner')
      await banner.waitFor({timeout: 15000})
      assert.equal(await page.locator('#notes').inputValue(), 'Typed before the update', 'nothing reloads by itself')
      await page.locator('#notes').fill('Typed before the update, and more')
      await Promise.all([page.waitForEvent('load', {timeout: 15000}), banner.getByRole('button', {name: 'Update now'}).click()])
      await page.locator('#notes').waitFor()
      assert.equal(await page.locator('#notes').inputValue(), 'Typed before the update, and more')
    } finally { await writeFile(swPath, original) }
  })

  console.log('Wave 4 checks passed')
} finally {
  await browser.close()
}
