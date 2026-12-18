/*
  The strip under the board's header: today's affirmation in your own words (M7) and a
  weekly prompt to make a fresh wallpaper (F10). Both are opt-in in Settings, can be hidden
  from the strip itself, and never leave this device. The app never changes the device's
  wallpaper: the prompt only opens the export dialog.
*/
import { affirmationFor, wallpaperDue } from './journal'
import type { Journal, Settings } from './model'

export type PromptContext = {
  settings: () => Settings
  journal: () => Journal
  /** Hidden in public mode, behind dialogs and on blocking screens. */
  hidden: () => boolean
  muteAffirmation: () => void
  editAffirmations: () => void
  makeWallpaper: () => void
  /** "Not this week": the prompt returns a week later. */
  snoozeWallpaper: () => void
}

function button(parent: HTMLElement, text: string, action: () => void, label?: string): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'; b.textContent = text
  if (label) b.setAttribute('aria-label', label)
  b.onclick = action
  parent.append(b)
  return b
}

/** Draws the strip after `after` (the header), or removes it when there is nothing to show. */
export function drawPrompts(after: HTMLElement, ctx: PromptContext, now = new Date()): void {
  let strip = document.querySelector<HTMLElement>('.daily')
  const settings = ctx.settings()
  const words = settings.affirmation ? affirmationFor(settings.affirmations, now) : null
  const wallpaper = settings.weeklyWallpaper && wallpaperDue(ctx.journal(), now.getTime())
  if (ctx.hidden() || (!words && !wallpaper)) { strip?.remove(); return }
  if (!strip) {
    strip = document.createElement('section')
    strip.className = 'daily'
    strip.setAttribute('aria-label', 'For today')
    after.after(strip)
  }
  strip.replaceChildren()
  if (words) {
    const row = document.createElement('div')
    row.className = 'daily-affirmation'
    const text = document.createElement('p')
    text.textContent = words
    row.append(text)
    button(row, 'Edit', ctx.editAffirmations, 'Edit your affirmations')
    button(row, 'Hide', ctx.muteAffirmation, 'Hide affirmations')
    strip.append(row)
  }
  if (wallpaper) {
    const row = document.createElement('div')
    row.className = 'daily-wallpaper'
    const text = document.createElement('p')
    text.textContent = 'A new week: make a fresh wallpaper with your current progress. Your device wallpaper is never changed for you.'
    row.append(text)
    button(row, 'Make a wallpaper', ctx.makeWallpaper)
    button(row, 'Not this week', ctx.snoozeWallpaper)
    strip.append(row)
  }
}
