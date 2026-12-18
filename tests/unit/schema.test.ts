import { describe, expect, it } from 'vitest'
import { boardRecords, fromRecords, migrateV1, MigrationError, referencedPhotos, toRecords } from '../../src/schema'
import { changesBetween } from '../../src/db'
import { categoryOf, sampleBoard } from '../../src/content'
import { isBoard } from '../../src/validate'
import type { Goal } from '../../src/model'
import { cleanJpeg, toBase64 } from '../fixtures/jpeg'
import { legacyOriginals } from '../fixtures/legacy'

const ids = () => { let n = 0; return () => 'id' + ++n }
const upload = 'data:image/jpeg;base64,' + toBase64(cleanJpeg())

/** A synthetic version 1 board covering every shape version 1 could save. */
const legacy = () => [
  { ...legacyOriginals[0], done: [0, 2, 2, 29] },                                    // ticks on template steps, a duplicate and a stale one
  { ...legacyOriginals[1], steps: ['Plan', 'Call', 'Plan'], done: [2], notes: 'Private' }, // own steps with duplicate text
  { ...legacyOriginals[3] },                                                          // untouched
  { id: 'c0ffee-1', title: 'Learn to sail', src: upload, x: 10, y: 90, steps: [] },  // upload, all steps removed
]

describe('migrateV1 (DB3)', () => {
  it('converts every goal, keeping order, crops, notes and categories', () => {
    const records = migrateV1(legacy(), ids())
    expect(records.order).toEqual(['0', '1', '3', 'c0ffee-1'])
    expect(records.goals.map(g => g.category)).toEqual(['career', 'family', 'exams', 'personal'])
    expect(records.goals[3]).toMatchObject({ x: 10, y: 90, photo: { kind: 'stored' } })
    expect(records.notes).toEqual([{ goalId: '1', text: 'Private', updatedAt: null }])
  })

  it('keeps the right boxes ticked, including duplicate names (DB4)', () => {
    const { goals } = fromRecords(migrateV1(legacy(), ids()))
    const career = goals[0].milestones!
    expect(career.map(m => m.text)).toEqual(categoryOf({ category: 'career' }).milestones)
    expect(career.filter(m => m.done).map(m => m.text)).toEqual([career[0].text, career[2].text])
    const family = goals[1].milestones!
    expect(family.map(m => [m.text, m.done])).toEqual([['Plan', false], ['Call', false], ['Plan', true]])
    expect(new Set(family.map(m => m.id)).size).toBe(3)
    expect(goals[2].milestones).toBeNull() // still follows the template
    expect(goals[3].milestones).toEqual([])
  })

  it('never invents history: all times are unknown (DB6)', () => {
    const { goals } = fromRecords(migrateV1(legacy(), ids()))
    for (const g of goals) {
      expect([g.createdAt, g.updatedAt]).toEqual([null, null])
      for (const m of g.milestones ?? []) expect([m.createdAt, m.doneAt]).toEqual([null, null])
    }
  })

  it('moves uploads into photo records with the same bytes (DB1)', async () => {
    const records = migrateV1(legacy(), ids())
    expect(records.photos).toHaveLength(1)
    const photo = records.photos[0]
    expect(photo.blob.type).toBe('image/jpeg')
    expect(new Uint8Array(await photo.blob.arrayBuffer())).toEqual(cleanJpeg())
    expect(records.goals[3].photo).toEqual({ kind: 'stored', id: photo.id })
    expect(records.goals[0].photo).toEqual({ kind: 'bundled', path: '/0.png' })
  })

  it('produces the same board when run twice', () => {
    const once = fromRecords(migrateV1(legacy(), ids())).goals
    const twice = fromRecords(migrateV1(legacy(), ids())).goals
    expect(twice).toEqual(once)
    expect(isBoard(once)).toBe(true)
  })

  it.each([
    ['a corrupt board', { not: 'a board' }],
    ['a goal with a remote photo', [{ ...legacyOriginals[0], src: 'https://example.com/a.jpg' }]],
    ['an upload with bad base64 padding', [{ id: 'x', title: 'x', src: 'data:image/jpeg;base64,AAA====', x: 0, y: 0 }]],
    ['an upload with a truncated base64 group', [{ id: 'x', title: 'x', src: 'data:image/jpeg;base64,AA=', x: 0, y: 0 }]],
    ['an upload that is not a JPEG', [{ id: 'x', title: 'x', src: 'data:image/jpeg;base64,' + btoa('<svg/>'), x: 0, y: 0 }]],
  ])('refuses %s without returning partial data', (_, raw) => {
    expect(() => migrateV1(raw, ids())).toThrow(MigrationError)
  })
})

