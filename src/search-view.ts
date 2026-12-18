/*
  Local search (F12): goals, steps, notes, tracker entries and reflections, on this board
  and in archived boards. Nothing leaves the device. Results are worked out again from the
  current data every time, so an edited, deleted or locked item never shows a stale match.
  Locked notes are never searched.
*/
import type { Goal, Reflection } from './model'
import { categoryOf, goalPath, inPublicMode, milestonesOf, shownTitle } from './content'
import { progress } from './ops'

export const SEARCH_PATH = '#/search'

export type SearchSource = { board: string, boardId: string | null, goals: Goal[], reflections: Reflection[], year: number }
export type SearchFilters = { board: string, category: string, status: 'any' | 'open' | 'done', year: string }
export type Hit = { board: string, boardId: string | null, goal: Goal | null, where: string, text: string, href: string | null }

/** Matches `query` (case and accents ignored) in the sources, after the filters. */
export function search(query: string, sources: readonly SearchSource[], filters: SearchFilters, notesLocked: (goalId: string) => boolean, publicMode = false): Hit[] {
  const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const q = fold(query.trim())
  if (!q) return []
  const hits: Hit[] = []
  const match = (text: string) => text && fold(text).includes(q)
  for (const source of sources) {
    if (filters.board !== 'all' && filters.board !== (source.boardId ?? 'current')) continue
    if (filters.year !== 'any' && String(source.year) !== filters.year) continue
    const live = source.boardId === null
    for (const goal of source.goals) {
      if (filters.category !== 'any' && goal.category !== filters.category) continue
      const { done, total } = progress(milestonesOf(goal))
      const finished = total > 0 && done === total
      if (filters.status === 'done' && !finished) continue
      if (filters.status === 'open' && finished) continue
      const href = live ? goalPath(goal) : `#/boards/${source.boardId}`
      const hit = (where: string, text: string) => hits.push({ board: source.board, boardId: source.boardId, goal, where, text, href })
      // In public mode (RP09) a private goal is found only by its public wording.
      if (publicMode && goal.private) { const name = goal.publicTitle.trim() || 'Private goal'; if (match(name)) hit('Goal', name); continue }
      if (match(goal.title)) hit('Goal', goal.title)
      else if (match(shownTitle(goal)) && shownTitle(goal) !== goal.title) hit('Goal', shownTitle(goal))
      for (const m of milestonesOf(goal)) if (match(m.text)) hit('Step', m.text)
      if (live && !notesLocked(goal.id) && match(goal.notes)) hit('Notes', excerpt(goal.notes, fold, q))
      for (const e of goal.log) {
        const text = e.kind === 'application' ? `${e.role} ${e.org}` : e.kind === 'outing' ? e.title : e.kind === 'exam' ? `${e.subject} ${e.result}` : e.kind === 'project' ? `${e.title} ${e.summary}` : ''
        if (match(text)) hit('Tracker', text.trim())
      }
      for (const a of goal.album) if (match(a.caption)) hit('Photo caption', a.caption)
    }
    if (filters.category === 'any' && filters.status === 'any') for (const r of source.reflections) {
      for (const text of [r.highlight, r.win, r.next]) if (match(text)) hits.push({ board: source.board, boardId: source.boardId, goal: null, where: `Reflection, ${r.month}`, text, href: live ? '#/reflections' : `#/boards/${source.boardId}` })
    }
  }
  return hits
}

function excerpt(text: string, fold: (s: string) => string, q: string): string {
  const at = Math.max(0, fold(text).indexOf(q) - 40)
  return (at ? '…' : '') + text.slice(at, at + 120).trim() + (text.length > at + 120 ? '…' : '')
}

export type SearchContext = {
  sources: () => Promise<SearchSource[]>
  notesLocked: (goalId: string) => boolean
}

/** Kept while the app is open, so going to a result and back keeps the search. */
let lastQuery = ''
let lastFilters: SearchFilters = { board: 'all', category: 'any', status: 'any', year: 'any' }
/** Forgets the last search, as when everything is deleted. */
export function resetSearch(): void { lastQuery = ''; lastFilters = { board: 'all', category: 'any', status: 'any', year: 'any' } }

