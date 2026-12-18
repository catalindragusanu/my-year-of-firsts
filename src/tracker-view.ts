/*
  Tracker sections on goal pages (F2a–F2d): a career pipeline, a fitness log, family
  outing ideas, and exams with revision. Each change saves the goal's log like any other
  goal change, so it is undoable, kept in earlier versions and backed up.
*/
import { ACTIVITIES, BUDGETS, STAGES, type Activity, type Entry, type Goal, type Outing, type Project } from './model'
import { localDate } from './planner'
import { addEntry, byKind, daysBetween, daysText, examState, filterOutings, pipeline, removeEntry, revisionFor, STAGE_NAMES, trackerOf, updateEntry, weekSummary, type OutingFilter } from './trackers'
import { isDate, isWebLink, LIMITS } from './validate'
import { formatDay } from './locale'
import { shownTitle } from './content'

export type TrackerContext = {
  goal: () => Goal
  /** Saves the goal with a new log and announces `message`. */
  save: (log: Entry[], message: string) => void
}

const day = (date: string) => formatDay(date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
const ACTIVITY_NAMES: Record<Activity['type'], string> = { walk: 'Walk', run: 'Run', ride: 'Ride', swim: 'Swim', workout: 'Workout', other: 'Other' }
const BUDGET_NAMES: Record<Outing['budget'], string> = { free: 'Free', low: 'Low cost', medium: 'Medium cost' }

function make<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text) el.textContent = text
  parent.append(el)
  return el
}
function field(parent: HTMLElement, label: string, input: HTMLInputElement | HTMLSelectElement): typeof input {
  const wrap = make(parent, 'label', '', 'tracker-field')
  make(wrap, 'span', label)
  wrap.append(input)
  return input
}
function input(type: string, value = '', extra: Partial<HTMLInputElement> = {}): HTMLInputElement {
  const el = document.createElement('input')
  el.type = type; el.value = value
  Object.assign(el, extra)
  return el
}
function select(options: readonly (readonly [string, string])[], value: string): HTMLSelectElement {
  const el = document.createElement('select')
  for (const [v, text] of options) el.add(new Option(text, v, false, v === value))
  return el
}
function button(parent: HTMLElement, text: string, onClick: () => void, label?: string): HTMLButtonElement {
  const b = make(parent, 'button', text)
  b.type = 'button'
  if (label) b.setAttribute('aria-label', label)
  b.onclick = onClick
  return b
}
const newId = () => crypto.randomUUID()

