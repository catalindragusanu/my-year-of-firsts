import './tokens.css'
import { setTitle } from './title'
import './style.css'
import type { Room } from './room'
import { edit } from './editor'
import { showExport, type ExportExtras, type ExportGoal } from './export'
import { defaultSettings, emptyJournal, type Goal, type Journal, type LegacyGoal, type Reflection, type Settings } from './model'
import { goalPath, milestonesOf, sampleBoard, hidesPrivate, inPublicMode, setPublicMode, shownStep, shownTitle } from './content'
import { isBoard, LIMITS, legacySalvage } from './validate'
import { moveItem } from './ops'
import { BoardStore, downloadBlob } from './store'
import { addHistory, ARCHIVE_LIMIT, archiveAndStart, changesBetween, deleteArchive, inventory, listArchives, listHistory, readBoard, type Archive, type Change, type HistoryEntry, readJournal, readLock, readNotes, putVoice, readVoice, deleteVoice, readSync, writeSync } from './db'
import { preparePhoto } from './editor'
import { tidyPin } from './planner'
import { renderWeek, WEEK_PATH } from './planner-view'
import { curtainUp, holdOpen, showShortcuts, toggleCurtain } from './overlays'
import { bindLock, encrypting, followStoredLock, initLock, noteFor, notesLocked, prepare as prepareNotes, refreshNotes, renderLockSettings, resetLock, screenUp, showLockScreen, type LockHost } from './lock'
import type { NoteRecord } from './schema'
import type { LockRecord } from './vault'
import { progress } from './ops'
import { boardRecords, fromRecords, migrateV1, referencedPhotos, reflectionPhotos } from './schema'
import { encodeBackup, MAX_BACKUP_BYTES } from './backup'
import { addPhoto, clearPhotos, photoBlob, photoUrl, setPhotos } from './photos'
import { notice, showSaveState } from './status'
import { focusTile, renderGallery } from './gallery'
import { renderGoalPage } from './goal-page'
import { renderRecovery } from './recovery'
import { renderOnboarding, type OnboardingChoice } from './onboarding'
import { applySettings as applyDisplay, motionAllowed, showSettings } from './settings'
import { renderReflections, REFLECTIONS_PATH } from './reflections-view'
import { renderTemplates, TEMPLATES_PATH } from './templates-view'
import { renderSearch, resetSearch, SEARCH_PATH, type SearchSource } from './search-view'
import { BOARDS_PATH, buildArchive, carryOver, releaseBoardUrls, renderBoards } from './boards-view'
import { BADGES, earnedBadges, toAnnounce } from './badges'
import { countdown, countdownText } from './trackers'
import { askNotifications, checkReminders, resetReminders, startReminders } from './reminder-view'
import { watchUpdates } from './updates'
import { protectBackup } from './vault'
import { formatDate, setLocale } from './locale'
import { addSession, addSnapshot, celebrationDue, mergeJournal, monthOf, markCelebrated, minutesFor, seasonFor, snapshotDue, takeSnapshot } from './journal'
import { clearFocus, forgetFocus, renderFocus, settleFocus } from './focus-session'
import { renderCelebration } from './celebrate'
import { setAmbient } from './ambient'
import { showShareUpdate } from './share-update'
import { placeOf } from './collage'
import { drawPrompts as drawPromptStrip } from './prompts-view'
import { PROGRESS_PATH, renderProgress } from './progress-view'
import { showAssistant } from './assistant-view'
import { renderYear, YEAR_PATH } from './year-view'
import { renderSync, SYNC_PATH, type SyncResult } from './sync-view'

const byId = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T
const board = byId<HTMLElement>('board'), undo = byId('undo'), redo = byId('redo'), mode = byId('edit'), add = byId('add')
const download = byId('export'), actions = byId<HTMLElement>('actions'), restore = byId('restore'), settingsButton = byId('settings')
const main = document.querySelector('main')!, header = document.querySelector('header')!
/** Board controls hidden behind full screens. Settings stays, so a backup can be restored. */
const boardControls = [undo, redo, mode, download, byId('week')]
const page = document.createElement('article')
page.id = 'detail'
main.after(page)
const editHint = document.createElement('p')
editHint.id = 'edit-hint'
editHint.className = 'edit-hint'
editHint.textContent = 'Select a goal to edit it. To move a goal, drag it, or focus it and press Alt with the left or right arrow.'
editHint.hidden = true
document.getElementById('actions')!.before(editHint)
const tapButton = document.createElement('button')
tapButton.id = 'tap-move'
tapButton.textContent = 'Move by tapping'
tapButton.hidden = true
tapButton.onclick = () => { tapMove = !tapMove; picked = null; renderBoard(); tapButton.focus() }
document.getElementById('actions')!.prepend(tapButton)
const screen = document.createElement('div')
screen.className = 'screen'
main.prepend(screen)

let goals: Goal[] = []
let settings: Settings = defaultSettings
/** Monthly reflections (F7) and the badges already announced (M2), board-wide. */
let reflections: Reflection[] = []
let badges: string[] = []
/** Moods, focus sessions, monthly snapshots and celebrations (Wave 5). */
let journal: Journal = emptyJournal()
/** Saves a journal change; moods and sessions never clash with goal edits in another tab. */
function setJournal(next: Journal, message?: string): void {
  journal = next
  save([{ type: 'journal' }], message ? { message } : { quiet: true })
}
/** Focus on one goal (RD05): its id, and where the page was before. */
let focused: string | null = null
let beforeFocus: { scroll: number, active: HTMLElement | null } | null = null
let editing = false
/** Tap-to-move (RA03): on, and the id of the goal picked up, if any. */
let tapMove = false
let picked: string | null = null
/** Goals that just reached 100%; their tiles sweep once on the next board render (D5). */
const celebrate = new Set<string>()
const complete = (g: Goal) => { const { done, total } = progress(milestonesOf(g)); return total > 0 && done === total }
function noteCompletions(before: Goal[], after: Goal[]): void {
  for (const goal of after) {
    const old = before.find(g => g.id === goal.id)
    if (old && !complete(old) && complete(goal)) celebrate.add(goal.id)
  }
}
let room: Room | undefined
let roomLoading = false
const roomCanvas = () => document.querySelector<HTMLCanvasElement>('#room')!
/*
  The 3D engine loads only when the gallery is shown (RI09): a goal page opened directly,
  lite mode and the list view never download it. Until then the room photo is a CSS
  background on the same canvas.
*/
function ensureRoom(): void {
  if (room || roomLoading) return
  const canvas = roomCanvas()
  if (settings.lite) { canvas.dataset.scene = 'off'; canvas.dataset.frames ??= '0'; return }
  if (!page.hidden || blockingScreen || settings.view === 'list') return
  roomLoading = true
  import('./room').then(m => {
    room = m.initRoom(roomCanvas(), { lite: settings.lite, motion: motionAllowed(settings) })
  }).catch(() => { roomCanvas().dataset.scene = 'fallback' }).finally(() => { roomLoading = false })
}
/** Display settings for the page and the 3D room. */
function applySettings(next: Settings): void {
  applyDisplay(next)
  setPublicMode(next.publicMode)
  setLocale(next.locale)
  // Seasonal room lighting (D7): tokens on <html>, which the room and page follow.
  const season = seasonFor(next.season, new Date())
  if (season) document.documentElement.dataset.season = season
  else delete document.documentElement.dataset.season
  room?.configure({ lite: next.lite, motion: motionAllowed(next) })
  if (!room) { if (next.lite) ensureRoom(); else if (!roomLoading) { delete roomCanvas().dataset.scene; ensureRoom() } }
}
/** While recovery or onboarding is open, the board and goal pages are hidden. */
let blockingScreen = false
let lastId = ''

