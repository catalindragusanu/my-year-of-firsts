// Wave 3 display and interaction checks in a real browser: theme packs and the system
// appearance (D1, D2), the motion switch (RA07), lite mode (P9), adaptive rendering (I10),
// the completion sweep (D5), the gallery to goal transition (D9), phone navigation and
// swipes (D11), tap to move (RA03), the shortcut guide (RA06) and the privacy curtain (RP06).
import {chromium} from 'playwright'
import assert from 'node:assert/strict'

const URL = 'http://127.0.0.1:4278/'
const browser = await chromium.launch({channel: 'chrome'})

const read = (page, store, key) => page.evaluate(([store, key]) => new Promise((resolve, reject) => {
  const open = indexedDB.open('vision-2027')
  open.onsuccess = () => {
    const req = open.result.transaction(store).objectStore(store)[key === undefined ? 'getAll' : 'get'](key)
    req.onsuccess = () => { open.result.close(); resolve(req.result) }
    req.onerror = () => reject(req.error)
  }
}), [store, key])
const clearOutput = page => page.evaluate(() => { document.querySelector('output').textContent = '' })
const announced = (page, pattern) => page.waitForFunction(([s, f]) => new RegExp(s, f).test(document.querySelector('output')?.textContent ?? ''), [pattern.source, pattern.flags])
const saved = page => announced(page, /saved/i)
const frames = page => page.evaluate(() => Number(document.querySelector('canvas').dataset.frames ?? 0))
const scene = page => page.evaluate(() => document.querySelector('canvas').dataset.scene)

async function sample(page) {
  await page.goto(URL)
  await page.click('[data-choice=sample]')
  await saved(page)
}
async function setting(page, run) {
  await page.click('#settings')
  await run()
  await page.click('.settings-close')
}

