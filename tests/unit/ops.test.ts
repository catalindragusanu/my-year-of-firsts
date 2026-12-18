import { describe, expect, it } from 'vitest'
import { addMilestone, moveItem, moveMilestone, progress, removeMilestone, setMilestoneDone } from '../../src/ops'
import type { Milestone } from '../../src/model'
import { LIMITS } from '../../src/validate'

describe('moveItem', () => {
  const list = ['career', 'family', 'fitness', 'exams']

  it('moves forwards and backwards without changing the input', () => {
    expect(moveItem(list, 0, 2)).toEqual(['family', 'fitness', 'career', 'exams'])
    expect(moveItem(list, 3, 0)).toEqual(['exams', 'career', 'family', 'fitness'])
    expect(list).toEqual(['career', 'family', 'fitness', 'exams'])
  })

  it.each([[1, 1], [0, -1], [-1, 0], [0, 4], [4, 0]])('returns null for %i → %i', (from, to) => {
    expect(moveItem(list, from, to)).toBeNull()
  })
})

const m = (id: string, text: string, done = false): Milestone => ({ id, text, done, doneAt: done ? 100 : null, createdAt: 1, due: null, photo: null })

describe('milestones by ID (DB4)', () => {
  // Two milestones share the text "Plan": only their IDs tell them apart.
  const base = [m('a', 'Plan', true), m('b', 'Revise'), m('c', 'Plan'), m('d', 'Sit exam', true)]
  const ticked = (list: Milestone[]) => list.filter(s => s.done).map(s => s.id)

  it('adds trimmed text with a new ID and rejects blanks, long text and a full list', () => {
    expect(addMilestone(base, '  Rest  ', 'e', 5)?.at(-1)).toEqual({ id: 'e', text: 'Rest', done: false, doneAt: null, createdAt: 5, due: null, photo: null })
    expect(addMilestone(base, '   ', 'e', 5)).toBeNull()
    expect(addMilestone(base, 'x'.repeat(LIMITS.step + 1), 'e', 5)).toBeNull()
    expect(addMilestone(Array.from({ length: LIMITS.steps }, (_, i) => m('s' + i, 's')), 'one more', 'e', 5)).toBeNull()
  })

  it('removes the right one of two duplicates and keeps every tick on its step', () => {
    const next = removeMilestone(base, 'c')
    expect(next.map(s => s.id)).toEqual(['a', 'b', 'd'])
    expect(ticked(next)).toEqual(['a', 'd'])
    expect(ticked(removeMilestone(base, 'a'))).toEqual(['d'])
  })

  it('keeps ticks on the same steps after moving', () => {
    const moved = moveMilestone(base, 'a', 2)!
    expect(moved.map(s => s.id)).toEqual(['b', 'c', 'a', 'd'])
    expect(ticked(moved)).toEqual(['a', 'd'])
    expect(moveMilestone(base, 'a', -1)).toBeNull()
    expect(moveMilestone(base, 'zzz', 1)).toBeNull()
  })

  it('records completion time when ticked and clears it when unticked (DB6)', () => {
    const done = setMilestoneDone(base, 'b', true, 500)
    expect(done[1]).toMatchObject({ done: true, doneAt: 500 })
    const undone = setMilestoneDone(done, 'b', false, 900)
    expect(undone[1]).toMatchObject({ done: false, doneAt: null })
    // Re-ticking an already ticked step keeps its original time.
    expect(setMilestoneDone(base, 'a', true, 999)[0].doneAt).toBe(100)
  })

  it('counts progress', () => {
    expect(progress(base)).toEqual({ done: 2, total: 4 })
    expect(progress([])).toEqual({ done: 0, total: 0 })
  })
})
