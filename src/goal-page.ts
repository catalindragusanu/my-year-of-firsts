import type { Goal, Milestone } from './model'
import { setTitle } from './title'
import type { Change, HistoryEntry } from './db'
import { checkedInThisWeek, checkIn, pin, streak, tidyPin } from './planner'
import { isDate } from './validate'
import { categoryOf, goalPath, milestonesOf, hidesPrivate, personal, shownTitle, type Template } from './content'
import { renderTracker } from './tracker-view'
import { addMilestone, moveMilestone, progress, removeMilestone, setMilestoneDone } from './ops'
import { photoUrl } from './photos'
import { LIMITS } from './validate'
import { formatDate, formatDateTime, formatDay } from './locale'

/** Delay before notes typing is saved. Blur and navigation save straight away. */
export const NOTES_DELAY = 500

export type GoalPageContext = {
  goals: () => Goal[]
  /** Replaces the goal at `index` and saves `changes`, after `delay` ms when typing. */
  update: (index: number, goal: Goal, changes: Change[], delay?: number, message?: string) => void
  flush: () => void
  /** Opens the goal wallpaper export for this goal. */
  wallpaper: (goal: Goal) => void
  /** Prepares and keeps a journal photo (F4); resolves to its ID, or rejects with a reason. */
  addPhoto: (file: File) => Promise<string>
  /** Earlier versions of a goal, newest first; null when storage is unavailable (RB05). */
  history: (goalId: string) => Promise<HistoryEntry[] | null>
  /** Brings back one earlier version of this goal only. */
  restoreVersion: (index: number, entry: HistoryEntry) => void
  /** Encrypted notes are locked (P2): they cannot be shown or edited until unlocked. */
  notesLocked?: (goalId: string) => boolean
  /** Asks for the passphrase to unlock notes. */
  unlockNotes?: () => void
  /** Opens the goal and memory wallpaper (RF02) for this goal. */
  memory?: (goal: Goal) => void
  /** Sections drawn by the app after My photos: the celebration (M11) and focus sessions (M9). */
  extras?: (content: HTMLElement, goal: () => Goal) => void
  /** Opens the copy-and-paste assistant (F9); absent unless turned on in Settings. */
  assistant?: (goal: () => Goal) => void
}

const dateLabel = (date: string) => formatDay(date, { day: 'numeric', month: 'short', year: 'numeric' })

function make<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  el.className = cls; el.textContent = text; parent.append(el)
  return el
}
function link(parent: HTMLElement, text: string, href: string): HTMLAnchorElement {
  const a = make(parent, 'a', text); a.href = href
  return a
}