const today = () => new Date().toISOString().slice(0, 10)
const newId = () => crypto.randomUUID()
const store = new BoardStore(() => ({ goals, settings, reflections, badges, journal, photo: photoBlob, note: noteFor }), state => {
  if (state.kind === 'saved') { committed = goals; clearPendingNotes() }
  showSaveState(state, {
    retry: () => store.retryNow(),
    rescue: () => downloadBackup().catch(() => notice('The copy could not be made. Try again.', true)),
  })
}, changes => tellOtherTabs(changes), now => prepareNotes(now))

/*
  Undo and redo (I11): whole-board snapshots, newest last, at most UNDO_LIMIT each way.
  Every kind of change is undoable: goals, photos, milestones and notes. A run of notes
  typing in one goal is one step. Restores, resets and deleting all data clear both lists.
*/
const UNDO_LIMIT = 30
let past: Goal[][] = []
let future: Goal[][] = []
/** The goal whose notes are being typed; further typing joins the same undo step. */
let typingNotes = ''
function remember(before: Goal[], notesOf = ''): void {
  if (notesOf && typingNotes === notesOf) return
  typingNotes = notesOf
  past.push(before)
  if (past.length > UNDO_LIMIT) past.shift()
  future = []
}
function forgetUndo(): void { past = []; future = []; typingNotes = '' }
function travel(from: Goal[][], to: Goal[][], message: string): void {
  const target = from.pop()
  if (!target) return
  to.push(goals)
  typingNotes = ''
  commit(target, { travel: true, message })
  if (!page.hidden) route()
}

/*
  Earlier versions of each goal (RB05). Before the title, photo description, crop or
  milestones change, the old values are kept, at most one version per goal every 30
  seconds, so a burst of ticks is one version. Best effort: a failure never blocks a save.
*/
const VERSION_GAP = 30_000
const lastVersion = new Map<string, number>()
function keepVersion(before: Goal | undefined, after: Goal | undefined, force = false): void {
  if (!before || !after || !store.db || store.isBlocked) return
  const same = before.title === after.title && before.alt === after.alt && before.x === after.x && before.y === after.y
    && JSON.stringify(before.milestones) === JSON.stringify(after.milestones)
  const now = Date.now()
  if (same || (!force && now - (lastVersion.get(before.id) ?? 0) < VERSION_GAP)) return
  lastVersion.set(before.id, now)
  const entry: HistoryEntry = { id: newId(), goalId: before.id, at: now, title: before.title, alt: before.alt, x: before.x, y: before.y, milestones: before.milestones }
  addHistory(store.db, entry).catch(() => { /* history is a convenience; the board itself is saved */ })
}
function keepVersions(before: Goal[], after: Goal[]): void {
  for (const goal of after) keepVersion(before.find(g => g.id === goal.id), goal)
}
/** Brings back an earlier version of one goal; other goals are untouched. */
function restoreVersion(index: number, entry: HistoryEntry): void {
  const goal = goals[index]
  if (!goal || goal.id !== entry.goalId) return
  // Journal photos deleted since then cannot come back; their steps keep no photo.
  const milestones = entry.milestones?.map(m => m.photo && !photoBlob(m.photo) ? { ...m, photo: null } : m) ?? null
  const next = tidyPin({ ...goal, title: entry.title, alt: entry.alt, x: entry.x, y: entry.y, milestones, updatedAt: Date.now() })
  keepVersion(goal, next, true)
  updateGoal(index, next, [{ type: 'goal', id: goal.id }], 0, 'Earlier version restored. Saved')
  route()
}

/*
  Several tabs (RB06). After each commit a tab names the goals it wrote. Another tab
  with no unsaved work on those goals reloads them. If it has unsaved work on them, or
  saves a change to one later, the person chooses which version to keep before anything
  is overwritten.
*/
const tabId = newId()
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('vision-2027') : null
/** Goals changed by another tab since this tab last read them. 'board' means order or settings. */
const elsewhere = new Set<string>()
function touched(changes: Change[]): string[] {
  // Reflections and badges never clash with a goal being edited in another tab.
  return [...new Set(changes.flatMap(c => c.type === 'photo' || c.type === 'reflections' || c.type === 'badges' ? [] : c.type === 'journal' ? ['journal'] : 'goalId' in c ? [c.goalId] : 'id' in c ? [c.id] : ['board']))]
}
function tellOtherTabs(changes: Change[]): void {
  const ids = touched(changes)
  if (ids.length) channel?.postMessage({ from: tabId, goals: ids })
}
// Journal changes (moods, sessions) are newest-wins and never raise the conflict dialog.
const overlaps = (a: Iterable<string>, b: Set<string>) => {
  const theirs = new Set([...b].filter(id => id !== 'journal'))
  return [...a].filter(id => id !== 'journal').some(id => theirs.has(id) || (id === 'board' && theirs.size > 0) || theirs.has('board'))
}
async function fromOtherTab(data: unknown): Promise<void> {
  const message = data as { from?: unknown, goals?: unknown, lock?: unknown } | null
  if (!message || message.from === tabId || !store.db || blockingScreen) return
  if (message.lock === true) { await followStoredLock(); return }
  if (!Array.isArray(message.goals)) return
  let ids = message.goals.filter((id): id is string => typeof id === 'string')
  // The journal is taken from storage at once, even while typing, so this tab never writes
  // an old copy over the other tab's moods and sessions. Its own unsaved change is merged in.
  if (ids.includes('journal')) {
    const stored = await readJournal(store.db)
    if (store.pendingGoals().has('journal')) setJournal(mergeJournal(journal, stored))
    else journal = stored
    ids = ids.filter(id => id !== 'journal')
    if (!ids.length) return
  }
  if (overlaps(ids, store.pendingGoals())) { ids.forEach(id => elsewhere.add(id)); askConflict(); return }
  const typing = !page.hidden && page.contains(document.activeElement) && document.activeElement!.matches('input, textarea, select')
  if (typing || document.querySelector('dialog[open]')) { ids.forEach(id => elsewhere.add(id)); return }
  await reloadFromStorage(true)
}
channel?.addEventListener('message', event => {
  fromOtherTab(event.data).catch(() => notice('Changes from another tab could not be shown. Reload the page to see them.'))
})

/**
 * Reads the stored board again and shows it; photos already in memory are kept. Reloads
 * run one at a time, and one is skipped if this tab gained unsaved edits while reading.
 */
let reloading: Promise<void> = Promise.resolve()
function reloadFromStorage(announce: boolean): Promise<void> {
  const run = reloading.then(() => readAgain(announce))
  reloading = run.catch(() => {})
  return run
}
async function readAgain(announce: boolean): Promise<void> {
  if (!store.db) return
  const before = goals
  const loaded = await readBoard(store.db)
  if ((goals !== before || reflections !== loaded.reflections) && store.hasUnsaved) { elsewhere.add('board'); return }
  for (const [id, blob] of loaded.photos) addPhoto(id, blob)
  goals = committed = loaded.goals
  settings = loaded.settings
  reflections = loaded.reflections
  badges = loaded.badges
  journal = loaded.journal
  applySettings(settings)
  await refreshNotes()
  elsewhere.clear()
  forgetUndo() // undoing here could quietly revert the other tab's work
  renderBoard()
  if (!page.hidden) route()
  if (announce) notice('Updated with changes from another tab')
}

