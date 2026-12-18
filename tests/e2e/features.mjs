// Wave 2 feature checks in a real browser: onboarding (D8), categories (DB5), milestone
// identity (DB4), photo Blobs (DB1), metadata removal (P3), backup and restore (DB7,
// RP03), private goals (P1), descriptions and tile names (P4), reorder announcements
// (P5), progress rings (D4), display settings (P6), storage meter (DB8) and wipe (P8).
// Synthetic data only.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {readFile, writeFile, mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const URL = 'http://127.0.0.1:4278/'
const browser = await chromium.launch({channel: 'chrome'})
const scratch = await mkdtemp(join(tmpdir(), 'vision-e2e-'))

const read = (page, store, key) => page.evaluate(([store, key]) => new Promise((resolve, reject) => {
  const open = indexedDB.open('vision-2027')
  open.onsuccess = () => {
    const db = open.result
    if (!db.objectStoreNames.contains(store)) { db.close(); resolve(undefined); return }
    const s = db.transaction(store).objectStore(store)
    const req = key === undefined ? s.getAll() : s.get(key)
    req.onsuccess = () => { db.close(); resolve(req.result) }
    req.onerror = () => reject(req.error)
  }
  open.onerror = () => reject(open.error)
}), [store, key])

/**
 * A real JPEG with a GPS block, as a phone camera writes it: a canvas-encoded picture
 * with an Exif segment holding GPSLatitudeRef spliced in after the start marker.
 */
const geotaggedJpeg = page => page.evaluate(async () => {
  const c = document.createElement('canvas'); c.width = 64; c.height = 48
  const ctx = c.getContext('2d'); ctx.fillStyle = '#c63'; ctx.fillRect(0, 0, 64, 48)
  const plain = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg'))).arrayBuffer())
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8,
    0, 1, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0,   // IFD0: pointer to the GPS IFD
    0, 1, 0, 1, 0, 2, 0, 0, 0, 2, 0x4e, 0, 0, 0, 0, 0, 0, 0]       // GPS IFD: latitude ref "N"
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]
  const app1 = [0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload]
  return [0xff, 0xd8, ...app1, ...plain.slice(2)]
})
/** Bytes of every stored photo, read inside the page because Blobs do not cross to Node. */
const photoBytes = page => page.evaluate(() => new Promise(resolve => {
  const open = indexedDB.open('vision-2027')
  open.onsuccess = () => {
    const req = open.result.transaction('photos').objectStore('photos').getAll()
    req.onsuccess = async () => {
      open.result.close()
      resolve(await Promise.all(req.result.map(async p => [...new Uint8Array(await p.blob.arrayBuffer())])))
    }
  }
}))
const hasExif = bytes => Buffer.from(bytes).includes(Buffer.from('Exif\0\0'))

async function sample(page) {
  await page.goto(URL)
  await page.click('[data-choice=sample]')
  await saved(page)
}
const saved = page => page.waitForFunction(() => {
  const text = document.querySelector('output')?.textContent ?? ''
  return /saved/i.test(text) && !/not saved/i.test(text)
})
/** Leaves a goal page and waits until the board is showing again. */
const back = async page => { await page.click('.detailbar > a'); await page.locator('#detail').waitFor({state: 'hidden'}) }
const clearOutput = page => page.evaluate(() => { document.querySelector('output').textContent = '' })
const tileNames = page => page.evaluate(() => [...document.querySelectorAll('.tile')].map(t => t.getAttribute('aria-label')))

/** Adds a goal through the editor. */
async function addGoal(page, {title, kind, file, alt, private: isPrivate}) {
  if (!(await page.locator('body.editing').count())) await page.click('#edit')
  await page.click('#add')
  await page.fill('#goal-caption', title)
  if (kind) await page.selectOption('#goal-kind', kind)
  if (alt) await page.fill('#goal-alt', alt)
  if (isPrivate) await page.check('.goal-editor-private input')
  await page.setInputFiles('.goal-editor input[type=file]', file)
  await page.waitForFunction(() => /Photo ready/.test(document.querySelector('.goal-editor [role=status]')?.textContent ?? ''))
  await clearOutput(page)
  await page.click('.goal-editor-save')
  await saved(page)
}

