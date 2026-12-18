import { describe, expect, it } from 'vitest'
import { goalFromPack, PACKS } from '../../src/templates-view'
import { buildArchive, carryOver } from '../../src/boards-view'
import { search, type SearchSource } from '../../src/search-view'
import { timeline, upsertReflection } from '../../src/reflections-view'
import { fitText } from '../../src/text'
import { isArchive } from '../../src/db'
import { isGoal } from '../../src/validate'
import type { Goal, Reflection } from '../../src/model'
import { goal } from '../fixtures/goals'

/** A synthetic goal from a partial: the fixture takes the id first. */
const G = (o: Partial<Goal> & { id: string }) => goal(o.id, [], o)
const ids = () => { let n = 0; return () => `id-${++n}` }

describe('templates (F8)', () => {
  it('makes valid goals whose steps are independent copies', () => {
    const newId = ids()
    for (const pack of PACKS) expect(isGoal(goalFromPack(pack, newId, 1))).toBe(true)
    const a = goalFromPack(PACKS[0], newId, 1), b = goalFromPack(PACKS[0], newId, 1)
    expect(a.id).not.toBe(b.id)
    expect(a.milestones!.map(m => m.id)).not.toEqual(b.milestones!.map(m => m.id))
    a.milestones![0].done = true
    expect(b.milestones![0].done).toBe(false)
  })
})

const finished = (g: Goal): Goal => ({
  ...g, notes: 'private words', checkins: ['2027-W01'],
  milestones: [
    { id: 'm1', text: 'Done step', done: true, doneAt: Date.UTC(2027, 1, 3), createdAt: 1, due: null, photo: 'p2' },
    { id: 'm2', text: 'Open step', done: false, doneAt: null, createdAt: 1, due: null, photo: null },
  ],
  after: 'm1', pinned: 'm2',
  log: [{ kind: 'activity', id: 'a1', date: '2027-02-01', type: 'walk', minutes: 30, weight: null }],
})

describe('archives (DB11)', () => {
  it('carries on a goal with its id, open steps only and a fresh start', () => {
    const next = carryOver(finished(G({ id: 'g1' })), 5)
    expect(next.id).toBe('g1')
    expect(next.milestones!.map(m => m.id)).toEqual(['m2'])
    expect(next).toMatchObject({ checkins: [], log: [], after: null, pinned: 'm2', notes: 'private words' })
    expect(isGoal(next)).toBe(true)
  })

  it('archives copies of every photo and no notes, and leaves the board untouched', () => {
    const board = [finished(G({ id: 'g1', photo: { kind: 'stored', id: 'p1' } }))]
    const reflections: Reflection[] = [{ month: '2027-02', highlight: 'Snow', win: '', next: '', photo: 'p3', updatedAt: 1 }]
    const blobs = new Map(['p1', 'p2', 'p3'].map(id => [id, new Blob([id])]))
    const archive = buildArchive(board, reflections, id => blobs.get(id), 'a1', ' My 2027 board ', 9)
    expect(isArchive(archive)).toBe(true)
    expect(archive.name).toBe('My 2027 board')
    expect(archive.goals[0].notes).toBe('')
    expect(board[0].notes).toBe('private words')
    expect(archive.photos.map(p => p.id).sort()).toEqual(['p1', 'p2', 'p3'])
    expect(() => buildArchive(board, reflections, () => undefined, 'a2', 'x', 9)).toThrow(/missing/)
  })
})

