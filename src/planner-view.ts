import type { Goal } from './model'
import type { Change } from './db'
import { goalPath, milestonesOf, shownStep, shownTitle } from './content'
import { datedItems, trackerWeek, type DatedItem } from './trackers'
import { buildIcs } from './ics'
import { BADGES, earnedBadges } from './badges'
import { downloadBlob } from './store'
import { setMilestoneDone } from './ops'
import { tidyPin, weeklyPlan, weekBounds, localDate, type PlanItem } from './planner'
import { formatDay } from './locale'

export const WEEK_PATH = '#/this-week'

export type WeekContext = {
  goals: () => Goal[]
  update: (index: number, goal: Goal, changes: Change[], delay?: number, message?: string) => void
}

const day = (date: string, options: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  formatDay(date, options)

function make<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  el.className = cls; el.textContent = text; parent.append(el)
  return el
}

/**
 * The weekly planner (F1): every goal's steps grouped as overdue, this week and done this
 * week. Ticking a step here saves it exactly as on its goal page.
 */
export function renderWeek(page: HTMLElement, ctx: WeekContext): void {
  const bar = make(page, 'div', '', 'detailbar')
  const back = make(bar, 'a', '←  My board'); back.href = '#/'
  const content = make(page, 'div', '', 'story week')
  const title = make(content, 'h1', 'This week')
  title.tabIndex = -1
  const range = make(content, 'p', '', 'week-range')
  const groups = make(content, 'div')
  title.focus({ preventScroll: true })

  function draw(focusId?: string) {
    const now = Date.now()
    const { start, end } = weekBounds(localDate(now))
    range.textContent = `${day(start, { day: 'numeric', month: 'short' })} – ${day(end, { day: 'numeric', month: 'short', year: 'numeric' })}`
    const plan = weeklyPlan(ctx.goals(), now)
    groups.replaceChildren()
    section('Overdue', plan.overdue, 'Nothing overdue.')
    section('This week', plan.week, 'Nothing due this week. Give a step a due date, or pin one as the next action on its goal page.')
    section('Done this week', plan.done, 'Nothing finished yet this week.')
    dates(trackerWeek(ctx.goals(), now))
    badges()
    if (focusId) {
      // A step that left every section hands focus to the first remaining step, or the heading.
      const target = groups.querySelector<HTMLElement>(`[data-milestone="${focusId}"] input`) ?? groups.querySelector<HTMLElement>('input') ?? title
      if (target === title) title.tabIndex = -1
      target.focus()
    }
  }

  function section(name: string, items: PlanItem[], empty: string) {
    const part = make(groups, 'section', '', 'week-group')
    const heading = make(part, 'h2', `${name} `)
    make(heading, 'span', `(${items.length})`, 'week-count')
    if (!items.length) { make(part, 'p', empty, 'week-empty'); return }
    const list = make(part, 'ul')
    for (const { goal, milestone, pinned } of items) {
      const row = make(list, 'li', '', 'row')
      row.dataset.milestone = milestone.id
      const label = make(row, 'label')
      const box = make(label, 'input'); box.type = 'checkbox'; box.checked = milestone.done
      make(label, 'span', shownStep(goal, milestone.text))
      const meta = make(row, 'span', '', 'week-meta')
      const link = make(meta, 'a', goal.private ? shownTitle(goal) + ' (private)' : shownTitle(goal)); link.href = goalPath(goal)
      if (milestone.due) make(meta, 'span', (milestone.done ? 'was due ' : 'due ') + day(milestone.due))
      if (pinned) make(meta, 'span', '★ next action', 'week-pin')
      box.onchange = () => {
        const goals = ctx.goals()
        const index = goals.findIndex(g => g.id === goal.id)
        if (index < 0) return
        const current = goals[index]
        const own = current.milestones !== null
        const steps = setMilestoneDone(milestonesOf(current), milestone.id, box.checked, Date.now())
        const next = tidyPin({ ...current, milestones: own ? steps : steps.map(m => m.createdAt === null ? { ...m, createdAt: Date.now() } : m) })
        const changes: Change[] = own && next.pinned === current.pinned ? [{ type: 'milestone', goalId: goal.id, id: milestone.id }] : [{ type: 'goal', id: goal.id }]
        ctx.update(index, next, changes, 0, `${box.checked ? 'Done' : 'Not done'}: ${milestone.text}. Saved`)
        draw(milestone.id)
      }
    }
  }
  /** Interviews, outings, exams and revision this week (F2a, F2b, F2d). */
  function dates(items: DatedItem[]) {
    const part = make(groups, 'section', '', 'week-group week-dates')
    const heading = make(part, 'h2', 'Dates from your trackers ')
    make(heading, 'span', `(${items.length})`, 'week-count')
    if (!items.length) { make(part, 'p', 'No interviews, outings, exams or revision this week.', 'week-empty'); return }
    const list = make(part, 'ul')
    for (const item of items) {
      const goal = ctx.goals().find(g => g.id === item.goalId)!
      const row = make(list, 'li', '', 'row')
      row.dataset.entry = item.key
      make(row, 'span', `${day(item.date)} · ${shownStep(goal, item.text)}${item.done ? ' · done' : ''}`)
      const link = make(row, 'a', goal.private ? shownTitle(goal) + ' (private)' : shownTitle(goal), 'week-meta'); link.href = goalPath(goal)
    }
  }

  /** Badges (M2): shown while earned; a correction removes one. */
  function badges() {
    const earned = earnedBadges(ctx.goals())
    const part = make(groups, 'section', '', 'week-group week-badges')
    make(part, 'h2', 'Badges')
    const list = make(part, 'ul', '', 'badges')
    for (const badge of BADGES) {
      const item = make(list, 'li', '', earned.has(badge.id) ? 'badge earned' : 'badge')
      make(item, 'strong', badge.name)
      make(item, 'span', earned.has(badge.id) ? 'Earned' : badge.text)
    }
  }

  const calendar = make(content, 'button', 'Add dates to a calendar…', 'week-calendar')
  calendar.setAttribute('aria-haspopup', 'dialog')
  calendar.onclick = () => showCalendarExport(ctx.goals())
  draw()
}