/** Renders the scrollable page for the goal at `index` into `page`. */
export function renderGoalPage(page: HTMLElement, index: number, ctx: GoalPageContext): void {
  const goals = ctx.goals()
  const g = goals[index]
  const category = categoryOf(g)
  setTitle(category.name + ' · 2027')

  const bar = make(page, 'div', '', 'detailbar')
  link(bar, '←  My board', '#/')
  const menu = make(bar, 'nav')
  menu.setAttribute('aria-label', 'Goal pages')
  for (const item of goals) {
    const a = link(menu, categoryOf(item) === personal ? shownTitle(item) : categoryOf(item).name, goalPath(item))
    if (item === g) a.setAttribute('aria-current', 'page')
  }

  const hero = make(page, 'div', '', 'hero')
  const photo = make(hero, 'img'); photo.src = photoUrl(g.photo); photo.alt = g.alt; photo.style.objectPosition = g.x + '% ' + g.y + '%'
  const intro = make(hero, 'div')
  make(intro, 'small', category.name + '   /   2027')
  const title = make(intro, 'h1', shownTitle(g)); title.tabIndex = -1; title.focus({ preventScroll: true })

  const content = make(page, 'div', '', 'story')
  const vision = make(content, 'section')
  make(vision, 'h2', category.headline)
  make(vision, 'p', category.why)
  const tip = make(content, 'aside')
  make(tip, 'h3', category.tipTitle); make(tip, 'p', category.tip)

  if (category.album.length) renderAlbum(content, category)

  // Milestones
  const list = make(content, 'section', '', 'milestones')
  const heading = make(list, 'div', '', 'row')
  make(heading, 'h2', 'Milestones')
  const count = make(heading, 'span')
  count.id = 'milestone-count'
  const meter = make(list, 'progress')
  meter.setAttribute('aria-label', 'Milestones completed')
  meter.setAttribute('aria-describedby', count.id)
  const rows = make(list, 'div')
  const form = make(list, 'form')
  const input = make(form, 'input')
  input.placeholder = 'Add a milestone'; input.maxLength = LIMITS.step; input.required = true
  input.setAttribute('aria-label', 'New milestone')
  make(form, 'button', 'Add')
  make(list, 'p', 'Set a due date to see a step in This week. Pin one step as the next action shown on your board. Photos added to finished steps stay on this device and are never exported.', 'milestone-help')
  const wallpaper = make(list, 'button', 'Download goal wallpaper', 'goal-wallpaper')
  wallpaper.onclick = () => ctx.wallpaper(ctx.goals()[index])
  const current = () => ctx.goals()[index]
  if (ctx.assistant) {
    const ask = make(list, 'button', 'Draft with an assistant…', 'goal-assistant')
    ask.type = 'button'
    ask.setAttribute('aria-haspopup', 'dialog')
    ask.onclick = () => ctx.assistant!(current)
  }
  let state: Milestone[] = milestonesOf(current())

  // Trackers for career, fitness, family and exam goals (F2a–F2d).
  renderTracker(content, { goal: current, save: (log, message) => saveGoal({ ...current(), log }, message) })
  renderMyPhotos(content, index, ctx)
  ctx.extras?.(content, current)
  const compare = make(content, 'section', '', 'compare-section')
  compare.hidden = true

  const journal = make(content, 'section', '', 'journal')
  const label = make(journal, 'label', 'My notes'); label.htmlFor = 'notes'
  make(journal, 'p', 'Saved in this browser. Notes stay private. Only goal wallpapers include milestones.')
  const notes = make(journal, 'textarea')
  notes.id = 'notes'; notes.maxLength = LIMITS.notes
  notes.placeholder = 'What happened this week? What comes next?'; notes.value = g.notes ?? ''
  if (ctx.notesLocked?.(g.id)) {
    // Nothing to read or overwrite while locked: the field stays empty and disabled.
    notes.hidden = notes.disabled = true
    const locked = make(journal, 'div', '', 'notes-locked')
    make(locked, 'p', 'Your notes are encrypted and locked.')
    const open = make(locked, 'button', 'Unlock notes')
    open.type = 'button'
    open.setAttribute('aria-haspopup', 'dialog')
    open.onclick = () => ctx.unlockNotes?.()
  }

  /**
   * Saves milestones. Suggested milestones become the goal's own on the first change,
   * which writes the goal; after that only the changed milestone record is written.
   */
  function saveMilestones(list: Milestone[], message: string, changed?: string) {
    const goal = current()
    const own = goal.milestones !== null
    const now = Date.now()
    state = own ? list : list.map(m => m.createdAt === null ? { ...m, createdAt: now } : m)
    const changes: Change[] = own && changed ? [{ type: 'milestone', goalId: goal.id, id: changed }] : [{ type: 'goal', id: goal.id }]
    const next = tidyPin({ ...goal, milestones: state })
    // A pin that no longer applies is part of the goal record, so the goal is written too.
    ctx.update(index, next, next.pinned !== goal.pinned || next.after !== goal.after ? [{ type: 'goal', id: goal.id }] : changes, 0, message + '. Saved')
  }
  /** Saves a change to the goal record itself, such as the pin or a check-in. */
  function saveGoal(next: Goal, message: string) {
    ctx.update(index, next, [{ type: 'goal', id: next.id }], 0, message + '. Saved')
  }
  function saveNotes(delay = 0) {
    const goal = current()
    if (goal.notes === notes.value) return
    ctx.update(index, { ...goal, notes: notes.value }, [{ type: 'note', id: goal.id }], delay)
  }
  function updateCount() {
    const { done, total } = progress(state)
    count.textContent = done + ' of ' + total
    wallpaper.disabled = !total
    meter.max = Math.max(total, 1); meter.value = done
  }
  function draw() {
    rows.replaceChildren()
    state.forEach((step, i) => {
      const row = make(rows, 'div', '', 'row')
      row.dataset.milestone = step.id
      const label = make(row, 'label')
      const box = make(label, 'input'); box.type = 'checkbox'; box.checked = step.done
      make(label, 'span', step.text)
      box.onchange = () => {
        saveMilestones(setMilestoneDone(state, step.id, box.checked, Date.now()), `${box.checked ? 'Done' : 'Not done'}: ${step.text}`, step.id)
        // Redrawn so a finished step offers a photo and loses its pin; focus stays on it.
        draw()
        rows.querySelector<HTMLInputElement>(`[data-milestone="${step.id}"] input[type=checkbox]`)?.focus()
      }
      // The buttons wrap below the text together on narrow screens, never one by one.
      const tools = make(row, 'div', '', 'milestone-tools')
      const up = make(tools, 'button', '↑'); up.setAttribute('aria-label', 'Move up: ' + step.text); up.hidden = i === 0
      const down = make(tools, 'button', '↓'); down.setAttribute('aria-label', 'Move down: ' + step.text); down.hidden = i === state.length - 1
      const move = (delta: number) => {
        const next = moveMilestone(state, step.id, delta)
        if (!next) return
        const position = next.findIndex(m => m.id === step.id) + 1
        saveMilestones(next, `${step.text} moved to position ${position} of ${next.length}`)
        draw()
        // Keep focus on the same arrow; at either end use the other one.
        const target = rows.querySelector<HTMLElement>(`[data-milestone="${step.id}"]`)
        const [upButton, downButton] = Array.from(target?.querySelectorAll<HTMLButtonElement>('button') ?? [])
        const same = delta < 0 ? upButton : downButton, other = delta < 0 ? downButton : upButton
        ;(same && !same.hidden ? same : other)?.focus()
      }
      up.onclick = () => move(-1)
      down.onclick = () => move(1)
      const pinned = current().pinned === step.id
      const star = make(tools, 'button', pinned ? '★' : '☆', 'pin')
      star.setAttribute('aria-label', 'Next action: ' + step.text)
      star.setAttribute('aria-pressed', String(pinned))
      star.hidden = step.done
      star.onclick = () => {
        const goal = { ...current(), milestones: state }
        const next = pin(goal, pinned ? null : step.id)
        saveGoal(next, pinned ? `${step.text} is no longer pinned` : `${step.text} pinned as the next action`)
        state = milestonesOf(next)
        draw()
        rows.querySelector<HTMLButtonElement>(`[data-milestone="${step.id}"] .pin`)?.focus()
      }
      const remove = make(tools, 'button', '×'); remove.setAttribute('aria-label', 'Remove ' + step.text)
      remove.onclick = () => {
        saveMilestones(removeMilestone(state, step.id), `Removed: ${step.text}`)
        draw()
        // Focus the step that took its place, or the one before, or the add field.
        const boxes = rows.querySelectorAll<HTMLInputElement>('input[type=checkbox]')
        ;(boxes[i] ?? boxes[i - 1] ?? (form.hidden ? wallpaper : input)).focus()
      }
      drawExtras(row, step)
    })
    form.hidden = state.length >= LIMITS.steps
    updateCount()
    drawCompare()
  }

  /*
    Before and after (RD01): the vision photo and a real photo from a finished step, one
    over the other, with a divider to drag. The divider only moves a clip; neither photo's
    crop changes.
  */
  let split = 50
  function drawCompare() {
    const goal = current()
    const real = milestonesOf(goal).filter(m => m.photo)
    compare.replaceChildren()
    compare.hidden = !real.length
    if (!real.length) return
    make(compare, 'h2', 'Before and after')
    make(compare, 'p', 'Your vision beside the real moment. Drag the divider, or use the slider, to compare.', 'compare-help').id = 'compare-help'
    const chosen = real.find(m => m.id === goal.after) ?? real[real.length - 1]
    const pickLabel = make(compare, 'label', 'Real photo ', 'compare-pick')
    const pick = make(pickLabel, 'select')
    for (const m of real) pick.add(new Option(m.text, m.id, false, m.id === chosen.id))
    pick.onchange = () => {
      saveGoal({ ...current(), after: pick.value }, `Before and after now shows ${real.find(m => m.id === pick.value)?.text}`)
      drawCompare()
      compare.querySelector<HTMLSelectElement>('select')?.focus()
    }
    const frame = make(compare, 'div', '', 'compare')
    frame.style.setProperty('--split', split + '%')
    const before = make(frame, 'img', '', 'compare-before')
    before.src = photoUrl(goal.photo); before.alt = 'Vision: ' + (goal.alt || shownTitle(goal))
    before.style.objectPosition = goal.x + '% ' + goal.y + '%'
    const after = make(frame, 'img', '', 'compare-after')
    after.src = photoUrl({ kind: 'stored', id: chosen.photo! }); after.alt = 'Real: ' + chosen.text
    make(frame, 'span', '', 'compare-line').setAttribute('aria-hidden', 'true')
    const sliderLabel = make(compare, 'label', 'Divider ', 'compare-slider')
    const slider = make(sliderLabel, 'input')
    slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.value = String(split)
    slider.setAttribute('aria-describedby', 'compare-help')
    const setSplit = (value: number) => {
      split = Math.max(0, Math.min(100, Math.round(value)))
      slider.value = String(split)
      slider.setAttribute('aria-valuetext', `${split}% vision, ${100 - split}% real`)
      frame.style.setProperty('--split', split + '%')
    }
    setSplit(split)
    slider.oninput = () => setSplit(Number(slider.value))
    frame.onpointerdown = e => {
      // Without this the browser starts dragging the photo itself and cancels the move.
      e.preventDefault()
      frame.setPointerCapture(e.pointerId)
      const move = (p: PointerEvent) => { const box = frame.getBoundingClientRect(); setSplit((p.clientX - box.left) / box.width * 100) }
      move(e)
      frame.onpointermove = move
      frame.onpointerup = frame.onpointercancel = () => { frame.onpointermove = null }
    }
    if (ctx.memory) {
      const download = make(compare, 'button', 'Download goal and memory wallpaper', 'goal-wallpaper')
      download.setAttribute('aria-haspopup', 'dialog')
      download.onclick = () => ctx.memory!(current())
    }
  }
  /** Due date and, once finished, a journal photo (F1, F4). */
  function drawExtras(row: HTMLElement, step: Milestone) {
    const extra = make(row, 'div', '', 'milestone-extra')
    const dueLabel = make(extra, 'label', 'Due ')
    const due = make(dueLabel, 'input')
    due.type = 'date'; due.value = step.due ?? ''
    due.setAttribute('aria-label', 'Due date: ' + step.text)
    due.onchange = () => {
      const value = due.value === '' ? null : due.value
      if (value !== null && !isDate(value)) return
      const next = state.map(m => m.id === step.id ? { ...m, due: value } : m)
      saveMilestones(next, value ? `${step.text} due ${dateLabel(value)}` : `Due date removed: ${step.text}`, step.id)
    }
    if (!step.done) return
    if (step.photo) {
      const view = make(extra, 'button', '', 'journal-thumb')
      view.setAttribute('aria-label', 'View photo: ' + step.text)
      const img = make(view, 'img'); img.alt = ''; img.src = photoUrl({ kind: 'stored', id: step.photo })
      view.onclick = () => showJournal(step)
      const drop = make(extra, 'button', 'Remove photo')
      drop.setAttribute('aria-label', 'Remove photo: ' + step.text)
      drop.onclick = () => {
        saveMilestones(state.map(m => m.id === step.id ? { ...m, photo: null } : m), `Photo removed: ${step.text}`, step.id)
        draw()
        rows.querySelector<HTMLElement>(`[data-milestone="${step.id}"] .journal-add input`)?.focus()
      }
    } else {
      const pick = make(extra, 'label', 'Add a photo', 'journal-add')
      const file = make(pick, 'input')
      file.type = 'file'; file.accept = 'image/jpeg,image/png,image/webp'
      file.setAttribute('aria-label', 'Add a photo of this moment: ' + step.text)
      file.onchange = async () => {
        const chosen = file.files?.[0]
        if (!chosen) return
        pick.classList.add('busy')
        try {
          const id = await ctx.addPhoto(chosen)
          saveMilestones(state.map(m => m.id === step.id ? { ...m, photo: id } : m), `Photo added to ${step.text}`, step.id)
          draw()
          rows.querySelector<HTMLButtonElement>(`[data-milestone="${step.id}"] .journal-thumb`)?.focus()
        } catch (error) {
          pick.classList.remove('busy')
          status.textContent = error instanceof Error ? error.message : 'This photo could not be added.'
        }
      }
    }
  }
  const status = make(list, 'p', '', 'milestone-status')
  status.setAttribute('role', 'status')
  const journalViewer = make(list, 'dialog', '', 'viewer journal-viewer')
  function showJournal(step: Milestone) {
    journalViewer.replaceChildren()
    journalViewer.setAttribute('aria-label', 'Photo: ' + step.text)
    const close = make(journalViewer, 'button', '×'); close.setAttribute('aria-label', 'Close photo')
    close.onclick = () => journalViewer.close()
    const img = make(journalViewer, 'img'); img.alt = step.text; img.src = photoUrl({ kind: 'stored', id: step.photo! })
    const when = step.doneAt ? formatDate(step.doneAt, {}) : ''
    make(journalViewer, 'p', when ? `${step.text} · done ${when}` : step.text)
    journalViewer.showModal()
  }

  form.onsubmit = e => {
    e.preventDefault()
    const next = addMilestone(state, input.value, crypto.randomUUID(), Date.now())
    if (!next) return
    saveMilestones(next, `Added: ${next[next.length - 1].text}`)
    input.value = ''; draw(); input.focus()
  }
  // Weekly check-in (M1)
  const week = make(content, 'section', '', 'checkin')
  make(week, 'h2', 'Weekly check-in')
  const checkButton = make(week, 'button', '')
  const streakText = make(week, 'p')
  streakText.id = 'streak'
  checkButton.setAttribute('aria-describedby', streakText.id)
  function drawCheckIn() {
    const goal = current(), now = Date.now()
    const done = checkedInThisWeek(goal, now)
    checkButton.textContent = done ? '✓ Checked in this week' : 'Check in for this week'
    checkButton.setAttribute('aria-disabled', String(done))
    const run = streak(goal.checkins, now), total = goal.checkins.length
    streakText.textContent = !total ? 'Record any progress, even without finishing a step.'
      : `${run} ${run === 1 ? 'week' : 'weeks'} in a row · ${total} ${total === 1 ? 'week' : 'weeks'} in total`
  }
  checkButton.onclick = () => {
    const next = checkIn(current(), Date.now())
    if (!next) return
    saveGoal(next, 'Checked in for this week')
    drawCheckIn()
  }
  drawCheckIn()

  // Earlier versions (RB05)
  const versions = make(content, 'details', '', 'versions')
  make(versions, 'summary', 'Earlier versions')
  const versionList = make(versions, 'ol')
  versions.ontoggle = async () => {
    if (!versions.open) return
    versionList.replaceChildren()
    const entries = await ctx.history(current().id)
    if (entries === null) { make(versionList, 'li', 'Earlier versions are unavailable because storage is unavailable.'); return }
    if (!entries.length) { make(versionList, 'li', 'No earlier versions yet. Changes to the title, photo position or milestones are kept here.'); return }
    for (const entry of entries) {
      const item = make(versionList, 'li')
      const steps = entry.milestones === null ? 'suggested milestones' : `${entry.milestones.filter(m => m.done).length} of ${entry.milestones.length} milestones done`
      make(item, 'span', `${formatDateTime(entry.at)} · ${hidesPrivate(current()) ? shownTitle(current()) : entry.title} · ${steps}`)
      const restore = make(item, 'button', 'Restore')
      restore.setAttribute('aria-label', `Restore the version from ${formatDateTime(entry.at)}`)
      restore.onclick = () => ctx.restoreVersion(index, entry)
    }
  }

  notes.oninput = () => saveNotes(NOTES_DELAY)
  notes.onblur = () => ctx.flush()
  draw()

  const foot = make(content, 'footer')
  link(foot, '← My board', '#/')
  if (goals.length > 1) {
    // The same moves as swiping sideways (D11), for everyone.
    const previous = goals[(index - 1 + goals.length) % goals.length]
    const back = link(foot, '‹ Previous', goalPath(previous))
    back.className = 'previous'
    back.setAttribute('aria-label', 'Previous goal: ' + shownTitle(previous))
    const next = goals[(index + 1) % goals.length]
    link(foot, 'Next · ' + shownTitle(next) + ' →', goalPath(next))
  }
}

