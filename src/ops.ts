import type { Milestone } from './model'
import { LIMITS } from './validate'

/** Returns a copy with item `from` moved to `to`, or null when nothing would change. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] | null {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return null
  const next = list.slice()
  next.splice(to, 0, next.splice(from, 1)[0])
  return next
}

/*
  Milestones are addressed by ID, never by position, so reordering, removing and
  duplicate texts can never move a tick to the wrong step.
*/

/** Adds a trimmed milestone. Returns null for blank or over-long text or a full list. */
export function addMilestone(list: readonly Milestone[], text: string, id: string, now: number): Milestone[] | null {
  const step = text.trim()
  if (!step || step.length > LIMITS.step || list.length >= LIMITS.steps) return null
  return [...list, { id, text: step, done: false, doneAt: null, createdAt: now, due: null, photo: null }]
}

export function removeMilestone(list: readonly Milestone[], id: string): Milestone[] {
  return list.filter(m => m.id !== id)
}

/** Ticks or unticks. Completion time is recorded when ticked and cleared when unticked. */
export function setMilestoneDone(list: readonly Milestone[], id: string, done: boolean, now: number): Milestone[] {
  return list.map(m => m.id !== id || m.done === done ? m : { ...m, done, doneAt: done ? now : null })
}

/** Moves milestone `id` by `delta` places. Returns null at either end. */
export function moveMilestone(list: readonly Milestone[], id: string, delta: number): Milestone[] | null {
  const from = list.findIndex(m => m.id === id)
  return from < 0 ? null : moveItem(list, from, from + delta)
}

export function progress(list: readonly Pick<Milestone, 'done'>[]): { done: number, total: number } {
  return { done: list.filter(m => m.done).length, total: list.length }
}
