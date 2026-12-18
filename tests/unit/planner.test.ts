import { describe, expect, it } from 'vitest'
import { addDays, checkIn, isoWeek, localDate, nextAction, pin, streak, tidyPin, weekBounds, weeklyPlan } from '../../src/planner'
import { goal, step } from '../fixtures/goals'
import { isGoal } from '../../src/validate'

// Local times are built with the Date constructor, so these hold in every time zone.
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime()

describe('local dates and ISO weeks', () => {
  it.each([
    ['2027-01-01', '2026-W53'], ['2027-01-04', '2027-W01'], ['2024-12-30', '2025-W01'],
    ['2021-01-03', '2020-W53'], ['2027-12-31', '2027-W52'], ['2026-06-15', '2026-W25'],
  ])('%s is in %s', (date, week) => expect(isoWeek(date)).toBe(week))

  it('adds days across months, years and daylight-saving changes', () => {
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01')
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01')
    expect(addDays('2027-03-28', 1)).toBe('2027-03-29')
    expect(addDays('2027-10-31', -7)).toBe('2027-10-24')
  })

  it('weeks run Monday to Sunday', () => {
    expect(weekBounds('2027-01-06')).toEqual({ start: '2027-01-04', end: '2027-01-10' })
    expect(weekBounds('2027-01-10')).toEqual({ start: '2027-01-04', end: '2027-01-10' })
  })

  it('uses the local date, not the UTC one', () => {
    expect(localDate(at(2027, 1, 4, 23, 59))).toBe('2027-01-04')
    expect(localDate(at(2027, 1, 5, 0, 1))).toBe('2027-01-05')
  })
})

describe('next action (M4)', () => {
  const steps = [step('a', 'A', { done: true, doneAt: 5 }), step('b', 'B'), step('c', 'C', { due: '2027-02-01' }), step('d', 'D', { due: '2027-01-20' })]

  it('prefers the pinned step, then the one due soonest, then list order', () => {
    expect(nextAction(goal('g', steps, { pinned: 'b' }))?.id).toBe('b')
    expect(nextAction(goal('g', steps))?.id).toBe('d')
    expect(nextAction(goal('g', [steps[0], steps[1]]))?.id).toBe('b')
    expect(nextAction(goal('g', [steps[0]]))).toBeNull()
  })

  it('finishing the next action reveals the next eligible step', () => {
    const finished = goal('g', steps.map(s => s.id === 'd' ? { ...s, done: true, doneAt: 9 } : s))
    expect(nextAction(finished)?.id).toBe('c')
  })

  it('cannot pin a finished step, and a pin is dropped once its step is done or gone', () => {
    const g = goal('g', steps)
    expect(pin(g, 'a').pinned).toBeNull()
    const pinned = pin(g, 'b')
    expect(pinned.pinned).toBe('b')
    expect(tidyPin({ ...pinned, milestones: steps.filter(s => s.id !== 'b') }).pinned).toBeNull()
    expect(tidyPin({ ...pinned, milestones: steps.map(s => s.id === 'b' ? { ...s, done: true, doneAt: 1 } : s) }).pinned).toBeNull()
    expect(tidyPin(pinned)).toBe(pinned)
  })
})

describe('weekly planner (F1)', () => {
  // Wednesday 6 January 2027. The week runs from 4 to 10 January.
  const board = [
    goal('g1', [
      step('late', 'Late', { due: '2027-01-05' }),
      step('today', 'Today', { due: '2027-01-06' }),
      step('sunday', 'Sunday', { due: '2027-01-10' }),
      step('next-week', 'Next week', { due: '2027-01-11' }),
      step('pinned', 'Pinned'),
      step('undated', 'Undated'),
      step('done-monday', 'Done Monday', { done: true, doneAt: at(2027, 1, 4, 0, 5) }),
      step('done-before', 'Done Sunday before', { done: true, doneAt: at(2027, 1, 3, 23, 55) }),
    ], { pinned: 'pinned' }),
  ]
  const ids = (items: { milestone: { id: string } }[]) => items.map(i => i.milestone.id)

  it('groups steps by overdue, this week and done, each step once', () => {
    const plan = weeklyPlan(board, at(2027, 1, 6))
    expect(ids(plan.overdue)).toEqual(['late'])
    expect(ids(plan.week)).toEqual(['today', 'sunday', 'pinned'])
    expect(ids(plan.done)).toEqual(['done-monday'])
  })

  it('a step due today moves to overdue only after local midnight', () => {
    expect(ids(weeklyPlan(board, at(2027, 1, 6, 23, 59)).overdue)).toEqual(['late'])
    expect(ids(weeklyPlan(board, at(2027, 1, 7, 0, 0)).overdue)).toEqual(['late', 'today'])
  })

  it('a new week starts at midnight on Monday: last week\'s done list empties', () => {
    expect(ids(weeklyPlan(board, at(2027, 1, 10, 23, 59)).done)).toEqual(['done-monday'])
    const monday = weeklyPlan(board, at(2027, 1, 11, 0, 0))
    expect(ids(monday.done)).toEqual([])
    expect(ids(monday.week)).toContain('next-week')
  })

  it('completing the pinned step moves it to done', () => {
    const finished = [{ ...board[0], milestones: board[0].milestones!.map(s => s.id === 'pinned' ? { ...s, done: true, doneAt: at(2027, 1, 6) } : s) }]
    const plan = weeklyPlan(finished, at(2027, 1, 6, 13))
    expect(ids(plan.week)).not.toContain('pinned')
    expect(ids(plan.done)[0]).toBe('pinned')
  })
})

describe('weekly check-in (M1)', () => {
  it('records the week once', () => {
    const g = goal('g')
    const once = checkIn(g, at(2027, 1, 6))!
    expect(once.checkins).toEqual(['2027-W01'])
    expect(checkIn(once, at(2027, 1, 10, 23))).toBeNull()
    expect(checkIn(once, at(2027, 1, 11))?.checkins).toEqual(['2027-W01', '2027-W02'])
  })

  it('a streak survives the current week until it ends, and a missed week keeps past weeks', () => {
    const weeks = ['2026-W52', '2026-W53', '2027-W01']
    expect(streak(weeks, at(2027, 1, 6))).toBe(3)
    expect(streak(weeks, at(2027, 1, 13))).toBe(3) // this week not done yet
    expect(streak(weeks, at(2027, 1, 20))).toBe(0) // a whole week missed
    const after = checkIn(goal('g', [], { checkins: weeks }), at(2027, 1, 20))!
    expect(after.checkins).toEqual([...weeks, '2027-W03'])
    expect(streak(after.checkins, at(2027, 1, 20))).toBe(1)
  })

  it('stored check-ins must be sorted, unique week keys', () => {
    expect(isGoal(goal('g', [], { checkins: ['2027-W01', '2027-W02'] }))).toBe(true)
    expect(isGoal(goal('g', [], { checkins: ['2027-W02', '2027-W01'] }))).toBe(false)
    expect(isGoal(goal('g', [], { checkins: ['2027-W01', '2027-W01'] }))).toBe(false)
    expect(isGoal(goal('g', [], { checkins: ['2027-W54'] }))).toBe(false)
  })

  it('stored due dates must be real dates and pins must name a step', () => {
    expect(isGoal(goal('g', [step('a', 'A', { due: '2027-02-29' })]))).toBe(false)
    expect(isGoal(goal('g', [step('a', 'A', { due: '2028-02-29' })]))).toBe(true)
    expect(isGoal(goal('g', [step('a')], { pinned: 'b' }))).toBe(false)
    expect(isGoal(goal('g', null, { pinned: 'a' }))).toBe(false)
  })
})
