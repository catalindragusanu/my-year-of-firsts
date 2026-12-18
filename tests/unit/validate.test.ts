import { describe, expect, it } from 'vitest'
import { isBoard, isEntry, isLog, isReflection, isReflections, isGoal, isLegacyBoard, isLegacyGoal, isMilestone, isSettings, legacySalvage, LIMITS, normalizeSettings } from '../../src/validate'
import { sampleBoard } from '../../src/content'
import { defaultSettings, type Goal } from '../../src/model'

import { legacyOriginals } from '../fixtures/legacy'

// Synthetic fixtures only: a 1×1 JPEG-shaped data URL, no personal content.
const photo = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='
const goal = (over: Record<string, unknown> = {}) => ({ id: 'a1', title: 'Test goal', src: photo, x: 50, y: 50, ...over })

describe('isLegacyGoal (version 1)', () => {
  it('accepts bundled and uploaded photos', () => {
    expect(isLegacyGoal(goal())).toBe(true)
    expect(isLegacyGoal(goal({ src: '/2.png' }))).toBe(true)
    expect(isLegacyGoal(goal({ steps: ['One'], done: [0], notes: 'Private note' }))).toBe(true)
  })

  it.each([
    ['remote photo', { src: 'https://example.com/a.jpg' }],
    ['protocol-relative photo', { src: '//example.com/a.jpg' }],
    ['SVG data URL', { src: 'data:image/svg+xml;base64,PHN2Zz4=' }],
    ['PNG data URL', { src: 'data:image/png;base64,iVBORw0KGgo=' }],
    ['javascript URL', { src: 'javascript:alert(1)' }],
    ['other bundled path', { src: '/room.jpg' }],
    ['markup in the base64', { src: 'data:image/jpeg;base64,<script>' }],
    ['missing ID', { id: undefined }],
    ['ID with a slash', { id: '../x' }],
    ['long title', { title: 'x'.repeat(LIMITS.title + 1) }],
    ['non-string title', { title: 5 }],
    ['crop below zero', { x: -1 }],
    ['crop above 100', { y: 101 }],
    ['NaN crop', { x: Number.NaN }],
    ['string crop', { x: '50' }],
    ['long notes', { notes: 'x'.repeat(LIMITS.notes + 1) }],
    ['too many milestones', { steps: Array(LIMITS.steps + 1).fill('s') }],
    ['long milestone', { steps: ['x'.repeat(LIMITS.step + 1)] }],
    ['non-string milestone', { steps: [1] }],
    ['done out of range', { done: [LIMITS.steps] }],
    ['fractional done', { done: [0.5] }],
    ['negative done', { done: [-1] }],
  ])('rejects %s', (_, over) => {
    expect(isLegacyGoal(goal(over))).toBe(false)
  })

  it.each([null, undefined, 'goal', 7, [], [goal()]])('rejects non-object %j', value => {
    expect(isLegacyGoal(value)).toBe(false)
  })
})

describe('isLegacyBoard (version 1)', () => {
  it('accepts the original board and an empty board', () => {
    expect(isLegacyBoard(legacyOriginals)).toBe(true)
    expect(isLegacyBoard([])).toBe(true)
  })

  it('rejects duplicate IDs', () => {
    expect(isLegacyBoard([goal(), goal()])).toBe(false)
  })

  it('rejects more than six goals', () => {
    expect(isLegacyBoard(Array.from({ length: 7 }, (_, i) => goal({ id: 'g' + i })))).toBe(false)
  })

  it('rejects a board with one bad goal', () => {
    expect(isLegacyBoard([goal(), goal({ id: 'b', src: 'https://example.com' })])).toBe(false)
  })

  it.each([null, undefined, {}, 'board', { 0: goal(), length: 1 }])('rejects %j', value => {
    expect(isLegacyBoard(value)).toBe(false)
  })
})

describe('legacySalvage', () => {
  it('keeps readable goals in order and drops the rest', () => {
    const raw = [goal({ id: 'a' }), { broken: true }, goal({ id: 'b', x: 999 }), goal({ id: 'c' })]
    expect(legacySalvage(raw).map(g => g.id)).toEqual(['a', 'c'])
  })

  it('keeps the first of duplicate IDs and at most six goals', () => {
    const raw = [goal({ id: 'a', title: 'First' }), goal({ id: 'a', title: 'Second' }),
      ...Array.from({ length: 8 }, (_, i) => goal({ id: 'g' + i }))]
    const kept = legacySalvage(raw)
    expect(kept).toHaveLength(6)
    expect(kept[0].title).toBe('First')
  })

  it('returns nothing for non-arrays', () => {
    expect(legacySalvage({ goals: [goal()] })).toEqual([])
    expect(legacySalvage('corrupt')).toEqual([])
  })
})

