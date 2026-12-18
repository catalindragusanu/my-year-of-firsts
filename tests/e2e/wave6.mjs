// Wave 6 in a real browser: the copy-and-paste assistant (F9), year in review with the
// recap, its video and the yearbook (F3, RF10), voice notes (RA09) and encrypted device
// sync (DB9). Synthetic data only: the sample board, text typed by the test and the
// browser's fake microphone.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const URL = 'http://127.0.0.1:4278/'
const browser = await chromium.launch({channel: 'chrome'})

const read = (page, store, key) => page.evaluate(([store, key]) => new Promise((resolve, reject) => {
  const open = indexedDB.open('vision-2027')
  open.onsuccess = () => {
    const db = open.result
    const s = db.transaction(store).objectStore(store)
    const req = key === undefined ? s.getAll() : s.get(key)
    req.onsuccess = () => { db.close(); resolve(req.result instanceof Blob ? {blob: req.result.size} : req.result instanceof CryptoKey ? {extractable: req.result.extractable} : req.result?.key instanceof CryptoKey ? {...req.result, key: {extractable: req.result.key.extractable}} : req.result) }
    req.onerror = () => reject(req.error)
  }
  open.onerror = () => reject(open.error)
}), [store, key])
const metaKeys = page => page.evaluate(() => new Promise(resolve => {
  const open = indexedDB.open('vision-2027')
  open.onsuccess = () => { const r = open.result.transaction('meta').objectStore('meta').getAllKeys(); r.onsuccess = () => { open.result.close(); resolve(r.result.map(String)) } }
}))
const clearOutput = page => page.evaluate(() => { document.querySelector('output').textContent = '' })
const announced = (page, pattern) => page.waitForFunction(([source, flags]) => new RegExp(source, flags).test(document.querySelector('output')?.textContent ?? ''), [pattern.source, pattern.flags])
const saved = page => announced(page, /saved/i)
const said = (page, selector, pattern) => page.waitForFunction(([selector, source]) => new RegExp(source).test(document.querySelector(selector)?.textContent ?? ''), [selector, pattern.source])
async function until(check, message) {
  for (let i = 0; i < 50; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 100)) }
  assert.fail(message)
}

