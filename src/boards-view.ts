/*
  Multiple boards and yearly archives (DB11). Archiving keeps a read-only copy of the whole
  board, with its own copies of the photos, and starts the next board from the goals the
  person chooses to carry on. Nothing done to the new board changes an archive.
*/
import type { Goal, Reflection } from './model'
import type { Archive } from './db'
import { ARCHIVE_LIMIT } from './db'
import { categoryOf, hidesPrivate, milestonesOf, shownStep, shownTitle } from './content'
import { progress } from './ops'
import { referencedPhotos, reflectionPhotos } from './schema'
import { tidyPin } from './planner'
import { monthName } from './reflections-view'
import { formatDate } from './locale'

export const BOARDS_PATH = '#/boards'

/**
 * A goal carried into the next board: same ID (so encrypted notes still open), open steps
 * only, and a fresh start for check-ins, tracker entries and the before-and-after pair.
 */
export function carryOver(goal: Goal, now: number): Goal {
  return tidyPin({
    ...goal,
    milestones: goal.milestones?.filter(m => !m.done) ?? null,
    checkins: [], log: [], after: null, updatedAt: now,
  })
}

/** The read-only copy of a board (notes are never kept in an archive). */
export function buildArchive(goals: readonly Goal[], reflections: readonly Reflection[], photo: (id: string) => Blob | undefined, id: string, name: string, now: number): Archive {
  const kept = goals.map(g => ({ ...g, notes: '' }))
  const photos = [...referencedPhotos(kept, reflectionPhotos([...reflections]))].map(pid => {
    const blob = photo(pid)
    if (!blob) throw new Error('A photo on this board is missing, so it cannot be archived yet. Replace it and try again.')
    return { id: pid, blob }
  })
  return { id, name: name.trim().slice(0, 60), archivedAt: now, goals: kept, reflections: [...reflections], photos }
}

export type BoardsContext = {
  goals: () => Goal[]
  reflections: () => Reflection[]
  archives: () => Promise<Archive[] | null>
  /** Archives the current board under `name` and starts the next one with `carry`. */
  archive: (name: string, carry: string[]) => Promise<void>
  remove: (id: string) => Promise<void>
  backup: () => Promise<void>
}

function make<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text) el.textContent = text
  parent.append(el)
  return el
}

/** Object URLs made for an archive being viewed; released when the page changes. */
let urls: string[] = []
export function releaseBoardUrls(): void {
  for (const url of urls) URL.revokeObjectURL(url)
  urls = []
}

const dated = (time: number) => formatDate(time)

export function renderBoards(page: HTMLElement, ctx: BoardsContext, archiveId: string | null): void {
  releaseBoardUrls()
  const bar = make(page, 'div', '', 'detailbar')
  make(bar, 'a', '←  My board').href = '#/'
  if (archiveId) make(bar, 'a', 'All boards').href = BOARDS_PATH
  const content = make(page, 'div', '', 'story boards')
  const title = make(content, 'h1', archiveId ? 'Archived board' : 'My boards')
  title.tabIndex = -1
  const status = make(content, 'p', '', 'tracker-status')
  status.setAttribute('role', 'status')
  title.focus({ preventScroll: true })
  ctx.archives().then(list => {
    if (!page.contains(title)) return
    if (list === null) { status.textContent = 'Archives need storage on this device, which is unavailable.'; return }
    if (archiveId) showArchive(content, title, list.find(a => a.id === archiveId) ?? null)
    else showList(content, status, list, ctx)
  }, () => { status.textContent = 'Archived boards could not be read.' })
}