/** Saves changes, unless they would overwrite another tab's newer version of a goal. */
function save(changes: Change[], options: { delay?: number, message?: string, quiet?: boolean } = {}): void {
  // Hold first: a change saved with no delay starts writing at once.
  const conflict = elsewhere.size > 0 && overlaps(touched(changes), elsewhere)
  if (conflict) store.hold()
  store.save(changes, options)
  if (conflict) askConflict()
}
let conflictOpen = false
function askConflict(): void {
  store.hold()
  if (conflictOpen) return
  conflictOpen = true
  const dialog = document.createElement('dialog')
  dialog.className = 'conflict'
  dialog.setAttribute('aria-labelledby', 'conflict-title')
  dialog.setAttribute('aria-describedby', 'conflict-text')
  const title = document.createElement('h2'); title.id = 'conflict-title'; title.textContent = 'Changed in another tab'
  const text = document.createElement('p'); text.id = 'conflict-text'
  text.textContent = 'This board was changed in another tab while you were editing here. Which version should be kept? The other one will be replaced.'
  const mine = document.createElement('button'); mine.textContent = 'Keep my changes'
  const theirs = document.createElement('button'); theirs.textContent = 'Use the other tab\'s version'
  const row = document.createElement('div'); row.className = 'conflict-actions'; row.append(theirs, mine)
  dialog.append(title, text, row)
  document.body.append(dialog)
  const close = () => { conflictOpen = false; elsewhere.clear(); dialog.close(); dialog.remove() }
  mine.onclick = () => { close(); store.release() }
  theirs.onclick = async () => {
    close()
    store.discard(); store.unblock(); clearPendingNotes()
    try {
      await reloadFromStorage(false)
      notice('Showing the version from the other tab')
    } catch { notice('The other tab\'s version could not be read. Reload the page to see it.') }
  }
  // A choice is required: Escape never closes it (see holdOpen in overlays.ts).
  holdOpen(dialog, () => conflictOpen)
  dialog.showModal()
  // The heading takes focus, not a button: this opens mid-typing, and a stray space or
  // Enter must not choose for the person.
  title.tabIndex = -1
  title.focus()
}

/*
  Notes are the only debounced change. An IndexedDB write started while the page unloads
  may never commit, so the waiting notes text is also stashed synchronously in
  localStorage on pagehide, applied once on the next start, and cleared by every
  confirmed save. The stash records the committed notes it was based on (`base`) and is
  applied only if storage still holds exactly that, so a stale stash, for example from
  another tab that has since saved newer notes, can never replace them.
*/
const PENDING_NOTES = 'vision-2027-pending-notes'
type Stash = { id: string, notes: string, base: string }
let pendingNotes: Omit<Stash, 'base'> | undefined
/** The board as last confirmed written to storage. */
let committed: Goal[] = []
function clearPendingNotes(): void {
  pendingNotes = undefined
  try { localStorage.removeItem(PENDING_NOTES) } catch { /* storage blocked: nothing to clear */ }
}
function stashPendingNotes(): void {
  // Encrypted notes are never put in localStorage as plain text (P2).
  if (!pendingNotes || !store.hasUnsaved || encrypting()) return
  const base = committed.find(g => g.id === pendingNotes!.id)?.notes ?? ''
  const stash: Stash = { ...pendingNotes, base }
  try { localStorage.setItem(PENDING_NOTES, JSON.stringify(stash)) } catch { /* best effort */ }
}
function applyPendingNotes(): void {
  if (encrypting()) { clearPendingNotes(); return }
  let raw: string | null = null
  try { raw = localStorage.getItem(PENDING_NOTES) } catch { return }
  if (!raw) return
  try {
    const { id, notes, base } = JSON.parse(raw) as Partial<Record<keyof Stash, unknown>>
    const index = goals.findIndex(g => g.id === id)
    if (index >= 0 && typeof notes === 'string' && notes.length <= LIMITS.notes && base === goals[index].notes && notes !== base)
      updateGoal(index, { ...goals[index], notes }, [{ type: 'note', id: goals[index].id }])
    else clearPendingNotes()
  } catch { clearPendingNotes() }
}

/** Replaces the board with `next`, keeps focus on the same goal and saves what changed. */
function commit(next: Goal[], options: { travel?: boolean, message?: string } = {}): void {
  if (!isBoard(next)) { notice('Invalid goal. Try a smaller photo.'); return }
  const focused = goals.find(g => g.id === (document.activeElement as HTMLElement | null)?.dataset.goal)
  const changes = changesBetween(goals, next)
  if (!options.travel) { remember(goals); keepVersions(goals, next) }
  noteCompletions(goals, next)
  goals = next
  renderBoard()
  const pos = goals.findIndex(g => g.id === focused?.id)
  if (pos >= 0) focusTile(board, goals[pos].id)
  else if (!document.activeElement || document.activeElement === document.body) mode.focus()
  const message = options.message ?? (pos >= 0 ? `Goal ${pos + 1} of ${goals.length} · ` : '') + 'Saved on this device'
  save(changes, { message })
  afterChange()
}

/**
  Monthly snapshots (DB10): one when the board is used in a month that has none. Months the
  app was not opened in stay empty; nothing is filled in afterwards.
*/
/**
  At most one look per calendar month while the app is open (DB10): when it opens, and again
  only once a new month has begun. Deleting snapshots therefore sticks for the rest of the month.
*/
let snapshotChecked = ''
/** The goal page on show, so the celebration (M11) can appear as soon as its last step is ticked. */
let celebrationHost: { content: HTMLElement, current: () => Goal } | null = null
function offerCelebration(): void {
  if (!celebrationHost?.content.isConnected) { celebrationHost = null; return }
  const { content, current } = celebrationHost
  if (content.querySelector('.celebrate') || !celebrationDue(current(), journal)) return
  renderCelebration(content, { goal: current, done: message => setJournal(markCelebrated(journal, current()), message) })
  // Before the focus session, right after the photos.
  const section = content.querySelector('.celebrate')
  if (section) content.querySelector('.focus-session')?.before(section)
}
/** The collage needs room: on narrow screens the board shows the usual grid, places kept. */
const collageFits = matchMedia('(min-width: 600px)')
collageFits.addEventListener('change', () => { if (settings.view === 'collage' && page.hidden && !blockingScreen) renderBoard() })
function maybeSnapshot(): void {
  const now = Date.now(), month = monthOf(now)
  // An empty board has nothing to note: the month is checked once it has goals.
  if (month === snapshotChecked || !goals.length || !settings.snapshots) return
  snapshotChecked = month
  if (snapshotDue(journal, goals, now)) setJournal(addSnapshot(journal, takeSnapshot(goals, now)))
}
/** After any change: new badges (M2), the countdown and reminders. */
function afterChange(): void {
  maybeSnapshot()
  forgetFocus(goals.map(g => g.id))
  offerCelebration()
  const fresh = toAnnounce(earnedBadges(goals), badges)
  if (fresh.length) {
    badges = [...badges, ...fresh]
    save([{ type: 'badges' }], { quiet: true })
    const names = fresh.map(id => BADGES.find(b => b.id === id)!.name)
    // After the save message, so a screen reader hears both.
    window.setTimeout(() => notice(`Badge earned: ${names.join(', ')}. See This week.`), 1500)
  }
  drawCountdown()
  checkReminders()
}

/** The header countdown (F5): the next exam of a non-private goal, or the end of the year. */
const countdownChip = document.createElement('p')
countdownChip.className = 'countdown-chip'
countdownChip.id = 'countdown'
document.querySelector('header h1')!.after(countdownChip)
function drawCountdown(): void {
  countdownChip.textContent = countdownText(countdown(goals, Date.now()))
}