function make<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text) el.textContent = text
  parent.append(el)
  return el
}

export function renderSearch(page: HTMLElement, ctx: SearchContext): void {
  const bar = make(page, 'div', '', 'detailbar')
  make(bar, 'a', '←  My board').href = '#/'
  const content = make(page, 'div', '', 'story search')
  const title = make(content, 'h1', 'Search')
  title.tabIndex = -1
  const form = make(content, 'form', '', 'search-form')
  form.setAttribute('role', 'search')
  const label = make(form, 'label', 'Search goals, steps, notes and reflections', 'tracker-field')
  const input = make(label, 'input')
  input.type = 'search'; input.value = lastQuery; input.maxLength = 100; input.id = 'search-query'
  const filters = make(form, 'div', '', 'search-filters')
  const select = (name: string, key: keyof SearchFilters, options: [string, string][]) => {
    const l = make(filters, 'label', name + ' ', 'tracker-field')
    const s = make(l, 'select')
    s.name = key
    for (const [value, text] of options) s.add(new Option(text, value))
    s.value = options.some(([v]) => v === lastFilters[key]) ? lastFilters[key] : options[0][0]
    return s
  }
  const status = make(content, 'p', '', 'search-status')
  status.setAttribute('role', 'status')
  const results = make(content, 'ol', '', 'search-results')
  let sources: SearchSource[] = []
  let boardSelect: HTMLSelectElement | null = null, yearSelect: HTMLSelectElement | null = null
  const categorySelect = select('Category', 'category', [['any', 'Any'], ...[...new Set(['career', 'family', 'fitness', 'exams', 'travel', 'personal'])].map(slug => [slug, categoryOf({ category: slug }).name] as [string, string])])
  const statusSelect = select('Status', 'status', [['any', 'Any'], ['open', 'In progress'], ['done', 'Complete']])

  function run() {
    lastQuery = input.value
    lastFilters = { board: boardSelect?.value ?? 'all', category: categorySelect.value, status: statusSelect.value as SearchFilters['status'], year: yearSelect?.value ?? 'any' }
    results.replaceChildren()
    if (!lastQuery.trim()) { status.textContent = 'Type a word to search. Nothing leaves this device.'; return }
    const hits = search(lastQuery, sources, lastFilters, ctx.notesLocked, inPublicMode())
    status.textContent = hits.length ? `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}.` : 'No matches.'
    for (const h of hits.slice(0, 100)) {
      const li = make(results, 'li', '', 'search-hit')
      const a = make(li, h.href ? 'a' : 'span', h.goal ? shownTitle(h.goal) : h.where) as HTMLElement
      if (h.href) (a as HTMLAnchorElement).href = h.href
      make(li, 'span', ` · ${h.where}${h.boardId ? ` · ${h.board}` : ''}`, 'search-where')
      make(li, 'p', h.text, 'search-text')
    }
    if (hits.length > 100) make(results, 'li', `Showing the first 100. Add another word to narrow it down.`, 'search-more')
  }
  let timer = 0
  input.oninput = () => { clearTimeout(timer); timer = window.setTimeout(run, 200) }
  form.onsubmit = e => { e.preventDefault(); clearTimeout(timer); run() }
  form.onchange = e => { if (e.target !== input) run() }
  status.textContent = 'Loading…'
  ctx.sources().then(list => {
    if (!page.contains(form)) return
    sources = list
    boardSelect = select('Board', 'board', [['all', 'All boards'], ...list.map(s => [s.boardId ?? 'current', s.board] as [string, string])])
    yearSelect = select('Year', 'year', [['any', 'Any'], ...[...new Set(list.map(s => s.year))].sort().map(y => [String(y), String(y)] as [string, string])])
    filters.prepend(boardSelect.parentElement!)
    run()
  }, () => { status.textContent = 'Search is unavailable right now.' })
  input.focus()
}