/*
  The goal's own photos (RF09): any goal, including one with no template album, can keep
  up to twelve photos with captions. They stay on this device and are offered in the
  export photo picker for that goal.
*/
function renderMyPhotos(content: HTMLElement, index: number, ctx: GoalPageContext): void {
  // Family goals show their album as a photo wall (RD08); every album can be reordered.
  const wall = ctx.goals()[index].category === 'family'
  const section = make(content, 'section', '', 'my-photos' + (wall ? ' photo-wall' : ''))
  make(section, 'h2', wall ? 'Family photo wall' : 'My photos')
  make(section, 'p', 'Photos of your own for this goal. You can choose them for wallpapers and change their order. They stay on this device.', 'my-photos-help')
  const grid = make(section, 'ul', '', 'my-photos-grid')
  const status = make(section, 'p', '', 'my-photos-status')
  status.setAttribute('role', 'status')
  const pick = make(section, 'label', 'Add a photo', 'journal-add my-photos-add')
  const file = make(pick, 'input')
  file.type = 'file'; file.accept = 'image/jpeg,image/png,image/webp'
  file.setAttribute('aria-label', 'Add a photo to My photos')
  const current = () => ctx.goals()[index]
  const save = (album: Goal['album'], message: string) => ctx.update(index, { ...current(), album }, [{ type: 'goal', id: current().id }], 0, message + '. Saved')
  function draw(focus?: string) {
    grid.replaceChildren()
    const album = current().album
    album.forEach((item, i) => {
      const li = make(grid, 'li')
      li.dataset.photo = item.photo
      const img = make(li, 'img'); img.src = photoUrl({ kind: 'stored', id: item.photo }); img.alt = item.caption || `Photo ${i + 1}`
      const caption = make(li, 'input')
      caption.type = 'text'; caption.maxLength = LIMITS.caption; caption.value = item.caption
      caption.placeholder = 'Caption'
      caption.setAttribute('aria-label', `Caption for photo ${i + 1}`)
      caption.onchange = () => save(current().album.map(a => a.photo === item.photo ? { ...a, caption: caption.value.trim() } : a), `Caption saved for photo ${i + 1}`)
      // Moving keeps each caption with its photo: the item moves whole.
      const move = (by: number, cls: string) => {
        const list = [...current().album], j = i + by
        ;[list[i], list[j]] = [list[j], list[i]]
        save(list, `Photo ${i + 1} moved to place ${j + 1}`)
        draw()
        // Focus stays on the moved photo: the same button, or the other one once it reaches an end.
        const moved = grid.querySelector<HTMLElement>(`[data-photo="${item.photo}"]`)
        const same = moved?.querySelector<HTMLButtonElement>(`.${cls}`), other = moved?.querySelector<HTMLButtonElement>(cls === 'photo-earlier' ? '.photo-later' : '.photo-earlier')
        ;(same && !same.disabled ? same : other && !other.disabled ? other : moved?.querySelector<HTMLElement>('input'))?.focus()
      }
      const order = make(li, 'span', '', 'photo-order')
      const earlier = make(order, 'button', '←', 'photo-earlier')
      earlier.type = 'button'; earlier.disabled = i === 0
      earlier.setAttribute('aria-label', `Move photo ${i + 1} earlier`)
      earlier.onclick = () => move(-1, 'photo-earlier')
      const later = make(order, 'button', '→', 'photo-later')
      later.type = 'button'; later.disabled = i === album.length - 1
      later.setAttribute('aria-label', `Move photo ${i + 1} later`)
      later.onclick = () => move(1, 'photo-later')
      const remove = make(li, 'button', 'Remove')
      remove.type = 'button'
      remove.setAttribute('aria-label', `Remove photo ${i + 1}`)
      remove.onclick = () => {
        save(current().album.filter(a => a.photo !== item.photo), `Photo ${i + 1} removed`)
        draw()
        ;(grid.querySelectorAll<HTMLElement>('li input')[i] ?? grid.querySelectorAll<HTMLElement>('li input')[i - 1] ?? file).focus()
      }
    })
    pick.hidden = album.length >= LIMITS.album
    if (focus) grid.querySelector<HTMLElement>(`[data-photo="${focus}"] input`)?.focus()
  }
  file.onchange = async () => {
    const chosen = file.files?.[0]
    file.value = ''
    if (!chosen) return
    pick.classList.add('busy')
    status.textContent = 'Preparing your photo…'
    try {
      const id = await ctx.addPhoto(chosen)
      if (current().album.length >= LIMITS.album) return
      save([...current().album, { photo: id, caption: '' }], 'Photo added. Add a caption if you like')
      status.textContent = ''
      draw(id)
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'This photo could not be added.'
    } finally { pick.classList.remove('busy') }
  }
  draw()
}

