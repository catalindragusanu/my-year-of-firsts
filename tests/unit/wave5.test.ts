import { describe, expect, it } from 'vitest'
import { emptyJournal, type Journal } from '../../src/model'
import { activityByDay, addSession, mergeJournal, addSnapshot, affirmationFor, celebrationDue, daysOfYear, deleteMood, level, markCelebrated, normalizeJournal, recordMood, seasonFor, seasonGalleries, seasonOf, seasonOfMonth, snapshotDue, takeSnapshot, wallpaperDue, WEEK_MS } from '../../src/journal'
import { captionColours, contrast } from '../../src/colour'
import { clampPlace, collageRects, defaultPlace, movePlace } from '../../src/collage'
import { effectiveDpi, posterPdf, posterPixels } from '../../src/poster'
import { periodStart, updateText } from '../../src/share-update'
import { elapsedMs, pause, remainingMs, resume, type Running } from '../../src/focus-session'
import { isGoal, isSettings, isEntry, normalizeSettings } from '../../src/validate'
import { defaultSettings } from '../../src/model'
import { goal, step } from '../fixtures/goals'

const at = (s: string) => new Date(s).getTime()

describe('journal records (M5, M9, DB10, M11, F10)', () => {
  it('keeps valid items of a damaged journal and drops the rest', () => {
    const j = normalizeJournal({ moods: [{ date: '2027-03-01', mood: 3, energy: 2 }, { date: 'x', mood: 9 }], sessions: [{ id: 's1', goalId: 'g1', date: '2027-03-01', minutes: 25 }, 'bad'], snapshots: 'no', celebrated: { g1: 5, 'bad id!': 3 }, wallpaperAt: 'soon' })
    expect(j.moods).toHaveLength(1)
    expect(j.sessions).toHaveLength(1)
    expect(j.snapshots).toEqual([])
    expect(j.celebrated).toEqual({ g1: 5 })
    expect(j.wallpaperAt).toBeNull()
    expect(normalizeJournal(null)).toEqual(emptyJournal())
  })
  it('keeps one mood per day; skipping leaves no entry; delete removes it', () => {
    let j = recordMood(emptyJournal(), { date: '2027-03-02', mood: 2, energy: 2 })
    j = recordMood(j, { date: '2027-03-02', mood: 4, energy: 5 })
    j = recordMood(j, { date: '2027-03-04', mood: 3, energy: 3 })
    expect(j.moods.map(m => [m.date, m.mood])).toEqual([['2027-03-02', 4], ['2027-03-04', 3]])
    expect(deleteMood(j, '2027-03-02').moods.map(m => m.date)).toEqual(['2027-03-04'])
  })
  it('records a focus session once, however often it is reported', () => {
    const s = { id: 'f1', goalId: 'g1', date: '2027-03-01', minutes: 25 }
    const j = addSession(addSession(emptyJournal(), s), s)
    expect(j.sessions).toHaveLength(1)
  })
  it('takes one snapshot per month, never fills in missed months, and keeps the newest 24', () => {
    const goals = [goal('g1', [step('a', 'a', { done: true }), step('b')], { notes: 'secret' })]
    let j: Journal = emptyJournal()
    expect(snapshotDue(j, goals, at('2027-01-10T12:00'))).toBe(true)
    j = addSnapshot(j, takeSnapshot(goals, at('2027-01-10T12:00')))
    expect(snapshotDue(j, goals, at('2027-01-28T12:00'))).toBe(false)
    // Opened again in April: February and March stay empty.
    j = addSnapshot(j, takeSnapshot(goals, at('2027-04-02T12:00')))
    expect(j.snapshots.map(s => s.month)).toEqual(['2027-01', '2027-04'])
    expect(JSON.stringify(j.snapshots)).not.toContain('secret')
    expect(j.snapshots[0].goals[0]).toMatchObject({ done: 1, total: 2 })
    for (let m = 0; m < 30; m++) j = addSnapshot(j, takeSnapshot(goals, new Date(2028, m, 5, 12).getTime()))
    expect(j.snapshots).toHaveLength(24)
    expect(snapshotDue(emptyJournal(), [], Date.now())).toBe(false)
    // Deleted this month: none is taken again until the next month.
    const skipped = { ...emptyJournal(), skipMonth: '2027-05' }
    expect(snapshotDue(skipped, goals, at('2027-05-20T12:00'))).toBe(false)
    expect(snapshotDue(skipped, goals, at('2027-06-01T12:00'))).toBe(true)
    // A goal with an unusual picture path keeps its snapshot valid.
    const odd = [goal('g2', [], { photo: { kind: 'bundled', path: '' } })]
    expect(normalizeJournal({ snapshots: [takeSnapshot(odd, at('2027-05-20T12:00'))] }).snapshots).toHaveLength(1)
  })
  it('combines two tabs\' journals without losing sessions or moods', () => {
    const mine = addSession(recordMood(emptyJournal(), { date: '2027-03-02', mood: 5, energy: 5 }), { id: 'a', goalId: 'g1', date: '2027-03-02', minutes: 25 })
    const theirs = addSession(recordMood(emptyJournal(), { date: '2027-03-01', mood: 2, energy: 2 }), { id: 'b', goalId: 'g1', date: '2027-03-02', minutes: 15 })
    const both = mergeJournal(mine, theirs)
    expect(both.sessions.map(s => s.id).sort()).toEqual(['a', 'b'])
    expect(both.moods.map(m => m.date)).toEqual(['2027-03-01', '2027-03-02'])
  })
  it('offers one celebration per completion', () => {
    const done = goal('g1', [step('a', 'a', { done: true, doneAt: 10 }), step('b', 'b', { done: true, doneAt: 20 })])
    expect(celebrationDue(done, emptyJournal())).toBe(true)
    const j = markCelebrated(emptyJournal(), done)
    expect(celebrationDue(done, j)).toBe(false)
    // Finishing again later is a new completion.
    const again = goal('g1', [step('a', 'a', { done: true, doneAt: 10 }), step('b', 'b', { done: true, doneAt: 99 })])
    expect(celebrationDue(again, j)).toBe(true)
    expect(celebrationDue(goal('g2', [step('a')]), emptyJournal())).toBe(false)
    // Deleting the last finished step does not offer it again.
    expect(celebrationDue(goal('g1', [step('a', 'a', { done: true, doneAt: 10 })]), markCelebrated(emptyJournal(), done))).toBe(false)
  })
  it('asks for a fresh wallpaper once a week', () => {
    expect(wallpaperDue(emptyJournal(), 0)).toBe(true)
    expect(wallpaperDue({ ...emptyJournal(), wallpaperAt: 1000 }, 1000 + WEEK_MS - 1)).toBe(false)
    expect(wallpaperDue({ ...emptyJournal(), wallpaperAt: 1000 }, 1000 + WEEK_MS)).toBe(true)
  })
})