/** Tap-to-move: the first tap picks a goal up, the second puts it in that tile's place. */
function tapTo(index: number): void {
  if (picked === null) {
    picked = goals[index].id
    renderBoard()
    focusTile(board, goals[index].id)
    notice(`${shownTitle(goals[index])} picked up. Now tap the goal whose place it should take.`)
  } else if (picked === goals[index].id) {
    cancelTap(`${shownTitle(goals[index])} put back`)
  } else {
    const from = goals.findIndex(g => g.id === picked)
    picked = null
    if (from >= 0) move(from, index)
    else renderBoard()
  }
}
function cancelTap(message = 'Move cancelled'): void {
  if (picked === null) return
  const id = picked
  picked = null
  renderBoard()
  if (goals.some(g => g.id === id)) focusTile(board, id)
  notice(message)
}

/** Moves a goal and names where it went (P5). */
function move(from: number, to: number): void {
  const next = moveItem(goals, from, to)
  if (!next) return
  commit(next, { message: `${shownTitle(goals[from])} moved to position ${to + 1} of ${goals.length}. Saved on this device` })
}

/** Saves a goal page change. Page edits are not undoable, so they clear undo. */
function updateGoal(index: number, goal: Goal, changes: Change[], delay = 0, message?: string): void {
  const next = goals.slice()
  next[index] = goal
  if (!isBoard(next)) { notice('This change could not be saved.'); return }
  // A newly linked photo, such as a journal photo, is written with the change that links it.
  const had = referencedPhotos([goals[index]])
  for (const id of referencedPhotos([goal])) if (!had.has(id)) changes = [...changes, { type: 'photo', id }]
  remember(goals, delay ? goal.id : '')
  keepVersion(goals[index], goal)
  noteCompletions(goals, next)
  goals = next
  if (delay) pendingNotes = { id: goal.id, notes: goal.notes }
  save(changes, { delay, message })
  if (!delay) afterChange()
}

function renderBoard(): void {
  document.body.classList.toggle('editing', editing)
  mode.querySelector('span')!.textContent = editing ? 'Done' : 'Edit'
  mode.setAttribute('aria-pressed', String(editing))
  // A button about to hide hands focus on first, so it never drops to the page.
  if (document.activeElement === undo && !past.length) (future.length ? redo : mode).focus()
  if (document.activeElement === redo && !future.length) (past.length ? undo : mode).focus()
  undo.hidden = !past.length
  redo.hidden = !future.length
  download.disabled = !goals.length
  actions.hidden = !editing && !!goals.length
  add.hidden = goals.length >= LIMITS.goals
  add.textContent = goals.length ? '+ Add goal' : '+ Add your first goal'
  restore.hidden = !!goals.length
  editHint.hidden = !editing || !goals.length
  if (!editing) { tapMove = false; picked = null }
  tapButton.hidden = !editing || goals.length < 2
  tapButton.setAttribute('aria-pressed', String(tapMove))
  editHint.textContent = tapMove
    ? (picked === null ? 'Tap the goal you want to move.' : `Now tap the goal whose place “${shownTitle(goals.find(g => g.id === picked)!)}” should take. Escape cancels.`)
    : settings.view === 'collage' && collageFits.matches
      ? 'Select a goal to edit it and set its place with sliders. Or drag it, or focus it and press the arrow keys to move it, Shift with an arrow to resize it, Alt with left or right to change its order.'
      : 'Select a goal to edit it. To move a goal, drag it, use Move by tapping, or focus it and press Alt with the left or right arrow.'
  renderGallery(board, goals, editing, {
    open: goal => { location.hash = goalPath(goal) },
    edit: index => tapMove ? tapTo(index) : edit(goals, index, next => commit(next), { collage: settings.view === 'collage' && collageFits.matches }),
    move,
    place: (index, place) => {
      const next = goals.map((g, i) => i === index ? { ...g, collage: place } : g)
      commit(next, { message: `${shownTitle(goals[index])} moved in the collage. Saved on this device` })
      focusTile(board, goals[index].id)
    },
  }, {
    collage: settings.view === 'collage' && collageFits.matches, matchCaptions: settings.matchCaptions && !settings.contrast,
    celebrate, picked: tapMove && picked !== null && goals.some(g => g.id === picked) ? goals.findIndex(g => g.id === picked) : undefined,
    list: settings.view === 'list', focused: focused && goals.some(g => g.id === focused) ? focused : null,
  })
  drawFocusBar()
  celebrate.clear()
  if (!goals.length) {
    const empty = document.createElement('p')
    empty.className = 'empty-board'
    empty.textContent = 'Your board is empty. Add a goal, or start from the sample board.'
    board.append(empty)
  }
}

const exportGoal = (goal: Goal): ExportGoal => ({
  title: shownTitle(goal), category: goal.category, src: photoUrl(goal.photo), x: goal.x, y: goal.y,
  alt: hidesPrivate(goal) ? '' : goal.alt, private: goal.private, milestones: milestonesOf(goal).map(m => ({ text: shownStep(goal, m.text), done: m.done })),
  // A private goal in public mode keeps its public wording in every language.
  // Titles in other languages use the real wording: left out whenever public mode replaces it.
  captions: hidesPrivate(goal) || (inPublicMode() && (goal.private || goal.publicTitle)) ? [] : goal.captions,
  place: placeOf(goal.collage, goals.indexOf(goal), goals.length),
  album: goal.album.map(a => ({ src: photoUrl({ kind: 'stored', id: a.photo }), caption: a.caption })).filter(a => a.src),
  real: milestonesOf(goal).filter(m => m.photo && photoBlob(m.photo))
    .sort((a, b) => (a.id === goal.after ? -1 : b.id === goal.after ? 1 : 0))
    .map(m => ({ src: photoUrl({ kind: 'stored', id: m.photo! }), caption: m.text, date: m.doneAt ? formatDate(m.doneAt) : null })),
})
/** The affirmation and weekly wallpaper strip (M7, F10), on the board only. */
function drawPrompts(): void {
  drawPromptStrip(header, {
    settings: () => settings, journal: () => journal,
    hidden: () => blockingScreen || !page.hidden || settings.publicMode,
    muteAffirmation: () => { setSettings({ ...settings, affirmation: false }); notice('Affirmations hidden. You can show them again in Settings.'); mode.focus() },
    editAffirmations: () => settingsButton.click(),
    makeWallpaper: () => download.click(),
    snoozeWallpaper: () => { setJournal({ ...journal, wallpaperAt: Date.now() }, 'Wallpaper reminder moved to next week'); drawPrompts(); mode.focus() },
  })
}
const exportExtras: ExportExtras = {
  countdown: () => countdownText(countdown(goals, Date.now())),
  get collage() { return settings.view === 'collage' },
  // A downloaded image resets the weekly wallpaper prompt (F10).
  onDownload: () => { setJournal({ ...journal, wallpaperAt: Date.now() }); drawPrompts() },
}

