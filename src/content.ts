import type { Goal, Milestone } from './model'
import data from './templates.json'
import { loadTemplates, type Template } from './templates'

export type { Template } from './templates'

const fallback: Template = {
  slug: 'personal', name: 'Personal goal', headline: 'Make it happen',
  why: 'Describe what this goal will mean to you in your notes.',
  tipTitle: 'Choose a starting point', tip: 'Think of one action you can complete this week and add it to the list below.',
  milestones: [], album: [],
}

export const templates: Template[] = loadTemplates(data)
/** The catch-all template for goals whose category is unknown. */
export const personal: Template = templates.find(t => t.slug === 'personal') ?? fallback
/** Templates a person can choose for a goal, personal last. */
export const choosable: Template[] = [...templates.filter(t => t !== personal), personal]

export function categoryOf(goal: Pick<Goal, 'category'>): Template {
  return templates.find(t => t.slug === goal.category) ?? personal
}

/*
  Public mode (RP09): every place that shows a goal's title shows its public wording
  instead. A private goal without one shows as "Private goal", so nothing personal is
  left on screen or in a download.
*/
let publicMode = false
export function setPublicMode(on: boolean): void { publicMode = on }
export const inPublicMode = () => publicMode
export function shownTitle(goal: Pick<Goal, 'title' | 'publicTitle' | 'private'>): string {
  if (!publicMode) return goal.title
  return goal.publicTitle || (goal.private ? 'Private goal' : goal.title)
}
/** A private goal's own words (a step, a photo description) are hidden in public mode. */
export const hidesPrivate = (goal: Pick<Goal, 'private'>) => publicMode && goal.private
export const shownStep = (goal: Pick<Goal, 'private'>, text: string) => hidesPrivate(goal) ? 'Private step' : text

/** Version 1 boards had no category: the four original goals were identified by ID. */
const LEGACY = ['career', 'family', 'fitness', 'exams']
export function legacyCategory(id: string): string {
  return LEGACY[Number(id)] !== undefined && /^[0-3]$/.test(id) ? LEGACY[Number(id)] : 'personal'
}

/**
 * Hash route of a goal page. The original sample goals keep their short routes
 * (#/career) so old links still work; every other goal is addressed by its ID, so two
 * goals of the same category never share a page.
 */
export function goalPath(goal: Pick<Goal, 'id' | 'category'>): string {
  return '#/' + (/^[0-3]$/.test(goal.id) && legacyCategory(goal.id) === goal.category ? goal.category : goal.id)
}

/** Suggested milestones as records, created the moment they are first changed. */
export function templateMilestones(category: string, newId: () => string, now: number): Milestone[] {
  return categoryOf({ category }).milestones.map(text => ({ id: newId(), text, done: false, doneAt: null, createdAt: now, due: null, photo: null }))
}

/** The goal's milestones, or the template suggestions with stable placeholder IDs. */
export function milestonesOf(goal: Pick<Goal, 'milestones' | 'category' | 'id'>): Milestone[] {
  return goal.milestones ?? categoryOf(goal).milestones.map((text, i) => ({
    id: `${goal.id}-suggested-${i}`, text, done: false, doneAt: null, createdAt: null, due: null, photo: null,
  }))
}

/** The example board: one goal per template that defines a sample, IDs 0, 1, 2… */
export function sampleBoard(now: number | null = null): Goal[] {
  return templates.filter(t => t.sample).map((t, i) => ({
    id: String(i), title: t.sample!.title, category: t.slug,
    photo: { kind: 'bundled', path: t.sample!.cover }, x: t.sample!.x, y: t.sample!.y,
    alt: '', private: false, milestones: null, notes: '', createdAt: now, updatedAt: null, pinned: null, checkins: [],
    log: [], album: [], after: null, publicTitle: '', collage: null, captions: [],
  }))
}
