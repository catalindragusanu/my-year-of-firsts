// P2 app lock and encrypted notes in a real browser: raw storage, backups and
// localStorage never hold note text; wrong credentials are refused and slowed; the board
// relocks after a time away; the recovery code sets a new passphrase; a restored backup
// stays encrypted. Synthetic notes only.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const URL = 'http://127.0.0.1:4278/'
const browser = await chromium.launch({channel: 'chrome'})
const SECRET = 'Synthetic secret: practise the interview with Alex'
const PASS = 'violet harbour lantern'

const announced = (page, pattern) => page.waitForFunction(([s, f]) => new RegExp(s, f).test(document.querySelector('output')?.textContent ?? ''), [pattern.source, pattern.flags])
const raw = page => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('vision-2027')
  open.onsuccess = () => {
    const tx = open.result.transaction(['notes', 'meta'])
    const notes = tx.objectStore('notes').getAll(), lock = tx.objectStore('meta').get('lock')
    tx.oncomplete = () => { open.result.close(); resolve({notes: notes.result, lock: lock.result}) }
    tx.onerror = () => reject(tx.error)
  }
}))
const local = page => page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))))

async function sample(page) {
  await page.goto(URL)
  await page.click('[data-choice=sample]')
  await announced(page, /saved/i)
}
async function writeNote(page, text = SECRET) {
  await page.goto(URL + '#/career')
  await page.locator('#notes').fill(text)
  await page.locator('#notes').blur()
  await announced(page, /saved/i)
}
/** Settings → Set a passphrase → save the code → turn on. Returns the recovery code. */
/** Back to the board, where the header with Settings shows. */
async function board(page) {
  await page.goto(URL)
  await page.locator('.tile').first().waitFor()
}
async function turnOn(page, {screen = false} = {}) {
  await board(page)
  await page.click('#settings')
  await page.click('.lock-settings button')
  const setup = page.locator('dialog.lock-setup')
  await setup.locator('input[type=password]').nth(0).fill(PASS)
  await setup.locator('input[type=password]').nth(1).fill(PASS)
  if (screen) await setup.locator('.lock-check', {hasText: 'Lock the screen'}).locator('input').check()
  await setup.locator('.lock-primary').click()
  const code = await page.locator('.lock-code-shown [aria-hidden=true]').textContent()
  assert.match(code, /^([A-Z2-9]{5}-){4}[A-Z2-9]{5}$/)
  assert(await page.isDisabled('dialog.lock-setup .lock-primary'), 'the lock waits for the code to be saved')
  await page.locator('dialog.lock-setup .lock-check input').check()
  await page.locator('dialog.lock-setup .lock-primary').click()
  await announced(page, /Lock on/)
  return code
}
async function unlockWith(page, passphrase = PASS) {
  await page.locator('dialog.lock-screen input[type=password]').fill(passphrase)
  await page.locator('dialog.lock-screen .lock-primary').click()
}