/*
  Focus on one goal (RD05): its tile comes forward and the rest recede. Escape or "Show
  all goals" returns to the board as it was, with focus and scroll restored.
*/
const focusBar = document.createElement('div')
focusBar.className = 'focus-bar'
focusBar.hidden = true
board.before(focusBar)
function startFocus(id: string, origin: HTMLElement | null = document.activeElement as HTMLElement | null): void {
  if (!beforeFocus) beforeFocus = { scroll: window.scrollY, active: origin }
  focused = id
  renderBoard()
  focusTile(board, id)
  notice(`Focusing on ${shownTitle(goals.find(g => g.id === id)!)}. Press Escape to show all goals.`)
}
function endFocus(): void {
  if (focused === null) return
  focused = null
  const back = beforeFocus
  beforeFocus = null
  renderBoard()
  window.scrollTo(0, back?.scroll ?? 0)
  if (back?.active?.isConnected) back.active.focus({ preventScroll: true })
  else (document.getElementById('more') as HTMLElement | null)?.focus({ preventScroll: true })
  notice('Showing all goals')
}
/*
  The More menu: pages beyond the board. A disclosure, not an application menu, so it is
  a plain list of links that Tab moves through; Escape closes it.
*/
const more = document.createElement('div')
more.className = 'more'
const moreButton = document.createElement('button')
moreButton.id = 'more'
moreButton.setAttribute('aria-expanded', 'false')
moreButton.setAttribute('aria-controls', 'more-menu')
moreButton.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg><span>More</span>'
const moreMenu = document.createElement('ul')
moreMenu.id = 'more-menu'
moreMenu.hidden = true
for (const [text, href] of [['Progress', PROGRESS_PATH], ['Monthly reflections', REFLECTIONS_PATH], ['Year in review', YEAR_PATH], ['Templates', TEMPLATES_PATH], ['Search', SEARCH_PATH], ['My boards and archives', BOARDS_PATH], ['Sync between devices', SYNC_PATH]]) {
  const li = document.createElement('li'), a = document.createElement('a')
  a.href = href; a.textContent = text
  a.onclick = () => closeMore(false)
  li.append(a); moreMenu.append(li)
}
const focusItem = document.createElement('li')
const focusButton = document.createElement('button')
focusButton.type = 'button'; focusButton.textContent = 'Focus on one goal'
focusButton.onclick = () => {
  closeMore(false)
  const id = (document.activeElement as HTMLElement | null)?.dataset.goal ?? lastId
  // Escape returns to the More button, where focus mode was started.
  startFocus(goals.some(g => g.id === id) ? id : goals[0].id, moreButton)
}
focusItem.append(focusButton); moreMenu.append(focusItem)
// An accountability update (M6), copied by you: nothing is sent.
const shareItem = document.createElement('li')
const shareButton = document.createElement('button')
shareButton.type = 'button'; shareButton.textContent = 'Share a progress update…'
shareButton.setAttribute('aria-haspopup', 'dialog')
shareButton.onclick = () => { closeMore(); showShareUpdate(goals) }
shareItem.append(shareButton); moreMenu.append(shareItem)
// Ambient sound (M10): a toggle, so it can always be muted from the board.
const soundItem = document.createElement('li')
const soundButton = document.createElement('button')
soundButton.type = 'button'; soundButton.className = 'sound-toggle'; soundButton.textContent = 'Ambient sound'
soundButton.onclick = () => {
  setSettings({ ...settings, audio: !settings.audio })
  notice(settings.audio ? 'Ambient sound on. It fades in quietly.' : 'Ambient sound off')
}
soundItem.append(soundButton); moreMenu.append(soundItem)
/** Sound plays only in the gallery, with the tab visible, when it is turned on. */
function syncAmbient(): void {
  soundButton.setAttribute('aria-pressed', String(settings.audio))
  setAmbient(settings.audio && page.hidden && !blockingScreen && !document.hidden && settings.view !== 'list' && !curtainUp() && !screenUp())
}
// The lock screen and the curtain open without a route change: check them while sound is on.
window.setInterval(() => { if (settings.audio) syncAmbient() }, 1000)
document.addEventListener('visibilitychange', syncAmbient)
more.append(moreButton, moreMenu)
byId('settings').before(more)
function closeMore(refocus = true): void {
  moreMenu.hidden = true
  moreButton.setAttribute('aria-expanded', 'false')
  if (refocus) moreButton.focus()
}
moreButton.onclick = () => {
  const open = moreMenu.hidden
  focusButton.disabled = !goals.length
  moreMenu.hidden = !open
  moreButton.setAttribute('aria-expanded', String(open))
  if (open) moreMenu.querySelector('a')!.focus()
}
more.addEventListener('keydown', event => { if (event.key === 'Escape' && !moreMenu.hidden) { event.stopPropagation(); closeMore() } })
document.addEventListener('pointerdown', event => { if (!moreMenu.hidden && !more.contains(event.target as Node)) closeMore(false) })
more.addEventListener('focusout', event => { if (!moreMenu.hidden && !more.contains(event.relatedTarget as Node | null) && event.relatedTarget) closeMore(false) })

function drawFocusBar(): void {
  const goal = goals.find(g => g.id === focused)
  focusBar.hidden = !goal
  focusBar.replaceChildren()
  if (!goal) return
  const text = document.createElement('p')
  text.textContent = `Focusing on ${shownTitle(goal)}`
  const pick = document.createElement('select')
  pick.setAttribute('aria-label', 'Goal to focus on')
  for (const g of goals) pick.add(new Option(shownTitle(g), g.id, false, g.id === goal.id))
  pick.onchange = () => { focused = pick.value; renderBoard(); focusBar.querySelector('select')?.focus() }
  const exit = document.createElement('button')
  exit.type = 'button'; exit.textContent = 'Show all goals'
  exit.onclick = endFocus
  focusBar.append(text, pick, exit)
}

/*
  Gallery to goal transition (D9): the photo of the tile grows into the goal page's
  photo, and shrinks back on the way out. It needs the View Transitions API and movement
  allowed; otherwise, and for direct links, the page simply appears.
*/
/** The goal on screen: null for the board, undefined before the first page is shown. */
let shownGoal: string | null | undefined
function route(): void {
  const target = goals.find(g => goalPath(g) === location.hash) ?? null
  const between = shownGoal !== undefined && !blockingScreen && (shownGoal === null) !== (target === null) && document.visibilityState === 'visible'
  const supported = 'startViewTransition' in document && motionAllowed(settings) && between && board.childElementCount > 0
  if (!supported) { showRoute(); return }
  const leaving = shownGoal
  const tileImage = (id: string | null) => Array.from(board.querySelectorAll<HTMLElement>('.tile')).find(t => t.dataset.goal === id)?.querySelector('img')
  const name = (el: HTMLElement | null | undefined, on: boolean) => { if (el) el.style.viewTransitionName = on ? 'goal-photo' : '' }
  const leavingId = leaving ?? null
  name(target ? tileImage(target.id) : page.querySelector<HTMLElement>('.hero img'), true)
  const transition = (document as Document & { startViewTransition: (update: () => void) => { ready: Promise<void>, finished: Promise<void> } }).startViewTransition(() => {
    name(target ? tileImage(target.id) : null, false)
    name(page.querySelector<HTMLElement>('.hero img'), false)
    showRoute()
    name(target ? page.querySelector<HTMLElement>('.hero img') : tileImage(leavingId), true)
  })
  // A transition skipped by a newer one, or by a hidden tab, is not an error.
  transition.ready.catch(() => {})
  void transition.finished.finally(() => {
    name(page.querySelector<HTMLElement>('.hero img'), false)
    board.querySelectorAll<HTMLElement>('.tile img').forEach(img => name(img, false))
  })
}

