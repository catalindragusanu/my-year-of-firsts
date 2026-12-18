/*
  Board-wide personal records (Wave 5), kept on this device in one meta record: moods (M5),
  focus sessions (M9), monthly snapshots (DB10), celebrations already offered (M11) and the
  last wallpaper download (F10). Pure logic here; the pages are in progress-view.ts and
  focus-session.ts. Moods never appear in images, searches or shared updates; like the rest
  of the board they are kept in backups, which can be protected with a passphrase.
*/
import { emptyJournal, SEASONS, type FocusSession, type Goal, type Journal, type MonthSnapshot, type Mood, type Season, type SeasonSetting, type SnapshotGoal } from './model'
import { milestonesOf } from './content'
import { progress } from './ops'
import { localDate } from './planner'
import { ID, isDate, LIMITS, MONTH } from './validate'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const score = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5
const within = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max

export const isMood = (v: unknown): v is Mood => isRecord(v) && isDate(v.date) && score(v.mood) && score(v.energy)
export const isSession = (v: unknown): v is FocusSession => isRecord(v) && typeof v.id === 'string' && ID.test(v.id)
  && typeof v.goalId === 'string' && ID.test(v.goalId) && isDate(v.date) && Number.isInteger(v.minutes) && within(v.minutes, 1, 240)
function isSnapshotGoal(v: unknown): v is SnapshotGoal {
  return isRecord(v) && typeof v.id === 'string' && ID.test(v.id) && typeof v.title === 'string' && v.title.length <= LIMITS.title
    && typeof v.publicTitle === 'string' && v.publicTitle.length <= LIMITS.title && typeof v.private === 'boolean'
    && typeof v.category === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(v.category)
    && (v.photo === null || typeof v.photo === 'string' && /^\/[\w.-]+$/.test(v.photo))
    && within(v.x, 0, 100) && within(v.y, 0, 100) && Number.isInteger(v.done) && Number.isInteger(v.total)
    && (v.done as number) >= 0 && (v.done as number) <= (v.total as number) && (v.total as number) <= LIMITS.steps
}
export const isSnapshot = (v: unknown): v is MonthSnapshot => isRecord(v) && typeof v.month === 'string' && MONTH.test(v.month)
  && typeof v.at === 'number' && Array.isArray(v.goals) && v.goals.length <= LIMITS.goals && v.goals.every(isSnapshotGoal)

/**
  Two tabs' journals combined, used only while this tab still has an unsaved journal change:
  every session and snapshot of either, this tab's mood for a day it also logged.
*/
export function mergeJournal(mine: Journal, theirs: Journal): Journal {
  const moods = new Map(theirs.moods.map(m => [m.date, m]))
  for (const m of mine.moods) moods.set(m.date, m)
  const months = new Map(theirs.snapshots.map(s => [s.month, s]))
  for (const s of mine.snapshots) months.set(s.month, s)
  return normalizeJournal({
    moods: [...moods.values()],
    sessions: [...theirs.sessions, ...mine.sessions.filter(s => !theirs.sessions.some(t => t.id === s.id))],
    snapshots: [...months.values()],
    celebrated: { ...theirs.celebrated, ...mine.celebrated },
    wallpaperAt: Math.max(mine.wallpaperAt ?? 0, theirs.wallpaperAt ?? 0) || null,
    skipMonth: [mine.skipMonth, theirs.skipMonth].filter(Boolean).sort().pop() ?? null,
  })
}