async function scenario(name, run) {
  const context = await browser.newContext({viewport: {width: 1280, height: 900}, colorScheme: 'dark', acceptDownloads: true})
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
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
  await scenario('P2 notes are encrypted at rest; the backup and localStorage hold no note text', async page => {
    await sample(page)
    await writeNote(page)
    const before = await raw(page)
    assert(before.notes.some(n => n.text === SECRET), 'plain text before the lock')
    const code = await turnOn(page)
    const after = await raw(page)
    assert.equal(after.notes.length, 1)
    assert.equal(after.notes[0].text, '')
    assert(after.notes[0].sealed?.iv && after.notes[0].sealed?.data)
    const stored = JSON.stringify(after)
    for (const secret of [SECRET, 'Alex', PASS, code, code.replace(/-/g, '')]) assert(!stored.includes(secret), 'stored data holds ' + secret)
    // Typing more is still sealed, and nothing goes to localStorage on page hide.
    await page.goto(URL + '#/career')
    await page.locator('#notes').fill(SECRET + ' twice')
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
    assert(!(await local(page)).includes('Synthetic'), 'no note text in localStorage')
    await page.locator('#notes').blur()
    await announced(page, /saved/i)
    assert(!JSON.stringify(await raw(page)).includes('Synthetic'))
    // The backup holds the sealed note and the lock, never the text.
    await board(page)
    await page.click('#settings')
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', {name: 'Download backup'}).click()])
    const backup = await readFile(await file.path(), 'utf8')
    assert(!backup.includes('Synthetic') && !backup.includes(PASS), 'no plain text in the backup')
    const parsed = JSON.parse(backup)
    assert(parsed.lock && parsed.notes[0].sealed, 'the backup keeps the encrypted note and its lock')
    assert.equal(parsed.notes[0].text, '')
    assert(!JSON.stringify(parsed.notes).includes('twice'))
  })

  await scenario('P2 locking hides notes and keeps them intact through other edits; wrong passphrases are refused and slowed', async page => {
    await sample(page)
    await writeNote(page)
    await turnOn(page)
    await page.click('#settings')
    await page.locator('.lock-settings button', {hasText: 'Lock now'}).click()
    await announced(page, /Locked\. Your notes are encrypted/)
    await page.goto(URL + '#/career')
    await page.locator('.notes-locked').waitFor()
    assert.equal(await page.locator('#notes').isHidden(), true)
    assert.equal(await page.inputValue('#notes'), '', 'no note text in the page while locked')
    const sealedBefore = (await raw(page)).notes[0].sealed
    // Other edits while locked leave the sealed note alone.
    await page.locator('.milestones input[type=checkbox]').first().check()
    await announced(page, /saved/i)
    assert.deepEqual((await raw(page)).notes[0].sealed, sealedBefore)
    // Wrong passphrases.
    await page.click('.notes-locked button')
    for (let i = 0; i < 5; i++) {
      await unlockWith(page, 'wrong passphrase ' + i)
      await page.waitForFunction(n => /not right/.test(document.querySelector('dialog.lock-screen .lock-status').textContent) && document.querySelector('dialog.lock-screen .lock-status').dataset.n !== String(n), i)
      await page.evaluate(n => { document.querySelector('dialog.lock-screen .lock-status').dataset.n = String(n) }, i)
    }
    await unlockWith(page)
    assert.match(await page.textContent('dialog.lock-screen .lock-status'), /Too many tries\. Wait 3\d seconds/)
    assert.equal(await page.locator('.notes-locked').count(), 1, 'still locked')
    await page.keyboard.press('Escape')
  })

  await scenario('P2 the correct passphrase opens the notes; the screen lock covers the board and returns after a time away', async (page, context) => {
    await page.clock.install()
    await sample(page)
    await writeNote(page)
    await turnOn(page, {screen: true})
    await page.goto(URL + '#/career')
    await page.reload()
    const screen = page.locator('dialog.lock-screen.lock-full')
    await screen.waitFor()
    assert.equal(await page.title(), 'Vision board', 'a neutral tab title')
    assert.equal(await page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('dialog')?.classList.contains('lock-full')), true)
    await page.keyboard.press('Escape')
    assert.equal(await screen.count(), 1, 'Escape does not open it')
    await unlockWith(page)
    await announced(page, /Unlocked\. 1 note decrypted/)
    await screen.waitFor({state: 'detached'})
    await page.locator('#notes').waitFor()
    assert.equal(await page.inputValue('#notes'), SECRET)
    // Five minutes away locks the screen and the notes again.
    await page.clock.fastForward(5 * 60_000 + 6_000)
    await screen.waitFor()
    assert.equal(await page.inputValue('#notes'), '', 'notes leave the page when it locks')
    await unlockWith(page)
    await screen.waitFor({state: 'detached'})
    await page.locator('#notes').waitFor()
    assert.equal(await page.inputValue('#notes'), SECRET)
    void context
  })

  await scenario('P2 the recovery code sets a new passphrase; the old one stops working', async page => {
    await sample(page)
    await writeNote(page)
    const code = await turnOn(page, {screen: true})
    await page.goto(URL + '#/career')
    await page.reload()
    await page.locator('dialog.lock-screen').waitFor()
    await page.click('dialog.lock-screen .lock-link')
    const recovery = page.locator('dialog.lock-screen', {hasText: 'Use your recovery code'})
    await recovery.locator('.lock-code').fill(code.toLowerCase().replace(/-/g, ' '))
    await recovery.locator('input[type=password]').nth(0).fill('a brand new passphrase')
    await recovery.locator('input[type=password]').nth(1).fill('a brand new passphrase')
    await recovery.locator('.lock-primary').click()
    await announced(page, /New passphrase saved/)
    await page.locator('#notes').waitFor()
    assert.equal(await page.inputValue('#notes'), SECRET)
    await page.reload()
    await page.locator('dialog.lock-screen').waitFor()
    await unlockWith(page)
    await page.waitForFunction(() => /not right/.test(document.querySelector('dialog.lock-screen .lock-status').textContent))
    await unlockWith(page, 'a brand new passphrase')
    await page.locator('dialog.lock-screen').waitFor({state: 'detached'})
    assert.equal(await page.inputValue('#notes'), SECRET)
  })

  await scenario('P2 an encrypted backup restores in a clean browser, locked, and opens with the passphrase', async page => {
    await sample(page)
    await writeNote(page)
    await turnOn(page)
    await page.click('#settings')
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', {name: 'Download backup'}).click()])
    const path = await file.path()
    const clean = await browser.newContext({viewport: {width: 1280, height: 900}, colorScheme: 'dark'})
    const other = await clean.newPage()
    try {
      await other.goto(URL)
      await other.locator('.onboarding').waitFor()
      await other.click('#settings')
      await other.setInputFiles('.settings-file input', path)
      await other.locator('.settings-preview').waitFor()
      assert.match(await other.textContent('.settings-preview'), /notes are encrypted/)
      await other.getByRole('button', {name: 'Replace my board'}).click()
      await other.waitForFunction(() => /restored/.test(document.querySelector('.settings-status')?.textContent ?? ''))
      await other.click('.settings-close')
      await other.goto(URL + '#/career')
      await other.locator('.notes-locked').waitFor()
      assert(!JSON.stringify(await raw(other)).includes('Synthetic'))
      await other.click('.notes-locked button')
      await unlockWith(other)
      await other.locator('#notes').waitFor()
      assert.equal(await other.inputValue('#notes'), SECRET)
    } finally { await clean.close() }
  })

  await scenario('P2 removing the lock stores notes as plain text again', async page => {
    await sample(page)
    await writeNote(page)
    await turnOn(page)
    await page.click('#settings')
    await page.locator('.lock-settings button', {hasText: 'Change passphrase'}).click()
    const setup = page.locator('dialog.lock-setup')
    await setup.locator('input[type=password]').first().fill(PASS)
    await setup.locator('.lock-danger').click()
    await setup.locator('.lock-danger').click()
    await announced(page, /Lock removed/)
    const after = await raw(page)
    assert.equal(after.lock, undefined)
    assert.equal(after.notes[0].text, SECRET)
    assert.equal(after.notes[0].sealed, undefined)
  })
  await scenario('P2 Escape, pressed again and again, never lifts the screen lock', async page => {
    await sample(page)
    await turnOn(page, {screen: true})
    await page.reload()
    const screen = page.locator('dialog.lock-screen.lock-full')
    await screen.waitFor()
    for (let i = 0; i < 4; i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(100) }
    assert(await screen.evaluate(d => d.open && d.matches(':modal')), 'the lock screen is still up')
    assert.equal(await page.title(), 'Vision board')
    await unlockWith(page)
    await screen.waitFor({state: 'detached'})
  })

  await scenario('P2 changing the lock while locked keeps every note, through later edits', async page => {
    await sample(page)
    await writeNote(page)
    await turnOn(page)
    await page.click('#settings')
    await page.locator('.lock-settings button', {hasText: 'Lock now'}).click()
    await announced(page, /Locked/)
    // While locked, turn note encryption off and the screen lock on.
    await page.click('#settings')
    await page.locator('.lock-settings button', {hasText: 'Change passphrase'}).click()
    const setup = page.locator('dialog.lock-setup')
    await setup.locator('input[type=password]').first().fill(PASS)
    await setup.locator('.lock-check', {hasText: 'Encrypt my notes'}).locator('input').uncheck()
    await setup.locator('.lock-check', {hasText: 'Lock the screen'}).locator('input').check()
    await setup.locator('.lock-primary').click()
    await announced(page, /Lock settings saved/)
    let stored = await raw(page)
    assert.equal(stored.notes.length, 1)
    assert.equal(stored.notes[0].text, SECRET, 'the note is stored readable, not lost')
    // A later edit to the same goal must not delete it.
    await page.goto(URL + '#/career')
    await page.locator('.milestones input[type=checkbox]').first().check()
    await announced(page, /saved/i)
    stored = await raw(page)
    assert.equal(stored.notes[0]?.text, SECRET)
  })

  await scenario('P2 with neither passphrase nor code, a screen lock gives way only to an empty board', async page => {
    await sample(page)
    await writeNote(page)
    await turnOn(page, {screen: true})
    await page.reload()
    await page.locator('dialog.lock-screen').waitFor()
    await page.click('dialog.lock-screen .lock-link')
    const recovery = page.locator('dialog.lock-screen', {hasText: 'Use your recovery code'})
    await recovery.locator('summary').click()
    const reset = recovery.locator('.lock-danger')
    assert.match(await reset.textContent(), /Delete everything/)
    await reset.click()
    assert.match(await recovery.locator('.lock-status').textContent(), /cannot be undone/)
    await reset.click()
    await page.locator('.onboarding').waitFor()
    const stored = await raw(page)
    assert.deepEqual([stored.notes.length, stored.lock], [0, undefined])
    const goalsLeft = await page.evaluate(() => new Promise(resolve => {
      const open = indexedDB.open('vision-2027')
      open.onsuccess = () => { const count = open.result.transaction('goals').objectStore('goals').count(); count.onsuccess = () => { open.result.close(); resolve(count.result) } }
    }))
    assert.equal(goalsLeft, 0, 'no goal of the locked board is kept')
    assert.equal(await page.locator('.tile').count(), 0, 'no goal of the locked board is left in the page')
  })
  console.log('Lock checks passed')
} finally { await browser.close() }
