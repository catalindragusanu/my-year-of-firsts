import { LOCALES, type SeasonSetting, type Settings } from './model'
import { MAX_BACKUP_BYTES, parseBackup, type ParsedBackup } from './backup'
import { MIN_PASSPHRASE, openBackup, protectedHeader } from './vault'
import './settings.css'
import { formatDate } from './locale'

export type Inventory = { goals: number, milestones: number, notes: number, photos: number, photoBytes: number, rescue: number }

export type SettingsContext = {
  settings: () => Settings
  setSettings: (next: Settings) => void
  /** null when storage is unavailable. */
  inventory: () => Promise<Inventory | null>
  /** Downloads a .vision backup, encrypted with `passphrase` if given (RP05). Rejects if it could not be made. */
  backup: (passphrase?: string) => Promise<void>
  /** Replaces the board with a validated backup in one transaction. */
  restore: (backup: Extract<ParsedBackup, { ok: true }>) => Promise<void>
  /** Deletes every record and pending change. */
  wipe: () => Promise<void>
}

/** Optional extras the panel can open; kept out of the context so tests can omit them. */
export type SettingsExtras = {
  shortcuts?: () => void
  curtain?: () => void
  /** Draws the passphrase lock controls (P2). */
  lock?: (parent: HTMLElement, close: () => void) => void
  /** Asks the browser for permission to show notifications (M3). */
  notifications?: () => Promise<NotificationPermission | 'unsupported'>
}

const MB = 1024 * 1024
const mb = (bytes: number) => bytes < MB ? `${Math.max(1, Math.round(bytes / 1024))} KB`
  : bytes < 1024 * MB ? `${(bytes / MB).toFixed(1)} MB` : `${(bytes / MB / 1024).toFixed(1)} GB`

const systemLight = window.matchMedia('(prefers-color-scheme: light)')
const systemReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
let applied: Settings | undefined

/** The theme actually shown: 'auto' follows the device's light or dark appearance (D2). */
export const resolvedTheme = (settings: Settings) => settings.theme === 'auto' ? (systemLight.matches ? 'minimal' : 'night') : settings.theme
/** Movement is on only if both the person and the system allow it (RA07). */
export const motionAllowed = (settings: Settings) => settings.motion && !systemReducedMotion.matches

/** Applies display settings to the page. */
export function applySettings(settings: Settings): void {
  applied = settings
  const root = document.documentElement
  root.classList.toggle('high-contrast', settings.contrast)
  root.style.setProperty('--text-scale', String(settings.textScale))
  root.classList.toggle('text-large', settings.textScale > 1)
  root.dataset.theme = resolvedTheme(settings)
  root.classList.toggle('motion-off', !motionAllowed(settings))
  root.classList.toggle('lite', settings.lite)
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--ink-950').trim())
}
// The device switching between light and dark, or turning on reduced motion, applies at once.
for (const query of [systemLight, systemReducedMotion]) query.addEventListener('change', () => { if (applied) applySettings(applied) })

const THEME_NAMES = [
  ['auto', 'Follow my device', 'Gallery Night when the device is dark, Minimal Light when it is light'],
  ['night', 'Gallery Night', 'Dark gallery with copper light'],
  ['sunrise', 'Sunrise', 'Warm dusk colours'],
  ['paper', 'Paper Journal', 'Light, like a paper notebook'],
  ['minimal', 'Minimal Light', 'Plain and bright for daylight'],
] as const

/** Describes storage use and whether the browser may clear it (DB8). */
export async function storageReport(): Promise<{ usage: string, persistence: 'persisted' | 'not-persisted' | 'unsupported' }> {
  const storage = navigator.storage
  if (!storage?.estimate) return { usage: 'This browser does not report how much space is used.', persistence: 'unsupported' }
  const { usage = 0, quota = 0 } = await storage.estimate()
  const persisted = storage.persisted ? await storage.persisted() : null
  return {
    usage: quota ? `Using ${mb(usage)} of about ${mb(quota)} this browser allows.` : `Using ${mb(usage)}.`,
    persistence: persisted === null ? 'unsupported' : persisted ? 'persisted' : 'not-persisted',
  }
}

