// Visual integrity checks (RI04, P6) and the design-token check (D10).
// Instead of brittle pixel baselines, every width and board state is checked for clipped
// text and for controls that are missing, off-screen or covered. A deliberately clipped
// caption must fail, proving the check works. Screenshots are kept for human review.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'

const URL = 'http://127.0.0.1:4278/'
const SHOTS = 'test-results/visual'
const WIDTHS = [[320, 700], [390, 844], [768, 1024], [1440, 900]]
await mkdir(SHOTS, {recursive: true})
const browser = await chromium.launch({channel: 'chrome'})

/** Runs in the page. Returns a list of problems: clipped text, hidden or covered controls. */
function inspect({captions, controls}) {
  const problems = []
  const visibleIn = (el, box) => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1
  }
  for (const el of document.querySelectorAll(captions)) {
    const name = `caption "${el.textContent.trim().slice(0, 30)}"`
    if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) problems.push(name + ' overflows its box')
    const parent = el.closest('.tile, .photos button, .export-goal') ?? el.parentElement
    if (!visibleIn(el, parent.getBoundingClientRect())) problems.push(name + ' is cut off by its tile')
    const range = document.createRange(); range.selectNodeContents(el)
    const text = range.getBoundingClientRect(), box = el.getBoundingClientRect()
    if (text.bottom > box.bottom + 1 || text.right > box.right + 1) problems.push(name + ' text runs past its box')
  }
  for (const selector of controls) {
    const el = document.querySelector(selector)
    if (!el) { problems.push(`${selector} is missing`); continue }
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') { problems.push(`${selector} is hidden`); continue }
    if (r.right > innerWidth + 1 || r.left < -1) problems.push(`${selector} is off-screen horizontally`)
    if (r.width < 24 || r.height < 24) problems.push(`${selector} is smaller than 24px`)
    el.scrollIntoView({block: 'center', inline: 'center'})
    const after = el.getBoundingClientRect()
    const hit = document.elementFromPoint(after.left + after.width / 2, after.top + after.height / 2)
    if (hit && hit !== el && !el.contains(hit)) problems.push(`${selector} is covered by ${hit.tagName.toLowerCase()}.${hit.className}`)
  }
  // Text contrast of every control (WCAG 1.4.3): 4.5:1, or 3:1 for large text. Controls on
  // gradients or images are skipped; their colours cannot be read from styles.
  const parse = c => {
    let m = c.match(/^rgba?\(([^)]+)\)/)
    if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1] }
    m = c.match(/^color\(srgb ([^)]+)\)/)
    if (m) { const p = m[1].split(/[\s/]+/).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] ?? 1] }
    return null
  }
  const luminance = ([r, g, b]) => {
    const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  const backdrop = el => {
    const layers = []
    for (let node = el; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.backgroundImage !== 'none') return null
      const colour = parse(style.backgroundColor)
      if (colour && colour[3] > 0) { layers.push(colour); if (colour[3] >= 1) break }
    }
    return layers.reduceRight((under, [r, g, b, a]) => [r * a + under[0] * (1 - a), g * a + under[1] * (1 - a), b * a + under[2] * (1 - a)], [0, 0, 0])
  }
  for (const selector of controls) {
    for (const el of document.querySelectorAll(selector)) {
      if (!el.textContent.trim() || !el.getBoundingClientRect().width) continue
      const style = getComputedStyle(el), text = parse(style.color), back = backdrop(el)
      if (!text || !back) continue
      const [a, b] = [luminance(text), luminance(back)].sort((x, y) => y - x)
      const ratio = (a + 0.05) / (b + 0.05)
      const size = parseFloat(style.fontSize), large = size >= 24 || (size >= 18.6 && Number(style.fontWeight) >= 700)
      if (ratio < (large ? 3 : 4.5)) problems.push(`${selector} "${el.textContent.trim().slice(0, 20)}" has text contrast ${ratio.toFixed(2)}:1`)
    }
  }
  if (document.documentElement.scrollWidth > innerWidth + 1) problems.push('page scrolls sideways')
  return problems
}

