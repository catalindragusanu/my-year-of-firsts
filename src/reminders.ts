/*
  Opt-in reminders (M3). Reminders cover anything dated and not done: milestone due dates
  and tracker entries such as interviews, outings, exams and revision. They are shown in
  the app whenever it is open, and also as system notifications if the person allowed
  them. A web app with no server cannot wake itself up, so nothing is shown while the app
  is closed: missed reminders appear the next time it opens.

  Wording is private by default: a notification can appear on a lock screen, so it never
  names a private goal or its steps.
*/
import type { Goal } from './model'
import { addDays, localDate } from './planner'
import { datedItems, type DatedItem } from './trackers'

export type Reminder = DatedItem & { when: 'overdue' | 'today' | 'tomorrow' }

/** Open dated items that are overdue, due today or due tomorrow, soonest first. */
export function dueReminders(goals: readonly Goal[], now: number): Reminder[] {
  const today = localDate(now), tomorrow = addDays(today, 1)
  return datedItems(goals).filter(i => !i.done && i.date <= tomorrow)
    .map(i => ({ ...i, when: i.date < today ? 'overdue' as const : i.date === today ? 'today' as const : 'tomorrow' as const }))
}

const WHEN = { overdue: 'is overdue', today: 'is due today', tomorrow: 'is due tomorrow' } as const

/**
 * The text of one reminder. A private goal's reminder says only that something private
 * is due; `titleOf` gives a goal's shown title (its public wording in public mode).
 */
export function reminderText(r: Reminder, titleOf: (goalId: string) => string): string {
  if (r.private) return `Something for a private goal ${WHEN[r.when]}`
  return `${r.text} (${titleOf(r.goalId)}) ${WHEN[r.when]}`
}

/** One notification for everything new: its title and body. */
export function notificationFor(reminders: readonly Reminder[], titleOf: (goalId: string) => string): { title: string, body: string } {
  if (reminders.length === 1) return { title: '2027 reminder', body: reminderText(reminders[0], titleOf) }
  const overdue = reminders.filter(r => r.when === 'overdue').length
  return {
    title: '2027 reminders',
    body: `${reminders.length} things need you${overdue ? `, ${overdue} overdue` : ''}. Open your board to see them.`,
  }
}

/**
 * Reminders not yet notified today. `sent` maps each reminder key to the date it was last
 * notified for; a moved date counts as a new reminder, so only that one is sent again.
 */
export function unsent(reminders: readonly Reminder[], sent: Record<string, string>): Reminder[] {
  return reminders.filter(r => sent[r.key] !== r.date + '|' + r.when)
}
