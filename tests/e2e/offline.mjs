// I7 installable offline app in a real browser: Chrome finds the app installable, the
// service worker caches exactly this build's public files, nothing private is ever
// cached, and the board reopens and exports with no connection. Sample-board data only.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const URL = 'http://127.0.0.1:4278/'
const browser = await chromium.launch({channel: 'chrome'})
const precache = JSON.parse((await readFile('dist/sw.js', 'utf8')).match(/const PRECACHE = (\[.*?\])/)[1])
const cached = page => page.evaluate(async () => {
  const names = await caches.keys()
  const paths = []
  for (const name of names) for (const request of await (await caches.open(name)).keys()) paths.push(new URL(request.url).pathname)
  return {names, paths: paths.sort()}
})

const context = await browser.newContext({viewport: {width: 1280, height: 900}, colorScheme: 'dark', acceptDownloads: true})
const page = await context.newPage()
page.setDefaultTimeout(20000)
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('console', m => { if (m.type() === 'error' && !/net::ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push(m.text()) })
try {
  await page.goto(URL)
  await page.click('[data-choice=sample]')
  await page.waitForFunction(() => /saved/i.test(document.querySelector('output')?.textContent ?? ''))
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)

  // Installable: a valid manifest with icons, served with a worker, by Chrome's own check.
  const cdp = await context.newCDPSession(page)
  const {installabilityErrors} = await cdp.send('Page.getInstallabilityErrors')
  // Playwright's throwaway profiles count as incognito, where nothing installs; every
  // other check of Chrome's must pass.
  assert.deepEqual(installabilityErrors.filter(e => e.errorId !== 'in-incognito'), [], 'Chrome reports the app installable')
  const manifest = await page.evaluate(async () => (await fetch('/manifest.webmanifest')).json())
  assert.equal(manifest.display, 'standalone')
  for (const icon of manifest.icons) {
    const size = await page.evaluate(async src => { const img = new Image(); img.src = src; await img.decode(); return img.naturalWidth + 'x' + img.naturalHeight }, icon.src)
    assert.equal(size, icon.sizes, icon.src)
  }
  console.log('✓ I7 Chrome finds the app installable: manifest, icons and service worker')

  // The cache holds exactly this build's public files.
  const before = await cached(page)
  assert.equal(before.names.length, 1)
  assert.deepEqual(before.paths, [...precache].sort())
  // Downloads made on the device never reach the cache.
  await page.click('#export')
  await page.waitForSelector('.export-download:enabled')
  await Promise.all([page.waitForEvent('download'), page.click('.export-download')])
  await page.click('.export-close')
  await page.click('#settings')
  await Promise.all([page.waitForEvent('download'), page.getByRole('button', {name: 'Download backup'}).click()])
  await page.click('.settings-close')
  assert.deepEqual(await cached(page), before, 'no private file was cached')
  console.log('✓ I7 only this version\'s public files are cached; downloads never are')

  // Offline: the board, a goal page and an export all work.
  await context.setOffline(true)
  await page.reload()
  await page.locator('.tile').nth(3).waitFor()
  await page.goto(URL + '#/career')
  await page.locator('#notes').waitFor()
  await page.click('.goal-wallpaper')
  await page.waitForSelector('.export-download:enabled')
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('.export-download')])
  const png = await readFile(await file.path())
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1080, 1920])
  await context.setOffline(false)
  assert.deepEqual(errors, [], 'page errors')
  console.log('✓ I7 with no connection the board reopens, a goal opens and a wallpaper exports')
  console.log('Offline app checks passed')
} finally { await browser.close() }