/** Stored or restored journal data: damaged items are left out, the rest is kept. */
export function normalizeJournal(value: unknown): Journal {
  if (!isRecord(value)) return emptyJournal()
  const list = <T>(v: unknown, ok: (x: unknown) => x is T, max: number): T[] => Array.isArray(v) ? v.filter(ok).slice(-max) : []
  const moods = [...new Map(list(value.moods, isMood, LIMITS.moods).map(m => [m.date, m])).values()].sort((a, b) => a.date.localeCompare(b.date))
  const sessions = [...new Map(list(value.sessions, isSession, LIMITS.sessions).map(s => [s.id, s])).values()]
  const snapshots = [...new Map(list(value.snapshots, isSnapshot, LIMITS.snapshots).map(s => [s.month, s])).values()].sort((a, b) => a.month.localeCompare(b.month))
  const celebrated: Record<string, number> = {}
  if (isRecord(value.celebrated)) for (const [id, at] of Object.entries(value.celebrated).slice(-200)) if (ID.test(id) && typeof at === 'number' && Number.isFinite(at)) celebrated[id] = at
  const wallpaperAt = typeof value.wallpaperAt === 'number' && Number.isFinite(value.wallpaperAt) ? value.wallpaperAt : null
  const skipMonth = typeof value.skipMonth === 'string' && MONTH.test(value.skipMonth) ? value.skipMonth : null
  return { moods, sessions, snapshots, celebrated, wallpaperAt, skipMonth }
}

/* Moods (M5): one entry per day; skipping a day simply leaves no entry. */
export function recordMood(journal: Journal, mood: Mood): Journal {
  const moods = [...journal.moods.filter(m => m.date !== mood.date), mood].sort((a, b) => a.date.localeCompare(b.date)).slice(-LIMITS.moods)
  return { ...journal, moods }
}
export const deleteMood = (journal: Journal, date: string): Journal => ({ ...journal, moods: journal.moods.filter(m => m.date !== date) })

/* Focus sessions (M9): recorded once by ID, however often the same session is reported. */
export function addSession(journal: Journal, session: FocusSession): Journal {
  if (journal.sessions.some(s => s.id === session.id)) return journal
  return { ...journal, sessions: [...journal.sessions, session].slice(-LIMITS.sessions) }
}
export const minutesFor = (journal: Journal, goalId: string) => journal.sessions.filter(s => s.goalId === goalId).reduce((sum, s) => sum + s.minutes, 0)

/*
  Monthly snapshots (DB10): taken when the app is opened in a month that has none. A month
  the app was not opened in stays empty: history is never filled in afterwards. Only the
  newest LIMITS.snapshots are kept.
*/
export const monthOf = (time: number) => localDate(time).slice(0, 7)
export function snapshotDue(journal: Journal, goals: readonly Goal[], now: number): boolean {
  const month = monthOf(now)
  return goals.length > 0 && journal.skipMonth !== month && !journal.snapshots.some(s => s.month === month)
}
export function takeSnapshot(goals: readonly Goal[], now: number): MonthSnapshot {
  return {
    month: monthOf(now), at: now,
    goals: goals.map(g => {
      const { done, total } = progress(milestonesOf(g))
      return { id: g.id, title: g.title, publicTitle: g.publicTitle, private: g.private, category: g.category,
        // Only a plain bundled picture path is kept; anything else is left out.
        photo: g.photo.kind === 'bundled' && /^\/[\w.-]+$/.test(g.photo.path) ? g.photo.path : null, x: g.x, y: g.y, done, total }
    }),
  }
}
export function addSnapshot(journal: Journal, snapshot: MonthSnapshot): Journal {
  const snapshots = [...journal.snapshots.filter(s => s.month !== snapshot.month), snapshot].sort((a, b) => a.month.localeCompare(b.month)).slice(-LIMITS.snapshots)
  return { ...journal, snapshots }
}

/* Celebrations (M11): one offer per completion. Undoing a step and finishing again is a new one. */
export function completionKey(goal: Goal): number | null {
  const steps = milestonesOf(goal)
  if (!steps.length || steps.some(m => !m.done)) return null
  return Math.max(1, ...steps.map(m => m.doneAt ?? 1))
}
export function celebrationDue(goal: Goal, journal: Journal): boolean {
  const key = completionKey(goal)
  // Only a newer completion counts: deleting a finished step never offers it again.
  return key !== null && key > (journal.celebrated[goal.id] ?? 0)
}
export function markCelebrated(journal: Journal, goal: Goal): Journal {
  const key = completionKey(goal)
  return key === null ? journal : { ...journal, celebrated: { ...journal.celebrated, [goal.id]: key } }
}

