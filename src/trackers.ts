/*
  Goal trackers (F2a–F2d) and countdowns (F5). Entries live in each goal's `log`, so they
  are saved, undone, versioned and backed up with the goal. Everything here is pure and
  works on local calendar dates ("YYYY-MM-DD"), like the weekly planner.
*/
import type { Activity, Application, Budget, Entry, Exam, Goal, Outing, Revision } from './model'
import { milestonesOf } from './content'
import { localDate, weekBounds } from './planner'
import { isEntry, LIMITS } from './validate'

/** Which tracker a goal's page shows, from its category. */
export type TrackerKind = 'career' | 'fitness' | 'family' | 'exams'
export const trackerOf = (goal: Pick<Goal, 'category'>): TrackerKind | null =>
  (['career', 'fitness', 'family', 'exams'] as const).find(kind => kind === goal.category) ?? null

export const byKind = <K extends Entry['kind']>(log: readonly Entry[], kind: K) =>
  log.filter((e): e is Extract<Entry, { kind: K }> => e.kind === kind)

/** Adds an entry, unless the log is full. */
export function addEntry(log: readonly Entry[], entry: Entry): Entry[] | null {
  return log.length >= LIMITS.log ? null : [...log, entry]
}

/**
 * Changes one entry; the others are untouched. A change that would make the entry
 * invalid is ignored, so one bad value can never make the whole goal unreadable.
 */
export function updateEntry(log: readonly Entry[], id: string, change: Record<string, unknown>): Entry[] {
  return log.map(e => {
    if (e.id !== id) return e
    const next: unknown = { ...e, ...change, kind: e.kind, id: e.id }
    return isEntry(next) ? next : e
  })
}

/** Removes an entry; removing an exam removes its revision sessions too. */
export function removeEntry(log: readonly Entry[], id: string): Entry[] {
  return log.filter(e => e.id !== id && !(e.kind === 'revision' && e.exam === id))
}

/* ---------- Career pipeline (F2a) ---------- */

export const STAGE_NAMES: Record<Application['stage'], string> = {
  interested: 'Interested', applied: 'Applied', interview: 'Interview', offer: 'Offer', closed: 'Closed',
}

/** Applications grouped by stage, in pipeline order. */
export function pipeline(log: readonly Entry[]): Record<Application['stage'], Application[]> {
  const groups: Record<Application['stage'], Application[]> = { interested: [], applied: [], interview: [], offer: [], closed: [] }
  for (const a of byKind(log, 'application')) groups[a.stage].push(a)
  return groups
}

/* ---------- Fitness log (F2c) ---------- */

export type WeekSummary = { activities: number, minutes: number, days: number, byType: Partial<Record<Activity['type'], number>> }

/** One week's activities, Monday to Sunday. Weight is never part of a summary. */
export function weekSummary(log: readonly Entry[], date: string): WeekSummary {
  const { start, end } = weekBounds(date)
  const week = byKind(log, 'activity').filter(a => a.date >= start && a.date <= end)
  const byType: WeekSummary['byType'] = {}
  for (const a of week) byType[a.type] = (byType[a.type] ?? 0) + a.minutes
  return { activities: week.length, minutes: week.reduce((n, a) => n + a.minutes, 0), days: new Set(week.map(a => a.date)).size, byType }
}

/* ---------- Family outings (F2d) ---------- */

export type OutingFilter = { maxHours?: number, budget?: Budget | 'any', place?: 'indoor' | 'outdoor' | 'any' }
const BUDGET_ORDER: Budget[] = ['free', 'low', 'medium']

/** Ideas that fit the time, the budget (this or cheaper) and the weather (indoor or outdoor). */
export function filterOutings(log: readonly Entry[], filter: OutingFilter): Outing[] {
  return byKind(log, 'outing').filter(o =>
    (filter.maxHours === undefined || o.hours <= filter.maxHours)
    && (!filter.budget || filter.budget === 'any' || BUDGET_ORDER.indexOf(o.budget) <= BUDGET_ORDER.indexOf(filter.budget))
    && (!filter.place || filter.place === 'any' || o.indoor === (filter.place === 'indoor')))
}

/* ---------- Exams (F2b) ---------- */

/** Revision for one exam: its sessions by date, finished minutes and finished sessions. */
export function revisionFor(log: readonly Entry[], exam: string): { sessions: Revision[], minutes: number, done: number } {
  const sessions = byKind(log, 'revision').filter(r => r.exam === exam).sort((a, b) => a.date.localeCompare(b.date))
  return { sessions, minutes: sessions.filter(r => r.done).reduce((n, r) => n + r.minutes, 0), done: sessions.filter(r => r.done).length }
}