function renderAlbum(content: HTMLElement, category: Template): void {
  const { name, album: photos } = category
  const album = make(content, 'section', '', 'album')
  make(album, 'h2', 'Moments to imagine')
  const grid = make(album, 'div', '', 'photos')
  const viewer = make(album, 'dialog', '', 'viewer')
  viewer.setAttribute('aria-label', name + ' photos')
  const close = make(viewer, 'button', '×')
  close.setAttribute('aria-label', 'Close photo')
  close.onclick = () => viewer.close()
  const large = make(viewer, 'img')
  const controls = make(viewer, 'div')
  const prev = make(controls, 'button', '←')
  prev.setAttribute('aria-label', 'Previous photo')
  const caption = make(controls, 'span')
  caption.setAttribute('aria-live', 'polite')
  const nextPhoto = make(controls, 'button', '→')
  nextPhoto.setAttribute('aria-label', 'Next photo')
  let current = 0
  function display(i: number) {
    current = (i + photos.length) % photos.length
    large.src = photos[current].src
    large.alt = photos[current].caption
    caption.textContent = (current + 1) + ' / ' + photos.length + ' · ' + photos[current].caption
  }
  prev.onclick = () => display(current - 1)
  nextPhoto.onclick = () => display(current + 1)
  viewer.onkeydown = e => {
    if (e.key === 'ArrowLeft') display(current - 1)
    if (e.key === 'ArrowRight') display(current + 1)
  }
  photos.forEach(({ src, caption: text }, i) => {
    const btn = make(grid, 'button')
    btn.setAttribute('aria-haspopup', 'dialog')
    const img = make(btn, 'img'); img.alt = ''; img.loading = 'lazy'; img.src = src
    make(btn, 'span', text)
    btn.onclick = () => { display(i); viewer.showModal() }
  })
}