function showList(content: HTMLElement, status: HTMLElement, list: Archive[], ctx: BoardsContext): void {
  const current = make(content, 'section', '', 'boards-current')
  make(current, 'h2', 'This board')
  const goals = ctx.goals()
  make(current, 'p', `${goals.length} ${goals.length === 1 ? 'goal' : 'goals'}.`)
  const start = make(current, 'button', 'Archive this board and start the next…')
  start.type = 'button'
  start.disabled = !goals.length || list.length >= ARCHIVE_LIMIT
  if (list.length >= ARCHIVE_LIMIT) make(current, 'p', `You can keep up to ${ARCHIVE_LIMIT} archived boards. Delete one to archive this board.`, 'settings-note')
  const form = make(current, 'form', '', 'archive-form')
  form.hidden = true
  start.onclick = () => { form.hidden = false; start.hidden = true; nameInput.focus() }
  const nameLabel = make(form, 'label', 'Name for the archived board', 'tracker-field')
  const nameInput = make(nameLabel, 'input')
  nameInput.required = true; nameInput.maxLength = 60; nameInput.value = `My ${new Date().getFullYear()} board`
  const carry = make(form, 'fieldset', '', 'archive-carry')
  make(carry, 'legend', 'Carry into the next board (open steps, cover, photos and notes go with them)')
  const boxes = goals.map(g => {
    const l = make(carry, 'label', '', 'settings-check')
    const box = make(l, 'input'); box.type = 'checkbox'; box.value = g.id
    const { done, total } = progress(milestonesOf(g))
    box.checked = total === 0 || done < total
    make(l, 'span', `${shownTitle(g)} (${done} of ${total} steps done)`)
    return box
  })
  const warning = make(form, 'p', 'The archive keeps goals, steps, tracker entries, reflections and photos, read-only. Notes are not archived: notes of goals you do not carry on are deleted. Download a backup first if you may want them.', 'settings-warning')
  warning.id = 'archive-warning'
  const row = make(form, 'div', '', 'settings-row')
  const backup = make(row, 'button', 'Download a backup first'); backup.type = 'button'
  backup.onclick = async () => {
    status.textContent = 'Preparing your backup…'
    try { await ctx.backup(); status.textContent = 'Backup downloaded.' } catch { status.textContent = 'The backup could not be made. Try again.' }
  }
  const cancel = make(row, 'button', 'Cancel'); cancel.type = 'button'
  cancel.onclick = () => { form.hidden = true; start.hidden = false; start.focus(); status.textContent = 'Nothing was archived.' }
  const confirm = make(row, 'button', 'Archive and start the next board', 'danger'); confirm.type = 'submit'
  confirm.setAttribute('aria-describedby', warning.id)
  form.onsubmit = async e => {
    e.preventDefault()
    if (!nameInput.value.trim()) { status.textContent = 'Give the archived board a name.'; nameInput.focus(); return }
    confirm.disabled = true
    status.textContent = 'Archiving…'
    try {
      await ctx.archive(nameInput.value, boxes.filter(b => b.checked).map(b => b.value))
      // The app shows the boards page again with the new archive listed.
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'The board could not be archived. Nothing was changed.'
      confirm.disabled = false
    }
  }

  const archived = make(content, 'section', '', 'boards-archived')
  make(archived, 'h2', 'Archived boards')
  if (!list.length) { make(archived, 'p', 'No archived boards yet.'); return }
  const ul = make(archived, 'ul', '', 'archive-list')
  for (const a of list) {
    const li = make(ul, 'li', '', 'archive-item')
    li.dataset.archive = a.id
    const link = make(li, 'a', a.name); link.href = `${BOARDS_PATH}/${a.id}`
    make(li, 'span', ` · archived ${dated(a.archivedAt)} · ${a.goals.length} ${a.goals.length === 1 ? 'goal' : 'goals'}`)
    const del = make(li, 'button', 'Delete'); del.type = 'button'
    del.setAttribute('aria-label', `Delete the archived board ${a.name}`)
    let armed = 0
    del.onclick = async () => {
      if (!armed) {
        del.textContent = 'Press again to delete'
        status.textContent = `Press Delete again to remove ${a.name} and its photos for good.`
        armed = window.setTimeout(() => { armed = 0; del.textContent = 'Delete' }, 6000)
        return
      }
      clearTimeout(armed)
      try { await ctx.remove(a.id); li.remove(); status.textContent = `${a.name} deleted.`; (ul.querySelector('a') ?? content.querySelector('h1'))?.focus() }
      catch { status.textContent = 'It could not be deleted. Try again.' }
    }
  }
}

function showArchive(content: HTMLElement, title: HTMLElement, archive: Archive | null): void {
  if (!archive) { make(content, 'p', 'This archived board no longer exists.'); return }
  title.textContent = archive.name
  make(content, 'p', `Archived ${dated(archive.archivedAt)}. Read-only.`, 'archive-meta')
  const blobs = new Map(archive.photos.map(p => [p.id, p.blob]))
  const src = (id: string) => {
    const blob = blobs.get(id)
    if (!blob) return ''
    const url = URL.createObjectURL(blob)
    urls.push(url)
    return url
  }
  const list = make(content, 'ul', '', 'archive-goals')
  for (const goal of archive.goals) {
    const li = make(list, 'li', '', 'archive-goal')
    const img = make(li, 'img')
    img.alt = hidesPrivate(goal) ? '' : goal.alt
    img.src = goal.photo.kind === 'bundled' ? goal.photo.path : src(goal.photo.id)
    img.style.objectPosition = `${goal.x}% ${goal.y}%`
    const steps = milestonesOf(goal)
    const { done, total } = progress(steps)
    make(li, 'h2', shownTitle(goal))
    make(li, 'p', `${categoryOf(goal).name} · ${done} of ${total} steps done${goal.private ? ' · private' : ''}`)
    const ol = make(li, 'ul', '', 'archive-steps')
    for (const m of steps) make(ol, 'li', `${m.done ? 'Done' : 'To do'}: ${shownStep(goal, m.text)}`)
  }
  if (archive.reflections.length) {
    make(content, 'h2', 'Reflections')
    const ol = make(content, 'ol', '', 'timeline')
    for (const r of archive.reflections) {
      const li = make(ol, 'li', '', 'timeline-month')
      make(li, 'h3', monthName(r.month))
      if (r.photo) { const img = make(li, 'img', '', 'timeline-photo'); img.alt = `Photo for ${monthName(r.month)}`; img.src = src(r.photo) }
      for (const [label, text] of [['Highlight', r.highlight], ['Win', r.win], ['Next step', r.next]] as const) if (text) make(li, 'p', `${label}: ${text}`)
    }
  }
}