/** Shows the board or one goal page, from the URL hash. Deep links survive reloads. */
function showRoute(): void {
  store.flush()
  typingNotes = ''
  if (blockingScreen) return
  const index = goals.findIndex(g => goalPath(g) === location.hash)
  const goal = goals[index]
  releaseBoardUrls()
  const week = location.hash === WEEK_PATH
  const other = otherPage(location.hash)
  const full = week || !!other
  main.hidden = header.hidden = !!goal || full
  page.hidden = !goal && !full
  document.querySelector<HTMLElement>('.reminder-banner')?.toggleAttribute('hidden', !!goal || full)
  drawPrompts()
  syncAmbient()
  page.replaceChildren()
  document.body.classList.toggle('reading', !!goal || full)
  window.scrollTo(0, 0)
  shownGoal = goal?.id ?? null
  if (week) {
    setTitle('This week · 2027')
    renderWeek(page, { goals: () => goals, update: updateGoal })
    return
  }
  if (other) { other(); return }
  if (!goal) {
    setTitle('2027 — My year of firsts')
    ensureRoom()
    // Goal pages change progress and names, so the tiles are redrawn on the way back.
    renderBoard()
    if (lastId) {
      Array.from(board.children).find(t => (t as HTMLElement).dataset.goal === lastId)?.scrollIntoView({ block: 'nearest' })
      focusTile(board, lastId, { preventScroll: true })
    }
    return
  }
  lastId = goal.id
  renderGoalPage(page, index, {
    goals: () => goals, update: updateGoal, flush: () => { typingNotes = ''; store.flush() },
    wallpaper: g => showExport([exportGoal(g)], 'goal', exportExtras),
    memory: g => showExport([exportGoal(g)], 'memory'),
    addPhoto: async file => {
      const blob = await preparePhoto(file)
      const id = newId()
      addPhoto(id, blob)
      return id
    },
    history: async id => store.db ? listHistory(store.db, id).catch(() => null) : null,
    restoreVersion,
    notesLocked,
    unlockNotes: () => showLockScreen(true),
    assistant: settings.assistant ? current => showAssistant({
      goal: current, newId,
      save: (next, message) => {
        const at = goals.findIndex(g => g.id === next.id)
        if (at < 0) return
        updateGoal(at, next, [{ type: 'goal', id: next.id }], 0, message + '. Saved on this device')
        // The page shows the new milestones or title at once.
        route()
      },
    }) : undefined,
    extras: (content, current) => {
      celebrationHost = { content, current }
      offerCelebration()
      renderFocus(content, {
        goal: current, newId,
        record: (session, message) => setJournal(addSession(journal, session), message + '. Saved on this device'),
        total: () => minutesFor(journal, current().id),
      })
    },
  })
}

/** The pages reached from the More menu, or null for any other route. */
function otherPage(hash: string): (() => void) | null {
  if (hash === PROGRESS_PATH) return () => {
    setTitle('Progress · 2027')
    renderProgress(page, { goals: () => goals, journal: () => journal, settings: () => settings, setJournal: (next, message) => setJournal(next, message + '. Saved on this device') })
  }
  if (hash === REFLECTIONS_PATH) return () => {
    setTitle('Monthly reflections · 2027')
    renderReflections(page, {
      reflections: () => reflections, goals: () => goals,
      save: (next, message, photo) => {
        reflections = next
        save([...(photo ? [{ type: 'photo' as const, id: photo }] : []), { type: 'reflections' }], { message: message + '. Saved on this device' })
      },
      addPhoto: async file => { const blob = await preparePhoto(file); const id = newId(); addPhoto(id, blob); return id },
      newId,
      voice: store.db ? {
        save: (id, blob) => store.db ? putVoice(store.db, id, blob) : Promise.reject(new Error('Storage is unavailable.')),
        load: id => store.db ? readVoice(store.db, id) : Promise.resolve(null),
        remove: id => store.db ? deleteVoice(store.db, id) : Promise.resolve(),
      } : undefined,
    })
  }
  if (hash === YEAR_PATH) return () => {
    setTitle('Year in review · 2027')
    renderYear(page, { goals: () => goals, reflections: () => reflections, motion: () => motionAllowed(settings) })
  }
  if (hash === SYNC_PATH) return () => {
    setTitle('Sync between devices · 2027')
    renderSync(page, {
      read: async () => store.db ? readSync(store.db) : null,
      write: async record => { if (!store.db) throw new Error('Storage is unavailable.'); await writeSync(store.db, record) },
      goals: () => goals, reflections: () => reflections, journal: () => journal,
      boardJson: syncBoardJson, apply: applySync, newId,
    })
  }
  if (hash === TEMPLATES_PATH) return () => {
    setTitle('Templates · 2027')
    renderTemplates(page, { goals: () => goals, newId, add: (goal, message) => commit([...goals, goal], { message }) })
  }
  if (hash === SEARCH_PATH) return () => {
    setTitle('Search · 2027')
    renderSearch(page, { notesLocked, sources: searchSources })
  }
  if (hash === BOARDS_PATH || hash.startsWith(BOARDS_PATH + '/')) return () => {
    setTitle('My boards · 2027')
    const id = hash.slice(BOARDS_PATH.length + 1) || null
    renderBoards(page, {
      goals: () => goals, reflections: () => reflections,
      archives: async () => store.db ? listArchives(store.db) : null,
      archive: archiveBoard,
      remove: async archiveId => { if (store.db) await deleteArchive(store.db, archiveId) },
      backup: () => downloadBackup(),
    }, id)
  }
  return null
}

const yearOf = (time: number | null) => new Date(time ?? Date.now()).getFullYear()
async function searchSources(): Promise<SearchSource[]> {
  const current: SearchSource = { board: 'This board', boardId: null, goals, reflections, year: new Date().getFullYear() }
  const archives = store.db ? await listArchives(store.db).catch(() => [] as Archive[]) : []
  return [current, ...archives.map(a => ({ board: a.name, boardId: a.id, goals: a.goals, reflections: a.reflections, year: yearOf(a.archivedAt) }))]
}

/** Archives this board and starts the next with the chosen goals (DB11), in one transaction. */
async function archiveBoard(name: string, carry: string[]): Promise<void> {
  if (!store.db) throw new Error('Storage is unavailable, so the board cannot be archived.')
  // Checked here as well as in the page: another tab may have archived meanwhile.
  if ((await listArchives(store.db)).length >= ARCHIVE_LIMIT) throw new Error(`You can keep up to ${ARCHIVE_LIMIT} archived boards. Delete one to archive this board.`)
  store.flush()
  await store.settled()
  const stored = encrypting() ? { notes: await readNotes(store.db), lock: await readLock(store.db) } : null
  // Built after the last wait, so the archive and the next board hold every edit.
  const now = Date.now()
  const archive = buildArchive(goals, reflections, photoBlob, newId(), name, now)
  const next = goals.filter(g => carry.includes(g.id)).map(g => carryOver(g, now))
  const records = { ...boardRecords(next, photoBlob), settings, reflections: [] as Reflection[], badges: [] as string[], lock: null as LockRecord | null }
  if (stored) {
    // Carried goals keep their IDs, so their sealed notes still open with the same lock.
    const ids = new Set(next.map(g => g.id))
    records.notes = stored.notes.filter(n => ids.has(n.goalId) && (n.sealed || n.text))
    records.lock = stored.lock
  }
  await store.replace(records, (db, r) => archiveAndStart(db, archive, r))
  const kept = new Map<string, Blob>()
  for (const id of referencedPhotos(next)) { const blob = photoBlob(id); if (blob) kept.set(id, blob) }
  setPhotos(kept)
  goals = committed = next
  reflections = []
  badges = []
  forgetUndo()
  clearPendingNotes()
  await refreshNotes()
  notice(`${archive.name} archived. Your next board has ${next.length} ${next.length === 1 ? 'goal' : 'goals'}.`)
  route()
}