const states = {
  board: {path: '', ready: '.tile', captions: '.tile .caption', controls: ['#edit', '#export', '.tile:first-child', '.tile:last-child']},
  editing: {path: '', ready: '.tile', before: p => p.click('#edit'), captions: '.tile .caption', controls: ['#edit', '#add', '.tile:last-child']},
  goal: {path: '#/exams', ready: '#notes', captions: '.photos span', controls: ['.detailbar > a', '.story form button', '#notes', '.goal-wallpaper', '.story footer a:last-child', '.story footer .previous',
    '.milestones .pin', '.milestone-extra input[type=date]', '.checkin button', '.versions summary']},
  week: {path: '#/exams', ready: '#notes', before: async p => {
    // One step due today, one pinned, one finished: every group has an entry.
    const today = await p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })
    await p.locator('.milestone-extra input[type=date]').first().fill(today)
    await p.locator('.milestones .pin').nth(1).click()
    await p.locator('.milestones input[type=checkbox]').nth(2).check()
    await p.goto(URL + '#/this-week')
    await p.locator('.week h1').waitFor()
  }, captions: '.week-group label span', controls: ['.detailbar > a', '.week-group input[type=checkbox]', '.week-meta a']},
  editor: {path: '', ready: '.tile', before: async p => { await p.click('#edit'); await p.locator('.tile').first().click() }, captions: '.goal-editor h2', controls: ['.goal-editor-save', '.goal-editor-close', '#goal-caption']},
  export: {path: '', ready: '.tile', before: async p => { await p.click('#export'); await p.waitForSelector('.export-download:enabled') }, captions: '.export-goal span', controls: ['.export-download', '.export-close', '#export-format']},
  // RP01 D12: the sharing review open and the phone guides shown.
  'export-review': {path: '', ready: '.tile', before: async p => {
    await p.click('#export'); await p.waitForSelector('.export-download:enabled')
    await p.click('.export-review summary'); await p.check('.export-guides-toggle input')
  }, captions: '.export-review .review-title', controls: ['.export-review summary', '.export-guides-toggle input', '.export-download']},
  // RA01 RA08: the goal wallpaper's readability options, in large print with two pages.
  'export-wallpaper': {path: '#/career', ready: '#notes', before: async p => {
    await p.click('.goal-wallpaper'); await p.waitForSelector('.export-download:enabled')
    await p.check('.large-print'); await p.check('.written-status'); await p.waitForSelector('.goal-pages:not([hidden])')
  }, captions: '.export-options label', controls: ['.large-print', '.written-status', '.goal-pages button:last-child', '.export-download']},
  settings: {path: '', ready: '.tile', before: async p => { await p.click('#settings'); await p.waitForSelector('.settings-dialog') }, captions: '.settings-dialog h2', controls: ['.settings-close', '.settings-check input', '.settings-file']},
  // P6: high contrast with the largest text, on the board and a goal page.
  large: {path: '', ready: '.tile', before: largeText, captions: '.tile .caption', controls: ['#edit', '#export', '#settings', '.tile:last-child']},
  'large-goal': {path: '#/exams', ready: '#notes', before: largeText, captions: '.photos span', controls: ['.detailbar > a', '.story form button', '#notes', '.story footer a:last-child']},
  'large-settings': {path: '', ready: '.tile', before: async p => { await largeText(p); await p.click('#settings'); await p.waitForSelector('.settings-dialog') }, captions: '.settings-dialog h2', controls: ['.settings-close', '.settings-check input']},
  // Wave 4 screens: the More menu, pages reached from it, the list view and focus mode.
  more: {path: '', ready: '.tile', before: async p => { await p.click('#more'); await p.waitForSelector('#more-menu:not([hidden])') }, captions: '#more-menu a', controls: ['#more', '#more-menu a', '#more-menu button']},
  reflections: {path: '#/reflections', ready: '.reflection-form', captions: '.reflections h1', controls: ['.detailbar > a', '.reflection-form textarea', '.reflection-form button[type=submit]']},
  templates: {path: '#/templates', ready: '.template-card', captions: '.template-card h2', controls: ['.detailbar > a', '.template-card button']},
  search: {path: '#/search', ready: '.search-form', before: async p => { await p.fill('#search-query', 'first'); await p.waitForSelector('.search-hit') }, captions: '.search-hit a', controls: ['#search-query', '.search-filters select', '.search-hit a']},
  boards: {path: '#/boards', ready: '.boards-current button', before: async p => { await p.click('.boards-current button'); await p.waitForSelector('.archive-form:not([hidden])') }, captions: '.archive-carry span', controls: ['.archive-form input', '.archive-carry input', '.archive-form button[type=submit]']},
  list: {path: '', ready: '.tile', before: async p => {
    await p.click('#settings'); await p.check('.settings-check:has-text("Plain list") input'); await p.click('.settings-close'); await p.waitForSelector('#board.as-list')
  }, captions: '.tile .caption', controls: ['#edit', '#export', '.tile:first-child', '.tile:last-child']},
  trackers: {path: '#/exams', ready: 'section.tracker-exams', captions: '.tracker h2', controls: ['section.tracker-exams input', 'section.tracker-exams button']},
  // Wave 5 screens: the collage, the Progress page, a goal page's focus session, the portfolio and sharing.
  progress: {path: '#/progress', ready: '.heatmap-grid', captions: '.progress h1, .moods h2', controls: ['.detailbar > a', '.mood-scale input', '.mood-form button']},
  focus: {path: '#/fitness', ready: '.focus-session', captions: '.focus-session h2', controls: ['.focus-length', '.focus-start']},
  portfolio: {path: '#/career', ready: '.portfolio-form', captions: '.tracker h3', controls: ['.portfolio-form input', '.portfolio-form button']},
  share: {path: '', ready: '.tile', before: async p => { await p.click('#more'); await p.locator('#more-menu').getByText('Share a progress update…').click(); await p.waitForSelector('.share-dialog') }, captions: '.share-dialog h2', controls: ['.share-goals input', '.share-period select', '.share-actions button']},
  // Wave 6 screens: year in review, sync and the assistant dialog.
  year: {path: '#/year', ready: '.year-canvas', captions: '.year-review h1, .year-recap h2', controls: ['.detailbar > a', '.year-tools button', '.year-controls button:not(:disabled)', '.year-exports button']},
  sync: {path: '#/sync', ready: '.sync-begin', captions: '.sync-page h1, .sync-page h2', controls: ['.detailbar > a', '.sync-name', '.sync-begin', '.sync-code-input', '.sync-join-button']},
  // D1 D2: every theme pack, through the Settings panel, on the board and a goal page.
  ...Object.fromEntries(['night', 'sunrise', 'paper', 'minimal'].flatMap(theme => [
    [`theme-${theme}`, {path: '', ready: '.tile', before: p => chooseTheme(p, theme), captions: '.tile .caption',
      controls: ['#edit', '#export', '#week', '#settings', '.tile:first-child', '.tile:last-child']}],
    [`theme-${theme}-goal`, {path: '#/career', ready: '#notes', captions: '.photos span',
      controls: ['.detailbar > a', '.story form button', '.goal-wallpaper', '.checkin button', '.versions summary', '.milestones .pin', '.story footer a:last-child']}],
  ])),
  // Last, because its setting carries over to later screens.
  collage: {path: '', ready: '.tile', before: async p => {
    await p.click('#settings'); await p.check('.settings-check:has-text("Collage") input'); await p.click('.settings-close'); await p.waitForSelector(p.viewportSize().width >= 600 ? '#board.as-collage' : '#board:not(.as-collage)')
  }, captions: '.tile .caption', controls: ['#edit', '#export', '.tile:first-child', '.tile:last-child']},
  // P2: setting a passphrase, then the screen lock itself. Last, as the lock persists.
  'lock-setup': {path: '', ready: '.tile', before: async p => {
    await p.click('#settings'); await p.click('.lock-settings button'); await p.waitForSelector('dialog.lock-setup')
  }, captions: 'dialog.lock-setup h2', controls: ['dialog.lock-setup input[type=password]', 'dialog.lock-setup .lock-check input', 'dialog.lock-setup select', 'dialog.lock-setup .lock-primary']},
  'lock-screen': {path: '', ready: '.tile', before: async p => {
    await p.click('#settings'); await p.click('.lock-settings button')
    const setup = p.locator('dialog.lock-setup')
    await setup.locator('input[type=password]').nth(0).fill('visual check passphrase')
    await setup.locator('input[type=password]').nth(1).fill('visual check passphrase')
    await setup.locator('.lock-check', {hasText: 'Lock the screen'}).locator('input').check()
    await setup.locator('.lock-primary').click()
    await p.locator('.lock-code-shown').waitFor()
    await p.locator('dialog.lock-setup .lock-check input').check()
    await p.locator('dialog.lock-setup .lock-primary').click()
    await p.waitForFunction(() => !document.querySelector('dialog.lock-setup'))
    await p.reload()
    await p.waitForSelector('dialog.lock-screen.lock-full')
  }, captions: 'dialog.lock-screen h2', controls: ['dialog.lock-screen input[type=password]', 'dialog.lock-screen .lock-primary', 'dialog.lock-screen .lock-link']},
}

