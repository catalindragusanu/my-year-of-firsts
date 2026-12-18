// Wave 3 export checks in a real browser: fast previews that match the download (RI02,
// RI06), large-print pages (RA01), marks readable in greyscale (RA08), the sharing review
// (RP01) and phone guides that never reach the PNG (D12). Sample-board photos only.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const URL = 'http://127.0.0.1:4278/'
const browser = await chromium.launch({channel: 'chrome'})

const announced = (page, pattern) => page.waitForFunction(([s, f]) => new RegExp(s, f).test(document.querySelector('output')?.textContent ?? ''), [pattern.source, pattern.flags])
const ready = page => page.waitForSelector('.export-download:enabled')
const download = async page => {
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('.export-download')])
  return readFile(await file.path())
}

async function sample(page) {
  await page.goto(URL)
  await page.click('[data-choice=sample]')
  await announced(page, /saved/i)
}

/** Draws the downloaded PNG at preview size and returns the mean colour difference (0–255). */
function compare(page, png) {
  return page.evaluate(async bytes => {
    const preview = document.querySelector('.export-preview canvas')
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))], {type: 'image/png'}))
    const image = new Image()
    image.src = url
    await image.decode()
    URL.revokeObjectURL(url)
    const canvas = document.createElement('canvas')
    canvas.width = preview.width
    canvas.height = preview.height
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    const a = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    const b = preview.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    let sum = 0
    for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
    return {width: image.naturalWidth, height: image.naturalHeight, preview: preview.width, diff: sum / (a.length / 4 * 3)}
  }, png.toString('base64'))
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
    await run(page)
    assert.deepEqual(errors, [], name + ': page errors')
    console.log('✓', name)
  } finally { await context.close() }
}