async function scenario(name, run, options = {}) {
  const context = await browser.newContext({viewport: {width: 1280, height: 860}, acceptDownloads: true, ...options})
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('request', r => { if (!/^(http:\/\/127\.0\.0\.1:4278\/|blob:|data:)/.test(r.url())) errors.push('external request ' + r.url()) })
  try {
    await run(page, context)
    assert.deepEqual(errors, [], name + ': page errors')
    console.log('✓', name)
  } finally { await context.close() }
}

try {
  await scenario('D8 onboarding: an empty start is remembered and never reseeded', async page => {
    await page.goto(URL)
    await page.locator('.onboarding h2').waitFor()
    assert(await page.locator('.onboarding h2').evaluate(el => el === document.activeElement), 'heading focused')
    assert(await page.isHidden('#edit'))
    assert(await page.isVisible('#settings'), 'settings stays reachable for restoring a backup')
    await page.click('[data-choice=blank]')
    await saved(page)
    assert.equal(await page.locator('.tile').count(), 0)
    assert(await page.isVisible('.empty-board'))
    await page.reload()
    await page.locator('#restore').waitFor()
    assert.equal(await page.locator('.onboarding').count(), 0, 'no onboarding again')
    assert.equal(await page.locator('.tile').count(), 0, 'not reseeded')
  })

  await scenario('D8 "Add my first goal" opens the editor', async page => {
    await page.goto(URL)
    await page.click('[data-choice=first]')
    await page.locator('.goal-editor').waitFor()
    assert(await page.evaluate(() => document.activeElement?.id === 'goal-caption'))
  })

  await scenario('DB5 DB4 DB6 DB1 P3 two goals of one kind stay separate; uploads are stripped Blobs', async page => {
    await sample(page)
    const geo = Buffer.from(await geotaggedJpeg(page))
    assert(hasExif(geo), 'fixture carries Exif GPS')
    const geoFile = join(scratch, 'geotagged.jpg')
    await writeFile(geoFile, geo)
    await addGoal(page, {title: 'Second career goal', kind: 'career', file: geoFile})
    await addGoal(page, {title: 'Third career goal', kind: 'career', file: 'public/2.png'})
    const added = (await read(page, 'goals')).filter(g => g.title.endsWith('career goal')).sort((x, y) => x.title.localeCompare(y.title))
    assert.equal(added.length, 2)
    assert(added.every(g => g.category === 'career' && g.photo.kind === 'stored' && g.createdAt > 0))
    // Uploaded photos are Blobs with location and camera details removed.
    const photos = await photoBytes(page)
    assert.equal(photos.length, 2)
    for (const bytes of photos) {
      assert.deepEqual(bytes.slice(0, 2), [0xff, 0xd8])
      assert(!hasExif(bytes), 'no Exif in the stored photo')
    }
    // Separate pages, notes and albums for each career goal.
    await page.click('#edit')
    const [a, b] = added
    await page.goto(URL + '#/' + a.id)
    await page.locator('#notes').waitFor()
    assert.equal(await page.textContent('#detail h1'), 'Second career goal')
    assert.equal(await page.locator('.photos button').count(), 4, 'career album')
    await page.fill('#notes', 'Notes for A'); await page.locator('#notes').blur()
    await saved(page)
    await page.goto(URL + '#/' + b.id)
    await page.locator('#notes').waitFor()
    assert.equal(await page.textContent('#detail h1'), 'Third career goal')
    assert.equal(await page.inputValue('#notes'), '')
    // DB4: tick two steps, move one, delete another; the right boxes stay ticked after reload.
    const rows = page.locator('.milestones .row:has(label)')
    const label = i => rows.nth(i).locator('label span').textContent()
    const [first, second, third] = [await label(0), await label(1), await label(2)]
    await rows.nth(0).locator('input[type=checkbox]').check()
    await rows.nth(2).locator('input[type=checkbox]').check()
    await page.getByRole('button', {name: 'Move down: ' + first, exact: true}).click()
    await clearOutput(page)
    await page.getByRole('button', {name: 'Remove ' + second, exact: true}).click()
    await page.waitForFunction(t => document.querySelector('output')?.textContent === `Removed: ${t}. Saved`, second)
    await page.reload()
    await page.locator('#notes').waitFor()
    const state = await rows.evaluateAll(r => r.map(x => [x.querySelector('label span').textContent, x.querySelector('input').checked]))
    assert.deepEqual(state.slice(0, 2), [[first, true], [third, true]])
    assert(state.slice(2).every(([, done]) => !done))
    const ticked = (await read(page, 'milestones')).filter(m => m.goalId === b.id && m.done)
    assert.equal(ticked.length, 2)
    assert(ticked.every(m => m.doneAt > 0), 'completion times recorded')
    // Unticking clears the completion time (DB6).
    await clearOutput(page)
    await rows.nth(0).locator('input[type=checkbox]').uncheck()
    await page.waitForFunction(() => /^Not done: .*Saved$/.test(document.querySelector('output')?.textContent ?? ''))
    const unticked = (await read(page, 'milestones')).find(m => m.goalId === b.id && m.text === first)
    assert.deepEqual([unticked.done, unticked.doneAt], [false, null])
    await page.goto(URL + '#/' + a.id)
    await page.locator('#notes').waitFor()
    assert.equal(await page.inputValue('#notes'), 'Notes for A')
    // DB1: deleting a goal removes its photo at the next start, and only that one.
    await page.click('.detailbar > a')
    await page.click('#edit')
    await page.locator(`.tile[data-goal="${a.id}"]`).click()
    await page.getByText('Remove this goal', {exact: true}).click()
    await clearOutput(page)
    await page.getByRole('button', {name: 'Remove goal'}).click()
    await saved(page)
    await page.reload()
    await page.locator('.tile').first().waitFor()
    await page.waitForFunction(async () => {
      const db = await new Promise(r => { const o = indexedDB.open('vision-2027'); o.onsuccess = () => r(o.result) })
      const n = await new Promise(r => { const q = db.transaction('photos').objectStore('photos').count(); q.onsuccess = () => r(q.result) })
      db.close(); return n === 1
    })
    assert.equal((await read(page, 'photos'))[0].id, (await read(page, 'goals', b.id)).photo.id)
  })

  await scenario('P3 a photo is refused when its metadata cannot be confirmed removed', async page => {
    await sample(page)
    // Simulate an encoder that keeps Exif: the app must refuse, not claim success. The
    // page-side encoder is used here; the background worker's output is checked the same way.
    await page.evaluate(() => {
      delete window.OffscreenCanvas
      const toBlob = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function (cb, type, q) {
        toBlob.call(this, async blob => {
          const bytes = new Uint8Array(await blob.arrayBuffer())
          const exif = new Uint8Array([0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 0, 0])
          cb(new Blob([bytes.slice(0, 2), exif, bytes.slice(2)], {type}))
        }, type, q)
      }
    })
    await page.click('#edit')
    await page.click('#add')
    await page.fill('#goal-caption', 'Leaky')
    await page.setInputFiles('.goal-editor input[type=file]', 'public/2.png')
    await page.waitForFunction(() => /could not be removed/.test(document.querySelector('.goal-editor-error')?.textContent ?? ''))
    assert.doesNotMatch(await page.textContent('.goal-editor [role=status]'), /ready/)
    await page.click('.goal-editor-save')
    assert.match(await page.textContent('.goal-editor-error'), /Choose a photo/)
  })

  await scenario('DB7 RP03 a backup restores every field in a clean profile; bad files change nothing', async page => {
    await sample(page)
    await addGoal(page, {title: 'Sail solo', file: 'public/2.png', alt: 'A small boat on calm water'})
    await page.click('#edit')
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    await page.locator('.milestones input[type=checkbox]').nth(1).check()
    await page.fill('#notes', 'Private reflections'); await page.locator('#notes').blur()
    await saved(page)
    await page.click('.detailbar > a')
    await page.click('#settings')
    await page.click('.settings-check input') // high contrast, so settings round-trip too
    const [backup] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', {name: 'Download backup'}).click()])
    const file = join(scratch, 'board.vision')
    await backup.saveAs(file)
    const before = await tileNames(page)
    // A malformed backup is rejected without writing anything.
    const bad = JSON.parse(await readFile(file, 'utf8'))
    bad.goals[0].x = 999
    const badFile = join(scratch, 'bad.vision')
    await writeFile(badFile, JSON.stringify(bad))
    await page.setInputFiles('.settings-file input', badFile)
    await page.waitForFunction(() => /damaged.*Nothing was changed/.test(document.querySelector('.settings-status')?.textContent ?? ''))
    assert(await page.isHidden('.settings-preview'))
    await page.click('.settings-close')
    assert.deepEqual(await tileNames(page), before)

    // Restore into a brand-new profile, straight from the onboarding screen.
    const fresh = await browser.newContext({viewport: {width: 1280, height: 860}})
    try {
      const other = await fresh.newPage()
      await other.goto(URL)
      await other.locator('.onboarding').waitFor()
      await other.click('#settings')
      await other.setInputFiles('.settings-file input', file)
      await other.locator('.settings-preview').waitFor()
      assert.match(await other.textContent('.settings-preview'), /5 goals, \d+ milestones, 1 notes and 1 photos/)
      await other.getByRole('button', {name: 'Replace my board'}).click()
      await other.waitForFunction(() => /restored/.test(document.querySelector('.settings-status')?.textContent ?? ''))
      await other.click('.settings-close')
      assert.deepEqual(await tileNames(other), before)
      assert(await other.evaluate(() => document.documentElement.classList.contains('high-contrast')))
      const img = other.locator('.tile').last().locator('img')
      await img.evaluate(el => el.decode())
      assert(await img.evaluate(el => el.naturalWidth > 0), 'restored photo decodes')
      await other.goto(URL + '#/career')
      await other.locator('#notes').waitFor()
      assert.equal(await other.inputValue('#notes'), 'Private reflections')
      assert(await other.locator('.milestones input[type=checkbox]').nth(1).isChecked())
      assert.equal((await read(other, 'goals')).find(g => g.title === 'Sail solo').alt, 'A small boat on calm water')
    } finally { await fresh.close() }
  })

  await scenario('P1 P4 private goals stay out of every export unless included; text lists photo descriptions only', async page => {
    await sample(page)
    await addGoal(page, {title: 'Secret plan', file: 'public/2.png', alt: 'A locked diary', private: true})
    // Reorder by keyboard: the private goal moves to the front.
    await page.locator('.tile').last().focus()
    for (let i = 0; i < 4; i++) { await clearOutput(page); await page.keyboard.press('Alt+ArrowLeft'); await saved(page) }
    assert.match((await tileNames(page))[0], /^Secret plan.*private/)
    await page.click('#edit')
    await page.click('#export')
    await page.waitForSelector('.export-download:enabled')
    const boxes = page.locator('.export-goal input')
    assert.deepEqual(await boxes.evaluateAll(b => b.map(x => x.checked)), [false, true, true, true, true])
    assert.match(await page.textContent('.export-goal'), /\(private\)/)
    const [text] = await Promise.all([page.waitForEvent('download'), page.click('.export-description')])
    const body = await readFile(await text.path(), 'utf8')
    assert(!body.includes('Secret plan') && !body.includes('locked diary'), 'private goal left out')
    // Every format keeps it out; social formats start with nothing selected.
    for (const i of ['1', '2', '3', '4', '5']) {
      await page.selectOption('#export-format', i)
      assert.equal(await boxes.first().isChecked(), false, 'still excluded in format ' + i)
    }
    // Including it is an explicit choice for this export only.
    await page.selectOption('#export-format', '0')
    await boxes.first().check()
    await page.waitForSelector('.export-download:enabled')
    const [text2] = await Promise.all([page.waitForEvent('download'), page.click('.export-description')])
    const body2 = await readFile(await text2.path(), 'utf8')
    assert(body2.includes('• Secret plan\n  Photo: A locked diary'), body2)
    await page.keyboard.press('Escape')
    await page.click('#export')
    await page.waitForSelector('.export-download:enabled')
    assert.equal(await boxes.first().isChecked(), false, 'the choice is forgotten')
    await page.keyboard.press('Escape')
    // The goal wallpaper of a private goal needs the same explicit choice.
    await page.locator('.tile').first().click()
    await page.locator('#detail h1').waitFor()
    assert.equal(await page.getAttribute('.hero img', 'alt'), 'A locked diary')
    await page.fill('#notes', 'Never exported'); await page.locator('#notes').blur()
    await page.click('.goal-wallpaper')
    await page.waitForFunction(() => /private/.test(document.querySelector('.export-status')?.textContent ?? ''))
    assert(await page.isDisabled('.export-download'))
    await page.check('.export-goal input')
    await page.waitForSelector('.export-download:enabled')
    const [text3] = await Promise.all([page.waitForEvent('download'), page.click('.export-description')])
    const body3 = await readFile(await text3.path(), 'utf8')
    assert(body3.startsWith('Secret plan\n  Photo: A locked diary') && !body3.includes('Never exported'), body3)
  })

  await scenario('P5 D4 moves are announced once with focus kept; rings show progress', async page => {
    await sample(page)
    const ring = i => page.locator('.tile').nth(i).locator('.ring')
    assert.equal(await ring(0).getAttribute('data-state'), 'zero')
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    const boxes = page.locator('.milestones input[type=checkbox]')
    const total = await boxes.count()
    assert.equal(await ring(0).textContent(), `0/${total}`)
    await boxes.nth(0).check()
    await back(page)
    assert.equal(await ring(0).getAttribute('data-state'), 'part')
    assert.equal(await ring(0).textContent(), `1/${total}`)
    assert.match((await tileNames(page))[0], new RegExp(`1 of ${total} milestones done`))
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    for (let i = 1; i < total; i++) await boxes.nth(i).check()
    await back(page)
    assert.equal(await ring(0).getAttribute('data-state'), 'full')
    assert(await page.locator('.tile').first().evaluate(t => t.classList.contains('complete')))
    await page.goto(URL + '#/exams')
    await page.locator('#notes').waitFor()
    const remove = page.locator('.milestones .row button[aria-label^=Remove]')
    while (await remove.count()) await remove.first().click()
    await back(page)
    assert.equal(await ring(3).getAttribute('data-state'), 'none')
    // Reduced motion: the completed glow is static.
    await page.emulateMedia({reducedMotion: 'reduce'})
    assert.equal(await page.locator('.tile.complete').evaluate(t => getComputedStyle(t, '::after').animationName), 'none')
    // Keyboard move: one announcement naming the goal and position; focus stays on it.
    await page.click('#edit')
    const announcements = []
    await page.exposeFunction('__announce', text => announcements.push(text))
    await page.evaluate(() => new MutationObserver(() => { const t = document.querySelector('output').textContent; if (t) window.__announce(t) })
      .observe(document.querySelector('output'), {childList: true, characterData: true, subtree: true}))
    await page.locator('.tile').first().focus()
    await page.keyboard.press('Alt+ArrowRight')
    await saved(page)
    await page.waitForTimeout(200)
    assert.deepEqual(announcements, ['My first tech job moved to position 2 of 4. Saved on this device'])
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.goal), '0')
    await page.click('#undo')
    await page.waitForFunction(() => /undone/.test(document.querySelector('output')?.textContent ?? ''))
    assert.equal(await page.locator('.tile').first().getAttribute('data-goal'), '0')
    // At the edge nothing moves and nothing is announced.
    announcements.length = 0
    await page.locator('.tile').first().focus()
    await page.keyboard.press('Alt+ArrowLeft')
    await page.waitForTimeout(200)
    assert.deepEqual(announcements, [])
  })

  await scenario('A11y milestone actions announce what changed and keep focus in place', async page => {
    await sample(page)
    await page.goto(URL + '#/exams')
    await page.locator('#notes').waitFor()
    const rows = page.locator('.milestones .row:has(label)')
    const label = i => rows.nth(i).locator('label span').textContent()
    const [first, second] = [await label(0), await label(1)]
    await clearOutput(page)
    await rows.nth(0).locator('input[type=checkbox]').check()
    await page.waitForFunction(t => document.querySelector('output')?.textContent === `Done: ${t}. Saved`, first)
    await clearOutput(page)
    await page.getByRole('button', {name: 'Move down: ' + first, exact: true}).click()
    const total = await rows.count()
    await page.waitForFunction(([t, n]) => document.querySelector('output')?.textContent === `${t} moved to position 2 of ${n}. Saved`, [first, total])
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Move down: ' + first)
    // Moving to the top hides "up", so focus goes to "down" on the same step.
    await page.getByRole('button', {name: 'Move up: ' + first, exact: true}).click()
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Move down: ' + first)
    // Removing focuses the step that took its place.
    await clearOutput(page)
    await page.getByRole('button', {name: 'Remove ' + first, exact: true}).click()
    await page.waitForFunction(t => document.querySelector('output')?.textContent === `Removed: ${t}. Saved`, first)
    assert.equal(await page.evaluate(() => document.activeElement?.closest('label')?.textContent), second)
    // Edit mode shows how to move goals, and tiles point to that help.
    await page.click('.detailbar > a')
    await page.click('#edit')
    assert(await page.isVisible('#edit-hint'))
    assert.equal(await page.locator('.tile').first().getAttribute('aria-describedby'), 'edit-hint')
  })

  await scenario('P6 DB8 display settings persist; storage use and protection are explained', async page => {
    await sample(page)
    await page.click('#settings')
    await page.waitForFunction(() => /Using/.test(document.querySelector('.settings-dialog')?.textContent ?? ''))
    const text = await page.textContent('.settings-dialog')
    assert.match(text, /Protected|Not protected|cannot protect/)
    await page.waitForFunction(() => /Stored now: 4 goals/.test(document.querySelector('.settings-dialog')?.textContent ?? ''))
    await clearOutput(page)
    await page.click('.settings-check input')
    assert.equal(await page.textContent('.settings-status'), 'High contrast on.')
    await page.check('input[name=text-scale][value="1.5"]')
    assert.equal(await page.textContent('.settings-status'), 'Text size: Largest.')
    await page.waitForFunction(async () => {
      const db = await new Promise(r => { const o = indexedDB.open('vision-2027'); o.onsuccess = () => r(o.result) })
      const s = await new Promise(r => { const q = db.transaction('meta').objectStore('meta').get('settings'); q.onsuccess = () => r(q.result) })
      db.close(); return s?.textScale === 1.5 && s.contrast
    })
    await page.click('.settings-close')
    assert(await page.evaluate(() => document.activeElement?.id === 'settings'), 'focus returns to Settings')
    await page.reload()
    await page.locator('.tile').first().waitFor()
    assert(await page.evaluate(() => document.documentElement.classList.contains('high-contrast')))
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--text-scale')), '1.5')
    for (const [w, h] of [[640, 430], [320, 700]]) { // 200% zoom of 1280×860, and a narrow phone
      await page.setViewportSize({width: w, height: h})
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `board fits at ${w}px`)
      await page.goto(URL + '#/career')
      await page.locator('#notes').waitFor()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `goal page fits at ${w}px`)
      await page.click('.detailbar > a')
    }
  })

  await scenario('P8 delete all data: cancel once, then confirm; nothing private remains', async page => {
    await sample(page)
    await addGoal(page, {title: 'Very private', file: 'public/2.png'})
    await page.click('#edit')
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    await page.fill('#notes', 'Diary entry')
    await page.click('.detailbar > a')
    await page.click('#settings')
    await page.getByRole('button', {name: 'Delete all data…'}).click()
    assert(await page.evaluate(() => document.activeElement?.textContent === 'Keep my data'), 'safe choice focused')
    await page.getByRole('button', {name: 'Keep my data'}).click()
    assert.match(await page.textContent('.settings-status'), /Nothing was deleted/)
    assert.equal((await read(page, 'goals')).length, 5)
    await page.getByRole('button', {name: 'Delete all data…'}).click()
    await page.getByRole('button', {name: 'Delete everything'}).click()
    await page.locator('.onboarding').waitFor()
    for (const store of ['goals', 'milestones', 'notes', 'photos', 'meta', 'board']) assert.deepEqual(await read(page, store), [], store + ' empty')
    assert.equal(await page.evaluate(() => localStorage.length), 0)
    await page.reload()
    await page.locator('.onboarding').waitFor()
    assert.equal(await page.locator('.tile').count(), 0)
  })
  console.log('Wave 2 feature checks passed')
} finally { await browser.close() }
