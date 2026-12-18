import type { CollagePlace, Goal } from './model'
import { averageColour, captionColours } from './colour'
import { movePlace, placeOf } from './collage'
import { categoryOf, milestonesOf, personal, shownStep, shownTitle } from './content'
import { progress } from './ops'
import { photoUrl } from './photos'
import { nextAction } from './planner'

export type GalleryActions = {
  open: (goal: Goal) => void
  edit: (index: number) => void
  move: (from: number, to: number) => void
  /** A tile moved or resized in the collage (D6); saved as one undoable change. */
  place?: (index: number, place: CollagePlace) => void
}

export type GalleryState = {
  /** Goals that have just reached 100%: their tiles play the light sweep once (D5). */
  celebrate?: ReadonlySet<string>
  /** The tile picked up for moving by taps (RA03). */
  picked?: number | null
  /** Plain list view (RA05): compact rows without photos, same order, progress and controls. */
  list?: boolean
  /** Focus on one goal (RD05): its tile comes forward and the others recede. */
  focused?: string | null
  /** Freeform collage (D6): tiles at their own places; the page order stays the goal order. */
  collage?: boolean
  /** Caption colours from each photo, always readable (RD04). */
  matchCaptions?: boolean
}

const SVG = 'http://www.w3.org/2000/svg'
const RADIUS = 15
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/** A progress ring with a numeric label. Hidden from screen readers; the tile name says it. */
function ring(done: number, total: number): HTMLElement {
  const holder = document.createElement('span')
  holder.className = 'ring'
  holder.dataset.state = !total ? 'none' : done === total ? 'full' : done ? 'part' : 'zero'
  holder.setAttribute('aria-hidden', 'true')
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 36 36')
  for (const cls of ['track', 'fill']) {
    const circle = document.createElementNS(SVG, 'circle')
    circle.setAttribute('class', cls)
    circle.setAttribute('cx', '18'); circle.setAttribute('cy', '18'); circle.setAttribute('r', String(RADIUS))
    if (cls === 'fill') {
      circle.setAttribute('stroke-dasharray', String(CIRCUMFERENCE))
      circle.setAttribute('stroke-dashoffset', String(CIRCUMFERENCE * (1 - (total ? done / total : 0))))
    }
    svg.append(circle)
  }
  const label = document.createElement('span')
  label.textContent = total ? `${done}/${total}` : '–'
  holder.append(svg, label)
  return holder
}

/** What a screen reader hears for a tile: name, kind, progress and privacy. */
export function tileName(goal: Goal, position: number, count: number): string {
  const { done, total } = progress(milestonesOf(goal))
  const kind = categoryOf(goal) === personal ? '' : `, ${categoryOf(goal).name}`
  const steps = total ? `, ${done} of ${total} milestones done` : ', no milestones yet'
  const next = nextAction(goal)
  return `${shownTitle(goal)}${kind}${steps}${next ? `, next: ${shownStep(goal, next.text)}` : ''}${goal.private ? ', private' : ''}. Goal ${position + 1} of ${count}`
}

/**
 * Renders one tile per goal. In edit mode tiles drag to reorder; Alt+Arrow moves too.
 * The tile edge glows in proportion to completed milestones.
 */
