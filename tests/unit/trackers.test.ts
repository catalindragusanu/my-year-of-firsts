import { describe, expect, it } from 'vitest'
import type { Entry } from '../../src/model'
import { addEntry, countdown, countdownText, datedItems, daysBetween, examState, filterOutings, pipeline, removeEntry, revisionFor, trackerWeek, updateEntry, weekSummary } from '../../src/trackers'
import { dueReminders, notificationFor, reminderText, unsent } from '../../src/reminders'
import { buildIcs, escapeText, fold } from '../../src/ics'
import { earnedBadges, longestRun, toAnnounce } from '../../src/badges'
import { weekStart } from '../../src/planner'
import { goal, step } from '../fixtures/goals'

const at = (date: string, time = '12:00') => new Date(`${date}T${time}`).getTime()

describe('career pipeline (F2a)', () => {
  const log: Entry[] = [
    { kind: 'application', id: 'a1', role: 'Junior developer', org: 'Synthetic Ltd', stage: 'interview', date: '2027-03-10' },
    { kind: 'application', id: 'a2', role: 'Graduate engineer', org: '', stage: 'applied', date: '2027-03-12' },
  ]
  it('groups applications by stage', () => {
    const groups = pipeline(log)
    expect(groups.interview.map(a => a.id)).toEqual(['a1'])
    expect(groups.applied.map(a => a.id)).toEqual(['a2'])
  })
  it('moving an interview date changes only its own reminder', () => {
    const board = [goal('c', [], { category: 'career', log })]
    const before = dueReminders(board, at('2027-03-11'))
    const moved = [{ ...board[0], log: updateEntry(log, 'a1', { date: '2027-03-11' }) }]
    const after = dueReminders(moved, at('2027-03-11'))
    const other = (list: typeof before) => list.find(r => r.key === 'e:a2')
    expect(other(after)).toEqual(other(before))
    expect(before.find(r => r.key === 'e:a1')?.when).toBe('overdue')
    expect(after.find(r => r.key === 'e:a1')?.when).toBe('today')
    // Only the moved reminder is notified again.
    const sent = Object.fromEntries(before.map(r => [r.key, r.date + '|' + r.when]))
    expect(unsent(after, sent).map(r => r.key)).toEqual(['e:a1'])
  })
  it('a closed application has no follow-up date', () => {
    const closed = updateEntry(log, 'a1', { stage: 'closed' })
    expect(datedItems([goal('c', [], { log: closed })]).map(i => i.key)).toEqual(['e:a2'])
  })
  it('ignores a change that would make the entry invalid (review)', () => {
    expect(updateEntry(log, 'a1', { stage: 'hired?' })).toEqual(log)
    expect(updateEntry(log, 'a1', { date: 'not a date' })).toEqual(log)
  })
})

describe('fitness log (F2c)', () => {
  const log: Entry[] = [
    { kind: 'activity', id: 'w1', date: '2027-03-01', type: 'walk', minutes: 30, weight: null },
    { kind: 'activity', id: 'w2', date: '2027-03-03', type: 'ride', minutes: 45, weight: null },
    { kind: 'activity', id: 'w3', date: '2027-03-03', type: 'walk', minutes: 20, weight: null },
    { kind: 'activity', id: 'w4', date: '2027-03-08', type: 'run', minutes: 25, weight: 70 },
  ]
  it('summarises a whole week without any weight', () => {
    const summary = weekSummary(log, '2027-03-07')
    expect(summary).toEqual({ activities: 3, minutes: 95, days: 2, byType: { walk: 50, ride: 45 } })
    expect(JSON.stringify(summary)).not.toMatch(/weight/)
  })
})

describe('family outings (F2d)', () => {
  const log: Entry[] = [
    { kind: 'outing', id: 'o1', title: 'Museum', hours: 3, budget: 'free', indoor: true, date: null },
    { kind: 'outing', id: 'o2', title: 'Bowling', hours: 2, budget: 'medium', indoor: true, date: null },
    { kind: 'outing', id: 'o3', title: 'Beach', hours: 6, budget: 'free', indoor: false, date: null },
  ]
  it('filters by time, budget and weather', () => {
    expect(filterOutings(log, { budget: 'free', place: 'indoor' }).map(o => o.id)).toEqual(['o1'])
    expect(filterOutings(log, { maxHours: 3 }).map(o => o.id)).toEqual(['o1', 'o2'])
    expect(filterOutings(log, { budget: 'low' }).map(o => o.id)).toEqual(['o1', 'o3'])
  })
  it('a scheduled outing shows on its own weekday in This week', () => {
    const scheduled = updateEntry(log, 'o1', { date: '2027-03-06' })
    const items = trackerWeek([goal('f', [], { category: 'family', log: scheduled })], at('2027-03-03'))
    expect(items).toMatchObject([{ key: 'e:o1', date: '2027-03-06', text: 'Family outing: Museum' }])
    expect(trackerWeek([goal('f', [], { log: scheduled })], at('2027-03-08'))).toEqual([])
  })
})

