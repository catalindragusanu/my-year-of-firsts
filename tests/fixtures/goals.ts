import type { Goal, Milestone } from '../../src/model'

/** A synthetic milestone; fields can be overridden. */
export const step = (id: string, text = id, extra: Partial<Milestone> = {}): Milestone =>
  ({ id, text, done: false, doneAt: null, createdAt: 1, due: null, photo: null, ...extra })

/** A synthetic goal with its own milestones; fields can be overridden. */
export const goal = (id: string, milestones: Milestone[] | null = [], extra: Partial<Goal> = {}): Goal => ({
  id, title: 'Goal ' + id, category: 'personal', photo: { kind: 'bundled', path: '/0.png' }, x: 50, y: 50,
  alt: '', private: false, milestones, notes: '', createdAt: 1, updatedAt: 1, pinned: null, checkins: [],
  log: [], album: [], after: null, publicTitle: '', collage: null, captions: [], ...extra,
})