/*
  Swipes between goals (D11), on touch screens and only if the setting is on. A swipe
  must be clearly sideways, so vertical scrolling is never taken for one, and it never
  starts in a text field, a dialog or the photo album. The footer and the goal menu
  offer the same moves by tapping.
*/
let swipeStart: { x: number, y: number, id: number } | null = null
page.addEventListener('pointerdown', event => {
  const origin = event.target as HTMLElement
  swipeStart = event.pointerType === 'touch' && settings.swipe && event.isPrimary
    && !origin.closest('input, textarea, select, dialog, .photos, [contenteditable]')
    ? { x: event.clientX, y: event.clientY, id: event.pointerId } : null
})
page.addEventListener('pointerup', event => {
  const start = swipeStart
  swipeStart = null
  if (!start || event.pointerId !== start.id || !shownGoal) return
  const dx = event.clientX - start.x, dy = event.clientY - start.y
  if (Math.abs(dx) < 80 || Math.abs(dx) < 2 * Math.abs(dy)) return
  const index = goals.findIndex(g => g.id === shownGoal)
  if (index < 0 || goals.length < 2) return
  location.hash = goalPath(goals[(index + (dx < 0 ? 1 : -1) + goals.length) % goals.length])
})
page.addEventListener('pointercancel', () => { swipeStart = null })

/** Hides the board behind a full screen such as recovery or onboarding. */
function showScreen(render: (holder: HTMLElement) => void): void {
  blockingScreen = true
  for (const control of boardControls) control.hidden = true
  more.hidden = true
  board.hidden = actions.hidden = editHint.hidden = true
  page.hidden = true
  main.hidden = header.hidden = false
  document.body.classList.remove('reading')
  render(screen)
}
function leaveScreen(): void {
  blockingScreen = false
  screen.replaceChildren()
  mode.hidden = download.hidden = board.hidden = byId('week').hidden = more.hidden = false
  forgetUndo()
  renderBoard()
  route()
}

/** Replaces the stored board and the one in memory, in one transaction. */
async function replaceBoard(next: Goal[], photos: Map<string, Blob>, stored?: { notes: NoteRecord[], lock: LockRecord | null }, extra: { reflections?: Reflection[], archives?: Archive[], journal?: Journal } = {}): Promise<void> {
  // A restore keeps its note records as they are, encrypted ones included, with their lock.
  const nextReflections = extra.reflections ?? []
  // Badges the incoming board has already earned are not announced again.
  const nextBadges = [...earnedBadges(next)]
  await store.replace({ ...boardRecords(next, id => photos.get(id)), settings, ...(stored ?? { lock: null }), reflections: nextReflections, badges: nextBadges, ...(extra.archives ? { archives: extra.archives } : {}), ...(extra.journal ? { journal: extra.journal } : {}) })
  setPhotos(photos)
  goals = committed = next
  reflections = nextReflections
  badges = nextBadges
  if (extra.journal) journal = extra.journal
  forgetUndo()
  clearPendingNotes()
}

/** The saved version 1 board failed validation: write nothing until the person chooses. */
function recover(raw: unknown): void {
  store.block()
  // Offer only goals that convert on their own, so continuing can never fail on one of them.
  const convertible = legacySalvage(raw).filter(goal => {
    try { migrateV1([goal], newId); return true } catch { return false }
  })
  showScreen(holder => renderRecovery(holder, raw, convertible, {
    continueWith: async (readable: LegacyGoal[]) => {
      const records = migrateV1(readable, newId)
      await replaceBoard(fromRecords(records).goals, new Map(records.photos.map(p => [p.id, p.blob])))
      leaveScreen(); mode.focus(); notice('Board restored and saved on this device')
    },
    startAgain: async () => {
      await replaceBoard(sampleBoard(Date.now()), new Map())
      leaveScreen(); mode.focus(); notice('Sample board saved on this device')
    },
  }))
}

/** Nothing saved yet: offer a first goal, the sample board or an empty one (D8). */
function onboard(): void {
  showScreen(holder => renderOnboarding(holder, (choice: OnboardingChoice) => {
    leaveScreen()
    if (choice === 'sample') { commit(sampleBoard(Date.now()), { message: 'Sample board saved on this device' }); mode.focus(); return }
    // Records the choice so the board is never reseeded, even if it stays empty.
    save([{ type: 'order' }], { message: 'Empty board saved on this device' })
    if (choice === 'first') edit(goals, -1, next => commit(next))
    else add.focus()
  }))
}

async function downloadBackup(passphrase?: string): Promise<void> {
  const archives = store.db ? await listArchives(store.db) : []
  const records = { ...boardRecords(goals, photoBlob), settings, lock: null as LockRecord | null, reflections, archives, journal }
  // Reflection photos travel with the board's photos.
  const have = new Set(records.photos.map(p => p.id))
  for (const r of reflections) if (r.photo && !have.has(r.photo)) { const blob = photoBlob(r.photo); if (blob) records.photos.push({ id: r.photo, blob, createdAt: null }) }
  if (encrypting() && store.db) {
    // Encrypted notes go into the backup as stored, sealed, with the lock that opens them;
    // never as the plain text held in memory while unlocked (P2).
    await lockHost.settled()
    const ids = new Set(records.goals.map(g => g.id))
    records.notes = (await readNotes(store.db)).filter(n => ids.has(n.goalId) && (n.sealed || n.text))
    records.lock = await readLock(store.db)
    if (records.notes.some(n => !n.sealed)) throw new Error('Some notes are not encrypted yet. Try again in a moment.')
  }
  const text = await encodeBackup(records)
  // A protected backup (RP05) is the whole file encrypted with a passphrase.
  const content = passphrase ? await protectBackup(text, passphrase) : text
  // A file this app could not restore is never offered as a backup.
  if (content.length > MAX_BACKUP_BYTES) throw new Error('This backup would be too large to restore. Delete an archived board or some photos, then try again.')
  downloadBlob(new Blob([content], { type: 'application/json' }), `vision-board-${today()}${passphrase ? '-protected' : ''}.vision`)
}

/**
 * The board for a sync file (DB9): goals, photos, reflections and the journal. Notes, the
 * lock, archives and voice recordings never leave this device; settings are ignored on arrival.
 */
async function syncBoardJson(): Promise<string> {
  // Default settings stand in for this device's own, which never leave it (affirmations included).
  const records = { ...boardRecords(goals.map(g => ({ ...g, notes: '' })), photoBlob), settings: defaultSettings, lock: null, reflections, journal }
  records.notes = []
  const have = new Set(records.photos.map(p => p.id))
  for (const id of reflectionPhotos(reflections)) if (!have.has(id)) { const blob = photoBlob(id); if (blob) { records.photos.push({ id, blob, createdAt: null }); have.add(id) } }
  return encodeBackup(records)
}

/** Saves a synced board (DB9). Goals go through commit, so Undo can bring them back. */
async function applySync(result: SyncResult, message: string): Promise<void> {
  if (!isBoard(result.goals)) throw new Error('The synced board is not valid, so nothing was changed.')
  const before = new Set([...referencedPhotos(goals), ...reflectionPhotos(reflections)])
  for (const [id, blob] of result.photos) if (!photoBlob(id)) addPhoto(id, blob)
  const reflectionChanges: Change[] = reflectionPhotos(result.reflections).filter(id => !before.has(id) && !referencedPhotos(result.goals).has(id)).map(id => ({ type: 'photo', id }))
  // A reflection replaced by the other device's version may leave its recording behind.
  const kept = new Set(result.reflections.flatMap(r => r.voice ? [r.voice.id] : []))
  const orphaned = reflections.flatMap(r => r.voice && !kept.has(r.voice.id) ? [r.voice.id] : [])
  commit(result.goals, { message: message + '. Saved on this device' })
  reflections = result.reflections
  journal = result.journal
  save([...reflectionChanges, { type: 'reflections' }, { type: 'journal' }], { quiet: true })
  await store.settled()
  if (store.db) for (const id of orphaned) await deleteVoice(store.db, id).catch(() => {})
}