/** Applies high contrast and the largest text the way the Settings panel does. */
async function largeText(page) {
  await page.evaluate(() => {
    document.documentElement.classList.add('high-contrast', 'text-large')
    document.documentElement.style.setProperty('--text-scale', '1.5')
  })
}

/** Picks a theme in Settings, as a person would, and closes the panel. */
async function chooseTheme(page, theme) {
  await page.evaluate(() => document.documentElement.classList.remove('high-contrast', 'text-large'))
  await page.evaluate(() => document.documentElement.style.setProperty('--text-scale', '1'))
  await page.click('#settings')
  await page.check(`input[name=theme][value=${theme}]`)
  await page.click('.settings-close')
  await page.waitForFunction(t => document.documentElement.dataset.theme === t, theme)
}

/** The visual checks start from the sample board, as a person exploring would. */
async function startSample(page) {
  await page.goto(URL)
  await page.click('[data-choice=sample]')
  await page.locator('.tile').first().waitFor()
}

async function checkOnboarding(context, width) {
  const page = await context.browser().newContext({viewport: context.pages()[0].viewportSize(), reducedMotion: 'reduce', colorScheme: 'dark'}).then(c => c.newPage())
  await page.goto(URL)
  await page.locator('.onboarding h2').waitFor()
  await page.evaluate(() => document.fonts.ready)
  const problems = await page.evaluate(inspect, {captions: '.onboarding h2', controls: ['[data-choice=first]', '[data-choice=sample]', '[data-choice=blank]', '#settings']})
  await page.screenshot({path: `${SHOTS}/onboarding-${width}.png`})
  await page.context().close()
  return problems
}