export function renderGallery(board: HTMLElement, goals: Goal[], editing: boolean, actions: GalleryActions, state: GalleryState = {}): void {
  board.dataset.count = String(goals.length)
  board.classList.toggle('as-list', !!state.list)
  board.classList.toggle('focusing', !!state.focused)
  board.classList.toggle('as-collage', !!state.collage && !state.list)
  board.replaceChildren()
  goals.forEach((goal, i) => {
    const tile = document.createElement('button'), img = new Image(), label = document.createElement('span')
    const { done, total } = progress(milestonesOf(goal))
    tile.dataset.goal = goal.id
    tile.className = 'tile'
    tile.style.setProperty('--progress', String(total ? done / total : 0))
    if (total && done === total) tile.classList.add('complete')
    if (state.celebrate?.has(goal.id)) tile.classList.add('sweep')
    if (state.focused === goal.id) tile.classList.add('focused')
    else if (state.focused) { tile.classList.add('receded'); tile.tabIndex = -1 }
    if (state.picked === i) { tile.classList.add('picked'); tile.setAttribute('aria-pressed', 'true') }
    else if (state.picked !== undefined && state.picked !== null) tile.setAttribute('aria-pressed', 'false')
    tile.setAttribute('aria-label', tileName(goal, i, goals.length))
    if (editing) tile.setAttribute('aria-describedby', 'edit-hint')
    tile.title = editing ? 'Drag to move or select to edit' : 'Open goal page'
    if (state.matchCaptions && !state.list) img.addEventListener('load', () => {
      const average = averageColour(img)
      if (!average) return
      const { bg, fg } = captionColours(average)
      tile.style.setProperty('--caption-bg', bg); tile.style.setProperty('--caption-fg', fg)
      tile.classList.add('matched')
    }, { once: true })
    img.src = photoUrl(goal.photo); img.alt = ''; img.draggable = false
    img.style.objectPosition = goal.x + '% ' + goal.y + '%'
    label.textContent = shownTitle(goal)
    label.className = 'caption' + (label.textContent.length > 22 ? ' long' : '')
    if (state.list) {
      const text = document.createElement('span')
      text.className = 'list-progress'; text.setAttribute('aria-hidden', 'true')
      text.textContent = total ? `${done} of ${total} done` : 'No milestones yet'
      const bar = document.createElement('span')
      bar.className = 'list-bar'; bar.setAttribute('aria-hidden', 'true')
      tile.append(label, text, bar, ring(done, total))
    } else tile.append(img, label, ring(done, total))
    const next = nextAction(goal)
    if (next) {
      const hint = document.createElement('span')
      hint.className = 'next'; hint.setAttribute('aria-hidden', 'true')
      hint.textContent = (goal.pinned === next.id ? '★ ' : 'Next: ') + shownStep(goal, next.text)
      tile.append(hint)
    }
    if (goal.private) {
      const badge = document.createElement('span')
      badge.className = 'private-badge'; badge.textContent = 'Private'; badge.setAttribute('aria-hidden', 'true')
      tile.append(badge)
    }
    board.append(tile)
    const collage = !!state.collage && !state.list
    let place = placeOf(goal.collage, i, goals.length)
    const show = (p: CollagePlace) => {
      tile.style.setProperty('--x', p.x + '%'); tile.style.setProperty('--y', p.y + '%')
      tile.style.setProperty('--w', p.w + '%'); tile.style.setProperty('--r', p.r + 'deg')
    }
    if (collage) show(place)
    const ratio = () => { const r = board.getBoundingClientRect(); return r.height ? r.width / r.height : undefined }
    let moved = false
    tile.onclick = () => {
      if (!moved) { if (editing) actions.edit(i); else actions.open(goal) }
      moved = false
    }
    tile.onkeydown = e => {
      // In the collage, arrows move a tile and Shift with arrows resizes it (edit mode only).
      const step = ({ ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] } as Record<string, number[]>)[e.key]
      if (collage && editing && step && !e.altKey && actions.place) {
        e.preventDefault()
        actions.place(i, e.shiftKey ? movePlace(place, 0, 0, step[0] || -step[1], ratio()) : movePlace(place, step[0], step[1], 0, ratio()))
        return
      }
      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault()
        actions.move(i, i + (e.key === 'ArrowLeft' ? -1 : 1))
      }
    }
    tile.onpointerdown = e => {
      moved = false
      if (!editing || e.button !== 0) return
      tile.setPointerCapture(e.pointerId)
      if (collage && actions.place) {
        // Dragging in the collage moves the tile itself; dropping saves its new place.
        const box = board.getBoundingClientRect(), start = place
        tile.onpointermove = p => {
          if (!moved && Math.hypot(p.clientX - e.clientX, p.clientY - e.clientY) < 7) return
          moved = true
          tile.classList.add('drag')
          place = movePlace(start, (p.clientX - e.clientX) / box.width * 100, (p.clientY - e.clientY) / box.height * 100, 0, ratio())
          show(place)
        }
        tile.onpointerup = tile.onpointercancel = p => {
          tile.onpointermove = null
          tile.classList.remove('drag')
          if (moved && p.type === 'pointerup') actions.place!(i, place)
          else { place = start; show(start) }
        }
        return
      }
      let target = -1
      tile.onpointermove = p => {
        if (!moved && Math.hypot(p.clientX - e.clientX, p.clientY - e.clientY) < 7) return
        moved = true
        tile.classList.add('drag')
        const over = document.elementFromPoint(p.clientX, p.clientY)?.closest('.tile')
        target = Array.from(board.children).findIndex(c => c === over)
        Array.from(board.children).forEach(c => c.classList.toggle('over', c === over))
      }
      tile.onpointerup = tile.onpointercancel = p => {
        tile.onpointermove = null
        tile.classList.remove('drag')
        board.querySelector('.over')?.classList.remove('over')
        if (moved && p.type === 'pointerup') actions.move(i, target)
      }
    }
  })
}

/** Moves keyboard focus to the tile of `id`, if it is on the board. */
export function focusTile(board: HTMLElement, id: string, options?: FocusOptions): boolean {
  const tile = Array.from(board.children).find(t => (t as HTMLElement).dataset.goal === id) as HTMLElement | undefined
  tile?.focus(options)
  return !!tile
}
