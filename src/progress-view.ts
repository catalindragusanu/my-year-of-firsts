/*
  The Progress page (#/progress): a year heatmap of what you did (M8), an optional mood and
  energy log (M5), the monthly snapshots (DB10) and a gallery of each season (RD09). All of
  it is read from this device; moods are never exported, searched or shared, and the
  seasons are read-only: looking at one never changes the board.
*/
import type { Goal, Journal, Mood, Settings, SnapshotGoal } from './model'
import { activityByDay, daysOfYear, deleteMood, level, recordMood, seasonGalleries } from './journal'
import { categoryOf, goalPath, inPublicMode } from './content'
import { formatDay, formatNumber } from './locale'
import { localDate } from './planner'
import { photoUrl } from './photos'

export const PROGRESS_PATH = '#/progress'

export type ProgressContext = {
  goals: () => Goal[]
  journal: () => Journal
  settings: () => Settings
  setJournal: (next: Journal, message: string) => void
}

const MOODS = ['Very low', 'Low', 'Okay', 'Good', 'Great']
const ENERGY = ['Drained', 'Tired', 'Steady', 'Lively', 'Full of energy']
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

function make<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text) el.textContent = text
  parent.append(el)
  return el
}

/** The longest run of consecutive active days. */
export function longestStreak(days: readonly string[], active: ReadonlyMap<string, number>): number {
  let best = 0, run = 0
  for (const day of days) { run = (active.get(day) ?? 0) > 0 ? run + 1 : 0; best = Math.max(best, run) }
  return best
}

/*
  The heatmap is a grid: one row per weekday, one column per week. Arrow keys move a day
  (up, down) or a week (left, right); Home and End go to the first and last day. Only the
  chosen day is in the tab order, and each day says its date and what happened.
*/
function heatmap(parent: HTMLElement, ctx: ProgressContext, year: number): void {
  const section = make(parent, 'section', '', 'heatmap')
  const heading = make(section, 'h2', `Activity in ${year}`)
  heading.id = 'heatmap-title'
  const days = daysOfYear(year)
  const active = activityByDay(ctx.goals(), ctx.journal(), year)
  const activeDays = days.filter(d => (active.get(d) ?? 0) > 0).length
  make(section, 'p', `${formatNumber(activeDays)} active ${activeDays === 1 ? 'day' : 'days'} of ${formatNumber(days.length)}. Longest run: ${formatNumber(longestStreak(days, active))} ${longestStreak(days, active) === 1 ? 'day' : 'days'}. Finished steps, logged activity, finished revision and focus sessions count.`, 'heatmap-summary')
  const grid = make(section, 'div', '', 'heatmap-grid')
  grid.setAttribute('role', 'grid')
  grid.setAttribute('aria-labelledby', heading.id)
  grid.setAttribute('aria-describedby', 'heatmap-help')
  // Column of a day: weeks start on Monday; the first week may begin before 1 January.
  const first = (new Date(year, 0, 1).getDay() + 6) % 7
  const cells: HTMLElement[] = []
  const rows = WEEKDAYS.map(name => {
    const row = make(grid, 'div', '', 'heatmap-row')
    row.setAttribute('role', 'row')
    const head = make(row, 'span', name.slice(0, 3), 'heatmap-day')
    head.setAttribute('role', 'rowheader'); head.setAttribute('aria-label', name)
    return row
  })
  const today = localDate(new Date())
  let chosen = days.includes(today) ? days.indexOf(today) : days.length - 1
  days.forEach((day, i) => {
    const slot = i + first
    const row = rows[slot % 7]
    const count = active.get(day) ?? 0
    const cell = make(row, 'span', '', 'heatmap-cell')
    cell.setAttribute('role', 'gridcell')
    cell.dataset.date = day; cell.dataset.level = String(level(count))
    cell.style.gridColumn = String(Math.floor(slot / 7) + 2)
    cell.setAttribute('aria-label', `${formatDay(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}: ${count ? `${count} ${count === 1 ? 'thing' : 'things'} done` : 'nothing recorded'}`)
    cell.tabIndex = i === chosen ? 0 : -1
    cells.push(cell)
  })
  // The chosen day in words, for everyone: colour alone never carries the count. Not a live
  // region: focus already reads the cell's own label.
  const readout = make(section, 'p', '', 'heatmap-readout')
  const show = () => { readout.textContent = cells[chosen]?.getAttribute('aria-label') ?? '' }
  const choose = (i: number) => {
    i = Math.max(0, Math.min(days.length - 1, i))
    cells[chosen].tabIndex = -1
    chosen = i
    cells[i].tabIndex = 0
    cells[i].focus()
    show()
  }
  show()
  grid.addEventListener('keydown', event => {
    const moves: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }
    if (event.key in moves) choose(chosen + moves[event.key])
    else if (event.key === 'Home') choose(0)
    else if (event.key === 'End') choose(days.length - 1)
    else return
    event.preventDefault()
  })
  grid.addEventListener('click', event => {
    const i = cells.indexOf(event.target as HTMLElement)
    if (i >= 0) choose(i)
  })
  const help = make(section, 'p', 'Arrow keys move by a day or a week; Home and End go to the first and last day. Darker means more done.', 'settings-note')
  help.id = 'heatmap-help'
  const legend = make(section, 'p', '', 'heatmap-legend')
  legend.setAttribute('aria-hidden', 'true')
  make(legend, 'span', 'Less')
  for (let l = 0; l <= 4; l++) make(legend, 'span', '', 'heatmap-cell').dataset.level = String(l)
  make(legend, 'span', 'More')
}

