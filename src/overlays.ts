import { coverTitle, uncoverTitle } from './title'

/**
 * Keeps a modal that must not be dismissed open. Chrome lets a second Escape close a
 * dialog even when the first cancel was prevented, so the keypress is stopped and a close
 * that slips through shows it again.
 */
export function holdOpen(dialog: HTMLDialogElement, held: () => boolean): void {
  dialog.addEventListener('keydown', event => { if (event.key === 'Escape' && held()) event.preventDefault() })
  dialog.addEventListener('cancel', event => { if (held()) event.preventDefault() })
  dialog.addEventListener('close', () => { if (held() && dialog.isConnected) dialog.showModal() })
}
/*
  Two full overlays that work from anywhere in the app.

  Keyboard shortcut guide (RA06): every action with a shortcut, in one panel. Escape or
  Close returns focus to the control that was focused before it opened.

  Privacy curtain (RP06): Ctrl+Shift+H hides everything at once, during a screen share
  for example. It opens above every other dialog, including photo viewers, and gives the
  tab a neutral title, since tab titles show in shared screens too. Escape does not lift
  it; only the same shortcut or the Show button does.
*/

export const CURTAIN_KEYS = 'Ctrl+Shift+H'

const SHORTCUTS: [string, string][] = [
  ['?', 'Show this list of shortcuts'],
  [CURTAIN_KEYS, 'Hide the board at once, and show it again'],
  ['Ctrl+Z', 'Undo the last change (outside text fields)'],
  ['Ctrl+Y or Ctrl+Shift+Z', 'Redo'],
  ['Alt+← or Alt+→', 'In Edit mode, move the focused goal one place'],
  ['← or →', 'In a photo viewer, previous or next photo'],
  ['Escape', 'Close a dialog or cancel moving a goal'],
  ['Tab and Shift+Tab', 'Move between controls'],
]

function make<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text) el.textContent = text
  parent.append(el)
  return el
}

/** Opens the shortcut guide, unless it is already open. */
export function showShortcuts(): void {
  if (document.querySelector('dialog.shortcuts')) return
  const previous = document.activeElement as HTMLElement | null
  const dialog = make(document.body, 'dialog', '', 'shortcuts')
  dialog.setAttribute('aria-labelledby', 'shortcuts-title')
  const head = make(dialog, 'div', '', 'shortcuts-head')
  make(head, 'h2', 'Keyboard shortcuts').id = 'shortcuts-title'
  const close = make(head, 'button', '×')
  close.type = 'button'
  close.setAttribute('aria-label', 'Close shortcuts')
  close.onclick = () => dialog.close()
  const list = make(dialog, 'dl')
  for (const [keys, action] of SHORTCUTS) {
    const row = make(list, 'div')
    const term = make(row, 'dt')
    keys.split(/( or | and )/).forEach(part => /^ (or|and) $/.test(part) ? term.append(part) : make(term, 'kbd', part))
    make(row, 'dd', action)
  }
  make(dialog, 'p', 'Shortcuts with Ctrl use the Command key on a Mac.', 'shortcuts-note')
  dialog.onclose = () => {
    dialog.remove()
    if (previous?.isConnected) previous.focus()
  }
  dialog.showModal()
  close.focus()
}

let curtain: { dialog: HTMLDialogElement, previous: HTMLElement | null } | undefined

export const curtainUp = () => !!curtain

/** Hides the whole app, or shows it again if it is hidden. */
export function toggleCurtain(): void {
  if (curtain) { liftCurtain(); return }
  const dialog = make(document.body, 'dialog', '', 'curtain')
  curtain = { dialog, previous: document.activeElement as HTMLElement | null }
  coverTitle()
  document.documentElement.classList.add('curtained')
  dialog.setAttribute('aria-labelledby', 'curtain-title')
  make(dialog, 'h2', 'Board hidden').id = 'curtain-title'
  make(dialog, 'p', `Press ${CURTAIN_KEYS} or select Show my board to bring it back.`)
  const show = make(dialog, 'button', 'Show my board')
  show.type = 'button'
  show.onclick = liftCurtain
  // Escape must not reveal the board by accident.
  holdOpen(dialog, () => curtain?.dialog === dialog)
  dialog.showModal()
  show.focus()
}

function liftCurtain(): void {
  if (!curtain) return
  const { dialog, previous } = curtain
  curtain = undefined
  dialog.close()
  dialog.remove()
  document.documentElement.classList.remove('curtained')
  uncoverTitle()
  if (previous?.isConnected) previous.focus()
}
