import type { SaveState } from './store'

let timer = 0

/** Announces a short message in the polite live region. */
export function notice(text: string, persistent = false): void {
  const status = document.querySelector('output')!
  status.textContent = text
  clearTimeout(timer)
  if (!persistent) timer = window.setTimeout(() => { status.textContent = '' }, 2600)
}

export type SaveActions = { retry: () => void, rescue: () => void }

type Bar = { el: HTMLElement, text: HTMLParagraphElement, retry: HTMLButtonElement }
let bar: Bar | undefined
let retryRequested = false

/**
 * A visible bar with actions for when saving fails. Its buttons are built once so focus
 * survives repeated failures. It sits before <output> so the toast can stack above it,
 * and its measured height is published as --save-bar-h for padding and the toast offset.
 */
function problemBar(actions: SaveActions): Bar {
  if (bar) return bar
  const el = document.createElement('div')
  el.className = 'save-problem'
  el.setAttribute('role', 'group')
  el.setAttribute('aria-label', 'Saving problem')
  el.hidden = true
  const text = document.createElement('p')
  const retry = button('Retry now', () => { retryRequested = true; actions.retry() })
  el.append(text, retry, button('Download a copy', actions.rescue))
  document.body.insertBefore(el, document.querySelector('output'))
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--save-bar-h', el.hidden ? '0px' : el.offsetHeight + 'px')
  }).observe(el)
  bar = { el, text, retry }
  return bar
}

function setBarVisible(b: Bar, visible: boolean): void {
  b.el.hidden = !visible
  document.documentElement.classList.toggle('has-save-problem', visible)
  document.documentElement.style.setProperty('--save-bar-h', visible ? b.el.offsetHeight + 'px' : '0px')
}

export function showSaveState(state: SaveState, actions: SaveActions): void {
  const b = problemBar(actions)
  switch (state.kind) {
    case 'saved': {
      const recovered = !b.el.hidden
      retryRequested = false
      if (recovered) {
        // Keep focus on the page if it was on a bar button that is about to disappear.
        const focusInBar = b.el.contains(document.activeElement)
        setBarVisible(b, false)
        if (focusInBar) document.querySelector<HTMLElement>('#notes, #edit')?.focus()
        notice('Saved on this device. Your changes are safe again.')
      } else if (!state.quiet) notice(state.message ?? 'Saved on this device')
      return
    }
    case 'failed':
    case 'unavailable': {
      const message = state.kind === 'failed'
        ? `Not saved. ${state.reason} Trying again in ${Math.round(state.retryIn / 1000)} s.`
        : (state.reason ?? 'Changes are in memory only. Browser storage is unavailable.')
      const wasHidden = b.el.hidden
      // An action taken while storage is unavailable is still announced once.
      if (state.kind === 'unavailable' && state.message && !wasHidden) { notice(state.message + '. Kept in memory only.'); return }
      b.text.textContent = message
      b.retry.hidden = state.kind !== 'failed'
      setBarVisible(b, true)
      // Announce the first failure and any failure after pressing Retry; automatic
      // retries update the bar quietly.
      if (wasHidden || retryRequested) notice(retryRequested ? 'Still not saved. ' + message.slice(11) : message, true)
      retryRequested = false
      return
    }
    default:
      return
  }
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const el = document.createElement('button')
  el.type = 'button'
  el.textContent = label
  el.onclick = onClick
  return el
}