/* Weekly wallpaper refresh (F10): a reminder only; the device wallpaper is never changed. */
export const WEEK_MS = 7 * 24 * 3600 * 1000
export const wallpaperDue = (journal: Journal, now: number) => journal.wallpaperAt === null || now - journal.wallpaperAt >= WEEK_MS

/*
  Progress heatmap (M8): what happened on each local day of a year — finished steps,
  tracker activity, finished revision and focus minutes (one per 25 minutes, at least one).
*/
export function activityByDay(goals: readonly Goal[], journal: Journal, year: number): Map<string, number> {
  const days = new Map<string, number>()
  const add = (date: string, n = 1) => { if (date.startsWith(year + '-')) days.set(date, (days.get(date) ?? 0) + n) }
  for (const goal of goals) {
    for (const m of milestonesOf(goal)) if (m.done && m.doneAt) add(localDate(m.doneAt))
    for (const e of goal.log) {
      if (e.kind === 'activity') add(e.date)
      else if (e.kind === 'revision' && e.done) add(e.date)
    }
  }
  for (const s of journal.sessions) add(s.date, Math.max(1, Math.round(s.minutes / 25)))
  return days
}
/** Every local date of `year`, 1 January first; 366 in a leap year. */
export function daysOfYear(year: number): string[] {
  const out: string[] = []
  for (let d = new Date(year, 0, 1, 12); d.getFullYear() === year; d.setDate(d.getDate() + 1)) out.push(localDate(d))
  return out
}
/** The shade of a day: 0 none, then 1 to 4. */
export const level = (count: number) => count <= 0 ? 0 : count === 1 ? 1 : count <= 3 ? 2 : count <= 6 ? 3 : 4

/* Seasons (D7, RD09): meteorological seasons, turned round in the southern hemisphere. */
export function seasonOf(date: Date, south = false): Season {
  const month = date.getMonth()
  const north: Season = month >= 2 && month <= 4 ? 'spring' : month >= 5 && month <= 7 ? 'summer' : month >= 8 && month <= 10 ? 'autumn' : 'winter'
  return south ? SEASONS[(SEASONS.indexOf(north) + 2) % 4] : north
}
/** The lighting for a setting: none, the season now where you are, or a fixed season. */
export function seasonFor(setting: SeasonSetting, date: Date): Season | null {
  if (setting === 'off') return null
  if (setting === 'north' || setting === 'south') return seasonOf(date, setting === 'south')
  return setting
}
/** A month's season and the year it is named by: December starts the next winter. */
export function seasonOfMonth(month: string, south = false): { season: Season, year: number, key: string, name: string } {
  const [y, m] = month.split('-').map(Number)
  const season = seasonOf(new Date(y, m - 1, 15), south)
  // The season that spans the new year (winter in the north, summer in the south) is
  // counted from its December, named after both years.
  const spans = season === (south ? 'summer' : 'winter')
  const year = spans && m === 12 ? y + 1 : y
  const name = season[0].toUpperCase() + season.slice(1) + ' ' + (spans ? `${year - 1}–${String(year).slice(2)}` : year)
  return { season, year, key: `${year}-${season}`, name }
}
/** The newest snapshot of each season, newest season first (RD09). */
export function seasonGalleries(snapshots: readonly MonthSnapshot[], south = false): { key: string, name: string, snapshot: MonthSnapshot }[] {
  const by = new Map<string, { key: string, name: string, snapshot: MonthSnapshot }>()
  for (const s of [...snapshots].sort((a, b) => a.month.localeCompare(b.month))) {
    const { key, name } = seasonOfMonth(s.month, south)
    by.set(key, { key, name, snapshot: s })
  }
  return [...by.values()].reverse()
}

/** Today's affirmation (M7): the list in turn, one a day. */
export function affirmationFor(list: readonly string[], date: Date): string | null {
  if (!list.length) return null
  const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000)
  return list[day % list.length]
}