async function sample(page, base = URL) {
  await page.goto(base)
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
async function addStep(page, route, text) {
  await page.goto(URL + route)
  await page.getByLabel('New milestone').fill(text)
  await clearOutput(page)
  await page.getByLabel('New milestone').press('Enter')
  await saved(page)
}

async function scenario(name, run, options = {}, launched = browser) {
  if (process.env.ONLY && !name.startsWith(process.env.ONLY)) return
  const context = await launched.newContext({viewport: {width: 1280, height: 860}, acceptDownloads: true, ...options})
  const errors = []
  const watch = page => {
    page.setDefaultTimeout(15000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    // Nothing in Wave 6 talks to any other site: no assistant, speech or sync service.
    page.on('request', r => { if (!/^(http:\/\/127\.0\.0\.1:427[89]\/|blob:|data:|about:)/.test(r.url())) errors.push('external request ' + r.url()) })
    return page
  }
  try {
    await run(watch(await context.newPage()), context, watch)
    assert.deepEqual(errors, [], name + ': page errors')
    console.log('✓', name)
  } finally { await context.close() }
}

try {
  await scenario('F9 assistant: off by default, shares only ticked text, saves only kept suggestions', async page => {
    await sample(page)
    await page.goto(URL + '#/career')
    await page.locator('.milestones').waitFor()
    assert.equal(await page.locator('.goal-assistant').count(), 0, 'off until turned on')
    await page.fill('#notes', 'Synthetic private note')
    await setting(page, () => page.check('.settings-assistant input'))
    await page.goto(URL + '#/career')
    await page.click('.goal-assistant')
    const prompt = page.locator('.assistant-prompt')
    assert.match(await prompt.inputValue(), /Goal: My first tech job/)
    const before = await prompt.inputValue()
    await page.getByLabel('Open milestones').check()
    await said(page, '.assistant-status', /Text to copy updated/)
    assert.ok((await prompt.inputValue()).length > before.length, 'ticking adds the open milestones')
    assert.doesNotMatch(await prompt.inputValue(), /Synthetic private note/, 'notes are never offered')
    await page.fill('.assistant-reply', 'Here are some ideas:\n1. Synthetic step one\n2. Synthetic step two\n')
    await page.click('.assistant-review')
    await said(page, '.assistant-status', /2 suggestions to review/)
    await page.getByLabel('Synthetic step two').uncheck()
    await clearOutput(page)
    await page.click('.assistant-apply')
    await announced(page, /1 milestone added/)
    await page.waitForFunction(() => document.activeElement?.classList.contains('goal-assistant'))
    const milestones = (await read(page, 'milestones')).filter(m => m.goalId === '0').map(m => m.text)
    assert.ok(milestones.includes('Synthetic step one'))
    assert.ok(!milestones.includes('Synthetic step two'), 'an unticked suggestion is not saved')
    await page.getByText('Synthetic step one').waitFor()
  })

  await scenario('F3 RF10 year in review: tick moments, play and pause, video and yearbook hold only ticked ones', async page => {
    await sample(page)
    await page.goto(URL + '#/fitness')
    await page.locator('.milestones input[type=checkbox]').first().check()
    await saved(page)
    await page.goto(URL + '#/family')
    await page.locator('.milestones input[type=checkbox]').first().check()
    await saved(page)
    await page.goto(URL + '#/year')
    await page.locator('.year-list input').first().waitFor()
    assert.equal(await page.locator('.year-list input').count(), 2)
    assert.equal(await page.textContent('.year-counter'), '1 of 4')
    await page.locator('.year-list input').nth(1).uncheck()
    await said(page, '.year-status', /1 moment ticked/)
    assert.equal(await page.textContent('.year-counter'), '1 of 3')
    await page.click('.year-controls >> text=Next')
    await said(page, '.year-caption', /Slide 2 of 3/)
    await page.click('.year-play')
    assert.equal(await page.textContent('.year-play'), 'Pause')
    await page.click('.year-play')
    assert.equal(await page.textContent('.year-play'), 'Play')
    await said(page, '.year-caption', /Paused/)
    const [pdf] = await Promise.all([page.waitForEvent('download'), page.click('.year-book')])
    const bytes = (await readFile(await pdf.path())).toString('latin1')
    assert.ok(bytes.startsWith('%PDF-1.4'))
    assert.match(bytes, /\/Count 3 /, 'a title page, the one ticked moment and a closing page')
    await page.locator('.year-list input').nth(1).check()
    const [video] = await Promise.all([page.waitForEvent('download', {timeout: 30000}), page.click('.year-video')])
    assert.match(video.suggestedFilename(), /^my-\d{4}-recap\.(webm|mp4)$/)
    assert.ok((await readFile(await video.path())).length > 1000, 'the video has frames')
    await said(page, '.year-status', /Video downloaded/)
    // Nothing ticked: nothing to download.
    await page.click('text=Untick all')
    assert.ok(await page.locator('.year-book').isDisabled())
  })

  await scenario('F3 recap with reduced motion still plays, pauses and skips', async page => {
    await sample(page)
    await page.goto(URL + '#/fitness')
    await page.locator('.milestones input[type=checkbox]').first().check()
    await saved(page)
    await page.goto(URL + '#/year')
    await page.locator('.year-canvas').waitFor()
    await page.click('.year-play')
    await said(page, '.year-counter', /2 of 3/)
    await page.click('.year-play')
    await said(page, '.year-caption', /Paused/)
    await page.click('.year-controls >> text=Next')
    await said(page, '.year-caption', /Slide 3 of 3/)
    assert.match(await page.textContent('.year-words'), /On to the next one/)
    // Next is disabled on the last slide, and focus moved to Play rather than being lost.
    assert.equal(await page.evaluate(() => document.activeElement?.className), 'year-play')
    // Leaving the page while a video is being made cancels it: no download arrives later.
    let downloads = 0
    page.on('download', () => { downloads++ })
    await page.click('.year-video')
    await said(page, '.year-status', /Making the video/)
    await page.evaluate(() => { location.hash = '' })
    await page.locator('#settings').waitFor()
    await page.waitForTimeout(9000)
    assert.equal(downloads, 0, 'no video is downloaded after leaving the page')
  }, {reducedMotion: 'reduce'})

  // Voice notes need the current server headers (microphone for this origin, blob: media),
  // so these run against a fresh copy of the server on its own port, stopped afterwards.
  const MIC_URL = 'http://127.0.0.1:4279/'
  const micServer = spawn(process.execPath, ['server.mjs'], {cwd: fileURLToPath(new globalThis.URL('../../', import.meta.url)), env: {...process.env, PORT: '4279'}, stdio: 'ignore'})
  const fakeMic = await chromium.launch({channel: 'chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']})
  try {
    for (let i = 0; i < 50 && !(await fetch(MIC_URL, {method: 'HEAD'}).then(r => r.ok, () => false)); i++) await new Promise(r => setTimeout(r, 100))
    const headers = (await fetch(MIC_URL, {method: 'HEAD'})).headers
    assert.match(headers.get('permissions-policy'), /microphone=\(self\)/)
    assert.match(headers.get('content-security-policy'), /media-src 'self' blob:/)
    await scenario('RA09 voice note: recording needs a press, keeps a typed transcript, and discarding deletes the audio', async (page, context) => {
      await context.grantPermissions(['microphone'], {origin: MIC_URL})
      await page.addInitScript(() => {
        window.__micCalls = 0
        const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
        navigator.mediaDevices.getUserMedia = c => { window.__micCalls++; return original(c) }
      })
      await sample(page, MIC_URL)
      await page.goto(MIC_URL + '#/reflections')
      await page.locator('.voice-record').waitFor()
      assert.equal(await page.evaluate(() => window.__micCalls), 0, 'the microphone is untouched until Record is pressed')
      await page.fill('textarea[name=highlight]', 'Synthetic month')
      await page.click('.voice-record')
      await said(page, '.voice-status', /Recording/)
      await page.waitForTimeout(1200)
      await page.click('.voice-stop')
      await said(page, '.voice-status', /Recorded/)
      assert.equal(await page.evaluate(() => window.__micCalls), 1)
      await page.locator('.voice-body audio').waitFor()
      await page.fill('.voice-transcript', 'Synthetic spoken reflection')
      await clearOutput(page)
      await page.click('.reflection-form button[type=submit]')
      await saved(page)
      const [entry] = await read(page, 'meta', 'reflections')
      assert.equal(entry.voice.transcript, 'Synthetic spoken reflection')
      assert.ok(entry.voice.seconds >= 1)
      assert.ok((await read(page, 'meta', 'voice:' + entry.voice.id)).blob > 0, 'the recording is kept on this device')
      await page.reload()
      await page.locator('.timeline-voice audio').waitFor()
      assert.match(await page.textContent('.timeline-voice'), /Synthetic spoken reflection/)
      // Discard it: the reflection keeps its words and the recording is deleted.
      await page.click('.voice-discard')
      await said(page, '.voice-status', /discarded/)
      await clearOutput(page)
      await page.click('.reflection-form button[type=submit]')
      await saved(page)
      const [after] = await read(page, 'meta', 'reflections')
      assert.equal(after.highlight, 'Synthetic month')
      assert.equal(after.voice, undefined)
      await until(async () => !(await metaKeys(page)).some(k => k.startsWith('voice:')), 'the discarded recording is deleted')
    }, {}, fakeMic)

    await scenario('RA09 voice note discarded before saving is never stored', async (page, context) => {
      await context.grantPermissions(['microphone'], {origin: MIC_URL})
      await sample(page, MIC_URL)
      await page.goto(MIC_URL + '#/reflections')
      await page.fill('textarea[name=highlight]', 'Synthetic highlight')
      await page.click('.voice-record')
      await page.waitForTimeout(600)
      await page.click('.voice-stop')
      await page.locator('.voice-discard').click()
      await clearOutput(page)
      await page.click('.reflection-form button[type=submit]')
      await saved(page)
      const [entry] = await read(page, 'meta', 'reflections')
      assert.equal(entry.voice, undefined)
      assert.ok(!(await metaKeys(page)).some(k => k.startsWith('voice:')), 'a discarded recording is never stored')
    }, {}, fakeMic)
  } finally { await fakeMic.close(); micServer.kill() }

  await scenario('DB9 sync: pair two devices, the file hides the board, conflicts ask, a removed device is locked out', async (laptop, context, watch) => {
    // Device A: the laptop.
    await sample(laptop)
    await laptop.goto(URL + '#/sync')
    await laptop.fill('.sync-name', 'Laptop')
    await laptop.click('.sync-begin')
    const code = (await laptop.textContent('.sync-code span[aria-hidden]')).trim()
    assert.match(code, /^([0-9A-Z]{5}-){10}[0-9A-Z]{5}$/)
    await laptop.click('.sync-code-done')
    await addStep(laptop, '#/career', 'Synthetic synced step')
    await laptop.goto(URL + '#/sync')
    const [first] = await Promise.all([laptop.waitForEvent('download'), laptop.click('.sync-make')])
    assert.match(first.suggestedFilename(), /^vision-sync-\d{4}-\d{2}-\d{2}-\d{4}\.vsync$/)
    const text = (await readFile(await first.path())).toString('utf8')
    for (const plain of ['Synthetic synced step', 'My first tech job', 'Laugh together', 'Laptop']) assert.ok(!text.includes(plain), 'the file hides ' + plain)
    assert.ok(!Buffer.from(JSON.parse(text).data, 'base64').toString('latin1').includes('Synthetic'), 'only ciphertext inside')

    // Device B: the phone, a separate browser profile.
    const phoneContext = await browser.newContext({viewport: {width: 390, height: 844}, acceptDownloads: true})
    try {
      const phone = watch(await phoneContext.newPage())
      await sample(phone)
      await phone.goto(URL + '#/sync')
      await phone.fill('.sync-name', 'Phone')
      await phone.fill('.sync-code-input', code.toLowerCase().replace(/-/g, ' '))
      await phone.click('.sync-join-button')
      await said(phone, '.sync-status', /Joined/)
      await phone.setInputFiles('.sync-open-input', await first.path())
      await phone.locator('.sync-review-panel').waitFor()
      // Never synced before: the same goal differs, so the phone asks rather than guesses.
      assert.match(await phone.textContent('.sync-changes'), /1 goal needs your choice/)
      await phone.locator('.sync-first').waitFor()
      await phone.getByLabel('Use only “Laptop”\'s goals').check()
      await phone.click('.sync-apply')
      await said(phone, '.sync-status', /Synced with “Laptop”/)
      assert.ok((await read(phone, 'milestones')).some(m => m.text === 'Synthetic synced step'), 'the phone has the laptop\'s change')

      // Both change the same goal: the laptop must choose.
      await addStep(phone, '#/family', 'Synthetic phone step')
      await addStep(laptop, '#/family', 'Synthetic laptop step')
      await phone.goto(URL + '#/sync')
      const [back] = await Promise.all([phone.waitForEvent('download'), phone.click('.sync-make')])
      await laptop.goto(URL + '#/sync')
      await laptop.setInputFiles('.sync-open-input', await back.path())
      await laptop.locator('.sync-conflict').waitFor()
      assert.match(await laptop.textContent('.sync-conflict legend'), /Laugh together/)
      await laptop.getByLabel('Use “Phone”\'s version').check()
      await laptop.click('.sync-apply')
      await said(laptop, '.sync-status', /Synced with “Phone”/)
      const family = (await read(laptop, 'milestones')).filter(m => m.goalId === '1').map(m => m.text)
      assert.ok(family.includes('Synthetic phone step') && !family.includes('Synthetic laptop step'), 'the chosen version is kept')
      await laptop.locator('.sync-devices li').filter({hasText: 'Phone'}).waitFor()

      // Remove the phone: a new code, and the phone cannot open new files.
      await laptop.click('.sync-remove')
      await said(laptop, '.sync-status', /makes a new sync code/)
      await laptop.click('.sync-remove')
      const fresh = (await laptop.textContent('.sync-code span[aria-hidden]')).trim()
      assert.notEqual(fresh, code)
      await laptop.click('.sync-code-done')
      assert.equal(await laptop.locator('.sync-devices li').count(), 0)
      const [after] = await Promise.all([laptop.waitForEvent('download'), laptop.click('.sync-make')])
      await phone.goto(URL + '#/sync')
      await phone.setInputFiles('.sync-open-input', await after.path())
      await said(phone, '.sync-status', /different sync code/)
      assert.equal(await phone.locator('.sync-review-panel').count(), 0)
      // The stored key can be used but never read back out.
      assert.equal((await read(laptop, 'meta', 'sync')).key.extractable, false)
    } finally { await phoneContext.close() }
  })

  console.log('Wave 6 checks passed')
} finally {
  await browser.close()
}