function moods(parent: HTMLElement, ctx: ProgressContext, redraw: () => void): void {
  const section = make(parent, 'section', '', 'moods')
  make(section, 'h2', 'Mood and energy (optional)')
  if (inPublicMode()) { make(section, 'p', 'Hidden in public mode.', 'settings-note'); return }
  make(section, 'p', 'Only on this device. Never in images, searches, updates or anything you share. Skip any day you like.', 'settings-note')
  const today = localDate(new Date())
  const existing = ctx.journal().moods.find(m => m.date === today)
  const form = make(section, 'form', '', 'mood-form')
  const group = (name: string, legend: string, words: string[], value: number | undefined) => {
    const set = make(form, 'fieldset', '', 'mood-scale')
    make(set, 'legend', legend)
    words.forEach((word, i) => {
      const label = make(set, 'label')
      const input = make(label, 'input')
      input.type = 'radio'; input.name = name; input.value = String(i + 1); input.checked = value === i + 1
      label.append(' ' + word)
    })
  }
  group('mood', 'How do you feel today?', MOODS, existing?.mood)
  group('energy', 'How is your energy?', ENERGY, existing?.energy)
  const status = make(form, 'p', '', 'tracker-status')
  status.setAttribute('role', 'status')
  const save = make(form, 'button', existing ? 'Update today' : 'Save today')
  save.type = 'submit'
  form.onsubmit = event => {
    event.preventDefault()
    const pick = (name: string) => Number(form.querySelector<HTMLInputElement>(`input[name=${name}]:checked`)?.value ?? 0)
    const mood: Mood = { date: today, mood: pick('mood'), energy: pick('energy') }
    if (!mood.mood || !mood.energy) { status.textContent = 'Choose both, or simply skip today.'; return }
    ctx.setJournal(recordMood(ctx.journal(), mood), 'Today’s mood saved')
    redraw()
    document.querySelector<HTMLElement>('.moods h2')?.focus()
  }
  const recent = ctx.journal().moods.slice(-14).reverse()
  if (!recent.length) return
  make(section, 'h3', 'Recent days')
  const list = make(section, 'ul', '', 'mood-list')
  for (const m of recent) {
    const li = make(list, 'li')
    const when = formatDay(m.date, { weekday: 'short', day: 'numeric', month: 'short' })
    make(li, 'span', `${when} · ${MOODS[m.mood - 1]} · ${ENERGY[m.energy - 1]}`)
    const remove = make(li, 'button', 'Delete')
    remove.type = 'button'
    remove.setAttribute('aria-label', `Delete the entry for ${when}`)
    remove.onclick = () => {
      ctx.setJournal(deleteMood(ctx.journal(), m.date), `Entry for ${when} deleted`)
      redraw()
      document.querySelector<HTMLElement>('.moods h2')?.focus()
    }
  }
}

/** A snapshot goal's name as the board would show it now (public mode included). */
const snapshotName = (g: SnapshotGoal) => !inPublicMode() ? g.title : g.publicTitle || (g.private ? 'Private goal' : g.title)