describe('heatmap (M8)', () => {
  it('has 366 days in a leap year, with 29 February, and counts local days', () => {
    expect(daysOfYear(2028)).toHaveLength(366)
    expect(daysOfYear(2028)).toContain('2028-02-29')
    expect(daysOfYear(2027)).toHaveLength(365)
    expect(daysOfYear(2027)[0]).toBe('2027-01-01')
    const goals = [goal('g1', [step('a', 'a', { done: true, doneAt: new Date(2028, 1, 29, 23, 30).getTime() })], {
      log: [{ kind: 'activity', id: 'x1', date: '2028-02-29', type: 'walk', minutes: 20, weight: null }],
    })]
    const j = addSession(emptyJournal(), { id: 's1', goalId: 'g1', date: '2028-02-29', minutes: 50 })
    expect(activityByDay(goals, j, 2028).get('2028-02-29')).toBe(4)
    expect(activityByDay(goals, j, 2027).size).toBe(0)
    expect([0, 1, 2, 4, 9].map(level)).toEqual([0, 1, 2, 3, 4])
  })
})

describe('seasons (D7, RD09) and affirmations (M7)', () => {
  it('names meteorological seasons, turned round in the south, with fixed choices kept', () => {
    expect(seasonOf(new Date(2027, 2, 1))).toBe('spring')
    expect(seasonOf(new Date(2027, 1, 28))).toBe('winter')
    expect(seasonOf(new Date(2027, 5, 1), true)).toBe('winter')
    expect(seasonFor('off', new Date())).toBeNull()
    expect(seasonFor('autumn', new Date(2027, 5, 1))).toBe('autumn')
    expect(seasonOfMonth('2027-12').name).toBe('Winter 2027–28')
    expect(seasonOfMonth('2028-01').key).toBe(seasonOfMonth('2027-12').key)
    // In the south, summer spans the new year and is one season.
    expect(seasonOfMonth('2027-12', true).key).toBe(seasonOfMonth('2028-02', true).key)
    expect(seasonOfMonth('2027-12', true).name).toBe('Summer 2027–28')
    expect(seasonOfMonth('2027-06', true).name).toBe('Winter 2027')
  })
  it('shows the newest snapshot of each season, newest season first', () => {
    const g = [goal('g1', [step('a')])]
    let j = emptyJournal()
    for (const d of ['2027-03-05', '2027-05-05', '2027-07-05']) j = addSnapshot(j, takeSnapshot(g, at(d + 'T12:00')))
    const seasons = seasonGalleries(j.snapshots)
    expect(seasons.map(s => [s.name, s.snapshot.month])).toEqual([['Summer 2027', '2027-07'], ['Spring 2027', '2027-05']])
  })
  it('turns through your affirmations one a day', () => {
    expect(affirmationFor([], new Date())).toBeNull()
    const list = ['a', 'b', 'c']
    const d = new Date(2027, 2, 1)
    const next = new Date(2027, 2, 2)
    expect(list.indexOf(affirmationFor(list, next)!)).toBe((list.indexOf(affirmationFor(list, d)!) + 1) % 3)
  })
})

describe('caption colours (RD04)', () => {
  it('a very dark, a mid-grey and a bright photo all reach 4.5:1', () => {
    for (const rgb of [[5, 5, 8], [120, 120, 120], [128, 90, 60], [250, 250, 245], [255, 255, 0]] as [number, number, number][]) {
      expect(captionColours(rgb).ratio).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 0)
  })
})