const v2 = (over: Partial<Record<keyof Goal, unknown>> = {}): unknown => ({
  id: 'g1', title: 'Run a 10k', category: 'fitness', photo: { kind: 'stored', id: 'p1' }, x: 50, y: 50,
  alt: '', private: false, milestones: null, notes: '', createdAt: null, updatedAt: null, pinned: null, checkins: [],
  log: [], album: [], after: null, publicTitle: '', collage: null, captions: [], ...over,
})
const step = (over: Record<string, unknown> = {}) => ({ id: 'm1', text: 'Book a race', done: false, doneAt: null, createdAt: null, due: null, photo: null, ...over })

describe('isGoal (version 2)', () => {
  it('accepts template milestones, own milestones and known or unknown times', () => {
    expect(isGoal(v2())).toBe(true)
    expect(isGoal(v2({ milestones: [step(), step({ id: 'm2', done: true, doneAt: 1_700_000_000_000 })], createdAt: 1, updatedAt: 2 }))).toBe(true)
    expect(isGoal(v2({ photo: { kind: 'bundled', path: '/career-1.jpg' } }))).toBe(true)
  })

  it.each([
    ['remote bundled photo', { photo: { kind: 'bundled', path: 'https://example.com/a.jpg' } }],
    ['bundled path with a folder', { photo: { kind: 'bundled', path: '/../secret.png' } }],
    ['unknown photo kind', { photo: { kind: 'url', path: '/0.png' } }],
    ['stored photo with a bad ID', { photo: { kind: 'stored', id: '../x' } }],
    ['category with capitals', { category: 'Career' }],
    ['non-boolean private', { private: 'yes' }],
    ['long description', { alt: 'x'.repeat(LIMITS.alt + 1) }],
    ['missing notes', { notes: undefined }],
    ['invented zero time', { createdAt: 0 }],
    ['duplicate milestone IDs', { milestones: [step(), step()] }],
    ['blank milestone', { milestones: [step({ text: '  ' })] }],
    ['completion time on an unticked milestone', { milestones: [step({ doneAt: 5 })] }],
    ['too many milestones', { milestones: Array.from({ length: LIMITS.steps + 1 }, (_, i) => step({ id: 'm' + i })) }],
  ])('rejects %s', (_, over) => {
    expect(isGoal(v2(over as Partial<Record<keyof Goal, unknown>>))).toBe(false)
  })

  it('accepts the sample board', () => {
    expect(isBoard(sampleBoard())).toBe(true)
    expect(isBoard([v2(), v2()])).toBe(false)
  })

  it('checks milestones and settings on their own', () => {
    expect(isMilestone(step({ done: true, doneAt: null }))).toBe(true) // completed before times were kept
    expect(isMilestone(step({ done: 'yes' }))).toBe(false)
    expect(isSettings({ contrast: true, textScale: 1.5, theme: 'sunrise', motion: false, lite: false, swipe: true, keys: true, reminders: true, view: 'list', publicMode: false, matchCaptions: false, season: 'off', audio: false, affirmation: false, affirmations: [], weeklyWallpaper: false, snapshots: true, locale: '', assistant: false })).toBe(true)
    expect(isSettings({ contrast: true, textScale: 1.5, theme: 'sunrise', motion: false, lite: false, swipe: true, keys: true, reminders: true, view: 'grid', publicMode: false, matchCaptions: false, season: 'off', audio: false, affirmation: false, affirmations: [], weeklyWallpaper: false, snapshots: true, locale: '' })).toBe(false)
    expect(isSettings({ contrast: true, textScale: 1.5, theme: 'sunrise', motion: false, lite: false, swipe: true })).toBe(false)
    expect(isSettings({ contrast: true, textScale: 3, theme: 'auto', motion: true, lite: false, swipe: true })).toBe(false)
    expect(isSettings({ contrast: true, textScale: 1, theme: 'neon', motion: true, lite: false, swipe: true })).toBe(false)
    // Settings saved before themes existed keep their choices and gain the new defaults.
    expect(normalizeSettings({ contrast: true, textScale: 1.5 })).toEqual({ ...defaultSettings, contrast: true, textScale: 1.5 })
    expect(normalizeSettings({ contrast: 'yes' })).toEqual(defaultSettings)
    expect(normalizeSettings({ ...defaultSettings, extra: 1 })).not.toHaveProperty('extra')
  })
})

