// Wave 5 in a real browser: collage (D6), seasons (D7, RD09), caption colours (RD04),
// share update (M6), heatmap (M8), moods (M5), affirmations (M7), focus sessions (M9),
// ambient sound (M10), celebration (M11), weekly wallpaper (F10), posters (F11),
// locale and titles in other languages (P7), portfolio (RF05), photo wall (RD08)
// and monthly snapshots (DB10).
// Synthetic data only: every photo is drawn by the browser during the test.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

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
const journal = page => read(page, 'meta', 'journal')
const clearOutput = page => page.evaluate(() => { document.querySelector('output').textContent = '' })
const announced = (page, pattern) => page.waitForFunction(([source, flags]) => new RegExp(source, flags).test(document.querySelector('output')?.textContent ?? ''), [pattern.source, pattern.flags])
const saved = page => announced(page, /saved/i)
const jpeg = async (page, colour) => ({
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
async function setting(page, change) {
  if (await page.locator('#settings').isHidden()) { await page.goto(URL); await page.locator('#settings').waitFor() }
  await page.click('#settings')
  await page.locator('.settings-dialog').waitFor()
  await change()
  await page.click('.settings-close')
}
async function more(page, name) {
  if (await page.locator('#more').isHidden()) { await page.goto(URL); await page.locator('#more').waitFor() }
  await page.click('#more')
  await page.locator('#more-menu').getByText(name, {exact: true}).click()
}

async function scenario(name, run, options = {}) {
  if (process.env.ONLY && !name.startsWith(process.env.ONLY)) return
  const context = await browser.newContext({viewport: {width: 1280, height: 860}, acceptDownloads: true, ...options})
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
  await scenario('D6 collage: move a tile, undo it, keep reading order and export the collage', async page => {
    await sample(page)
    const order = await page.locator('.tile').evaluateAll(t => t.map(x => x.textContent))
    await setting(page, () => page.check('.settings-check:has-text("Collage") input'))
    await page.locator('#board.as-collage').waitFor()
    assert.deepEqual(await page.locator('.tile').evaluateAll(t => t.map(x => x.textContent)), order, 'the collage keeps the page order')
    await page.click('#edit')
    const tile = page.locator('.tile').first()
    await tile.focus()
    const before = await tile.evaluate(t => t.style.getPropertyValue('--x'))
    await clearOutput(page)
    await page.keyboard.press('ArrowRight')
    await announced(page, /moved in the collage/)
    const placed = (await read(page, 'goals', '0')).collage
    assert.ok(placed && placed.x > 0, 'the place is saved')
    assert.notEqual(await page.locator('.tile').first().evaluate(t => t.style.getPropertyValue('--x')), before)
    // Undo puts it back.
    await page.locator('.tile').first().focus()
    await clearOutput(page)
    await page.keyboard.press('Control+z')
    await announced(page, /undone/)
    assert.equal((await read(page, 'goals', '0')).collage, null)
    await page.click('#edit')
    // Every tile stays inside the board.
    const fits = await page.evaluate(() => {
      const b = document.querySelector('#board').getBoundingClientRect()
      return [...document.querySelectorAll('.tile')].every(t => { const r = t.getBoundingClientRect(); return r.left >= b.left - 2 && r.right <= b.right + 2 && r.top >= b.top - 2 && r.bottom <= b.bottom + 2 })
    })
    assert.ok(fits, 'no tile is clipped by the board')
    await page.click('#export')
    assert.equal(await page.isChecked('.export-collage'), true)
    await page.waitForSelector('.export-download:enabled')
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('.export-download')])
    assert.match(file.suggestedFilename(), /\.png$/)
  })

  await scenario('F11 A3 and A2 posters download as PDFs of the right page size', async page => {
    await sample(page)
    await page.click('#export')
    const formats = await page.locator('#export-format option').allTextContents()
    for (const [paper, box] of [['A3', '841.89 1190.55'], ['A2', '1190.55 1683.78']]) {
      await page.selectOption('#export-format', String(formats.findIndex(f => f.startsWith(paper + ' poster'))))
      await page.waitForSelector('.export-download:enabled')
      assert.equal(await page.textContent('.export-download'), 'Download PDF')
      const [file] = await Promise.all([page.waitForEvent('download', {timeout: 30000}), page.click('.export-download')])
      assert.equal(file.suggestedFilename(), `my-2027-${paper}-poster.pdf`)
      const pdf = (await readFile(await file.path())).toString('latin1')
      assert.ok(pdf.startsWith('%PDF-1.4'))
      assert.ok(pdf.includes(`/MediaBox [0 0 ${box}]`), paper + ' page size')
    }
  })

  await scenario('P7 a locale changes dates, a title in Romanian reaches the export, goal ids stay', async page => {
    await sample(page)
    const ids = (await read(page, 'goals')).map(g => g.id).sort()
    await setting(page, () => page.selectOption('.settings-locale', 'de-DE'))
    assert.equal((await read(page, 'meta', 'settings')).locale, 'de-DE')
    await page.goto(URL + '#/progress')
    await page.locator('.heatmap-grid').waitFor()
    const label = await page.locator('.heatmap-cell[data-date]').first().getAttribute('aria-label')
    assert.match(label, /Januar/, 'German month names: ' + label)
    await page.goto(URL)
    await page.click('#edit')
    await page.locator('.tile').first().click()
    await page.locator('.goal-editor').waitFor()
    await page.getByRole('button', {name: 'Add a language'}).click()
    await page.getByLabel('Language 1', {exact: true}).selectOption('ro')
    await page.getByLabel('Title in language 1', {exact: true}).fill('Primul meu job în IT')
    await page.click('.goal-editor-save')
    await saved(page)
    await page.click('#edit')
    assert.deepEqual((await read(page, 'goals', '0')).captions, [{lang: 'ro', text: 'Primul meu job în IT'}])
    assert.deepEqual((await read(page, 'goals')).map(g => g.id).sort(), ids, 'goal identities unchanged')
    await page.click('#export')
    await page.locator('.export-lang').selectOption('ro')
    await page.waitForSelector('.export-download:enabled')
  })

  await scenario('M6 an update is copied by you: private goals unticked, notes never included', async (page, context) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin: URL})
    await sample(page)
    await page.goto(URL + '#/family')
    await page.locator('#notes').fill('A private note that never leaves')
    await page.locator('#notes').blur()
    await saved(page)
    await page.goto(URL)
    await page.click('#edit')
    await page.locator('.tile').nth(1).click()
    await page.locator('.goal-editor').waitFor()
    await page.check('.goal-editor-private input')
    await page.click('.goal-editor-save')
    await saved(page)
    await page.click('#edit')
    await more(page, 'Share a progress update…')
    const dialog = page.locator('.share-dialog')
    await dialog.waitFor()
    assert.equal(await dialog.getByLabel(/Laugh together \(private\)/).isChecked(), false, 'private goals start unticked')
    const text = await page.inputValue('.share-preview')
    assert.match(text, /My first tech job/)
    assert.doesNotMatch(text, /Laugh together|private note/)
    await dialog.getByLabel(/Laugh together/).check()
    assert.match(await page.inputValue('.share-preview'), /Laugh together/)
    assert.doesNotMatch(await page.inputValue('.share-preview'), /private note|• Laugh together: [^\n]*\n {2}Next/)
    await dialog.getByRole('button', {name: 'Copy'}).click()
    await page.waitForFunction(() => /Copied|selected/.test(document.querySelector('.share-status').textContent))
    const [file] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', {name: 'Download as text'}).click()])
    assert.equal(file.suggestedFilename(), 'my-2027-update.txt')
    await page.keyboard.press('Escape')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'more')
  })

  await scenario('M8 M5 heatmap on leap day with keyboard; moods can be skipped, deleted and hidden', async (page, context) => {
    await context.clock.install({time: new Date('2028-02-29T10:00:00')})
    await sample(page)
    await page.goto(URL + '#/career')
    await page.locator('.milestones input[type=checkbox]').first().check()
    await saved(page)
    await more(page, 'Progress')
    await page.locator('.heatmap-grid').waitFor()
    assert.equal(await page.locator('.heatmap-grid .heatmap-cell[data-date]').count(), 366)
    const today = page.locator('.heatmap-cell[data-date="2028-02-29"]')
    assert.notEqual(await today.getAttribute('data-level'), '0', 'the step counts on its local day')
    await today.focus()
    await page.keyboard.press('ArrowDown')
    assert.equal(await page.evaluate(() => document.activeElement.dataset.date), '2028-03-01')
    await page.keyboard.press('ArrowRight')
    assert.equal(await page.evaluate(() => document.activeElement.dataset.date), '2028-03-08')
    await page.keyboard.press('Home')
    assert.equal(await page.evaluate(() => document.activeElement.dataset.date), '2028-01-01')

    // Skipping: saving with nothing chosen keeps nothing.
    await page.getByRole('button', {name: 'Save today'}).click()
    await page.getByText('Choose both, or simply skip today.').waitFor()
    assert.equal((await journal(page))?.moods.length ?? 0, 0)
    await page.getByLabel('Good').check()
    await page.getByLabel('Steady').check()
    await page.getByRole('button', {name: 'Save today'}).click()
    await saved(page)
    assert.deepEqual((await journal(page)).moods, [{date: '2028-02-29', mood: 4, energy: 3}])
    await clearOutput(page)
    await page.getByRole('button', {name: /Delete the entry for/}).click()
    await saved(page)
    assert.equal((await journal(page)).moods.length, 0)
    await setting(page, () => page.check('.settings-check:has-text("Public mode") input'))
    await page.goto(URL + '#/progress')
    await page.getByText('Hidden in public mode.').waitFor()
  })

  await scenario('M9 pausing, reloading and closing the tab never count a session twice', async (page, context) => {
    await context.clock.install({time: new Date('2027-03-03T09:00:00')})
    await sample(page)
    await page.goto(URL + '#/fitness')
    await page.locator('.focus-start').click()
    await page.locator('.focus-left').waitFor()
    await context.clock.fastForward('05:00')
    await page.locator('.focus-pause').click()
    await page.getByText('Focus session paused.').waitFor()
    // Ten paused minutes, and a reload in between, do not count.
    await context.clock.fastForward('10:00')
    await page.reload()
    await page.locator('.focus-left').waitFor()
    assert.match(await page.textContent('.focus-left'), /20:00 left \(paused\)/)
    await page.locator('.focus-pause').click()
    // The tab closes; the time runs out while it is closed.
    const url = page.url()
    await page.goto('about:blank')
    await context.clock.fastForward('30:00')
    await page.goto(url)
    await page.locator('.focus-start').waitFor()
    const sessions = (await journal(page)).sessions
    assert.equal(sessions.length, 1)
    assert.equal(sessions[0].minutes, 25)
    await page.reload()
    await page.locator('.focus-start').waitFor()
    assert.equal((await journal(page)).sessions.length, 1, 'reloading does not count it again')
    assert.match(await page.textContent('.focus-total'), /25 minutes/)
  })

  await scenario('M10 sound starts silent, plays only on the board and stops when muted or leaving', async page => {
    await sample(page)
    assert.notEqual(await page.evaluate(() => document.documentElement.dataset.ambient), 'playing', 'off by default')
    await more(page, 'Ambient sound')
    await page.waitForFunction(() => ['waiting', 'playing'].includes(document.documentElement.dataset.ambient))
    await page.mouse.click(5, 5)
    await page.waitForFunction(() => document.documentElement.dataset.ambient === 'playing')
    await page.goto(URL + '#/career')
    await page.waitForFunction(() => document.documentElement.dataset.ambient === 'off')
    await page.goto(URL)
    await page.mouse.click(5, 5)
    await page.waitForFunction(() => document.documentElement.dataset.ambient === 'playing')
    await more(page, 'Ambient sound')
    await page.waitForFunction(() => document.documentElement.dataset.ambient === 'off')
    assert.equal((await read(page, 'meta', 'settings')).audio, false)
  })

  await scenario('M11 a finished goal offers one celebration; a click downloads it', async page => {
    await sample(page)
    await page.goto(URL + '#/exams')
    const boxes = page.locator('.milestones input[type=checkbox]')
    await boxes.first().waitFor()
    const count = await boxes.count()
    assert.equal(count, 6)
    for (let i = 0; i < count; i++) { await clearOutput(page); await boxes.nth(i).check(); await saved(page) }
    for (let tries = 0; tries < 50; tries++) {
      const steps = (await read(page, 'milestones')).filter(m => m.goalId === '3')
      if (steps.length === count && steps.every(m => m.done)) break
      await page.waitForTimeout(100)
    }
    // Offered at once, on the same page, when the last step is ticked.
    await page.locator('.celebrate').waitFor()
    await page.getByRole('button', {name: 'Make a celebration wallpaper'}).click()
    await page.waitForSelector('.celebrate-download:enabled')
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('.celebrate-download')])
    assert.equal(file.suggestedFilename(), 'my-2027-celebration.png')
    await page.click('.celebrate-close')
    await page.reload()
    await page.locator('.focus-session').waitFor()
    assert.equal(await page.locator('.celebrate').count(), 0, 'offered once per completion')
  })

  await scenario('M7 F10 an affirmation in your words, muted; a weekly wallpaper reminder that never sets one', async (page, context) => {
    await context.clock.install({time: new Date('2027-03-03T09:00:00')})
    await sample(page)
    await setting(page, async () => {
      await page.check('.settings-affirm input')
      await page.fill('.settings-words textarea', 'I keep going\nSmall steps count')
      await page.locator('.settings-words textarea').blur()
      await page.check('.settings-weekly input')
    })
    await page.locator('.daily-affirmation').waitFor()
    assert.match(await page.textContent('.daily-affirmation'), /I keep going|Small steps count/)
    assert.match(await page.textContent('.daily-wallpaper'), /never changed for you/)
    await page.getByRole('button', {name: 'Hide affirmations'}).click()
    await page.locator('.daily-affirmation').waitFor({state: 'detached'})
    await page.getByRole('button', {name: 'Not this week'}).click()
    await page.locator('.daily').waitFor({state: 'detached'})
    await context.clock.fastForward(170 * 3600_000)
    await page.reload()
    await page.locator('.daily-wallpaper').waitFor()
    // Public mode hides the personal wording.
    await setting(page, () => page.check('.settings-affirm input'))
    await page.locator('.daily-affirmation').waitFor()
    await setting(page, () => page.check('.settings-check:has-text("Public mode") input'))
    assert.equal(await page.locator('.daily-affirmation').count(), 0)
  })

  await scenario('RF05 a project stays with its goal after the board is reordered', async page => {
    await sample(page)
    await page.goto(URL + '#/career')
    await page.getByLabel('Project', {exact: true}).fill('Portfolio website')
    await page.getByLabel('Link (optional)').fill('https://example.com/site')
    await page.getByRole('button', {name: 'Add project'}).click()
    await page.locator('.portfolio-list a', {hasText: 'Portfolio website'}).waitFor()
    assert.equal(await page.locator('.portfolio-list a').getAttribute('rel'), 'noopener noreferrer')
    await page.getByLabel('Project', {exact: true}).fill('Bad link')
    await page.getByLabel('Link (optional)').fill('javascript:alert(1)')
    await page.getByRole('button', {name: 'Add project'}).click()
    await page.getByText(/Use a link that starts with https:\/\//).waitFor()
    await page.goto(URL)
    await page.click('#edit')
    await page.locator('.tile').first().focus()
    await clearOutput(page)
    await page.keyboard.press('Alt+ArrowRight')
    await saved(page)
    await page.click('#edit')
    await page.goto(URL + '#/career')
    await page.locator('.portfolio-list a', {hasText: 'Portfolio website'}).waitFor()
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('.portfolio-download')])
    assert.match((await readFile(await file.path())).toString('utf8'), /Portfolio website\n {2}https:\/\/example\.com\/site/)
  })

  await scenario('RD08 reordering the family photo wall keeps each caption with its photo', async page => {
    await sample(page)
    await page.goto(URL + '#/family')
    await page.getByRole('heading', {name: 'Family photo wall'}).waitFor()
    for (const [colour, caption] of [['#c33', 'Beach day'], ['#33c', 'Birthday']]) {
      await clearOutput(page)
      await page.setInputFiles('.my-photos-add input', await jpeg(page, colour))
      await saved(page)
      const fields = page.locator('.my-photos-grid input[type=text]')
      await clearOutput(page)
      await fields.last().fill(caption)
      await fields.last().blur()
      await saved(page)
    }
    await clearOutput(page)
    await page.getByRole('button', {name: 'Move photo 1 later'}).click()
    await saved(page)
    const album = (await read(page, 'goals', '1')).album
    assert.deepEqual(album.map(a => a.caption), ['Birthday', 'Beach day'])
    assert.deepEqual(await page.locator('.my-photos-grid input[type=text]').evaluateAll(f => f.map(x => x.value)), ['Birthday', 'Beach day'])
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Move photo 2 earlier')
  })

  await scenario('D7 RD04 DB10 RD09 seasons, readable photo captions, snapshots and season galleries', async (page, context) => {
    await context.clock.install({time: new Date('2027-06-10T09:00:00')})
    await sample(page)
    await setting(page, () => page.selectOption('.settings-season', 'north'))
    assert.equal(await page.evaluate(() => document.documentElement.dataset.season), 'summer')
    await setting(page, () => page.selectOption('.settings-season', 'south'))
    assert.equal(await page.evaluate(() => document.documentElement.dataset.season), 'winter')
    await setting(page, () => page.selectOption('.settings-season', 'autumn'))
    await page.reload()
    await page.locator('.tile').first().waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.dataset.season), 'autumn', 'a fixed choice is kept')

    await setting(page, () => page.check('.settings-check:has-text("Caption colours") input'))
    await page.locator('.tile.matched').first().waitFor()
    const ratios = await page.locator('.tile.matched .caption').evaluateAll(cs => cs.map(c => {
      const rgb = s => s.match(/[\d.]+/g).slice(0, 3).map(Number)
      const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0)
      const style = getComputedStyle(c), a = lum(rgb(style.color)), b = lum(rgb(style.backgroundColor))
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
    }))
    assert.ok(ratios.length && ratios.every(r => r >= 4.5), 'every matched caption is readable: ' + ratios.join(', '))

    // A snapshot was taken this month; a later month adds one without filling the gap.
    assert.deepEqual((await journal(page)).snapshots.map(s => s.month), ['2027-06'])
    await context.clock.fastForward(2400 * 3600_000) // 100 days: mid-September
    await page.reload()
    await page.locator('.tile').first().waitFor()
    await page.waitForFunction(() => new Promise(r => setTimeout(() => r(true), 300)))
    assert.deepEqual((await journal(page)).snapshots.map(s => s.month), ['2027-06', '2027-09'])
    const board = JSON.stringify(await read(page, 'goals'))
    await page.goto(URL + '#/progress')
    await page.locator('#season-pick').waitFor()
    assert.deepEqual(await page.locator('#season-pick option').allTextContents(), ['Autumn 2027', 'Summer 2027'])
    await page.selectOption('#season-pick', {label: 'Summer 2027'})
    assert.equal(JSON.stringify(await read(page, 'goals')), board, 'switching seasons leaves the board unchanged')
    await clearOutput(page)
    await page.getByRole('button', {name: 'Delete all snapshots'}).click()
    await page.getByRole('button', {name: 'Press again to delete all snapshots'}).click()
    await saved(page)
    assert.deepEqual((await journal(page)).snapshots, [])
    // Back to the board without reloading: the deletion sticks.
    await page.evaluate(() => { location.hash = '' })
    await page.locator('#settings').waitFor()
    assert.deepEqual((await journal(page)).snapshots, [], 'deleting sticks while the app is open')
    await setting(page, () => page.uncheck('.settings-snapshots input'))
    await page.reload()
    await page.locator('.tile').first().waitFor()
    assert.deepEqual((await journal(page)).snapshots, [], 'none taken while turned off')
  })

  console.log('Wave 5 checks passed')
} finally {
  await browser.close()
}