try {
  await scenario('RI02 RI06 every format previews small and downloads full size with the same crop and spacing', async page => {
    await sample(page)
    await page.click('#export')
    await ready(page)
    const formats = await page.locator('#export-format option').allTextContents()
    // The A3 and A2 posters (F11) are PDFs, checked in wave5.mjs.
    assert.equal(formats.length, 8)
    formats.splice(6)
    const results = []
    for (let i = 0; i < formats.length; i++) {
      await page.selectOption('#export-format', String(i))
      const boxes = page.locator('.export-goal input')
      for (let b = 0, n = await boxes.count(); b < n; b++) await boxes.nth(b).check()
      await ready(page)
      const result = await compare(page, await download(page))
      results.push([formats[i], result])
      assert(result.preview < result.width, `${formats[i]}: the preview is drawn smaller (${result.preview} < ${result.width})`)
      assert(result.diff < 6, `${formats[i]}: preview and download differ by ${result.diff.toFixed(2)}`)
    }
    // The check can fail: another format's download does not match this preview.
    await page.selectOption('#export-format', '5')
    await page.locator('.export-goal input').first().check()
    await ready(page)
    await page.selectOption('#export-format', '4')
    await page.locator('.export-goal input').first().check()
    await ready(page)
    const portrait = await download(page)
    await page.selectOption('#export-format', '1')
    await ready(page)
    assert((await compare(page, portrait)).diff > 20, 'a mismatched image is detected')
  })

  await scenario('RA01 large print: bigger text, at most four milestones per image, each one exactly once', async page => {
    await sample(page)
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    const steps = await page.locator('.milestones .row label span').allTextContents()
    assert(steps.length > 4, 'the sample goal has more than four milestones')
    await page.click('.goal-wallpaper')
    await ready(page)
    assert.equal(await page.isHidden('.goal-pages'), true, 'normal print fits on one image')
    await page.check('.large-print')
    await ready(page)
    const pages = Math.ceil(steps.length / 4)
    assert.equal(await page.textContent('.goal-pages span'), `1 / ${pages}`)
    const seen = []
    for (let p = 0; p < pages; p++) {
      const marks = JSON.parse(await page.getAttribute('.export-preview canvas', 'data-marks'))
      assert(marks.length >= 1 && marks.length <= 4, `page ${p + 1} holds ${marks.length}`)
      seen.push(marks.length)
      const [file] = await Promise.all([page.waitForEvent('download'), page.click('.export-download')])
      assert.equal(file.suggestedFilename(), `my-2027-goal-${p + 1}-1080x1920.png`)
      if (p + 1 < pages) { await page.click('.goal-pages button:last-child'); await ready(page) }
    }
    assert.equal(seen.reduce((a, b) => a + b, 0), steps.length, 'every milestone appears once across the images')
  })

  await scenario('RA08 finished and open marks stay distinct in greyscale; status can be written out', async page => {
    await sample(page)
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    const boxes = page.locator('.milestones input[type=checkbox]')
    await boxes.nth(0).check()
    await boxes.nth(2).check()
    await announced(page, /saved/i)
    await page.click('.goal-wallpaper')
    await ready(page)
    const greys = () => page.evaluate(() => {
      const canvas = document.querySelector('.export-preview canvas')
      const ctx = canvas.getContext('2d')
      return JSON.parse(canvas.dataset.marks).map(mark => {
        // Inside the mark, away from the tick: filled for a finished step, hollow for an open one.
        const cx = mark.x - mark.r * .2, cy = mark.y - mark.r * .55, s = Math.max(1, Math.floor(mark.r * .15))
        const data = ctx.getImageData(Math.round(cx - s), Math.round(cy - s), 2 * s + 1, 2 * s + 1).data
        let sum = 0
        for (let i = 0; i < data.length; i += 4) sum += .299 * data[i] + .587 * data[i + 1] + .114 * data[i + 2]
        return {done: mark.done, grey: sum / (data.length / 4)}
      })
    })
    const check = async () => {
      const marks = await greys()
      const done = marks.filter(m => m.done).map(m => m.grey), open = marks.filter(m => !m.done).map(m => m.grey)
      assert(done.length >= 1 && open.length >= 1, 'both kinds of mark on this image')
      assert(Math.min(...done) - Math.max(...open) > 80, `greyscale gap ${Math.min(...done).toFixed(0)} vs ${Math.max(...open).toFixed(0)}`)
    }
    await check()
    const before = await page.evaluate(() => document.querySelector('.export-preview canvas').toDataURL())
    await page.check('.written-status')
    await ready(page)
    assert.notEqual(await page.evaluate(() => document.querySelector('.export-preview canvas').toDataURL()), before, 'the written status is drawn')
    await check()
    await page.check('.large-print')
    await ready(page)
    await check()
  })

  await scenario('RP01 the sharing review lists exactly what the image and description hold', async page => {
    await sample(page)
    await page.click('#export')
    await ready(page)
    const titles = await page.locator('.export-goal span').allTextContents()
    await page.locator('.export-goal input').nth(1).uncheck()
    await ready(page)
    const left = titles[1]
    const review = page.locator('.export-review')
    assert.match(await review.locator('summary').textContent(), /What this image shares: 3 goals, 3 photos/)
    await review.locator('summary').click()
    const listed = await review.locator('.review-title').allTextContents()
    assert.deepEqual(listed, titles.filter(t => t !== left))
    const [text] = await Promise.all([page.waitForEvent('download'), page.click('.export-description')])
    const body = await readFile(await text.path(), 'utf8')
    for (const title of listed) assert(body.includes('• ' + title), title + ' in the description')
    assert(!body.includes(left), 'the excluded goal is in neither the review nor the description')
    for (const photo of await review.locator('.review-photo').allTextContents()) {
      if (photo.startsWith('Photo: ')) assert(body.includes('  ' + photo), photo + ' in the description')
      else assert.equal(photo, 'A photo without a description')
    }
    assert.equal((body.match(/  Photo: /g) ?? []).length, (await review.locator('.review-photo', {hasText: /^Photo: /}).count()), 'the same photo descriptions')
    assert.match(await review.textContent(), /Notes are never included/)

    // A goal wallpaper lists its milestones with their status.
    await page.click('.export-close')
    await page.goto(URL + '#/career')
    await page.locator('#notes').waitFor()
    await page.locator('.milestones input[type=checkbox]').first().check()
    const steps = await page.locator('.milestones .row label span').allTextContents()
    await page.click('.goal-wallpaper')
    await ready(page)
    await review.locator('summary').click()
    assert.deepEqual(await review.locator('li li').allTextContents(), steps.map((s, i) => (i === 0 ? 'Done: ' : 'To do: ') + s))
  })

  await scenario('D12 phone guides show the clock and app icons over the preview and never reach the PNG', async page => {
    await sample(page)
    await page.click('#export')
    await ready(page)
    const toggle = page.locator('.export-guides-toggle')
    for (const index of ['0', '1']) {
      await page.selectOption('#export-format', index)
      await ready(page)
      assert.equal(await toggle.isVisible(), true)
      const plain = await download(page)
      await toggle.locator('input').check()
      const guides = page.locator('.device-guides')
      assert.equal(await guides.isVisible(), true)
      const [g, c] = [await guides.boundingBox(), await page.locator('.export-preview canvas').boundingBox()]
      assert(Math.abs(g.width - c.width) <= 3 && Math.abs(g.height - c.height) <= 3, 'the guides cover the preview exactly')
      assert.equal(await page.locator('.guide-clock b').textContent(), '9:41')
      const guided = await download(page)
      assert(plain.equals(guided), 'the PNG is identical with guides shown')
      await toggle.locator('input').uncheck()
    }
    await page.selectOption('#export-format', '2')
    await ready(page)
    assert.equal(await toggle.isVisible(), false, 'no phone guides for desktop wallpapers')
    assert.equal(await page.locator('.device-guides').isVisible(), false)
  })
  console.log('Export checks passed')
} finally { await browser.close() }