describe('search (F12)', () => {
  const sources = (g: Goal[], extra: SearchSource[] = []): SearchSource[] => [{ board: 'This board', boardId: null, goals: g, reflections: [], year: 2027 }, ...extra]
  const all = { board: 'all', category: 'any', status: 'any' as const, year: 'any' }

  it('finds titles, steps and notes, ignoring case and accents', () => {
    const g = finished(G({ id: 'g1', title: 'Café club' }))
    const hits = search('CAFE', sources([g]), all, () => false)
    expect(hits.map(h => h.where)).toEqual(['Goal'])
    expect(search('private', sources([g]), all, () => false).map(h => h.where)).toEqual(['Notes'])
    expect(search('open step', sources([g]), all, () => false)).toHaveLength(1)
  })

  it('never searches locked notes, and reflects edits and deletions at once', () => {
    const g = finished(G({ id: 'g1' }))
    expect(search('private', sources([g]), all, () => true)).toHaveLength(0)
    expect(search('private', sources([{ ...g, notes: 'changed' }]), all, () => false)).toHaveLength(0)
    expect(search('private', sources([]), all, () => false)).toHaveLength(0)
  })

  it('filters by board, category, status and year, and links archives to their page', () => {
    const live = G({ id: 'g1', title: 'Run a race', category: 'fitness' })
    const old: SearchSource = { board: 'Old', boardId: 'a1', goals: [G({ id: 'g2', title: 'Run further', category: 'fitness' })], reflections: [], year: 2026 }
    expect(search('run', sources([live], [old]), all, () => false)).toHaveLength(2)
    const archived = search('run', sources([live], [old]), { ...all, board: 'a1' }, () => false)
    expect(archived.map(h => h.href)).toEqual(['#/boards/a1'])
    expect(search('run', sources([live], [old]), { ...all, year: '2027' }, () => false)).toHaveLength(1)
    expect(search('run', sources([live], [old]), { ...all, category: 'career' }, () => false)).toHaveLength(0)
    expect(search('run', sources([live], [old]), { ...all, status: 'done' }, () => false)).toHaveLength(0)
  })
})

describe('reflections (F7)', () => {
  it('keeps one reflection per month in order, and builds a chronological timeline', () => {
    const r = (month: string, highlight = 'x'): Reflection => ({ month, highlight, win: '', next: '', photo: null, updatedAt: 1 })
    let list = upsertReflection([], r('2027-03'))
    list = upsertReflection(list, r('2027-01'))
    list = upsertReflection(list, r('2027-03', 'edited'))
    expect(list.map(x => [x.month, x.highlight])).toEqual([['2027-01', 'x'], ['2027-03', 'edited']])
    const months = timeline(list, [finished(G({ id: 'g1' }))])
    expect(months.map(m => m.month)).toEqual(['2027-01', '2027-02', '2027-03'])
    expect(months[1].reflection).toBeNull()
    expect(months[1].finished.map(f => f.text)).toEqual(['Done step'])
  })
})

describe('fitted titles (RD07)', () => {
  const measure = (text: string, size: number) => text.length * size * 0.5
  it('shrinks a long title to fit before truncating it', () => {
    const short = fitText(measure, 'Short', 400, 3, 60, 30)
    expect(short).toMatchObject({ size: 60, truncated: false })
    const long = fitText(measure, 'A rather long goal title that needs a few lines', 400, 3, 60, 30)
    expect(long.truncated).toBe(false)
    expect(long.size).toBeLessThan(60)
    expect(long.lines.length).toBeLessThanOrEqual(3)
    const huge = fitText(measure, 'word '.repeat(80), 400, 3, 60, 30)
    expect(huge).toMatchObject({ size: 30, truncated: true })
    expect(huge.lines).toHaveLength(3)
  })
})

describe('search in public mode (RP09)', () => {
  it('finds a private goal only by its public wording', () => {
    const g = goal('g1', [], { title: 'Secret plan', publicTitle: 'Family time', private: true, notes: 'secret notes' })
    const src: SearchSource[] = [{ board: 'This board', boardId: null, goals: [g], reflections: [], year: 2027 }]
    const all = { board: 'all', category: 'any', status: 'any' as const, year: 'any' }
    expect(search('secret', src, all, () => false, true)).toHaveLength(0)
    expect(search('family', src, all, () => false, true).map(h => h.text)).toEqual(['Family time'])
    expect(search('secret', src, all, () => false, false)).toHaveLength(2)
  })
})

describe('public mode hides a private goal’s own words (RP09)', () => {
  it('replaces step text only for private goals, only in public mode', async () => {
    const { setPublicMode, shownStep } = await import('../../src/content')
    setPublicMode(true)
    expect(shownStep({ private: true }, 'Call the clinic')).toBe('Private step')
    expect(shownStep({ private: false }, 'Call the clinic')).toBe('Call the clinic')
    setPublicMode(false)
    expect(shownStep({ private: true }, 'Call the clinic')).toBe('Call the clinic')
  })
})