function snapshots(parent: HTMLElement, ctx: ProgressContext, redraw: () => void): void {
  const section = make(parent, 'section', '', 'snapshots')
  make(section, 'h2', 'Monthly snapshots')
  const settings = ctx.settings()
  const list = ctx.journal().snapshots
  make(section, 'p', settings.snapshots
    ? 'Once a month, when you open the board, its progress is noted here: titles and steps done, never notes. Months you did not open the app stay empty. The newest 24 are kept.'
    : 'Monthly snapshots are off. Turn them on in Settings.', 'settings-note')
  if (list.length) {
    const ul = make(section, 'ul', '', 'snapshot-list')
    for (const s of [...list].reverse()) {
      const done = s.goals.reduce((n, g) => n + g.done, 0), total = s.goals.reduce((n, g) => n + g.total, 0)
      make(ul, 'li', `${formatDay(s.month + '-15', { month: 'long', year: 'numeric' })}: ${s.goals.length} ${s.goals.length === 1 ? 'goal' : 'goals'}, ${done} of ${total} steps done`)
    }
    // Pressed twice to delete. The second press is asked for out loud, and the button
    // disarms when focus leaves it or after eight seconds.
    let armed = false, timer = 0
    const remove = make(section, 'button', 'Delete all snapshots', 'danger')
    remove.type = 'button'
    const status = make(section, 'p', '', 'tracker-status')
    status.setAttribute('role', 'status')
    const disarm = () => { if (!armed) return; armed = false; clearTimeout(timer); remove.textContent = 'Delete all snapshots'; status.textContent = 'Nothing deleted.' }
    remove.onblur = disarm
    remove.onclick = () => {
      if (!armed) {
        armed = true; remove.textContent = 'Press again to delete all snapshots'
        status.textContent = 'Press the button again to delete every snapshot. This cannot be undone.'
        timer = window.setTimeout(disarm, 8000)
        return
      }
      clearTimeout(timer)
      // None is taken again this month, even after a reload.
      ctx.setJournal({ ...ctx.journal(), snapshots: [], skipMonth: localDate(new Date()).slice(0, 7) }, 'All snapshots deleted')
      redraw()
      document.querySelector<HTMLElement>('.snapshots h2')?.focus()
    }
  }

  // A gallery for each season (RD09): the newest snapshot of that season, read-only.
  const seasons = seasonGalleries(list, settings.season === 'south')
  const gallery = make(parent, 'section', '', 'season-gallery')
  make(gallery, 'h2', 'A gallery for each season')
  if (!seasons.length) { make(gallery, 'p', 'Your first season appears after the first monthly snapshot.', 'settings-note'); return }
  const label = make(gallery, 'label', 'Season ')
  const select = make(label, 'select')
  select.id = 'season-pick'
  for (const s of seasons) select.add(new Option(s.name, s.key))
  const shown = make(gallery, 'p', '', 'season-status')
  shown.setAttribute('role', 'status')
  const view = make(gallery, 'ul', '', 'season-tiles')
  const current = new Map(ctx.goals().map(g => [g.id, g]))
  const draw = () => {
    const chosen = seasons.find(s => s.key === select.value)!
    view.replaceChildren()
    view.setAttribute('aria-label', `${chosen.name}, as of ${formatDay(chosen.snapshot.month + '-15', { month: 'long', year: 'numeric' })}`)
    shown.textContent = `Showing ${chosen.name}: ${chosen.snapshot.goals.length} ${chosen.snapshot.goals.length === 1 ? 'goal' : 'goals'}.`
    for (const g of chosen.snapshot.goals) {
      const li = make(view, 'li', '', 'season-tile')
      const img = make(li, 'img')
      // The goal's own photo if it is still on the board, otherwise the one it had.
      const live = current.get(g.id)
      // In public mode a private goal shows its category's picture, never its own photo.
      const neutral = categoryOf(g).album[0]?.src ?? ''
      img.src = inPublicMode() && g.private ? neutral : live ? photoUrl(live.photo) : g.photo ?? neutral
      img.alt = ''
      img.style.objectPosition = `${g.x}% ${g.y}%`
      const name = make(li, 'p', snapshotName(g), 'season-name')
      if (live) { const a = document.createElement('a'); a.href = goalPath(live); a.textContent = name.textContent; name.replaceChildren(a) }
      make(li, 'p', `${g.done} of ${g.total} steps done`)
    }
  }
  select.onchange = draw
  draw()
}

export function renderProgress(page: HTMLElement, ctx: ProgressContext): void {
  const draw = () => {
    page.replaceChildren()
    const bar = make(page, 'div', '', 'detailbar')
    make(bar, 'a', '←  My board').href = '#/'
    const content = make(page, 'div', '', 'story progress')
    const title = make(content, 'h1', 'Progress')
    title.tabIndex = -1
    heatmap(content, ctx, new Date().getFullYear())
    moods(content, ctx, draw)
    snapshots(content, ctx, draw)
    content.querySelectorAll('h2').forEach(h => { h.tabIndex = -1 })
  }
  draw()
}