const PERSISTENCE_TEXT = {
  persisted: 'Protected: the browser will not clear your board to free up space.',
  'not-persisted': 'Not protected: the browser may clear your board when space runs low. Keep a backup.',
  unsupported: 'This browser cannot protect your board from being cleared. Keep a backup.',
} as const

function el<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text) node.textContent = text
  parent.append(node)
  return node
}
function button(parent: HTMLElement, text: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const b = el(parent, 'button', text, cls)
  b.type = 'button'
  b.onclick = onClick
  return b
}

/** Opens the settings dialog: display, storage, backup and privacy. */
export function showSettings(ctx: SettingsContext, extras: SettingsExtras = {}): void {
  if (document.querySelector('.settings-dialog')) return
  const trigger = document.activeElement as HTMLElement | null
  const dialog = document.createElement('dialog')
  dialog.className = 'settings-dialog'
  dialog.setAttribute('aria-labelledby', 'settings-heading')
  const head = el(dialog, 'div', '', 'settings-head')
  el(head, 'h2', 'Settings and privacy').id = 'settings-heading'
  const close = button(head, '×', () => dialog.close(), 'settings-close')
  close.setAttribute('aria-label', 'Close settings')
  const status = el(dialog, 'p', '', 'settings-status')
  status.setAttribute('role', 'status')
  const say = (text: string) => { status.textContent = text }

  // Display (P6)
  const display = el(dialog, 'section')
  el(display, 'h3', 'Display')
  const contrastLabel = el(display, 'label', '', 'settings-check')
  const contrast = el(contrastLabel, 'input')
  contrast.type = 'checkbox'
  contrast.checked = ctx.settings().contrast
  el(contrastLabel, 'span', 'High contrast: solid panels and stronger outlines')
  contrast.onchange = () => {
    ctx.setSettings({ ...ctx.settings(), contrast: contrast.checked })
    say(`High contrast ${contrast.checked ? 'on' : 'off'}.`)
  }
  const themes = el(display, 'fieldset', '', 'settings-sizes settings-themes')
  el(themes, 'legend', 'Theme')
  for (const [value, label, hint] of THEME_NAMES) {
    const option = el(themes, 'label')
    const radio = el(option, 'input')
    radio.type = 'radio'; radio.name = 'theme'; radio.value = value
    radio.checked = ctx.settings().theme === value
    radio.onchange = () => { ctx.setSettings({ ...ctx.settings(), theme: value }); say(`Theme: ${label}.`) }
    el(option, 'span', label)
    el(option, 'small', hint, 'settings-hint')
  }
  const motionLabel = el(display, 'label', '', 'settings-check')
  const motion = el(motionLabel, 'input')
  motion.type = 'checkbox'
  el(motionLabel, 'span', 'Movement: camera drift and celebration effects')
  const motionNote = el(display, 'p', '', 'settings-note')
  motionNote.id = 'motion-note'
  motion.setAttribute('aria-describedby', motionNote.id)
  const drawMotion = () => {
    motion.checked = ctx.settings().motion && !systemReducedMotion.matches
    motion.disabled = systemReducedMotion.matches
    motionNote.textContent = systemReducedMotion.matches ? 'Off, because this device asks apps to reduce motion.' : ''
    motionNote.hidden = !systemReducedMotion.matches
  }
  drawMotion()
  motion.onchange = () => {
    ctx.setSettings({ ...ctx.settings(), motion: motion.checked })
    say(`Movement ${motion.checked ? 'on' : 'off'}.`)
  }
  const liteLabel = el(display, 'label', '', 'settings-check')
  const lite = el(liteLabel, 'input')
  lite.type = 'checkbox'
  lite.checked = ctx.settings().lite
  el(liteLabel, 'span', 'Lite mode: a still gallery without 3D, for older devices and longer battery life')
  lite.onchange = () => {
    ctx.setSettings({ ...ctx.settings(), lite: lite.checked })
    say(`Lite mode ${lite.checked ? 'on. The 3D gallery is off until you turn this off' : 'off'}.`)
  }
  const swipeLabel = el(display, 'label', '', 'settings-check')
  const swipe = el(swipeLabel, 'input')
  swipe.type = 'checkbox'
  swipe.checked = ctx.settings().swipe
  el(swipeLabel, 'span', 'Swipe sideways on a goal page to open the next or previous goal')
  swipe.onchange = () => { ctx.setSettings({ ...ctx.settings(), swipe: swipe.checked }); say(`Swiping between goals ${swipe.checked ? 'on' : 'off'}.`) }
  const keysLabel = el(display, 'label', '', 'settings-check')
  const keys = el(keysLabel, 'input')
  keys.type = 'checkbox'
  keys.checked = ctx.settings().keys
  el(keysLabel, 'span', 'Press ? to open the keyboard shortcut guide')
  keys.onchange = () => { ctx.setSettings({ ...ctx.settings(), keys: keys.checked }); say(`The ? shortcut is ${keys.checked ? 'on' : 'off'}.`) }
  const sizes = el(display, 'fieldset', '', 'settings-sizes')
  el(sizes, 'legend', 'Text size')
  for (const [value, label] of [[1, 'Standard'], [1.25, 'Large'], [1.5, 'Largest']] as const) {
    const option = el(sizes, 'label')
    const radio = el(option, 'input')
    radio.type = 'radio'; radio.name = 'text-scale'; radio.value = String(value)
    radio.checked = ctx.settings().textScale === value
    radio.onchange = () => { ctx.setSettings({ ...ctx.settings(), textScale: value }); say(`Text size: ${label}.`) }
    el(option, 'span', label)
  }

  const listLabel = el(display, 'label', '', 'settings-check')
  const list = el(listLabel, 'input')
  list.type = 'checkbox'
  list.checked = ctx.settings().view === 'list'
  el(listLabel, 'span', 'Plain list: show goals as rows with their progress, without photos or 3D')
  list.onchange = () => { collage.checked = false; ctx.setSettings({ ...ctx.settings(), view: list.checked ? 'list' : 'gallery' }); say(`Plain list ${list.checked ? 'on' : 'off'}.`) }
  // Freeform collage (D6): tiles at their own places; the list view and the collage exclude each other.
  const collageLabel = el(display, 'label', '', 'settings-check')
  const collage = el(collageLabel, 'input')
  collage.type = 'checkbox'
  collage.checked = ctx.settings().view === 'collage'
  el(collageLabel, 'span', 'Collage: place and tilt goals freely. In Edit mode drag a goal, or use the arrow keys (Shift and an arrow resizes). Narrow screens show the usual grid')
  collage.onchange = () => { list.checked = false; ctx.setSettings({ ...ctx.settings(), view: collage.checked ? 'collage' : 'gallery' }); say(`Collage ${collage.checked ? 'on' : 'off'}.`) }
  const check = (parent: HTMLElement, text: string, value: boolean, change: (on: boolean) => void, cls = '') => {
    const label = el(parent, 'label', '', 'settings-check' + (cls ? ' ' + cls : ''))
    const box = el(label, 'input')
    box.type = 'checkbox'; box.checked = value
    el(label, 'span', text)
    box.onchange = () => change(box.checked)
    return box
  }
  check(display, 'Caption colours from each photo, always readable', ctx.settings().matchCaptions, on => { ctx.setSettings({ ...ctx.settings(), matchCaptions: on }); say(`Photo caption colours ${on ? 'on' : 'off'}.`) })
  // Seasonal room lighting (D7).
  const seasonLabel = el(display, 'label', '', 'settings-select')
  el(seasonLabel, 'span', 'Room lighting ')
  const season = el(seasonLabel, 'select')
  season.className = 'settings-season'
  for (const [value, name] of [['off', 'Standard'], ['north', 'By season (northern hemisphere)'], ['south', 'By season (southern hemisphere)'], ['spring', 'Always spring'], ['summer', 'Always summer'], ['autumn', 'Always autumn'], ['winter', 'Always winter']] as const)
    season.add(new Option(name, value, false, ctx.settings().season === value))
  season.onchange = () => { ctx.setSettings({ ...ctx.settings(), season: season.value as SeasonSetting }); say(`Room lighting: ${season.selectedOptions[0].text}.`) }
  check(display, 'Quiet ambient sound in the gallery (starts silent, stops when you leave)', ctx.settings().audio, on => { ctx.setSettings({ ...ctx.settings(), audio: on }); say(`Ambient sound ${on ? 'on' : 'off'}.`) }, 'settings-audio')
  // Dates and numbers (P7). The app's own words stay in English.
  const localeLabel = el(display, 'label', '', 'settings-select')
  el(localeLabel, 'span', 'Dates and numbers ')
  const locale = el(localeLabel, 'select')
  locale.className = 'settings-locale'
  locale.add(new Option('As on this device', '', false, ctx.settings().locale === ''))
  const names = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(undefined, { type: 'language' }) : null
  for (const code of LOCALES) locale.add(new Option(`${names?.of(code) ?? code} (${new Date(2027, 2, 4).toLocaleDateString(code)})`, code, false, ctx.settings().locale === code))
  locale.onchange = () => { ctx.setSettings({ ...ctx.settings(), locale: locale.value }); say(`Dates and numbers: ${locale.selectedOptions[0].text}.`) }
  el(display, 'p', 'Changes how dates and numbers are written. The app’s own words stay in English; you can give each goal a title in another language in Edit.', 'settings-note')
  const publicLabel = el(display, 'label', '', 'settings-check')
  const publicBox = el(publicLabel, 'input')
  publicBox.type = 'checkbox'
  publicBox.checked = ctx.settings().publicMode
  el(publicLabel, 'span', 'Public mode: show each goal’s public wording, and “Private goal” for private goals without one, everywhere including exports')
  publicBox.onchange = () => { ctx.setSettings({ ...ctx.settings(), publicMode: publicBox.checked }); say(`Public mode ${publicBox.checked ? 'on' : 'off'}.`) }

  if (extras.shortcuts) {
    const keys = button(display, 'Keyboard shortcuts', () => { dialog.close(); extras.shortcuts!() }, 'settings-keys')
    keys.setAttribute('aria-haspopup', 'dialog')
  }

  // Reminders (M3)
  const reminders = el(dialog, 'section')
  el(reminders, 'h3', 'Reminders')
  const remindLabel = el(reminders, 'label', '', 'settings-check')
  const remind = el(remindLabel, 'input')
  remind.type = 'checkbox'
  remind.checked = ctx.settings().reminders
  el(remindLabel, 'span', 'Remind me about steps and dates that are overdue, due today or due tomorrow')
  el(reminders, 'p', 'Reminders appear on your board while the app is open, and as a notification if you allow them. Nothing can appear while the app is closed: you see missed reminders the next time you open it. Notifications never name a private goal.', 'settings-note')
  remind.onchange = async () => {
    ctx.setSettings({ ...ctx.settings(), reminders: remind.checked })
    if (!remind.checked) { say('Reminders off.'); return }
    const permission = await (extras.notifications?.() ?? Promise.resolve('unsupported' as const))
    say(permission === 'granted' ? 'Reminders on, with notifications.'
      : permission === 'denied' ? 'Reminders on, in the app only. Notifications are blocked for this site; you can allow them in your browser’s site settings.'
      : permission === 'unsupported' ? 'Reminders on, in the app only. This browser cannot show notifications.'
      : 'Reminders on, in the app only.')
  }

  // Your day (M7, F10) and progress records (DB10).
  const day = el(dialog, 'section')
  el(day, 'h3', 'Your day')
  check(day, 'Show a daily affirmation in your own words', ctx.settings().affirmation, on => { ctx.setSettings({ ...ctx.settings(), affirmation: on }); say(on ? (ctx.settings().affirmations.length ? 'Affirmations on.' : 'Affirmations on. Write at least one below.') : 'Affirmations off.') }, 'settings-affirm')
  const wordsLabel = el(day, 'label', '', 'settings-words')
  el(wordsLabel, 'span', 'Your affirmations, one per line (one is shown each day)')
  const words = el(wordsLabel, 'textarea')
  words.rows = 4
  words.value = ctx.settings().affirmations.join('\n')
  words.onchange = () => {
    const list = words.value.split('\n').map(w => w.trim()).filter(Boolean).slice(0, 30).map(w => w.slice(0, 200))
    ctx.setSettings({ ...ctx.settings(), affirmations: list })
    say(`${list.length} ${list.length === 1 ? 'affirmation' : 'affirmations'} saved.`)
  }
  el(day, 'p', 'Affirmations stay on this device and are hidden in public mode.', 'settings-note')
  check(day, 'Remind me each week to make a fresh wallpaper', ctx.settings().weeklyWallpaper, on => { ctx.setSettings({ ...ctx.settings(), weeklyWallpaper: on }); say(`Weekly wallpaper reminder ${on ? 'on' : 'off'}.`) }, 'settings-weekly')
  el(day, 'p', 'The app never changes your device wallpaper: it only reminds you, and you choose what to download.', 'settings-note')
  check(day, 'Show "Draft with an assistant" on goal pages (copy and paste only: the app sends nothing)', ctx.settings().assistant, on => { ctx.setSettings({ ...ctx.settings(), assistant: on }); say(on ? 'Assistant drafts on. Find them under Milestones on each goal page.' : 'Assistant drafts off.') }, 'settings-assistant')
  check(day, 'Keep a monthly progress snapshot (titles and steps done, never notes)', ctx.settings().snapshots, on => { ctx.setSettings({ ...ctx.settings(), snapshots: on }); say(on ? 'Monthly snapshots on.' : 'Monthly snapshots off. Earlier snapshots are kept until you delete them on the Progress page.') }, 'settings-snapshots')

  // Storage (DB8)
  const storage = el(dialog, 'section')
  el(storage, 'h3', 'Storage on this device')
  const usage = el(storage, 'p', 'Checking…')
  const persistence = el(storage, 'p')
  const protect = button(storage, 'Ask the browser to keep my board', async () => {
    const granted = await navigator.storage?.persist?.().catch(() => false)
    say(granted ? 'The browser agreed to keep your board.' : 'The browser said no. It decides based on how you use this site. Keep a backup to be safe.')
    void refreshStorage()
  })
  protect.hidden = true
  async function refreshStorage() {
    try {
      const report = await storageReport()
      usage.textContent = report.usage
      persistence.textContent = PERSISTENCE_TEXT[report.persistence]
      protect.hidden = report.persistence !== 'not-persisted' || !navigator.storage?.persist
    } catch {
      usage.textContent = 'Storage details are unavailable.'
      persistence.textContent = PERSISTENCE_TEXT.unsupported
    }
  }

  // Backup and restore (DB7)
  const backup = el(dialog, 'section')
  const backupHeading = el(backup, 'h3', 'Backup')
  backupHeading.tabIndex = -1
  el(backup, 'p', 'A backup file holds every goal, milestone, note and photo. Only notes encrypted by the passphrase lock stay encrypted in it; everything else can be read, so keep it somewhere private.')
  // Protected backups (RP05): the whole file encrypted with a passphrase.
  const protectLabel = el(backup, 'label', '', 'settings-check')
  const protectBox = el(protectLabel, 'input')
  protectBox.type = 'checkbox'
  el(protectLabel, 'span', 'Protect this backup with a passphrase: photos, notes and everything else are encrypted')
  const passLabel = el(backup, 'label', `Backup passphrase (at least ${MIN_PASSPHRASE} characters)`, 'settings-pass')
  const pass = el(passLabel, 'input')
  pass.type = 'password'; pass.autocomplete = 'new-password'; pass.minLength = MIN_PASSPHRASE
  const passNote = el(backup, 'p', 'Without this passphrase the backup cannot be opened by anyone, including you. Write it down somewhere safe.', 'settings-note')
  passLabel.hidden = passNote.hidden = true
  protectBox.onchange = () => { passLabel.hidden = passNote.hidden = !protectBox.checked; if (protectBox.checked) pass.focus() }
  const backupRow = el(backup, 'div', '', 'settings-row')
  button(backupRow, 'Download backup', async () => {
    if (protectBox.checked && pass.value.length < MIN_PASSPHRASE) { say(`Choose a passphrase of at least ${MIN_PASSPHRASE} characters.`); pass.focus(); return }
    say(protectBox.checked ? 'Preparing and encrypting your backup…' : 'Preparing your backup…')
    try {
      await ctx.backup(protectBox.checked ? pass.value : undefined)
      say(protectBox.checked ? 'Protected backup downloaded. You need the passphrase to restore it.' : 'Backup downloaded. Check your downloads folder.')
    } catch { say('The backup could not be made. Try again.') } finally { pass.value = '' }
  })
  const fileLabel = el(backupRow, 'label', 'Restore from backup…', 'settings-file')
  const file = el(fileLabel, 'input')
  file.type = 'file'
  file.accept = '.vision,application/json'
  const preview = el(backup, 'div', '', 'settings-preview')
  preview.hidden = true
  file.onchange = async () => {
    const chosen = file.files?.[0]
    file.value = ''
    if (!chosen) return
    preview.hidden = true
    if (chosen.size > MAX_BACKUP_BYTES) { say('This file is too large to be a vision board backup. Nothing was changed.'); return }
    const content = await chosen.text().catch(() => '')
    const sealed = protectedHeader(content)
    if (sealed) { askPassphrase(sealed); return }
    showPreview(parseBackup(content, chosen.size))
  }
  /** A protected backup: nothing in it is read until the passphrase opens it (RP05). */
  function askPassphrase(sealed: NonNullable<ReturnType<typeof protectedHeader>>) {
    preview.replaceChildren()
    const form = el(preview, 'form', '', 'settings-unlock')
    el(form, 'p', 'This backup is protected. Enter its passphrase to check what it holds.')
    const label = el(form, 'label', 'Backup passphrase', 'settings-pass')
    const input = el(label, 'input')
    input.type = 'password'; input.autocomplete = 'current-password'; input.required = true
    const row = el(form, 'div', '', 'settings-row')
    button(row, 'Cancel', () => { preview.hidden = true; say('Restore cancelled. Nothing was changed.'); file.focus() })
    const open = el(row, 'button', 'Open backup'); open.type = 'submit'
    form.onsubmit = async event => {
      event.preventDefault()
      open.disabled = true
      say('Opening the backup…')
      const plain = await openBackup(sealed, input.value)
      open.disabled = false
      if (plain === null) { say('That passphrase does not open this backup, or the file was changed. Nothing was changed.'); input.select(); return }
      input.value = ''
      showPreview(parseBackup(plain, plain.length))
    }
    preview.hidden = false
    say('This backup is protected by a passphrase.')
    input.focus()
  }
  function showPreview(parsed: ParsedBackup) {
    if (!parsed.ok) { preview.hidden = true; say(parsed.error + ' Nothing was changed.'); return }
    const p = parsed.preview
    preview.replaceChildren()
    const when = p.exportedAt ? formatDate(new Date(p.exportedAt), {}) : 'an unknown date'
    el(preview, 'p', `Backup from ${when}: ${p.goals} goals, ${p.milestones} milestones, ${p.notes} notes and ${p.photos} photos.`)
    const list = el(preview, 'ul')
    for (const title of p.titles) el(list, 'li', title)
    if (p.encrypted) el(preview, 'p', 'Its notes are encrypted. To read them you need the passphrase, or recovery code, in use when it was made.')
    el(preview, 'p', 'Restoring replaces everything on this board.', 'settings-warning')
    const row = el(preview, 'div', '', 'settings-row')
    const cancel = button(row, 'Cancel', () => { preview.hidden = true; say('Restore cancelled. Nothing was changed.'); file.focus() })
    const confirm = button(row, 'Replace my board', async () => {
      confirm.disabled = true
      try { await ctx.restore(parsed); preview.hidden = true; backupHeading.focus(); say('Board restored from backup.'); void refreshInventory() }
      catch { say('The backup could not be restored. Your board is unchanged.'); confirm.disabled = false }
    }, 'danger')
    preview.hidden = false
    say(`Backup checked: ${p.goals} goals, ${p.milestones} milestones, ${p.notes} notes and ${p.photos} photos. Restoring replaces everything on this board.`)
    cancel.focus()
  }

  // Privacy (P8)
  const privacy = el(dialog, 'section')
  el(privacy, 'h3', 'Privacy')
  if (extras.curtain) {
    el(privacy, 'p', 'Sharing your screen? Hide everything at once with Ctrl+Shift+H, or here. The same keys bring it back.')
    button(privacy, 'Hide my board now', () => { dialog.close(); extras.curtain!() })
  }
  extras.lock?.(privacy, () => dialog.close())
  el(privacy, 'p', 'Your board is stored only in this browser on this device. Nothing is sent anywhere. Notes never appear in images or text you export.')
  const inventory = el(privacy, 'p')
  async function refreshInventory() {
    const counts = await ctx.inventory().catch(() => null)
    inventory.textContent = counts
      ? `Stored now: ${counts.goals} goals, ${counts.milestones} milestones, ${counts.notes} notes, ${counts.photos} photos (${mb(counts.photoBytes)})${counts.rescue ? ' and an older copy of the board' : ''}.`
      : 'Storage is unavailable, so nothing is stored on this device.'
  }
  const wipeBox = el(privacy, 'div', '', 'settings-confirm')
  const wipe = button(privacy, 'Delete all data…', () => {
    wipeBox.hidden = false; wipe.hidden = true; keep.focus()
  }, 'danger')
  wipeBox.hidden = true
  const wipeText = el(wipeBox, 'p', 'Delete every goal, milestone, note, photo, older copy and unsaved change from this browser? This cannot be undone. Download a backup first if you may want them back.')
  const row = el(wipeBox, 'div', '', 'settings-row')
  const keep = button(row, 'Keep my data', () => { wipeBox.hidden = true; wipe.hidden = false; wipe.focus(); say('Nothing was deleted.') })
  const confirmWipe = button(row, 'Delete everything', async () => {
    confirmWipe.disabled = true
    try { await ctx.wipe(); dialog.close() } catch { say('Deleting failed. Some data may remain. Try again.'); confirmWipe.disabled = false }
  }, 'danger')
  wipeText.id = 'wipe-warning'
  for (const b of [keep, confirmWipe]) b.setAttribute('aria-describedby', wipeText.id)

  document.body.append(dialog)
  dialog.addEventListener('close', () => { dialog.remove(); if (trigger?.isConnected) trigger.focus() }, { once: true })
  dialog.showModal()
  void refreshStorage()
  void refreshInventory()
}
