/*
  A year's highlights (F3, RF10): finished milestones and monthly reflections, which you
  tick to make the recap, its video and the printable yearbook. Only ticked highlights
  become frames or pages; private goals start unticked; notes, moods and weights are
  never part of a highlight. In public mode a private goal shows its public wording and
  its category's picture instead of its own photo.
*/
import type { Goal, PhotoRef, Reflection } from './model'
import { categoryOf, hidesPrivate, inPublicMode, milestonesOf, shownStep, shownTitle } from './content'
import { localDate } from './planner'

export type Highlight = {
  /** "s:<goal>:<milestone>" for a finished step, "r:<month>" for a reflection. */
  id: string
  kind: 'step' | 'month'
  /** Local date, "YYYY-MM-DD"; a reflection counts as the middle of its month. */
  date: string
  heading: string
  text: string
  detail: string
  photo: PhotoRef | null
  /** Crop focus of the photo, 0–100. */
  x: number
  y: number
  private: boolean
}

/** A frame of the recap or a page of the yearbook. */
export type Frame = { kind: 'title' | 'moment' | 'end', heading: string, text: string, detail: string, date: string | null, photo: PhotoRef | null, x: number, y: number }

const stored = (id: string | null): PhotoRef | null => id ? { kind: 'stored', id } : null

/** Every highlight of `year`, oldest first. */
export function collectHighlights(goals: readonly Goal[], reflections: readonly Reflection[], year: number): Highlight[] {
  const out: Highlight[] = []
  const prefix = String(year)
  for (const goal of goals) {
    const hidden = hidesPrivate(goal)
    // A private goal in public mode never shows its own photo.
    const cover: PhotoRef | null = hidden ? neutralPhoto(goal) : goal.photo
    for (const m of milestonesOf(goal)) {
      if (!m.done || !m.doneAt) continue
      const date = localDate(m.doneAt)
      if (!date.startsWith(prefix)) continue
      out.push({
        id: `s:${goal.id}:${m.id}`, kind: 'step', date, heading: shownTitle(goal), text: shownStep(goal, m.text), detail: '',
        photo: hidden ? cover : stored(m.photo) ?? cover, x: m.photo && !hidden ? 50 : goal.x, y: m.photo && !hidden ? 50 : goal.y, private: goal.private,
      })
    }
  }
  for (const r of reflections) {
    if (!r.month.startsWith(prefix) || !(r.highlight || r.win)) continue
    out.push({ id: `r:${r.month}`, kind: 'month', date: r.month + '-15', heading: r.month, text: r.highlight || r.win, detail: r.highlight ? r.win : '', photo: stored(r.photo), x: 50, y: 50, private: false })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
}

function neutralPhoto(goal: Goal): PhotoRef | null {
  const src = categoryOf(goal).album[0]?.src
  return src ? { kind: 'bundled', path: src } : null
}

/** Years that have at least one highlight, newest first, always including `current`. */
export function highlightYears(goals: readonly Goal[], reflections: readonly Reflection[], current: number): number[] {
  const years = new Set([current])
  for (const goal of goals) for (const m of milestonesOf(goal)) if (m.done && m.doneAt) years.add(Number(localDate(m.doneAt).slice(0, 4)))
  for (const r of reflections) years.add(Number(r.month.slice(0, 4)))
  return [...years].sort((a, b) => b - a)
}

/**
 * Ticked to begin with: everything except private goals' steps. In public mode reflections
 * start unticked too, since their free text may mention a private goal.
 */
export const defaultChosen = (list: readonly Highlight[]): Set<string> => new Set(list.filter(h => !h.private && !(h.kind === 'month' && inPublicMode())).map(h => h.id))

/**
 * The frames of the recap and the pages of the yearbook: a title, then only the chosen
 * highlights in date order, then a closing frame counting only what was chosen.
 */
export function framesFor(list: readonly Highlight[], chosen: ReadonlySet<string>, year: number, monthLabel: (month: string) => string = m => m): Frame[] {
  const picked = list.filter(h => chosen.has(h.id))
  const steps = picked.filter(h => h.kind === 'step').length, months = picked.filter(h => h.kind === 'month').length
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const frames: Frame[] = [{ kind: 'title', heading: `My ${year}`, text: `${plural(picked.length, 'moment', 'moments')} I chose to remember`, detail: '', date: null, photo: null, x: 50, y: 50 }]
  for (const h of picked) frames.push({ kind: 'moment', heading: h.kind === 'month' ? monthLabel(h.heading) : h.heading, text: h.text, detail: h.detail, date: h.date, photo: h.photo, x: h.x, y: h.y })
  frames.push({ kind: 'end', heading: 'On to the next one', text: [steps ? plural(steps, 'step finished', 'steps finished') : '', months ? plural(months, 'month reflected on', 'months reflected on') : ''].filter(Boolean).join(' · ') || 'Every year starts somewhere.', detail: '', date: null, photo: null, x: 50, y: 50 })
  return frames
}