/*
  Calendar export (F6): nothing is chosen until the person ticks it, and private goals'
  dates are not even listed unless they ask to see them. The file is made on the device.
*/
function showCalendarExport(goals: Goal[]): void {
  const trigger = document.activeElement as HTMLElement | null
  const dialog = document.createElement('dialog')
  dialog.className = 'calendar-dialog'
  dialog.setAttribute('aria-labelledby', 'calendar-title')
  const title = make(dialog, 'h2', 'Add dates to a calendar')
  title.id = 'calendar-title'
  make(dialog, 'p', 'Tick the dates to include. The file is made on this device; open it with your calendar app to import them.')
  const showPrivate = make(make(dialog, 'label', '', 'calendar-private'), 'input')
  showPrivate.type = 'checkbox'
  showPrivate.parentElement!.append(' Show dates from private goals')
  const list = make(dialog, 'fieldset', '', 'calendar-list')
  make(list, 'legend', 'Upcoming dates')
  const status = make(dialog, 'p', '', 'calendar-status')
  status.setAttribute('role', 'status')
  const row = make(dialog, 'div', '', 'calendar-actions')
  const cancel = make(row, 'button', 'Cancel'); cancel.type = 'button'
  const download = make(row, 'button', 'Download calendar file'); download.type = 'button'
  const today = localDate(Date.now())
  const upcoming = datedItems(goals).filter(i => !i.done && i.date >= today)
  const chosen = new Set<string>()
  const goalOf = (item: DatedItem) => goals.find(g => g.id === item.goalId)!
  function draw() {
    list.querySelectorAll('label, p').forEach(n => n.remove())
    // A private date that was ticked and then hidden again is left out.
    if (!showPrivate.checked) for (const item of upcoming) if (item.private) chosen.delete(item.key)
    const shown = upcoming.filter(i => showPrivate.checked || !i.private)
    if (!shown.length) make(list, 'p', 'No upcoming dates. Give a milestone a due date, or add one in a tracker.')
    for (const item of shown) {
      const label = make(list, 'label')
      const box = make(label, 'input')
      box.type = 'checkbox'; box.checked = chosen.has(item.key); box.value = item.key
      box.onchange = () => { if (box.checked) chosen.add(item.key); else chosen.delete(item.key); count() }
      label.append(` ${day(item.date)} · ${shownStep(goalOf(item), item.text)} (${shownTitle(goalOf(item))}${item.private ? ', private' : ''})`)
    }
    count()
  }
  function count() {
    download.disabled = !chosen.size
    status.textContent = chosen.size ? `${chosen.size} ${chosen.size === 1 ? 'date' : 'dates'} chosen.` : 'No dates chosen yet.'
  }
  showPrivate.onchange = draw
  download.onclick = () => {
    const events = upcoming.filter(i => chosen.has(i.key)).map(i => ({ uid: i.key, date: i.date, summary: `${shownStep(goalOf(i), i.text)} (${shownTitle(goalOf(i))})` }))
    if (!events.length) return
    downloadBlob(new Blob([buildIcs(events, new Date())], { type: 'text/calendar;charset=utf-8' }), 'my-2027-dates.ics')
    status.textContent = `Calendar file with ${events.length} ${events.length === 1 ? 'date' : 'dates'} downloaded.`
  }
  cancel.onclick = () => dialog.close()
  dialog.addEventListener('close', () => { dialog.remove(); trigger?.focus() }, { once: true })
  document.body.append(dialog)
  draw()
  dialog.showModal()
}
