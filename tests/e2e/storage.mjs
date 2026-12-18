// Storage acceptance checks that need a real browser. Wave 1: debounced saves (I3), deep
// links and focus (I4), unreadable data recovery (P10), save failures and retry (DB12),
// local font (D3). Wave 2: upgrade from version 1 (DB3), interrupted upgrade, separate
// stores and rollback (DB2). Every scenario runs in a fresh browser context with
// synthetic data only.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const URL = 'http://127.0.0.1:4278/'
const browser = await chromium.launch({channel: 'chrome'})

/**
 * Logs every write by store name and can make writes fail like a full disk:
 * __fail = true fails every write, __fail = 'milestones' fails only that store.
 */
function instrument() {
  window.__writes = []
  window.__fail = false
  for (const method of ['put', 'delete', 'clear']) {
    const original = IDBObjectStore.prototype[method]
    IDBObjectStore.prototype[method] = function (...args) {
      if (window.__fail === true || window.__fail === this.name) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      window.__writes.push(this.name)
      return original.apply(this, args)
    }
  }
}

/** Reads a store straight from IndexedDB, bypassing the app: one key, or every record. */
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

/** An empty page on the app's origin, so IndexedDB can be prepared before the app runs. */
async function openSeedPage(page) {
  await page.route(URL + 'seed', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><title>seed</title>'}))
  await page.goto(URL + 'seed')
}

/** Writes a version 1 board before the app ever opens, as version 1 left it. */
async function seedLegacy(page, value) {
  await openSeedPage(page)
  await page.evaluate(value => new Promise((resolve, reject) => {
    const open = indexedDB.open('vision-2027', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('board')
    open.onsuccess = () => {
      const tx = open.result.transaction('board', 'readwrite')
      tx.objectStore('board').put(value, 'current')
      tx.oncomplete = () => { open.result.close(); resolve() }
      tx.onerror = () => reject(tx.error)
    }
  }), value)
}

/** A real, decodable JPEG as version 1 stored uploads: a base64 data URL. */
const jpegDataUrl = page => page.evaluate(() => {
  const c = document.createElement('canvas'); c.width = 40; c.height = 30
  const ctx = c.getContext('2d'); ctx.fillStyle = '#2a6'; ctx.fillRect(0, 0, 40, 30)
  return c.toDataURL('image/jpeg', 0.9)
})

/** Starts from the sample board and waits until it is saved. */
async function sample(page, hash = '') {
  await page.goto(URL)
  await page.click('[data-choice=sample]')
  await page.waitForFunction(() => /saved/i.test(document.querySelector('output')?.textContent ?? ''))
  if (hash) { await page.goto(URL + hash); await page.locator('#detail h1').waitFor() }
}

const output = page => page.textContent('output')
const writesTo = (page, store) => page.evaluate(store => window.__writes.filter(s => s === store).length, store)

async function scenario(name, run) {
  const context = await browser.newContext({viewport: {width: 1280, height: 860}, acceptDownloads: true})
  await context.addInitScript(instrument)
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => { if (!/^(http:\/\/127\.0\.0\.1:4278\/|blob:|data:)/.test(r.url())) errors.push('external request ' + r.url()) })
  try {
    await run(page)
    assert.deepEqual(errors, [], name + ': page errors')
    console.log('✓', name)
  } finally { await context.close() }
}

try {
  await scenario('I3 DB2 rapid typing is coalesced, writes only the notes record, and survives navigation and reload', async page => {
    await sample(page, '#/career')
    await page.evaluate(() => { window.__writes = [] })
    const text = 'Week one: finished the portfolio README, booked a mock interview for Friday'
    await page.locator('#notes').pressSequentially(text, {delay: 5})
    await page.click('.detailbar > a') // navigate away at once
    await page.waitForFunction(async text => {
      const db = await new Promise(r => { const o = indexedDB.open('vision-2027'); o.onsuccess = () => r(o.result) })
      const note = await new Promise(r => { const q = db.transaction('notes').objectStore('notes').get('0'); q.onsuccess = () => r(q.result) })
      db.close()
      return note?.text === text
    }, text)
    const writes = await page.evaluate(() => window.__writes)
    assert(writes.length >= 1 && writes.length <= 3, `expected 1–3 writes for ${text.length} keystrokes, got ${writes.length}`)
    assert.deepEqual([...new Set(writes)], ['notes'], 'a note edit touches only its record')
    await page.reload()
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    assert.equal(await page.inputValue('#notes'), text)
  })

  await scenario('I3 the last keystroke is saved when the page closes mid-debounce', async page => {
    await sample(page, '#/family')
    await page.locator('#notes').fill('Game night on Saturday')
    await page.locator('#notes').press('End')
    await page.keyboard.type('!')
    await page.reload() // pagehide flushes the waiting change
    await page.locator('#notes').waitFor()
    assert.equal(await page.inputValue('#notes'), 'Game night on Saturday!')
  })

  await scenario('A11y autosave while typing is silent; leaving the field confirms the save', async page => {
    await sample(page, '#/career')
    await page.evaluate(() => { window.__writes = []; document.querySelector('output').textContent = '' })
    await page.locator('#notes').fill('Quiet draft')
    await page.waitForFunction(() => window.__writes.length > 0) // the debounced write happened
    await page.waitForTimeout(200)
    assert.equal(await output(page), '', 'no announcement while typing')
    await page.locator('#notes').fill('Quiet draft, finished')
    await page.locator('#notes').blur()
    await page.waitForFunction(() => /saved/i.test(document.querySelector('output')?.textContent ?? ''))
  })

  await scenario('I4 deep links refresh, and returning focuses the goal you left', async page => {
    await sample(page, '#/fitness')
    await page.reload()
    await page.locator('#detail h1').waitFor()
    assert.equal(await page.textContent('#detail h1'), 'Feel fitter')
    assert.equal(await page.title(), 'Fitness · 2027')
    await page.locator('.milestones input[type=checkbox]').nth(1).check()
    await page.click('.detailbar > a')
    await page.locator('.tile').first().waitFor()
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.goal), '2')
    await page.goBack()
    assert(await page.locator('.milestones input[type=checkbox]').nth(1).isChecked())
  })

  await scenario('DB3 a version 1 board upgrades with every field, keeps the original, and upgrades only once', async page => {
    await openSeedPage(page)
    const upload = await jpegDataUrl(page)
    const legacy = [
      {id: '0', title: 'My first tech job', src: '/0.png', x: 42, y: 50, done: [0, 2], notes: 'Portfolio first'},
      {id: '1', title: 'Laugh together', src: '/1.png', x: 50, y: 50, steps: ['Plan', 'Call', 'Plan'], done: [2]},
      {id: 'c0ffee-1', title: 'Learn to sail', src: upload, x: 10, y: 90, notes: 'Harbour course'},
    ]
    await seedLegacy(page, legacy)
    await page.goto(URL)
    await page.locator('.tile').nth(2).waitFor()
    assert.deepEqual(await page.locator('.tile .caption').allTextContents(), ['My first tech job', 'Laugh together', 'Learn to sail'])
    // The uploaded photo now comes from a stored Blob and still decodes.
    const img = page.locator('.tile').nth(2).locator('img')
    assert.match(await img.getAttribute('src'), /^blob:/)
    await img.evaluate(el => el.decode())
    assert.equal(await img.evaluate(el => el.naturalWidth), 40)
    assert.equal((await read(page, 'photos')).length, 1)
    // Notes, ticks on duplicate names and unknown history survive.
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    assert.equal(await page.inputValue('#notes'), 'Portfolio first')
    const boxes = page.locator('.milestones input[type=checkbox]')
    assert.deepEqual((await boxes.evaluateAll(b => b.map(x => x.checked))).slice(0, 3), [true, false, true])
    await page.goto(URL + '#/family')
    await page.locator('#notes').waitFor()
    assert.deepEqual(await page.locator('.milestones .row label span').allTextContents(), ['Plan', 'Call', 'Plan'])
    assert.deepEqual(await boxes.evaluateAll(b => b.map(x => x.checked)), [false, false, true])
    const goals = await read(page, 'goals')
    assert(goals.every(g => g.createdAt === null && g.updatedAt === null), 'no invented dates')
    assert.equal((await read(page, 'meta', 'schema')).migratedFrom, 1)
    // The version 1 record is never changed: it remains a rescue copy.
    assert.deepEqual(await read(page, 'board', 'current'), legacy)
    // A second start does not upgrade again.
    await page.click('.detailbar > a')
    await page.evaluate(() => { window.__writes = [] })
    await page.reload()
    await page.locator('.tile').nth(2).waitFor()
    await page.waitForTimeout(300)
    assert.deepEqual(await page.evaluate(() => window.__writes), [], 'no writes on a normal start')
    assert.equal((await read(page, 'goals')).length, 3)
  })

  await scenario('DB3 an interrupted upgrade rolls back, keeps the original, and succeeds next time', async page => {
    await seedLegacy(page, [{id: '0', title: 'Interrupted', src: '/0.png', x: 50, y: 50, notes: 'Keep me'}])
    await page.addInitScript(() => { if (!sessionStorage.getItem('second')) window.__fail = 'notes' })
    await page.goto(URL)
    await page.locator('.save-problem').waitFor()
    assert.match(await page.textContent('.save-problem'), /could not be upgraded/)
    assert.equal(await page.locator('.tile .caption').textContent(), 'Interrupted', 'the board still shows')
    assert.deepEqual(await read(page, 'goals'), [], 'nothing half-written')
    assert.equal(await read(page, 'meta', 'schema'), undefined)
    assert.equal((await read(page, 'board', 'current'))[0].notes, 'Keep me')
    await page.evaluate(() => sessionStorage.setItem('second', '1'))
    await page.reload()
    await page.locator('.tile').first().waitFor()
    assert(await page.isHidden('.save-problem'))
    assert.equal((await read(page, 'notes', '0')).text, 'Keep me')
  })

  await scenario('DB2 a failed multi-store change rolls back every store', async page => {
    await sample(page, '#/exams')
    const before = await read(page, 'goals', '3')
    await page.evaluate(() => { window.__fail = 'milestones' })
    // Adding the first own milestone writes the goal and its milestones together.
    await page.fill('.story form input', 'Book the exam hall')
    await page.click('.story form button')
    await page.locator('.save-problem').waitFor()
    assert.deepEqual(await read(page, 'goals', '3'), before, 'goal record unchanged')
    assert.deepEqual(await read(page, 'milestones'), [])
    await page.evaluate(() => { window.__fail = false })
    await page.getByRole('button', {name: 'Retry now'}).click()
    await page.waitForFunction(() => /safe again/.test(document.querySelector('output')?.textContent ?? ''))
    assert.equal((await read(page, 'goals', '3')).customMilestones, true)
    assert((await read(page, 'milestones')).some(m => m.text === 'Book the exam hall'))
  })

  await scenario('P10 an unreadable board is never overwritten and can be rescued by keyboard', async page => {
    const corrupt = [{id: '0', title: 'Readable goal', src: '/0.png', x: 50, y: 50}, {id: 'bad', title: 5, src: 'https://example.com/x.jpg'}]
    await seedLegacy(page, corrupt)
    await page.goto(URL)
    await page.locator('.recovery h2').waitFor()
    assert(await page.locator('.recovery h2').evaluate(el => el === document.activeElement), 'heading focused')
    assert(await page.isHidden('#edit'), 'editing hidden while recovering')
    await page.waitForTimeout(300)
    assert.deepEqual(await page.evaluate(() => window.__writes), [], 'no writes while recovering')
    // Keyboard only: Tab to the rescue button and press Enter.
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Download rescue file')
    const [rescue] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')])
    assert.deepEqual(JSON.parse(await readFile(await rescue.path(), 'utf8')), corrupt)
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Continue with 1 readable goal')
    await page.keyboard.press('Enter')
    await page.locator('.tile').first().waitFor()
    assert.equal(await page.locator('.tile').count(), 1)
    assert.deepEqual(await read(page, 'board', 'current'), corrupt, 'the unreadable original is kept')
    assert.equal((await read(page, 'goals')).length, 1)
    await page.reload()
    await page.locator('.tile').first().waitFor()
    assert(await page.isHidden('.recovery'), 'recovery does not come back')
  })

  await scenario('DB1 the photo of a goal that cannot be read is never deleted', async page => {
    await sample(page)
    await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('vision-2027')
      open.onsuccess = () => {
        const tx = open.result.transaction(['goals', 'photos'], 'readwrite')
        tx.objectStore('photos').put({id: 'p-keep', blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff])], {type: 'image/jpeg'}), createdAt: null})
        tx.objectStore('photos').put({id: 'p-orphan', blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff])], {type: 'image/jpeg'}), createdAt: null})
        // A goal from a future version, say: its crop is out of today's range.
        tx.objectStore('goals').put({id: 'future', title: 'From the future', category: 'personal', photo: {kind: 'stored', id: 'p-keep'},
          x: 999, y: 50, alt: '', private: false, createdAt: null, updatedAt: null, customMilestones: false})
        tx.oncomplete = () => { open.result.close(); resolve() }
        tx.onerror = () => reject(tx.error)
      }
    }))
    await page.reload()
    await page.waitForFunction(() => /could not be read and was left untouched/.test(document.querySelector('output')?.textContent ?? ''))
    await page.waitForFunction(async () => {
      const db = await new Promise(r => { const o = indexedDB.open('vision-2027'); o.onsuccess = () => r(o.result) })
      const keys = await new Promise(r => { const q = db.transaction('photos').objectStore('photos').getAllKeys(); q.onsuccess = () => r(q.result) })
      db.close(); return keys.join() === 'p-keep'
    })
    assert.equal((await read(page, 'goals', 'future')).title, 'From the future', 'unreadable goal left untouched')
  })

  await scenario('P10 damaged photo data in a version 1 board opens recovery instead of failing', async page => {
    await seedLegacy(page, [{id: '0', title: 'Readable', src: '/0.png', x: 50, y: 50}, {id: 'x1', title: 'Broken photo', src: 'data:image/jpeg;base64,AAA====', x: 50, y: 50}])
    await page.goto(URL)
    await page.locator('.recovery h2').waitFor()
    assert.match(await page.textContent('.recovery'), /Continue with 1 readable goal/)
  })

  await scenario('DB12 a full disk shows the failure, retries the newest draft only, and confirms after commit', async page => {
    await sample(page, '#/exams')
    await page.evaluate(() => { window.__fail = true })
    await page.locator('#notes').fill('Draft one')
    await page.locator('#notes').blur()
    await page.locator('.save-problem').waitFor()
    assert.match(await page.textContent('.save-problem'), /out of storage space/)
    assert.match(await output(page), /Not saved/)
    assert(!(await output(page)).includes('Saved on'), 'never reports a failed write as saved')
    await page.locator('#notes').fill('Draft two, the newest')
    await page.locator('#notes').blur()
    // The toast stacks above the bar instead of covering it.
    const [bar, toast] = await Promise.all(['.save-problem', 'output'].map(s => page.locator(s).boundingBox()))
    assert(toast.y + toast.height <= bar.y + 1, 'toast sits above the bar')
    // A failed manual retry keeps focus on Retry and is announced again.
    await page.getByRole('button', {name: 'Retry now'}).focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => /Still not saved/.test(document.querySelector('output')?.textContent ?? ''))
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Retry now', 'focus kept')
    await page.evaluate(() => { window.__fail = false; window.__writes = [] })
    await page.getByRole('button', {name: 'Retry now'}).click()
    // Wait for the recovery message itself; "Still not saved" would also match /saved/.
    await page.waitForFunction(() => /safe again/.test(document.querySelector('output')?.textContent ?? ''))
    assert(await page.isHidden('.save-problem'))
    assert.equal(await writesTo(page, 'notes'), 1, 'one retry write')
    assert.equal((await read(page, 'notes', '3')).text, 'Draft two, the newest')
  })

  await scenario('DB12 a backup copy is offered while saving fails', async page => {
    await sample(page, '#/career')
    await page.evaluate(() => { window.__fail = true })
    await page.locator('.milestones input[type=checkbox]').first().check()
    await page.locator('.save-problem').waitFor()
    const [copy] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', {name: 'Download a copy'}).click()])
    assert.match(copy.suggestedFilename(), /\.vision$/)
    const data = JSON.parse(await readFile(await copy.path(), 'utf8'))
    assert.equal(data.format, 'vision-board-backup')
    assert.deepEqual(data.milestones.filter(m => m.goalId === '0').map(m => m.done).slice(0, 2), [true, false])
  })

  await scenario('D3 the bundled font renders offline in the interface and exports', async page => {
    await page.context().route(url => !url.href.startsWith(URL), route => route.abort())
    await sample(page)
    await page.evaluate(() => document.fonts.ready)
    assert(await page.evaluate(() => document.fonts.check('italic 800 40px "Plus Jakarta Sans Variable"')), 'display face loaded')
    assert(await page.evaluate(() => document.fonts.check('500 16px "Plus Jakarta Sans Variable"')), 'text face loaded')
    assert.match(await page.locator('body').evaluate(el => getComputedStyle(el).fontFamily), /Plus Jakarta Sans Variable/)
    await page.click('#export')
    await page.waitForSelector('.export-download:enabled')
  })
  console.log('Storage and recovery checks passed')
} finally { await browser.close() }
