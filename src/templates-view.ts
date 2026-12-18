/*
  Template gallery (F8): ready-made goals to start from. Adding one makes a new goal with
  its own copy of the steps, so adding the same pack twice gives two independent goals,
  and nothing already on the board changes.
*/
import type { Goal } from './model'
import { categoryOf, templateMilestones } from './content'
import { LIMITS } from './validate'

export const TEMPLATES_PATH = '#/templates'

export type Pack = { id: string, name: string, title: string, category: string, cover: string, x: number, y: number, summary: string }

export const PACKS: readonly Pack[] = [
  { id: 'graduate', name: 'Graduate', title: 'Graduate with grades I am proud of', category: 'exams', cover: '/exams-4.jpg', x: 50, y: 40, summary: 'Exam dates, revision sessions and results in one place.' },
  { id: 'get-fit', name: 'Get fit', title: 'Feel fitter by the end of 2027', category: 'fitness', cover: '/fitness-1.jpg', x: 50, y: 50, summary: 'A weekly activity log that never asks for your weight.' },
  { id: 'new-job', name: 'New job', title: 'Land a job I am excited about', category: 'career', cover: '/career-4.jpg', x: 50, y: 45, summary: 'Track applications from interested to offer, with interview dates.' },
  { id: 'travel', name: 'Travel', title: 'Take a trip somewhere new', category: 'travel', cover: '/family-1.jpg', x: 50, y: 50, summary: 'From choosing a destination to the photo for your board.' },
]

/** A new goal from a pack, with its own steps: nothing is shared with other goals. */
export function goalFromPack(pack: Pack, newId: () => string, now: number): Goal {
  return {
    id: newId(), title: pack.title, category: pack.category,
    photo: { kind: 'bundled', path: pack.cover }, x: pack.x, y: pack.y,
    alt: categoryOf({ category: pack.category }).album.find(p => p.src === pack.cover)?.caption ?? '',
    private: false, milestones: templateMilestones(pack.category, newId, now), notes: '',
    createdAt: now, updatedAt: now, pinned: null, checkins: [], log: [], album: [], after: null, publicTitle: '', collage: null, captions: [],
  }
}

export type TemplatesContext = {
  goals: () => Goal[]
  add: (goal: Goal, message: string) => void
  newId: () => string
}

function make<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text) el.textContent = text
  parent.append(el)
  return el
}

export function renderTemplates(page: HTMLElement, ctx: TemplatesContext): void {
  const bar = make(page, 'div', '', 'detailbar')
  make(bar, 'a', '←  My board').href = '#/'
  const content = make(page, 'div', '', 'story templates')
  const title = make(content, 'h1', 'Start from a template')
  title.tabIndex = -1
  make(content, 'p', 'Each template adds a new goal with its own steps. You can change everything afterwards; your other goals stay as they are.')
  const status = make(content, 'p', '', 'tracker-status')
  status.setAttribute('role', 'status')
  const list = make(content, 'ul', '', 'template-list')
  const buttons: HTMLButtonElement[] = []
  /** Disables the buttons once the board is full, and says so after `said`. */
  const refresh = (said = '') => {
    const full = ctx.goals().length >= LIMITS.goals
    for (const b of buttons) b.disabled = full
    const note = full ? `Your board has the most goals it can hold (${LIMITS.goals}). Remove one to add a template.` : ''
    if (said || note) status.textContent = [said, note].filter(Boolean).join(' ')
  }
  for (const pack of PACKS) {
    const item = make(list, 'li', '', 'template-card')
    item.dataset.pack = pack.id
    const img = make(item, 'img')
    img.src = pack.cover; img.alt = ''; img.loading = 'lazy'
    const heading = make(item, 'h2', pack.name)
    heading.id = `pack-${pack.id}`
    make(item, 'p', pack.summary)
    const steps = make(item, 'details')
    const template = categoryOf({ category: pack.category })
    make(steps, 'summary', `${template.milestones.length} steps`)
    const ol = make(steps, 'ol')
    for (const step of template.milestones) make(ol, 'li', step)
    const add = make(item, 'button', `Add “${pack.name}” to my board`)
    add.type = 'button'
    buttons.push(add)
    add.onclick = () => {
      if (ctx.goals().length >= LIMITS.goals) { refresh(); return }
      ctx.add(goalFromPack(pack, ctx.newId, Date.now()), `${pack.name} added to your board. Saved on this device`)
      const full = ctx.goals().length >= LIMITS.goals
      refresh(`${pack.name} added as goal ${ctx.goals().length}.${full ? '' : ' You can add it again for a separate copy.'}`)
      // A disabled button cannot keep focus: the heading of the list takes it.
      if (full) title.focus()
    }
  }
  refresh()
  title.focus({ preventScroll: true })
}