describe('records round trip', () => {
  const goal: Goal = {
    id: 'g1', title: 'Run a 10k', category: 'fitness', photo: { kind: 'stored', id: 'p1' }, x: 20, y: 30,
    alt: 'A runner at dawn', private: true, notes: 'Knee feels fine',
    milestones: [
      { id: 'm1', text: 'Buy shoes', done: true, doneAt: 5, createdAt: 1, due: '2027-01-08', photo: 'p2' },
      { id: 'm2', text: 'Run 5k', done: false, doneAt: null, createdAt: 2, due: null, photo: null },
    ],
    createdAt: 1, updatedAt: 9, pinned: 'm2', checkins: ['2027-W01'],
    log: [
      { kind: 'activity', id: 'a1', date: '2027-01-04', type: 'run', minutes: 30, weight: 71.5 },
      { kind: 'exam', id: 'e1', subject: 'Maths', date: '2027-06-01', sat: false, result: '' },
      { kind: 'revision', id: 'r1', exam: 'e1', date: '2027-05-20', minutes: 45, done: true },
    ],
    album: [{ photo: 'p3', caption: 'Race day' }], after: 'm1', publicTitle: 'Get fitter', collage: null, captions: [],
}

  it('splits a goal into linked records and rebuilds it exactly (DB2)', () => {
    const split = toRecords(goal)
    expect(split.milestones.map(m => [m.goalId, m.order])).toEqual([['g1', 0], ['g1', 1]])
    expect(split.note).toEqual({ goalId: 'g1', text: 'Knee feels fine', updatedAt: 9 })
    const blob = new Blob([cleanJpeg() as BlobPart])
    const records = boardRecords([goal, ...sampleBoard()], id => ['p1', 'p2', 'p3'].includes(id) ? blob : undefined)
    expect(fromRecords(records)).toEqual({ goals: [goal, ...sampleBoard()], skipped: 0 })
    // The cover photo, the journal photo of a milestone (F4) and an album photo (RF09).
    expect(records.photos.map(p => p.id)).toEqual(['p1', 'p2', 'p3'])
  })

  it('skips records that fail validation instead of trusting them', () => {
    const records = boardRecords([goal], () => undefined)
    records.goals.push({ ...records.goals[0], id: 'bad', x: 999 })
    expect(fromRecords(records).skipped).toBe(1)
  })

  it('lists only photos that goals use (DB1)', () => {
    expect([...referencedPhotos([goal, ...sampleBoard()])]).toEqual(['p1', 'p2', 'p3'])
  })
})

describe('changesBetween (DB2)', () => {
  const board = sampleBoard()
  it('writes only what changed', () => {
    expect(changesBetween(board, board.map(g => ({ ...g })))).toEqual([])
    const edited = board.map((g, i) => i === 1 ? { ...g, title: 'New' } : g)
    expect(changesBetween(board, edited)).toEqual([{ type: 'goal', id: '1' }])
  })

  it('records removals, new photos and order', () => {
    const next = [board[1], board[0], { ...board[2], photo: { kind: 'stored' as const, id: 'p9' } }]
    expect(changesBetween(board, next)).toEqual([
      { type: 'goal', id: '2' }, { type: 'photo', id: 'p9' }, { type: 'remove', id: '3' }, { type: 'order' },
    ])
  })
})