async function scenario(name, run, options = {}) {
  const context = await browser.newContext({viewport: {width: 1280, height: 860}, colorScheme: 'dark', ...options})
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
  await scenario('D1 D2 themes persist, follow the device until chosen, and never tint photos', async page => {
    await page.emulateMedia({colorScheme: 'dark'})
    await sample(page)
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme)
    assert.equal(await theme(), 'night', 'a dark device gets Gallery Night')
    await page.emulateMedia({colorScheme: 'light'})
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'minimal')
    const photoStyles = () => page.evaluate(() => [...document.querySelectorAll('.tile img, .hero img')].map(img => {
      const s = getComputedStyle(img)
      return [s.filter, s.mixBlendMode, s.opacity].join()
    }))
    for (const name of ['night', 'sunrise', 'paper', 'minimal']) {
      await setting(page, () => page.check(`input[name=theme][value=${name}]`))
      await page.reload()
      await page.locator('.tile').first().waitFor()
      assert.equal(await theme(), name, name + ' survives a reload')
      assert.deepEqual(new Set(await photoStyles()), new Set(['none,normal,1']), name + ': photos unfiltered')
      await page.goto(URL + '#/career')
      await page.locator('#notes').waitFor()
      assert.deepEqual(new Set(await photoStyles()), new Set(['none,normal,1']), name + ': goal photo unfiltered')
      await page.goto(URL)
      await page.locator('.tile').first().waitFor()
    }
    // A chosen theme wins over the device's appearance.
    await page.emulateMedia({colorScheme: 'dark'})
    await page.waitForTimeout(100)
    assert.equal(await theme(), 'minimal')
    assert.equal((await read(page, 'meta', 'settings')).theme, 'minimal')
  })

  await scenario('P9 RA07 I10 lite mode keeps the 3D renderer off; frames stop on goal pages and with motion off, then resume', async page => {
    await sample(page)
    if (await scene(page) !== 'webgl') { console.log('  (WebGL unavailable in this browser: renderer checks skipped)'); return }
    const moving = async () => { const a = await frames(page); await page.waitForTimeout(700); return (await frames(page)) - a }
    assert((await moving()) > 5, 'the board animates')
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    await page.waitForTimeout(200)
    assert.equal(await moving(), 0, 'paused behind a goal page')
    await page.goto(URL)
    await page.locator('.tile').first().waitFor()
    assert((await moving()) > 5, 'resumes on the board')

    await setting(page, () => page.uncheck('.settings-check:has-text("Movement") input'))
    await page.waitForTimeout(200)
    assert.equal(await moving(), 0, 'motion off stops the camera')
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('motion-off')), true)

    await setting(page, () => page.check('.settings-check:has-text("Lite mode") input'))
    assert.equal(await scene(page), 'off')
    await page.reload()
    await page.locator('.tile').first().waitFor()
    await page.waitForTimeout(400)
    assert.equal(await scene(page), 'off', 'still off after a reload')
    assert.equal(await frames(page), 0, 'no frame was ever drawn')
    // Every board control still works in lite mode.
    await page.click('#edit')
    await page.click('#edit')
    await page.locator('.tile').first().click()
    await page.locator('#notes').waitFor()
    await page.goto(URL)
    await page.locator('.tile').first().waitFor()
    await setting(page, async () => {
      await page.uncheck('.settings-check:has-text("Lite mode") input')
      await page.check('.settings-check:has-text("Movement") input')
    })
    await page.waitForFunction(() => document.querySelector('canvas').dataset.scene === 'webgl')
    assert((await moving()) > 5, 'the renderer returns when lite mode is turned off')
  })

  await scenario('RA07 the motion switch is off and explained when the device asks for reduced motion', async page => {
    await sample(page)
    await page.click('#settings')
    const box = page.locator('.settings-check:has-text("Movement") input')
    assert.equal(await box.isDisabled(), true)
    assert.match(await page.textContent('.settings-note'), /this device asks apps to reduce motion/)
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('motion-off')), true)
  }, {reducedMotion: 'reduce'})

  await scenario('D5 reaching 100% sweeps the tile once; a reload does not replay it', async page => {
    await sample(page)
    await page.goto(URL + '#/fitness')
    await page.locator('#notes').waitFor()
    const boxes = page.locator('.milestones input[type=checkbox]')
    for (let i = 0, n = await boxes.count(); i < n; i++) await boxes.nth(i).check()
    await saved(page)
    await page.click('.detailbar > a')
    const tile = page.locator('.tile', {hasText: 'Feel fitter'})
    await tile.waitFor()
    assert.equal(await tile.evaluate(t => t.classList.contains('sweep')), true)
    assert.equal(await tile.evaluate(t => getComputedStyle(t, '::after').animationName), 'sweep')
    await page.reload()
    await page.locator('.tile').first().waitFor()
    assert.equal(await page.locator('.tile.sweep').count(), 0, 'no replay after reload')
    assert.equal(await page.locator('.tile.complete', {hasText: 'Feel fitter'}).count(), 1)
  })

  await scenario('D5 the sweep respects reduced motion', async page => {
    await sample(page)
    await page.goto(URL + '#/fitness')
    await page.locator('#notes').waitFor()
    const boxes = page.locator('.milestones input[type=checkbox]')
    for (let i = 0, n = await boxes.count(); i < n; i++) await boxes.nth(i).check()
    await page.click('.detailbar > a')
    const tile = page.locator('.tile.sweep')
    await tile.waitFor()
    assert.equal(await tile.evaluate(t => getComputedStyle(t, '::after').display), 'none')
  }, {reducedMotion: 'reduce'})

  await scenario('D9 the photo carries into the goal page and back; direct links and Back keep focus', async (page, context) => {
    await context.addInitScript(() => {
      window.__transitions = 0
      const original = document.startViewTransition?.bind(document)
      if (original) document.startViewTransition = update => { window.__transitions++; return original(update) }
    })
    await sample(page)
    await page.locator('.tile').first().click()
    await page.locator('#notes').waitFor()
    assert.equal(await page.evaluate(() => window.__transitions), 1)
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H1')
    await page.goBack()
    await page.locator('.tile').first().waitFor({state: 'visible'})
    await page.waitForFunction(() => document.activeElement?.classList.contains('tile'))
    assert.equal(await page.evaluate(() => window.__transitions), 2)
    // A direct link opens without a transition.
    await page.goto(URL + '#/family', {waitUntil: 'load'})
    await page.reload()
    await page.locator('#notes').waitFor()
    assert.equal(await page.evaluate(() => window.__transitions), 0)
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H1')
  })

  await scenario('D9 static fallback with reduced motion: no transition, same focus', async (page, context) => {
    await context.addInitScript(() => {
      window.__transitions = 0
      const original = document.startViewTransition?.bind(document)
      if (original) document.startViewTransition = update => { window.__transitions++; return original(update) }
    })
    await sample(page)
    await page.locator('.tile').first().click()
    await page.locator('#notes').waitFor()
    assert.equal(await page.evaluate(() => window.__transitions), 0)
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H1')
  }, {reducedMotion: 'reduce'})

  await scenario('D11 phones get a bottom bar; sideways swipes change goal, scrolls and text fields do not', async page => {
    await sample(page)
    const bar = await page.locator('header nav').boundingBox()
    assert(Math.abs(bar.y + bar.height - 844) <= 1, 'the bar sits at the bottom of the screen')
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    const swipe = (selector, dx, dy) => page.evaluate(([selector, dx, dy]) => {
      const el = document.querySelector(selector), r = el.getBoundingClientRect()
      const x = r.left + r.width / 2, y = r.top + Math.min(r.height / 2, 40)
      const fire = (type, cx, cy) => el.dispatchEvent(new PointerEvent(type, {pointerType: 'touch', pointerId: 7, isPrimary: true, clientX: cx, clientY: cy, bubbles: true}))
      fire('pointerdown', x, y); fire('pointerup', x + dx, y + dy)
    }, [selector, dx, dy])
    const title = () => page.textContent('#detail h1')
    await swipe('.hero', -150, 10)
    await page.waitForFunction(() => location.hash === '#/family')
    assert.equal(await title(), 'Laugh together')
    await swipe('.hero', 150, 0)
    await page.waitForFunction(() => location.hash === '#/career')
    await swipe('.hero', -90, 120) // mostly vertical: a scroll
    await swipe('#notes', -200, 0) // in a text field
    await page.waitForTimeout(200)
    assert.equal(await page.evaluate(() => location.hash), '#/career')
    // Off in Settings: no swipes.
    await page.goto(URL)
    await page.locator('.tile').first().waitFor()
    await setting(page, () => page.uncheck('.settings-check:has-text("Swipe") input'))
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    await swipe('.hero', -150, 0)
    await page.waitForTimeout(200)
    assert.equal(await page.evaluate(() => location.hash), '#/career')
  }, {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true})

  await scenario('RA03 a reorder by taps alone, without opening the editor; Escape cancels', async page => {
    await sample(page)
    await page.click('#edit')
    await page.click('#tap-move')
    assert.equal(await page.getAttribute('#tap-move', 'aria-pressed'), 'true')
    const titles = () => page.locator('.tile .caption').allTextContents()
    const before = await titles()
    await page.locator('.tile').nth(0).click()
    await announced(page, /picked up/)
    assert.equal(await page.locator('.tile').nth(0).getAttribute('aria-pressed'), 'true')
    await page.keyboard.press('Escape')
    await announced(page, /Move cancelled/)
    assert.equal(await page.locator('.tile.picked').count(), 0)
    await page.locator('.tile').nth(0).click()
    await clearOutput(page)
    await page.locator('.tile').nth(2).click()
    await announced(page, new RegExp(`${before[0]} moved to position 3 of 4`))
    assert.equal(await page.locator('dialog.goal-editor[open]').count(), 0, 'the editor never opened')
    assert.deepEqual(await titles(), [before[1], before[2], before[0], before[3]])
    const order = await read(page, 'meta', 'order')
    const goals = await read(page, 'goals')
    assert.deepEqual(order.map(id => goals.find(g => g.id === id).title), [before[1], before[2], before[0], before[3]])
  })

  await scenario('RA06 one panel lists the shortcuts; Escape returns focus', async page => {
    await sample(page)
    await page.locator('#edit').focus()
    await page.keyboard.press('Shift+Slash')
    const panel = page.locator('dialog.shortcuts')
    await panel.waitFor()
    assert.match(await panel.textContent(), /Ctrl\+Shift\+H.*Hide the board/)
    assert.match(await panel.textContent(), /Ctrl\+Z.*Undo/)
    await page.keyboard.press('Escape')
    await panel.waitFor({state: 'detached'})
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'edit')
    // Also from Settings; typing "?" in a text field does not open it.
    await page.click('#settings')
    await page.click('.settings-keys')
    await panel.waitFor()
    await page.keyboard.press('Escape')
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    await page.locator('#notes').press('Shift+Slash')
    assert.equal(await page.inputValue('#notes'), '?')
    assert.equal(await panel.count(), 0)
  })

  await scenario('RP06 the curtain hides everything at once, photo viewers too, and only the shortcut lifts it', async page => {
    await sample(page)
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    await page.locator('.photos button').first().click()
    const viewer = page.locator('dialog.viewer[open]')
    await viewer.waitFor()
    const title = await page.title()
    await page.keyboard.press('Control+Shift+H')
    const curtain = page.locator('dialog.curtain[open]')
    await curtain.waitFor()
    assert.equal(await page.title(), 'Vision board')
    assert.equal(await viewer.evaluate(d => getComputedStyle(d).visibility), 'hidden')
    // Nothing but the curtain is visible at the centre of the screen.
    assert.equal(await page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('dialog')?.className), 'curtain')
    await page.keyboard.press('Escape')
    assert.equal(await curtain.count(), 1, 'Escape does not lift it')
    await page.keyboard.press('Control+Shift+H')
    await curtain.waitFor({state: 'detached'})
    assert.equal(await page.title(), title)
    assert.equal(await viewer.evaluate(d => getComputedStyle(d).visibility), 'visible')
  })
  console.log('Display and interaction checks passed')
} finally { await browser.close() }
