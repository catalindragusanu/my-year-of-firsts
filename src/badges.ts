/*
  Achievement badges (M2). A badge is shown while the board earns it, so correcting a
  mistake (unticking a step ticked by accident) also removes the badge. Each badge is
  announced only the first time it is earned: the IDs already announced are stored, so
  earning one again after a correction is never celebrated twice.
*/
import type { Goal } from './model'
import { milestonesOf } from './content'
import { progress } from './ops'
import { addDays, isoWeek, weekStart } from './planner'

export const BADGES = [
  { id: 'first-step', name: 'First step', text: 'Finish your first milestone.' },
  { id: 'halfway', name: 'Halfway there', text: 'Finish half the milestones of one goal.' },
  { id: 'four-goals', name: 'Four on the go', text: 'Make progress on four goals: a finished step or a check-in.' },
  { id: 'four-weeks', name: 'Four-week streak', text: 'Check in on one goal four weeks in a row.' },
] as const
export type BadgeId = typeof BADGES[number]['id']

/** The longest run of consecutive ISO weeks in a sorted list of week keys. */
export function longestRun(weeks: readonly string[]): number {
  let best = 0, run = 0, previous = ''
  for (const week of weeks) {
    run = previous && isoWeek(addDays(weekStart(previous), 7)) === week ? run + 1 : 1
    best = Math.max(best, run)
    previous = week
  }
  return best
}

/** Badges the board earns now. */
export function earnedBadges(goals: readonly Goal[]): Set<BadgeId> {
  const earned = new Set<BadgeId>()
  const counts = goals.map(g => progress(milestonesOf(g)))
  if (counts.some(c => c.done > 0)) earned.add('first-step')
  if (counts.some(c => c.total > 0 && c.done * 2 >= c.total)) earned.add('halfway')
  if (goals.filter((g, i) => counts[i].done > 0 || g.checkins.length > 0).length >= 4) earned.add('four-goals')
  if (goals.some(g => longestRun(g.checkins) >= 4)) earned.add('four-weeks')
  return earned
}

/** Earned badges never announced before, in badge order. */
export function toAnnounce(earned: ReadonlySet<BadgeId>, announced: readonly string[]): BadgeId[] {
  return BADGES.map(b => b.id).filter(id => earned.has(id) && !announced.includes(id))
}