function setSettings(next: Settings): void {
  settings = next
  applySettings(settings)
  // The settings dialog announces the change itself; the page's live region is inert behind it.
  save([{ type: 'settings' }], { quiet: true })
  // Reminders, public wording and the list view show at once.
  checkReminders()
  drawCountdown()
  drawPrompts()
  syncAmbient()
  if (page.hidden) renderBoard()
}

mode.onclick = () => { editing = !editing; renderBoard() }
undo.onclick = () => travel(past, future, 'Change undone. Saved on this device')
redo.onclick = () => travel(future, past, 'Change redone. Saved on this device')
byId('week').onclick = () => { location.hash = WEEK_PATH }
// Ctrl+Z and Ctrl+Y (or Ctrl+Shift+Z) outside text fields, where they keep their usual meaning.
document.addEventListener('keydown', event => {
  // The privacy curtain works everywhere, even while typing or in a dialog (RP06).
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'h') {
    event.preventDefault(); toggleCurtain(); return
  }
  if (curtainUp() || screenUp()) return
  const inField = !!(event.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]')
  if (event.key === 'Escape' && picked !== null && !document.querySelector('dialog[open]')) { cancelTap(); return }
  if (event.key === 'Escape' && focused !== null && !document.querySelector('dialog[open]') && page.hidden) { endFocus(); return }
  if (event.key === '?' && settings.keys && !inField && !event.ctrlKey && !event.metaKey && !document.querySelector('dialog[open]')) {
    event.preventDefault(); showShortcuts(); return
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey || blockingScreen || document.querySelector('dialog[open]')) return
  if ((event.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]')) return
  const key = event.key.toLowerCase()
  if (key === 'z' && !event.shiftKey) { event.preventDefault(); travel(past, future, 'Change undone. Saved on this device') }
  else if (key === 'y' || (key === 'z' && event.shiftKey)) { event.preventDefault(); travel(future, past, 'Change redone. Saved on this device') }
})
add.onclick = () => edit(goals, -1, next => commit(next))
restore.onclick = () => commit(sampleBoard(Date.now()), { message: 'Sample board saved on this device' })
download.onclick = () => showExport(goals.map(exportGoal), 'board', exportExtras)
settingsButton.onclick = () => showSettings({
  settings: () => settings,
  setSettings,
  inventory: async () => store.db ? inventory(store.db) : null,
  backup: downloadBackup,
  restore: async ({ records }) => {
    const previousSettings = settings
    settings = records.settings
    try {
      await replaceBoard(fromRecords(records).goals, new Map(records.photos.map(p => [p.id, p.blob])), { notes: records.notes, lock: records.lock }, { reflections: records.reflections, archives: records.archives?.length ? records.archives : undefined, journal: records.journal ?? emptyJournal() })
    } catch (error) { settings = previousSettings; throw error }
    applySettings(settings)
    await initLock()
    history.replaceState(null, '', location.pathname)
    if (blockingScreen) leaveScreen()
    else { renderBoard(); route() }
  },
  wipe: wipeAll,
}, { shortcuts: showShortcuts, curtain: toggleCurtain, lock: renderLockSettings, notifications: askNotifications })
async function wipeAll(): Promise<void> {
    await store.wipe()
    clearPendingNotes()
    clearPhotos()
    goals = committed = []
    reflections = []
    badges = []
    journal = emptyJournal()
    focused = beforeFocus = null
    resetReminders()
    resetSearch()
    setAmbient(false)
    clearFocus()
    forgetUndo()
    resetLock()
    settings = defaultSettings
    applySettings(settings)
    history.replaceState(null, '', location.pathname)
    renderBoard() // no tile of the deleted board stays in the page
    notice('All data deleted from this browser')
    onboard()
}
window.addEventListener('hashchange', route)
// Write a waiting notes change before the page goes away.
window.addEventListener('pagehide', () => { store.flush(); stashPendingNotes() })
document.addEventListener('visibilitychange', () => { if (document.hidden) store.flush() })

/* App lock and encrypted notes (P2): what the lock needs from the board. */
const lockHost: LockHost = {
  db: () => store.db,
  goals: () => goals,
  setNotes: notes => {
    const apply = (list: Goal[]) => list.map(g => notes.has(g.id) ? { ...g, notes: notes.get(g.id)! } : g)
    goals = apply(goals)
    committed = apply(committed)
  },
  saveNotes: ids => save(ids.map(id => ({ type: 'note', id }))),
  settled: () => { store.flush(); return store.settled() },
  reload: () => reloadFromStorage(false),
  lockChanged: () => {
    if (encrypting()) clearPendingNotes() // no plain-text stash survives turning encryption on
    channel?.postMessage({ from: tabId, lock: true })
  },
  wipeAll,
  forgetUndo,
  changed: () => { if (!page.hidden) route() },
  notice,
}
bindLock(lockHost)

async function start(): Promise<void> {
  const result = await store.open(newId)
  // The room starts once settings are known, so lite mode never starts the 3D renderer.
  settings = result.kind === 'ok' ? result.settings : defaultSettings
  applySettings(settings)
  switch (result.kind) {
    case 'unreadable': clearPendingNotes(); return recover(result.raw)
    case 'fresh': clearPendingNotes(); return onboard()
    case 'unavailable': goals = sampleBoard(); break
    case 'upgradeFailed': goals = result.goals; setPhotos(result.photos); break
    case 'ok':
      goals = committed = result.goals
      setPhotos(result.photos)
      reflections = result.reflections
      badges = result.badges
      journal = result.journal
      if (result.skipped) notice(`${result.skipped} saved ${result.skipped === 1 ? 'goal' : 'goals'} could not be read and ${result.skipped === 1 ? 'was' : 'were'} left untouched.`, true)
  }
  await initLock()
  applyPendingNotes()
  renderBoard()
  route()
  drawCountdown()
  // Badges earned before this version are recorded quietly, not announced all at once.
  if (result.kind === 'ok' && !result.badges.length) { badges = [...earnedBadges(goals)]; if (badges.length) save([{ type: 'badges' }], { quiet: true }); maybeSnapshot() }
  else afterChange()
  drawPrompts()
  // A focus session that ended while the app was closed or hidden is recorded once (M9).
  const settle = () => settleFocus(Date.now(), s => setJournal(addSession(journal, s), `Focus session of ${s.minutes} minutes recorded. Saved on this device`))
  settle()
  // Sound never starts unannounced: browsers wait for a click or key press, and this says so.
  if (settings.audio && !blockingScreen) notice('Ambient sound is on. It starts after your first click or key press; turn it off in the More menu.')
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !blockingScreen) settle() })
  startReminders({
    enabled: () => settings.reminders, goals: () => goals, blocked: () => blockingScreen || screenUp() || curtainUp(),
    titleOf: id => { const g = goals.find(x => x.id === id); return g ? shownTitle(g) : 'a goal' },
  })
}
/*
  Installable offline app (I7): the service worker keeps this version's files for use
  without a connection. Only production builds have one; the dev server never registers it.
*/
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(registration => watchUpdates(registration, { settle: async () => { store.flush(); stashPendingNotes(); await store.settled() } }))
      .catch(() => { /* online use is unaffected */ })
  })
}

start().catch(error => {
  console.error(error)
  // The decorative room still appears, so a failure never leaves the page bare.
  ensureRoom()
  notice('Something went wrong while opening your board. Reload the page to try again.', true)
})
