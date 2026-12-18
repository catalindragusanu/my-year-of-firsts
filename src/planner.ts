import type { Goal, Milestone } from './model'
import { milestonesOf } from './content'
import { LIMITS } from './validate'

/*
  Dates in the planner are local calendar dates ("YYYY-MM-DD") and local ISO weeks
  ("2027-W05", Monday to Sunday). Nothing is stored as a UTC day, so a task due today
  stays due today until local midnight, wherever the person is.
*/

const pad = (n: number) => String(n).padStart(2, '0')

/** The local calendar date of `time`. */
export function localDate(time: number | Date): string {
  const d = new Date(time)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Parses "YYYY-MM-DD" as local midnight. */
function parseDate(date: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** Adds whole days to a local date, across month, year and daylight-saving changes. */
export function addDays(date: string, days: number): string {
  const d = parseDate(date)
  d.setDate(d.getDate() + days)
  return localDate(d)
}

/** The ISO week of a local date: weeks start on Monday, week 1 holds the year's first Thursday. */
export function isoWeek(date: string): string {
  const d = parseDate(date)
  const weekday = (d.getDay() + 6) % 7 // Monday 0 … Sunday 6
  const thursday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - weekday + 3)
  const jan1 = new Date(thursday.getFullYear(), 0, 1)
  const dayOfYear = Math.round((thursday.getTime() - jan1.getTime()) / 86_400_000)
  return `${thursday.getFullYear()}-W${pad(Math.floor(dayOfYear / 7) + 1)}`
}

/** The Monday that starts an ISO week key such as "2027-W05". */
export function weekStart(week: string): string {
  const [year, number] = [Number(week.slice(0, 4)), Number(week.slice(6))]
  // 4 January is always in week 1.
  const jan4 = localDate(new Date(year, 0, 4))
  return addDays(weekBounds(jan4).start, (number - 1) * 7)
}

/** Monday and Sunday of the week holding `date`. */
export function weekBounds(date: string): { start: string, end: string } {
  const start = addDays(date, -((parseDate(date).getDay() + 6) % 7))
  return { start, end: addDays(start, 6) }
}

/*
  Next action (M4): the pinned milestone while it is open; otherwise the open milestone
  due soonest; otherwise the first open one in the person's order.
*/
export function nextAction(goal: Goal): Milestone | null {
  const open = milestonesOf(goal).filter(m => !m.done)
  const pinned = open.find(m => m.id === goal.pinned)
  if (pinned) return pinned
  const dated = open.filter(m => m.due).sort((a, b) => a.due!.localeCompare(b.due!))
  return dated[0] ?? open[0] ?? null
}

export type PlanItem = { goal: Goal, milestone: Milestone, pinned: boolean }
export type Plan = { overdue: PlanItem[], week: PlanItem[], done: PlanItem[] }

/**
 * The weekly planner (F1). Overdue: open and due before today. This week: open and due
 * from today to Sunday, or pinned. Done: completed since Monday. Each step appears once.
 */
export function weeklyPlan(goals: Goal[], now: number): Plan {
  const today = localDate(now)
  const { start, end } = weekBounds(today)
  const plan: Plan = { overdue: [], week: [], done: [] }
  for (const goal of goals) {
    for (const milestone of milestonesOf(goal)) {
      const item = { goal, milestone, pinned: goal.pinned === milestone.id }
      if (milestone.done) {
        if (milestone.doneAt !== null && localDate(milestone.doneAt) >= start) plan.done.push(item)
      } else if (milestone.due && milestone.due < today) plan.overdue.push(item)
      else if (item.pinned || (milestone.due && milestone.due <= end)) plan.week.push(item)
    }
  }
  const byDue = (a: PlanItem, b: PlanItem) => (a.milestone.due ?? '9').localeCompare(b.milestone.due ?? '9')
  plan.overdue.sort(byDue); plan.week.sort(byDue)
  plan.done.sort((a, b) => (b.milestone.doneAt ?? 0) - (a.milestone.doneAt ?? 0))
  return plan
}

/** Pins `id` as the goal's next action, or clears the pin. A finished step cannot be pinned. */
export function pin(goal: Goal, id: string | null): Goal {
  if (id === null) return { ...goal, pinned: null }
  const step = goal.milestones?.find(m => m.id === id)
  return step && !step.done ? { ...goal, pinned: id } : goal
}

/**
 * A goal whose pinned step was removed or finished drops the pin; one whose Before and
 * after step (RD01) was removed or lost its photo drops that choice.
 */
export function tidyPin(goal: Goal): Goal {
  let next = goal
  if (next.pinned !== null) {
    const step = next.milestones?.find(m => m.id === next.pinned)
    if (!step || step.done) next = { ...next, pinned: null }
  }
  if (next.after !== null && !next.milestones?.some(m => m.id === next.after && m.photo)) next = { ...next, after: null }
  return next
}

/*
  Weekly check-in (M1): one tap records the current week, even without a finished step.
  A week is recorded once. Missing weeks end the streak but never remove past weeks.
*/
export function checkIn(goal: Goal, now: number): Goal | null {
  const week = isoWeek(localDate(now))
  if (goal.checkins.includes(week)) return null
  return { ...goal, checkins: [...goal.checkins, week].sort().slice(-LIMITS.checkins) }
}

/** Weeks in a row with a check-in, ending this week, or last week while this one is still open. */
export function streak(checkins: readonly string[], now: number): number {
  const weeks = new Set(checkins)
  let day = weekBounds(localDate(now)).start
  if (!weeks.has(isoWeek(day))) day = addDays(day, -7)
  let count = 0
  while (weeks.has(isoWeek(day))) { count++; day = addDays(day, -7) }
  return count
}

export const checkedInThisWeek = (goal: Goal, now: number) => goal.checkins.includes(isoWeek(localDate(now)))