async function check(page, state, label) {
  // A fresh document for every state: a hash change alone would keep dialogs open.
  await page.goto('about:blank')
  await page.goto(URL + state.path)
  await page.locator(state.ready).first().waitFor()
  await page.evaluate(() => document.fonts.ready)
  if (state.before) await state.before(page)
  await page.waitForTimeout(150)
  const problems = await page.evaluate(inspect, {captions: state.captions, controls: state.controls})
  await page.screenshot({path: `${SHOTS}/${label}.png`})
  return problems
}

try {
  const failures = []
  for (const [width, height] of WIDTHS) {
    const context = await browser.newContext({viewport: {width, height}, reducedMotion: 'reduce', colorScheme: 'dark'})
    const page = await context.newPage()
    await startSample(page)
    // D8: the first-run screen fits too.
    for (const problem of await checkOnboarding(context, width)) failures.push(`onboarding @ ${width}px: ${problem}`)
    for (const [name, state] of Object.entries(states)) {
      const problems = await check(page, state, `${name}-${width}`)
      for (const problem of problems) failures.push(`${name} @ ${width}px: ${problem}`)
    }
    await context.close()
  }
  assert.deepEqual(failures, [], 'Visual integrity problems:\n' + failures.join('\n'))
  console.log(`✓ ${WIDTHS.length * Object.keys(states).length} layouts free of clipped captions and hidden controls`)

  // Self-test: a deliberately clipped caption and a covered control must be caught.
  {
    const context = await browser.newContext({viewport: {width: 1440, height: 900}, bypassCSP: true, colorScheme: 'dark'}) // test-only style injection
    const page = await context.newPage()
    await startSample(page)
    await page.addStyleTag({content: '.tile:first-child .caption{height:12px;overflow:hidden;white-space:normal} .tile:first-child .caption:after{content:" and a much longer caption that wraps"}'})
    // A real element over the header; a pseudo-element would hit-test as the button itself.
    await page.evaluate(() => { const cover = document.createElement('div'); cover.className = 'test-cover'; document.body.append(cover) })
    await page.addStyleTag({content: '.test-cover{position:fixed;inset:0;z-index:99} #edit{background:#222!important;color:#333!important}'})
    const problems = await page.evaluate(inspect, states.board)
    assert(problems.some(p => p.includes('overflows its box')), 'a clipped caption must fail the check: ' + problems)
    assert(problems.some(p => p.includes('is covered by')), 'a covered control must fail the check: ' + problems)
    assert(problems.some(p => p.includes('#edit') && p.includes('text contrast')), 'grey on grey must fail the check: ' + problems)
    await context.close()
    console.log('✓ a deliberately clipped caption, a covered control and grey-on-grey text fail the check')
  }

  // D10: change one token and see it in the gallery, the editor and the canvas export.
  {
    const context = await browser.newContext({viewport: {width: 1440, height: 900}, bypassCSP: true, colorScheme: 'dark'}) // test-only style injection
    const page = await context.newPage()
    await startSample(page)
    await page.addStyleTag({content: ':root{--champagne-50:#ff00ff}'})
    const magenta = 'rgb(255, 0, 255)'
    assert.equal(await page.$eval('#export', el => getComputedStyle(el).backgroundColor), magenta, 'gallery')
    await page.click('#edit'); await page.locator('.tile').first().click()
    assert.equal(await page.$eval('.goal-editor-save', el => getComputedStyle(el).backgroundColor), magenta, 'editor')
    await page.click('.goal-editor-close'); await page.click('#edit')
    await page.click('#export')
    await page.waitForSelector('.export-download:enabled')
    assert.equal(await page.$eval('.export-download', el => getComputedStyle(el).backgroundColor), magenta, 'export dialog')
    const canvasHasToken = await page.$eval('dialog canvas', c => {
      const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 80 && data[i + 2] > 200) return true
      return false
    })
    assert(canvasHasToken, 'canvas export uses the changed token')
    await context.close()
    console.log('✓ one token change reaches the gallery, editor, export dialog and canvas image')
  }
  console.log('Visual checks passed. Screenshots in ' + SHOTS)
} finally { await browser.close() }