describe('exams and countdowns (F2b, F5)', () => {
  const exam: Entry = { kind: 'exam', id: 'e1', subject: 'Maths', date: '2027-06-01', sat: false, result: '' }
  const log: Entry[] = [exam, { kind: 'revision', id: 'r1', exam: 'e1', date: '2027-05-20', minutes: 45, done: true },
    { kind: 'revision', id: 'r2', exam: 'e1', date: '2027-05-18', minutes: 30, done: false }]
  it('counts calendar days across leap years and changes at local midnight', () => {
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2)
    expect(daysBetween('2027-02-28', '2027-03-01')).toBe(1)
    expect(daysBetween('2027-12-31', '2028-01-01')).toBe(1)
    const board = [goal('x', [], { category: 'exams', log })]
    expect(countdown(board, at('2027-05-31', '23:59:59')).days).toBe(1)
    expect(countdown(board, at('2027-06-01', '00:00:00')).days).toBe(0)
    expect(countdownText(countdown(board, at('2027-06-01', '00:00:00')))).toBe('Maths exam is today')
    expect(countdownText(countdown(board, at('2027-05-29')))).toBe('3 days to Maths exam')
  })
  it('falls back to the year end and never counts to a past or private exam', () => {
    const board = [goal('x', [], { log })]
    expect(countdown(board, at('2027-06-02'))).toEqual({ label: 'the end of 2027', date: '2027-12-31', days: 212 })
    expect(countdown([goal('x', [], { log, private: true })], at('2027-05-01')).label).toBe('the end of 2027')
    expect(countdownText(countdown([], at('2027-12-31')))).toBe('Last day of 2027')
    expect(countdown([], at('2028-01-01')).days).toBe(365)
  })
  it('keeps sitting an exam separate from its result', () => {
    const e = exam as Extract<Entry, { kind: 'exam' }>
    expect(examState(e, '2027-05-01')).toBe('upcoming')
    expect(examState({ ...e, sat: true }, '2027-06-02')).toBe('awaiting-result')
    expect(examState({ ...e, sat: true, result: 'B' }, '2027-06-02')).toBe('result')
    expect(examState(e, '2027-06-02')).toBe('date-passed')
  })
  it('sums finished revision and removes sessions with their exam', () => {
    expect(revisionFor(log, 'e1')).toMatchObject({ minutes: 45, done: 1 })
    expect(revisionFor(log, 'e1').sessions.map(s => s.id)).toEqual(['r2', 'r1'])
    expect(removeEntry(log, 'e1')).toEqual([])
    expect(addEntry(Array(300).fill(exam), exam)).toBeNull()
  })
})

describe('reminders (M3)', () => {
  const board = [
    goal('a', [step('m1', 'Book the venue', { due: '2027-04-01' }), step('m2', 'Done one', { due: '2027-04-01', done: true, doneAt: 1 })], { title: 'Party' }),
    goal('b', [step('m3', 'Call the clinic', { due: '2027-04-02' })], { title: 'Health', private: true }),
  ]
  const titles = (id: string) => board.find(g => g.id === id)!.title
  it('lists open items due by tomorrow', () => {
    expect(dueReminders(board, at('2027-04-01')).map(r => [r.key, r.when])).toEqual([['m:m1', 'today'], ['m:m3', 'tomorrow']])
  })
  it('never names a private goal or its step', () => {
    const [, health] = dueReminders(board, at('2027-04-01'))
    const text = reminderText(health, titles)
    expect(text).toBe('Something for a private goal is due tomorrow')
    expect(text).not.toMatch(/clinic|Health/)
    const many = notificationFor(dueReminders(board, at('2027-04-01')), titles)
    expect(many.body).not.toMatch(/clinic|Health/)
    expect(reminderText(dueReminders(board, at('2027-04-01'))[0], titles)).toBe('Book the venue (Party) is due today')
  })
})

describe('calendar export (F6)', () => {
  it('escapes text and folds long lines at 75 bytes', () => {
    expect(escapeText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne')
    const folded = fold('SUMMARY:' + 'é'.repeat(60))
    for (const line of folded.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    expect(folded.replace(/\r\n /g, '')).toBe('SUMMARY:' + 'é'.repeat(60))
  })
  it('writes all-day events that end the next day, across a year boundary', () => {
    const ics = buildIcs([{ uid: 'm:1', date: '2027-12-31', summary: 'Exam: Maths, paper 1' }], new Date('2027-01-02T03:04:05Z'))
    expect(ics).toContain('DTSTART;VALUE=DATE:20271231\r\nDTEND;VALUE=DATE:20280101\r\n')
    expect(ics).toContain('SUMMARY:Exam: Maths\\, paper 1\r\n')
    expect(ics).toContain('DTSTAMP:20270102T030405Z')
    expect(ics).toContain('UID:m:1@vision-2027.local')
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
  })
})

describe('badges (M2)', () => {
  it('finds runs of consecutive ISO weeks, across a year with 53 weeks', () => {
    expect(weekStart('2027-W01')).toBe('2027-01-04')
    expect(weekStart('2026-W53')).toBe('2026-12-28')
    expect(longestRun(['2026-W52', '2026-W53', '2027-W01', '2027-W02'])).toBe(4)
    expect(longestRun(['2027-W01', '2027-W02', '2027-W04'])).toBe(2)
  })
  it('awards each badge from the board and announces it once, also after a correction', () => {
    const done = step('s1', 'One', { done: true, doneAt: 1 })
    const board = [goal('a', [done, step('s2')]), goal('b', null, { checkins: ['2027-W01'] }), goal('c', [done]), goal('d', [], { checkins: ['2027-W02', '2027-W03', '2027-W04', '2027-W05'] })]
    const earned = earnedBadges(board)
    expect([...earned].sort()).toEqual(['first-step', 'four-goals', 'four-weeks', 'halfway'])
    expect(toAnnounce(earned, ['first-step'])).toEqual(['halfway', 'four-goals', 'four-weeks'])
    // Unticking by mistake removes the badge; ticking again earns it without a second announcement.
    const corrected = [goal('a', [step('s1'), step('s2')])]
    expect(earnedBadges(corrected).has('first-step')).toBe(false)
    expect(toAnnounce(earnedBadges(board), ['first-step', 'halfway', 'four-goals', 'four-weeks'])).toEqual([])
  })
})
