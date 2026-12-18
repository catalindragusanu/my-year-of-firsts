/*
  The opt-in text assistant (F9), copy and paste only. The app writes a prompt from the
  text you tick, shows exactly that prompt, and you copy it into an assistant of your
  choice yourself. You paste the reply back and choose what to keep. The app makes no
  requests, and photos and notes are never offered.
*/
import type { Goal } from './model'
import { milestonesOf } from './content'
import { LIMITS } from './validate'

export type AssistTask = 'steps' | 'next' | 'title'
export const TASKS: { id: AssistTask, label: string }[] = [
  { id: 'steps', label: 'Suggest milestones' },
  { id: 'next', label: 'Suggest one next action' },
  { id: 'title', label: 'Suggest a shorter title' },
]

/** The parts of a goal that may go into a prompt, each only if ticked. */
export type AssistPart = 'title' | 'open' | 'done' | 'alt'
export const PARTS: { id: AssistPart, label: string }[] = [
  { id: 'title', label: 'Goal title' },
  { id: 'open', label: 'Open milestones' },
  { id: 'done', label: 'Finished milestones' },
  { id: 'alt', label: 'Photo description' },
]

/** Parts ticked to begin with: the title only, and nothing at all for a private goal. */
export const defaultParts = (goal: Goal): Set<AssistPart> => new Set(goal.private ? [] : ['title'])

const ASK: Record<AssistTask, string> = {
  steps: 'Suggest up to 6 short, concrete milestones for this goal. Reply with one milestone per line and nothing else.',
  next: 'Suggest one small next action I could do this week for this goal. Reply with that action on one line and nothing else.',
  title: `Suggest one shorter, encouraging title for this goal, at most ${LIMITS.title} characters. Reply with the title on one line and nothing else.`,
}

/** The exact text to copy: the request, then only the ticked parts of the goal. */
export function buildPrompt(goal: Goal, task: AssistTask, parts: ReadonlySet<AssistPart>): string {
  const steps = milestonesOf(goal)
  const lines = [ASK[task], '']
  if (parts.has('title')) lines.push(`Goal: ${goal.title}`)
  if (parts.has('alt') && goal.alt.trim()) lines.push(`Photo: ${goal.alt.trim()}`)
  const list = (heading: string, done: boolean) => {
    const chosen = steps.filter(m => m.done === done)
    if (chosen.length) lines.push(heading, ...chosen.map(m => `- ${m.text}`))
  }
  if (parts.has('open')) list('Open milestones:', false)
  if (parts.has('done')) list('Finished milestones:', true)
  if (lines.length === 2) lines.push('(No details shared.)')
  return lines.join('\n')
}

/**
 * Strips list markers and quotes an assistant may add ("1.", "-", "•", "**"), and control
 * and text-direction characters, which could make a suggestion read differently from how it is stored.
 */
const clean = (line: string) => line.replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '').replace(/^\s*(?:[-*•–]|\d{1,2}[.)])\s+/, '').replace(/^\*\*(.*)\*\*$/, '$1').replace(/^["“](.*)["”]$/, '$1').trim()

/** The suggestions in a pasted reply: one per line, deduplicated, within the app's limits. */
export function parseReply(reply: string, task: AssistTask): string[] {
  const max = task === 'title' ? LIMITS.title : LIMITS.step
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of reply.split(/\r?\n/)) {
    const line = clean(raw)
    // A heading such as "Milestones:" is not a suggestion.
    if (!line || /:$/.test(line) || line.length > max || seen.has(line.toLowerCase())) continue
    seen.add(line.toLowerCase())
    out.push(line)
  }
  return out.slice(0, task === 'steps' ? 6 : 1)
}

/** The goal with the chosen suggestions applied; nothing is saved until the caller does. */
export function applySuggestions(goal: Goal, task: AssistTask, chosen: readonly string[], newId: () => string, now: number): Goal {
  if (!chosen.length) return goal
  if (task === 'title') return { ...goal, title: chosen[0], updatedAt: now }
  const steps = milestonesOf(goal)
  const room = LIMITS.steps - steps.length
  const added = chosen.slice(0, Math.max(0, room)).map(text => ({ id: newId(), text, done: false, doneAt: null, createdAt: now, due: null, photo: null }))
  if (!added.length) return goal
  return { ...goal, milestones: [...steps, ...added], pinned: task === 'next' ? added[0].id : goal.pinned, updatedAt: now }
}
