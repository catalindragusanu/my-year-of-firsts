import type { LegacyGoal } from './model'
import { downloadJson } from './store'

export type RecoveryActions = {
  /** Converts the readable goals and saves them. Rejects if saving failed. */
  continueWith: (goals: LegacyGoal[]) => Promise<void>
  /** Starts again with the sample board. Rejects if saving failed. */
  startAgain: () => Promise<void>
}

/**
 * Shown instead of the board when the saved board cannot be read. Nothing is written
 * until the person chooses. The unreadable record itself is never changed or deleted:
 * the new board is saved alongside it, so the rescue file can always be made again.
 */
export function renderRecovery(container: HTMLElement, raw: unknown, readable: LegacyGoal[], actions: RecoveryActions): void {
  const section = document.createElement('section')
  section.className = 'recovery'
  section.setAttribute('aria-labelledby', 'recovery-heading')
  const heading = document.createElement('h2')
  heading.id = 'recovery-heading'
  heading.tabIndex = -1
  heading.textContent = 'Your saved board could not be opened'
  const intro = document.createElement('p')
  intro.textContent = 'Nothing has been changed or deleted. Download a rescue file first. It holds everything that was saved, including private notes and photos, so keep it somewhere only you can open.'
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  const actionsRow = document.createElement('div')
  actionsRow.className = 'recovery-actions'

  // aria-disabled rather than disabled keeps the focused button in place while working.
  let working = false
  const setWorking = (value: boolean) => {
    working = value
    for (const el of actionsRow.querySelectorAll('button')) el.setAttribute('aria-disabled', String(value))
  }

  const rescue = button('Download rescue file', () => {
    if (working) return
    downloadJson(raw, `vision-board-rescue-${new Date().toISOString().slice(0, 10)}.json`)
    status.textContent = 'Rescue file downloaded. Check your downloads folder.'
  })
  rescue.classList.add('primary')
  actionsRow.append(rescue)

  const choose = async (run: () => Promise<void>) => {
    if (working) return
    setWorking(true)
    status.textContent = 'Saving…'
    try {
      await run()
    } catch {
      status.textContent = 'Could not save, so nothing was changed. Try again, or download the rescue file.'
      setWorking(false)
    }
  }
  if (readable.length) {
    actionsRow.append(button(`Continue with ${readable.length} readable ${readable.length === 1 ? 'goal' : 'goals'}`,
      () => void choose(() => actions.continueWith(readable))))
  }
  actionsRow.append(button('Start again with the sample board', () => void choose(actions.startAgain)))

  const note = document.createElement('p')
  note.className = 'recovery-note'
  note.textContent = 'The unreadable board stays stored in this browser either way, until you choose Delete all data in Settings.'
  section.append(heading, intro, actionsRow, status, note)
  container.replaceChildren(section)
  heading.focus()
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const el = document.createElement('button')
  el.type = 'button'
  el.textContent = label
  el.onclick = onClick
  return el
}