describe('collage (D6)', () => {
  it('keeps every tile, tilted, inside the board, and moves stay inside', () => {
    for (let n = 1; n <= 6; n++) for (let i = 0; i < n; i++) {
      const p = defaultPlace(i, n)
      expect(p.x).toBeGreaterThanOrEqual(0); expect(p.y).toBeGreaterThanOrEqual(0)
      expect(p.x + p.w).toBeLessThanOrEqual(100)
    }
    const far = movePlace({ x: 50, y: 50, w: 30, r: 5 }, 500, 500)
    expect(far.x + far.w).toBeLessThanOrEqual(100)
    expect(clampPlace({ x: -20, y: -20, w: 200, r: 40 })).toMatchObject({ r: 12 })
    const rects = collageRects([{ x: 90, y: 90, w: 40, r: 8 }], { x: 0, y: 0, w: 1000, h: 600 })
    const r = rects[0], rad = 8 * Math.PI / 180
    const bw = r.w * Math.cos(rad) + r.h * Math.sin(rad), bh = r.h * Math.cos(rad) + r.w * Math.sin(rad)
    expect(r.x + r.w / 2 + bw / 2).toBeLessThanOrEqual(1000.5)
    expect(r.y + r.h / 2 + bh / 2).toBeLessThanOrEqual(600.5)
  })
})

describe('posters (F11)', () => {
  it('prints A3 and A2 at 150 dpi in a PDF of the right page size', async () => {
    expect(posterPixels('A3')).toEqual({ width: 1754, height: 2480 })
    expect(posterPixels('A2')).toEqual({ width: 2480, height: 3508 })
    expect(effectiveDpi(1200, 2400)).toBe(75)
    const pdf = await posterPdf(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 1754, 2480, 'A3').text()
    expect(pdf.startsWith('%PDF-1.4')).toBe(true)
    expect(pdf).toContain('/MediaBox [0 0 841.89 1190.55]')
    expect(pdf).toContain('/Width 1754 /Height 2480')
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true)
  })
})

describe('accountability update (M6)', () => {
  it('lists chosen goals only; a private goal never shows its next step', () => {
    const now = new Date(2027, 2, 4, 12) // a Thursday
    expect(periodStart('week', now)).toBe('2027-03-01')
    expect(periodStart('month', now)).toBe('2027-03-01')
    const goals = [
      goal('g1', [step('a', 'Apply', { done: true, doneAt: new Date(2027, 2, 2).getTime() }), step('b', 'Interview')], { title: 'Job' }),
      goal('g2', [step('c', 'Secret step')], { title: 'Private thing', private: true }),
      goal('g3', [step('d', 'Run')], { title: 'Not chosen' }),
    ]
    const text = updateText(goals, new Set(['g1', 'g2']), 'week', now)
    expect(text).toContain('• Job: 1 step finished, 1 of 2 done')
    expect(text).toContain('Next: Interview')
    expect(text).toContain('Private thing')
    expect(text).not.toContain('Secret step')
    expect(text).not.toContain('Not chosen')
  })
})

describe('focus sessions (M9)', () => {
  it('pausing stops the clock and resuming continues it', () => {
    let r: Running = { id: 's1', goalId: 'g1', minutes: 25, startedAt: 0, pausedAt: null, pausedFor: 0 }
    expect(elapsedMs(r, 60_000)).toBe(60_000)
    r = pause(r, 60_000)
    expect(elapsedMs(r, 600_000)).toBe(60_000)
    r = resume(r, 600_000)
    expect(elapsedMs(r, 660_000)).toBe(120_000)
    expect(remainingMs(r, 10_000_000)).toBe(0)
  })
})

describe('Wave 5 validation', () => {
  it('checks collage places, titles in other languages, projects and the new settings', () => {
    expect(isGoal(goal('g1', [], { collage: { x: 10, y: 10, w: 30, r: 3 }, captions: [{ lang: 'ro', text: 'Primul job' }] }))).toBe(true)
    expect(isGoal(goal('g1', [], { collage: { x: 10, y: 10, w: 300, r: 3 } }))).toBe(false)
    expect(isGoal(goal('g1', [], { captions: [{ lang: 'ro', text: 'a' }, { lang: 'ro', text: 'b' }] }))).toBe(false)
    expect(isEntry({ kind: 'project', id: 'p1', title: 'Site', url: 'https://example.com', summary: '' })).toBe(true)
    expect(isEntry({ kind: 'project', id: 'p1', title: 'Site', url: 'javascript:alert(1)', summary: '' })).toBe(false)
    expect(isEntry({ kind: 'project', id: 'p1', title: 'Site', url: 'https://bank.example@evil.example/', summary: '' })).toBe(false)
    expect(isSettings({ ...defaultSettings, view: 'collage', season: 'south', locale: 'ro-RO' })).toBe(true)
    expect(isSettings({ ...defaultSettings, locale: 'xx' })).toBe(false)
    expect(normalizeSettings({ contrast: true })).toMatchObject({ contrast: true, snapshots: true, season: 'off', locale: '' })
  })
})