describe('tracker entries, albums and reflections (Wave 4)', () => {
  const exam = { kind: 'exam', id: 'e1', subject: 'Maths', date: '2027-06-01', sat: false, result: '' }
  it('accepts each kind of entry and rejects broken ones', () => {
    expect(isEntry({ kind: 'application', id: 'a1', role: 'Junior developer', org: '', stage: 'applied', date: null })).toBe(true)
    expect(isEntry({ kind: 'application', id: 'a1', role: ' ', org: '', stage: 'applied', date: null })).toBe(false)
    expect(isEntry({ kind: 'application', id: 'a1', role: 'Dev', org: '', stage: 'hired', date: null })).toBe(false)
    expect(isEntry({ kind: 'activity', id: 'a2', date: '2027-02-29', type: 'walk', minutes: 30, weight: null })).toBe(false) // not a leap year
    expect(isEntry({ kind: 'activity', id: 'a2', date: '2028-02-29', type: 'walk', minutes: 30, weight: null })).toBe(true)
    expect(isEntry({ kind: 'activity', id: 'a2', date: '2028-02-29', type: 'walk', minutes: 0, weight: null })).toBe(false)
    expect(isEntry({ kind: 'activity', id: 'a2', date: '2028-02-29', type: 'walk', minutes: 20, weight: -1 })).toBe(false)
    expect(isEntry({ kind: 'outing', id: 'o1', title: 'Museum', hours: 3, budget: 'free', indoor: true, date: '2027-03-06' })).toBe(true)
    expect(isEntry({ kind: 'outing', id: 'o1', title: 'Museum', hours: 3, budget: 'lavish', indoor: true, date: null })).toBe(false)
    expect(isEntry(exam)).toBe(true)
    // A result belongs to a sat exam only: attendance and results stay separate.
    expect(isEntry({ ...exam, result: 'A' })).toBe(false)
    expect(isEntry({ ...exam, sat: true, result: 'A' })).toBe(true)
    expect(isEntry({ kind: 'unknown', id: 'x' })).toBe(false)
  })
  it('keeps revision linked to an exam of the same goal, with unique IDs', () => {
    const revision = { kind: 'revision', id: 'r1', exam: 'e1', date: '2027-05-20', minutes: 45, done: false }
    expect(isLog([exam, revision])).toBe(true)
    expect(isLog([revision])).toBe(false)
    expect(isLog([exam, { ...revision, id: 'e1' }])).toBe(false)
    expect(isGoal(v2({ log: [exam, revision] }))).toBe(true)
    expect(isGoal(v2({ log: 'none' }))).toBe(false)
  })
  it('checks album photos, the before-and-after pick and the public wording', () => {
    expect(isGoal(v2({ album: [{ photo: 'p9', caption: 'Race day' }] }))).toBe(true)
    expect(isGoal(v2({ album: [{ photo: 'p9', caption: 'A' }, { photo: 'p9', caption: 'B' }] }))).toBe(false)
    expect(isGoal(v2({ album: [{ photo: '../x', caption: '' }] }))).toBe(false)
    expect(isGoal(v2({ milestones: [step({ done: true, photo: 'p2' })], after: 'm1' }))).toBe(true)
    expect(isGoal(v2({ milestones: [step()], after: 'm1' }))).toBe(false) // no photo to show
    expect(isGoal(v2({ publicTitle: 'x'.repeat(61) }))).toBe(false)
  })
  it('accepts one reflection per month', () => {
    const r = { month: '2027-03', highlight: 'First 5k', win: '', next: 'Book a 10k', photo: null, updatedAt: 1 }
    expect(isReflections([r, { ...r, month: '2027-05' }])).toBe(true)
    expect(isReflections([r, r])).toBe(false)
    expect(isReflection({ ...r, month: '2027-13' })).toBe(false)
  })
})
