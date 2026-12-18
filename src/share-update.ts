/*
  An accountability update (M6): a short progress summary you copy or download and send
  yourself. Nothing is ever sent by the app, and there are no links to share or revoke.
  Private goals are left out unless ticked for this update; notes, moods, weights and
  tracker details are never included. Public mode uses each goal's public wording.
*/
import type { Goal } from './model'
import { milestonesOf, shownTitle } from './content'
import { formatDay } from './locale'
import { progress } from './ops'
import { localDate, nextAction } from './planner'

export type Period = 'week' | 'month'

/** The first day of the period that contains `now`, as "YYYY-MM-DD" (weeks start on Monday). */
export function periodStart(period: Period, now: Date): string {
  const d = new Date(now.getFullYear(), now.getMonth(), period === 'month' ? 1 : now.getDate(), 12)
  if (period === 'week') d.setDate(d.getDate() - (d.getDay() + 6) % 7)
  return localDate(d)
}

/** The update text for the chosen goals, in board order. */
export function updateText(goals: readonly Goal[], chosen: ReadonlySet<string>, period: Period, now: Date): string {
  const since = periodStart(period, now)
  const lines = [period === 'week' ? `My progress this week (since ${formatDay(since, { weekday: 'long', day: 'numeric', month: 'long' })})` : `My progress this month (${formatDay(since, { month: 'long', year: 'numeric' })})`, '']
  const picked = goals.filter(g => chosen.has(g.id))
  for (const goal of picked) {
    const steps = milestonesOf(goal)
    const { done, total } = progress(steps)
    const recent = steps.filter(m => m.done && m.doneAt && localDate(m.doneAt) >= since).length
    lines.push(`• ${shownTitle(goal)}: ${recent ? `${recent} ${recent === 1 ? 'step' : 'steps'} finished, ` : ''}${done} of ${total} done`)
    const next = nextAction(goal)
    // A private goal's own words stay out even when it is included.
    if (next && !goal.private) lines.push(`  Next: ${next.text}`)
  }
  if (!picked.length) lines.push('No goals chosen.')
  return lines.join('\n')
}

/** The dialog: choose goals and a period, see exactly what will be copied, then copy or download it. */
export function showShareUpdate(goals: readonly Goal[]): void {
  const trigger = document.activeElement as HTMLElement | null
  const dialog = document.createElement('dialog')
  dialog.className = 'share-dialog'
  dialog.setAttribute('aria-labelledby', 'share-title')
  dialog.innerHTML = `<h2 id="share-title">Share a progress update</h2>
    <p>Copy this summary and send it to someone who keeps you on track. The app never sends anything itself.</p>
    <fieldset class="share-goals"><legend>Goals to include</legend></fieldset>
    <label class="share-period">Period <select><option value="week">This week</option><option value="month">This month</option></select></label>
    <label class="share-preview-label" for="share-preview">Exactly what will be copied</label>
    <textarea id="share-preview" class="share-preview" readonly rows="8"></textarea>
    <p class="share-status" role="status"></p>
    <div class="share-actions"><button type="button" class="share-copy">Copy</button><button type="button" class="share-download">Download as text</button><button type="button" class="share-close">Close</button></div>`
  const set = dialog.querySelector('fieldset')!
  const chosen = new Set(goals.filter(g => !g.private).map(g => g.id))
  for (const goal of goals) {
    const label = document.createElement('label')
    const box = document.createElement('input')
    box.type = 'checkbox'; box.checked = chosen.has(goal.id)
    box.onchange = () => { if (box.checked) chosen.add(goal.id); else chosen.delete(goal.id); draw(true) }
    label.append(box, ' ' + shownTitle(goal) + (goal.private ? ' (private)' : ''))
    set.append(label)
  }
  const period = dialog.querySelector('select')!
  const preview = dialog.querySelector('textarea')!
  const status = dialog.querySelector<HTMLElement>('.share-status')!
  const draw = (announce = false) => {
    preview.value = updateText(goals, chosen, period.value === 'month' ? 'month' : 'week', new Date())
    status.textContent = announce ? `Preview updated: ${chosen.size} ${chosen.size === 1 ? 'goal' : 'goals'}.` : ''
  }
  period.onchange = () => draw(true)
  dialog.querySelector<HTMLButtonElement>('.share-copy')!.onclick = async () => {
    try { await navigator.clipboard.writeText(preview.value); status.textContent = 'Copied. Paste it wherever you like.' }
    catch { preview.focus(); preview.select(); status.textContent = 'Copying is not allowed here: the text is selected, so press Ctrl+C or Cmd+C.' }
  }
  dialog.querySelector<HTMLButtonElement>('.share-download')!.onclick = () => {
    const url = URL.createObjectURL(new Blob([preview.value], { type: 'text/plain;charset=utf-8' })), link = document.createElement('a')
    link.href = url; link.download = 'my-2027-update.txt'; link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 30000)
    status.textContent = 'Downloaded. Check your downloads.'
  }
  dialog.querySelector<HTMLButtonElement>('.share-close')!.onclick = () => dialog.close()
  dialog.addEventListener('close', () => { dialog.remove(); trigger?.focus() }, { once: true })
  document.body.append(dialog)
  draw()
  dialog.showModal()
}