/** Renders the tracker for the goal's category, if it has one. */
export function renderTracker(parent: HTMLElement, ctx: TrackerContext): void {
  const kind = trackerOf(ctx.goal())
  if (!kind) return
  const section = make(parent, 'section', '', 'tracker tracker-' + kind)
  const titles = { career: 'Applications', fitness: 'Activity log', family: 'Outing ideas', exams: 'Exams and revision' } as const
  make(section, 'h2', titles[kind])
  const body = make(section, 'div')
  const status = make(section, 'p', '', 'tracker-status')
  status.setAttribute('role', 'status')
  const log = () => ctx.goal().log

  /** Saves, redraws and returns focus to the element with the same data-focus key, or `fallback`. */
  function change(next: Entry[] | null, message: string, focus?: string) {
    if (!next) { status.textContent = `This tracker is full: at most ${LIMITS.log} entries.`; return }
    const key = focus ?? (document.activeElement as HTMLElement | null)?.dataset?.focus
    ctx.save(next, message)
    draw()
    const target = key ? body.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`) : null
    ;(target ?? body.querySelector<HTMLElement>('[data-focus="add"]'))?.focus()
  }
  const keyed = <T extends HTMLElement>(el: T, key: string): T => { el.dataset.focus = key; return el }

  function draw() {
    body.replaceChildren()
    if (kind === 'career') career()
    else if (kind === 'fitness') fitness()
    else if (kind === 'family') family()
    else exams()
  }

  /* Career pipeline (F2a) */
  function career() {
    const groups = pipeline(log())
    make(body, 'p', STAGES.map(s => `${STAGE_NAMES[s]} ${groups[s].length}`).join(' · '), 'tracker-summary')
    const list = make(body, 'ul', '', 'tracker-list')
    for (const a of byKind(log(), 'application')) {
      const item = make(list, 'li', '', 'tracker-item')
      make(item, 'strong', a.role + (a.org ? ' · ' + a.org : ''))
      const stage = keyed(field(item, 'Stage', select(STAGES.map(s => [s, STAGE_NAMES[s]] as const), a.stage)), a.id + '-stage')
      stage.setAttribute('aria-label', 'Stage: ' + a.role)
      stage.onchange = () => change(updateEntry(log(), a.id, { stage: stage.value }), `${a.role}: ${STAGE_NAMES[stage.value as Application['stage']]}`)
      const date = keyed(field(item, 'Next interview or follow-up', input('date', a.date ?? '')), a.id + '-date') as HTMLInputElement
      date.setAttribute('aria-label', 'Next interview or follow-up: ' + a.role)
      date.onchange = () => {
        const value = date.value || null
        if (value && !isDate(value)) return
        change(updateEntry(log(), a.id, { date: value }), value ? `${a.role}: next date ${day(value)}` : `${a.role}: date removed`)
      }
      keyed(button(item, 'Remove', () => change(removeEntry(log(), a.id), `Removed: ${a.role}`, 'add'), 'Remove application: ' + a.role), a.id + '-remove')
    }
    if (!list.childElementCount) make(list, 'li', 'No applications yet. Add the roles you are interested in.', 'tracker-empty')
    const form = make(body, 'form', '', 'tracker-form')
    const role = keyed(field(form, 'Role', input('text', '', { required: true, maxLength: LIMITS.label })), 'add') as HTMLInputElement
    const org = field(form, 'Organisation (optional)', input('text', '', { maxLength: LIMITS.label })) as HTMLInputElement
    make(form, 'button', 'Add application')
    form.onsubmit = e => {
      e.preventDefault()
      if (!role.value.trim()) return
      change(addEntry(log(), { kind: 'application', id: newId(), role: role.value.trim(), org: org.value.trim(), stage: 'interested', date: null }), `Added: ${role.value.trim()}`, 'add')
    }
    portfolio()
  }

  /*
    Portfolio (RF05): projects are entries of this goal, so they stay linked to it however
    the board is reordered. Links open in a new tab; only http and https links are kept.
  */
  function portfolio() {
    const head = make(body, 'h3', 'Portfolio')
    head.id = 'portfolio-title'
    make(body, 'p', 'Projects to show an employer. Download them as a page of text to send or print.', 'tracker-help')
    const projects = make(body, 'ul', '', 'tracker-list portfolio-list')
    projects.setAttribute('aria-labelledby', head.id)
    const list = log().filter((e): e is Project => e.kind === 'project')
    for (const p of list) {
      const item = make(projects, 'li', '', 'tracker-item')
      const name = make(item, 'strong')
      if (p.url) {
        const a = make(name, 'a', p.title); a.href = p.url; a.target = '_blank'; a.rel = 'noopener noreferrer'
        make(a, 'span', ' (opens in a new tab)', 'visually-hidden')
      }
      else name.textContent = p.title
      if (p.summary) make(item, 'p', p.summary)
      keyed(button(item, 'Remove', () => change(removeEntry(log(), p.id), `Removed project: ${p.title}`, 'project'), 'Remove project: ' + p.title), p.id + '-remove')
    }
    if (!list.length) make(projects, 'li', 'No projects yet.', 'tracker-empty')
    const form = make(body, 'form', '', 'tracker-form portfolio-form')
    const title = keyed(field(form, 'Project', input('text', '', { required: true, maxLength: LIMITS.label })), 'project') as HTMLInputElement
    const url = field(form, 'Link (optional)', input('url', '', { maxLength: 300, placeholder: 'https://' })) as HTMLInputElement
    const summary = field(form, 'What you did (optional)', input('text', '', { maxLength: LIMITS.caption })) as HTMLInputElement
    make(form, 'button', 'Add project')
    form.onsubmit = e => {
      e.preventDefault()
      const link = url.value.trim()
      if (link && !isWebLink(link)) { status.textContent = 'Use a link that starts with https:// or http://, without a user name or password.'; url.focus(); return }
      if (!title.value.trim()) { status.textContent = 'Give the project a name.'; title.focus(); return }
      change(addEntry(log(), { kind: 'project', id: newId(), title: title.value.trim(), url: link, summary: summary.value.trim() }), `Project added: ${title.value.trim()}`, 'project')
    }
    if (list.length) button(body, 'Download portfolio', () => {
      const goal = ctx.goal()
      const text = [`Portfolio · ${shownTitle(goal)}`, '', ...list.flatMap(p => [`• ${p.title}`, ...(p.summary ? [`  ${p.summary}`] : []), ...(p.url ? [`  ${p.url}`] : []), ''])].join('\n')
      const href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })), link = document.createElement('a')
      link.href = href; link.download = 'my-portfolio.txt'; link.click()
      window.setTimeout(() => URL.revokeObjectURL(href), 30000)
      status.textContent = 'Portfolio downloaded. Check your downloads.'
    }).className = 'portfolio-download'
  }

  /* Fitness log (F2c) */
  let showWeights = false
  function fitness() {
    const today = localDate(Date.now())
    const week = weekSummary(log(), today)
    make(body, 'p', week.activities
      ? `This week: ${week.activities} ${week.activities === 1 ? 'activity' : 'activities'}, ${week.minutes} minutes on ${week.days} ${week.days === 1 ? 'day' : 'days'}.`
      : 'Nothing logged this week yet.', 'tracker-summary')
    const form = make(body, 'form', '', 'tracker-form')
    const date = field(form, 'Date', input('date', today, { required: true })) as HTMLInputElement
    const type = keyed(field(form, 'Activity', select(ACTIVITIES.map(t => [t, ACTIVITY_NAMES[t]] as const), 'walk')), 'add')
    const minutes = field(form, 'Minutes', input('number', '30', { required: true, min: '1', max: '1440', step: '1' })) as HTMLInputElement
    const extra = make(form, 'details', '', 'tracker-private')
    make(extra, 'summary', 'Add a weight (optional, private)')
    const weight = field(extra, 'Weight in kg', input('number', '', { min: '1', max: '999', step: '0.1' })) as HTMLInputElement
    make(extra, 'p', 'Weights stay on this page. They are never shown in summaries, This week or anything you export.', 'tracker-note')
    make(form, 'button', 'Log activity')
    form.onsubmit = e => {
      e.preventDefault()
      const m = Number(minutes.value), w = weight.value ? Number(weight.value) : null
      if (!isDate(date.value) || !Number.isInteger(m) || m < 1 || m > 1440 || (w !== null && !(w > 0 && w < 1000))) { status.textContent = 'Check the date and minutes.'; return }
      change(addEntry(log(), { kind: 'activity', id: newId(), date: date.value, type: type.value as Activity['type'], minutes: m, weight: w }),
        `Logged: ${ACTIVITY_NAMES[type.value as Activity['type']]}, ${m} minutes`, 'add')
    }
    const activities = byKind(log(), 'activity').sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30)
    if (activities.some(a => a.weight !== null)) {
      const toggle = keyed(button(body, showWeights ? 'Hide weights' : 'Show weights', () => { showWeights = !showWeights; draw(); body.querySelector<HTMLElement>('[data-focus="weights"]')?.focus() }), 'weights')
      toggle.setAttribute('aria-pressed', String(showWeights))
    }
    const list = make(body, 'ul', '', 'tracker-list')
    for (const a of activities) {
      const item = make(list, 'li', '', 'tracker-item')
      make(item, 'span', `${day(a.date)} · ${ACTIVITY_NAMES[a.type]} · ${a.minutes} min${showWeights && a.weight !== null ? ` · ${a.weight} kg` : ''}`)
      keyed(button(item, 'Remove', () => change(removeEntry(log(), a.id), 'Activity removed', 'add'), `Remove ${ACTIVITY_NAMES[a.type]} on ${day(a.date)}`), a.id + '-remove')
    }
  }

  /* Family outings (F2d) */
  const filter: Required<OutingFilter> = { maxHours: 24, budget: 'any', place: 'any' }
  function family() {
    const filters = make(body, 'fieldset', '', 'tracker-filters')
    make(filters, 'legend', 'Find an outing')
    const time = keyed(field(filters, 'Time', select([['24', 'Any length'], ['2', 'Up to 2 hours'], ['4', 'Up to half a day'], ['8', 'Up to a full day']], String(filter.maxHours))), 'filter-time')
    const budget = keyed(field(filters, 'Budget', select([['any', 'Any budget'], ['free', 'Free'], ['low', 'Free or low cost'], ['medium', 'Up to medium cost']], filter.budget)), 'filter-budget')
    const place = keyed(field(filters, 'Weather', select([['any', 'Any weather'], ['indoor', 'Indoors (rain or cold)'], ['outdoor', 'Outdoors']], filter.place)), 'filter-place')
    const refilter = () => {
      filter.maxHours = Number(time.value); filter.budget = budget.value as OutingFilter['budget'] & string; filter.place = place.value as 'any'
      const key = (document.activeElement as HTMLElement).dataset.focus
      draw()
      body.querySelector<HTMLElement>(`[data-focus="${key}"]`)?.focus()
    }
    time.onchange = budget.onchange = place.onchange = refilter
    const all = byKind(log(), 'outing'), shown = filterOutings(log(), filter)
    make(body, 'p', all.length ? `${shown.length} of ${all.length} ideas match.` : 'No ideas yet. Ask everyone for one.', 'tracker-summary').setAttribute('aria-live', 'polite')
    const list = make(body, 'ul', '', 'tracker-list')
    for (const o of shown) {
      const item = make(list, 'li', '', 'tracker-item')
      make(item, 'strong', o.title)
      make(item, 'span', `${o.hours} h · ${BUDGET_NAMES[o.budget]} · ${o.indoor ? 'Indoors' : 'Outdoors'}`)
      const date = keyed(field(item, 'Scheduled for', input('date', o.date ?? '')), o.id + '-date') as HTMLInputElement
      date.setAttribute('aria-label', 'Schedule: ' + o.title)
      date.onchange = () => {
        const value = date.value || null
        if (value && !isDate(value)) return
        change(updateEntry(log(), o.id, { date: value }), value ? `${o.title} scheduled for ${day(value)}` : `${o.title} unscheduled`)
      }
      keyed(button(item, 'Remove', () => change(removeEntry(log(), o.id), `Removed: ${o.title}`, 'add'), 'Remove idea: ' + o.title), o.id + '-remove')
    }
    const form = make(body, 'form', '', 'tracker-form')
    const title = keyed(field(form, 'Idea', input('text', '', { required: true, maxLength: LIMITS.label })), 'add') as HTMLInputElement
    const hours = field(form, 'Hours', input('number', '2', { required: true, min: '1', max: '24', step: '1' })) as HTMLInputElement
    const cost = field(form, 'Budget', select(BUDGETS.map(b => [b, BUDGET_NAMES[b]] as const), 'free'))
    const where = field(form, 'Where', select([['indoor', 'Indoors'], ['outdoor', 'Outdoors']], 'indoor'))
    make(form, 'button', 'Add idea')
    form.onsubmit = e => {
      e.preventDefault()
      const h = Number(hours.value)
      if (!title.value.trim() || !Number.isInteger(h) || h < 1 || h > 24) return
      change(addEntry(log(), { kind: 'outing', id: newId(), title: title.value.trim(), hours: h, budget: cost.value as Outing['budget'], indoor: where.value === 'indoor', date: null }), `Added: ${title.value.trim()}`, 'add')
    }
  }

  /* Exams and revision (F2b) */
  function exams() {
    const today = localDate(Date.now())
    const list = make(body, 'div', '', 'tracker-exams')
    for (const exam of byKind(log(), 'exam')) {
      const card = make(list, 'article', '', 'tracker-item exam')
      make(card, 'h3', exam.subject)
      const state = examState(exam, today)
      const days = exam.date ? daysBetween(today, exam.date) : 0
      make(card, 'p', {
        upcoming: `${daysText(days)} to go`, today: 'Today', 'no-date': 'No date yet',
        'date-passed': 'The date has passed. Tick "I sat this exam" if you did.',
        'awaiting-result': 'Sat. Waiting for the result.', result: `Sat. Result: ${exam.result}`,
      }[state], 'exam-state')
      const date = keyed(field(card, 'Exam date', input('date', exam.date ?? '')), exam.id + '-date') as HTMLInputElement
      date.setAttribute('aria-label', 'Exam date: ' + exam.subject)
      date.onchange = () => {
        const value = date.value || null
        if (value && !isDate(value)) return
        change(updateEntry(log(), exam.id, { date: value }), value ? `${exam.subject} on ${day(value)}` : `${exam.subject}: date removed`)
      }
      const satLabel = make(card, 'label', '', 'tracker-check')
      const sat = keyed(input('checkbox'), exam.id + '-sat')
      sat.checked = exam.sat
      satLabel.append(sat, document.createTextNode(' I sat this exam'))
      // Unticking clears the result too: there is no result without sitting the exam.
      sat.onchange = () => change(updateEntry(log(), exam.id, sat.checked ? { sat: true } : { sat: false, result: '' }), sat.checked ? `${exam.subject}: sat` : `${exam.subject}: not sat yet`)
      const result = keyed(field(card, 'Result (optional)', input('text', exam.result, { maxLength: LIMITS.label })), exam.id + '-result') as HTMLInputElement
      result.disabled = !exam.sat
      result.setAttribute('aria-label', 'Result: ' + exam.subject)
      result.onchange = () => change(updateEntry(log(), exam.id, { result: result.value.trim() }), result.value.trim() ? `${exam.subject}: result saved` : `${exam.subject}: result removed`)
      const revision = revisionFor(log(), exam.id)
      make(card, 'p', `Revision: ${revision.done} of ${revision.sessions.length} sessions done, ${revision.minutes} minutes.`, 'tracker-summary')
      const sessions = make(card, 'ul', '', 'tracker-list')
      for (const r of revision.sessions) {
        const li = make(sessions, 'li', '', 'tracker-item')
        const label = make(li, 'label', '', 'tracker-check')
        const done = keyed(input('checkbox'), r.id + '-done')
        done.checked = r.done
        label.append(done, document.createTextNode(` ${day(r.date)} · ${r.minutes} min`))
        done.onchange = () => change(updateEntry(log(), r.id, { done: done.checked }), `Revision ${done.checked ? 'done' : 'not done'}: ${exam.subject}`)
        keyed(button(li, 'Remove', () => change(removeEntry(log(), r.id), 'Revision session removed', exam.id + '-add'), `Remove revision on ${day(r.date)}`), r.id + '-remove')
      }
      const plan = make(card, 'form', '', 'tracker-form')
      const when = keyed(field(plan, 'Revision date', input('date', today, { required: true })), exam.id + '-add') as HTMLInputElement
      const minutes = field(plan, 'Minutes', input('number', '45', { required: true, min: '1', max: '1440', step: '1' })) as HTMLInputElement
      make(plan, 'button', 'Plan revision')
      plan.onsubmit = e => {
        e.preventDefault()
        const m = Number(minutes.value)
        if (!isDate(when.value) || !Number.isInteger(m) || m < 1 || m > 1440) return
        change(addEntry(log(), { kind: 'revision', id: newId(), exam: exam.id, date: when.value, minutes: m, done: false }), `Revision planned for ${day(when.value)}`, exam.id + '-add')
      }
      keyed(button(card, 'Remove exam', () => change(removeEntry(log(), exam.id), `Removed: ${exam.subject} and its revision`, 'add'), 'Remove exam: ' + exam.subject), exam.id + '-remove')
    }
    const form = make(body, 'form', '', 'tracker-form')
    const subject = keyed(field(form, 'Subject', input('text', '', { required: true, maxLength: LIMITS.label })), 'add') as HTMLInputElement
    const date = field(form, 'Exam date (optional)', input('date', '')) as HTMLInputElement
    make(form, 'button', 'Add exam')
    form.onsubmit = e => {
      e.preventDefault()
      if (!subject.value.trim() || (date.value && !isDate(date.value))) return
      change(addEntry(log(), { kind: 'exam', id: newId(), subject: subject.value.trim(), date: date.value || null, sat: false, result: '' }), `Added: ${subject.value.trim()}`, 'add')
    }
  }
  draw()
}

type Application = Extract<Entry, { kind: 'application' }>