/** Where an exam stands. Attendance and results are separate: a sat exam is not a pass. */
export function examState(exam: Exam, today: string): 'upcoming' | 'today' | 'awaiting-result' | 'result' | 'date-passed' | 'no-date' {
  if (exam.sat) return exam.result ? 'result' : 'awaiting-result'
  if (!exam.date) return 'no-date'
  return exam.date > today ? 'upcoming' : exam.date === today ? 'today' : 'date-passed'
}

/* ---------- Countdowns (F5) ---------- */

/**
 * Whole calendar days from `from` to `to`, both local dates. Counted on the calendar, not
 * in hours, so daylight-saving changes and leap days never shift it, and it changes at
 * local midnight.
 */
export function daysBetween(from: string, to: string): number {
  const utc = (date: string) => { const [y, m, d] = date.split('-').map(Number); return Date.UTC(y, m - 1, d) }
  return Math.round((utc(to) - utc(from)) / 86_400_000)
}

export const daysText = (days: number) => days === 1 ? '1 day' : `${days} days`

export type Countdown = { label: string, date: string, days: number }

/**
 * The board's countdown: the next exam not yet sat, from goals that are not private, or
 * else the end of the year. Never a date in the past.
 */
export function countdown(goals: readonly Goal[], now: number): Countdown {
  const today = localDate(now)
  const next = goals.filter(g => !g.private).flatMap(g => byKind(g.log, 'exam'))
    .filter(e => !e.sat && e.date !== null && e.date >= today)
    .sort((a, b) => a.date!.localeCompare(b.date!))[0]
  if (next) return { label: `${next.subject} exam`, date: next.date!, days: daysBetween(today, next.date!) }
  const end = `${today.slice(0, 4)}-12-31`
  return { label: `the end of ${today.slice(0, 4)}`, date: end, days: daysBetween(today, end) }
}

/** "12 days to Maths exam", "Maths exam is today", "Last day of 2027". */
export function countdownText(c: Countdown): string {
  if (c.days > 0) return `${daysText(c.days)} to ${c.label}`
  return c.label.startsWith('the end of') ? `Last day of ${c.date.slice(0, 4)}` : `${c.label[0].toUpperCase()}${c.label.slice(1)} is today`
}

/* ---------- Dated items: This week, reminders and calendar export ---------- */

/** Anything with a date: a milestone due date or a tracker entry. The key never changes when others do. */
export type DatedItem = { key: string, goalId: string, date: string, text: string, done: boolean, private: boolean, kind: 'milestone' | Entry['kind'] }

/** Every dated thing on the board, by date, with the private flag of its goal. */
export function datedItems(goals: readonly Goal[]): DatedItem[] {
  const items: DatedItem[] = []
  for (const goal of goals) {
    const base = { goalId: goal.id, private: goal.private }
    for (const m of milestonesOf(goal)) if (m.due) items.push({ ...base, key: 'm:' + m.id, date: m.due, text: m.text, done: m.done, kind: 'milestone' })
    const subjects = new Map(byKind(goal.log, 'exam').map(e => [e.id, e.subject]))
    for (const e of goal.log) {
      const add = (date: string | null, text: string, done: boolean) => { if (date) items.push({ ...base, key: 'e:' + e.id, date, text, done, kind: e.kind }) }
      if (e.kind === 'application' && e.stage !== 'closed')
        add(e.date, `${e.stage === 'interview' ? 'Interview' : 'Follow up'}: ${e.role}${e.org ? ', ' + e.org : ''}`, false)
      else if (e.kind === 'outing') add(e.date, `Family outing: ${e.title}`, false)
      else if (e.kind === 'exam') add(e.date, `Exam: ${e.subject}`, e.sat)
      else if (e.kind === 'revision') add(e.date, `Revise ${subjects.get(e.exam) ?? ''} (${e.minutes} min)`, e.done)
    }
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key))
}

/** Tracker entries dated this week; milestones have their own sections in This week. */
export function trackerWeek(goals: readonly Goal[], now: number): DatedItem[] {
  const { start, end } = weekBounds(localDate(now))
  return datedItems(goals).filter(i => i.kind !== 'milestone' && i.date >= start && i.date <= end)
}
