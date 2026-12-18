import { ACTIVITIES, BUDGETS, defaultSettings, LOCALES, SEASONS, STAGES, type AlbumItem, type Caption, type CollagePlace, type Entry, type Goal, type LegacyGoal, type Milestone, type PhotoRef, type Reflection, type Settings, type VoiceNote } from './model'

export const LIMITS = {
  goals: 6,
  title: 60,
  alt: 200,
  notes: 3000,
  checkins: 600,
  steps: 30,
  step: 120,
  photoChars: 12_000_000,
  photoBytes: 9_000_000,
  /** Tracker entries per goal (F2). */
  log: 300,
  /** Short tracker texts: a role, an organisation, an outing, a subject, a result. */
  label: 80,
  album: 12,
  caption: 80,
  reflection: 500,
  reflections: 240,
  /** A voice note's typed transcript (RA09), and its length in seconds. */
  transcript: 3000,
  voiceSeconds: 300,
  affirmations: 30,
  affirmation: 200,
  captions: 4,
  moods: 800,
  sessions: 3000,
  snapshots: 24,
} as const

export const ID = /^[a-z0-9-]{1,64}$/i
const LEGACY_BUNDLED = /^\/[0-3]\.png$/
const LEGACY_UPLOAD = /^data:image\/jpeg;base64,(?:[a-zA-Z0-9+/]{4})*(?:[a-zA-Z0-9+/]{2}==|[a-zA-Z0-9+/]{3}=)?$/
/** Bundled photos are bare file names in public/, as in templates. */
export const BUNDLED_PHOTO = /^\/[a-z0-9][a-z0-9-]{0,62}\.(?:jpg|png)$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isTime = (value: unknown): value is number | null =>
  value === null || typeof value === 'number' && Number.isFinite(value) && value > 0
const isCrop = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100

/* ---------- Version 1: one record holding the whole board ---------- */

function validLegacyDetails(g: Record<string, unknown>): boolean {
  const { notes, steps, done } = g
  return (notes === undefined || typeof notes === 'string' && notes.length <= LIMITS.notes)
    && (steps === undefined || Array.isArray(steps) && steps.length <= LIMITS.steps
      && steps.every(s => typeof s === 'string' && s.length <= LIMITS.step))
    && (done === undefined || Array.isArray(done) && done.length <= LIMITS.steps
      && done.every(n => Number.isInteger(n) && n >= 0 && n < LIMITS.steps))
}

/** One version 1 goal. Rejects remote URLs, markup-capable images and out-of-range crops. */
export function isLegacyGoal(value: unknown): value is LegacyGoal {
  if (!isRecord(value)) return false
  const { id, title, src, x, y } = value
  return typeof id === 'string' && ID.test(id)
    && typeof title === 'string' && title.length <= LIMITS.title
    && typeof src === 'string' && (LEGACY_BUNDLED.test(src) || src.length < LIMITS.photoChars && LEGACY_UPLOAD.test(src))
    && isCrop(x) && isCrop(y)
    && validLegacyDetails(value)
}

/** A whole version 1 board: up to six valid goals with unique IDs. */
export function isLegacyBoard(list: unknown): list is LegacyGoal[] {
  return Array.isArray(list) && list.length <= LIMITS.goals && list.every(isLegacyGoal)
    && new Set(list.map(g => g.id)).size === list.length
}

/** The readable goals in a damaged version 1 board, first of each ID, at most six. */
export function legacySalvage(raw: unknown): LegacyGoal[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const goals: LegacyGoal[] = []
  for (const item of raw) {
    if (goals.length >= LIMITS.goals) break
    if (isLegacyGoal(item) && !seen.has(item.id)) { seen.add(item.id); goals.push(item) }
  }
  return goals
}

/* ---------- Version 2: the in-memory board ---------- */

export function isPhotoRef(value: unknown): value is PhotoRef {
  if (!isRecord(value)) return false
  return value.kind === 'bundled' ? typeof value.path === 'string' && BUNDLED_PHOTO.test(value.path)
    : value.kind === 'stored' ? typeof value.id === 'string' && ID.test(value.id)
    : false
}

export function isMilestone(value: unknown): value is Milestone {
  if (!isRecord(value)) return false
  const { id, text, done, doneAt, createdAt } = value
  return typeof id === 'string' && ID.test(id)
    && typeof text === 'string' && text.trim().length > 0 && text.length <= LIMITS.step
    && typeof done === 'boolean' && isTime(doneAt) && isTime(createdAt)
    && (done || doneAt === null)
    && (value.due === null || isDate(value.due))
    && (value.photo === null || typeof value.photo === 'string' && ID.test(value.photo))
}

/** A real calendar date written as YYYY-MM-DD. */
/** An http or https link without a user name or password, which can disguise the real site. */
export function isWebLink(url: string): boolean {
  if (!/^https?:\/\/[^\s]+$/i.test(url)) return false
  try { const u = new URL(url); return !u.username && !u.password } catch { return false }
}
export function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

export const WEEK = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/

const label = (v: unknown, required = true) => typeof v === 'string' && v.length <= LIMITS.label && (!required || v.trim().length > 0)
const whole = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max
const dateOrNull = (v: unknown) => v === null || isDate(v)

/** One tracker entry (F2a–F2d). */
export function isEntry(value: unknown): value is Entry {
  if (!isRecord(value) || typeof value.id !== 'string' || !ID.test(value.id)) return false
  const e = value
  switch (e.kind) {
    case 'application': return label(e.role) && label(e.org, false) && STAGES.includes(e.stage as never) && dateOrNull(e.date)
    case 'activity': return isDate(e.date) && ACTIVITIES.includes(e.type as never) && whole(e.minutes, 1, 1440)
      && (e.weight === null || typeof e.weight === 'number' && Number.isFinite(e.weight) && e.weight > 0 && e.weight < 1000)
    case 'outing': return label(e.title) && whole(e.hours, 1, 24) && BUDGETS.includes(e.budget as never) && typeof e.indoor === 'boolean' && dateOrNull(e.date)
    case 'exam': return label(e.subject) && dateOrNull(e.date) && typeof e.sat === 'boolean' && label(e.result, false) && (e.sat || e.result === '')
    case 'project': return label(e.title) && typeof e.url === 'string' && e.url.length <= 300 && (e.url === '' || isWebLink(e.url))
      && typeof e.summary === 'string' && e.summary.length <= LIMITS.caption
    case 'revision': return typeof e.exam === 'string' && ID.test(e.exam) && isDate(e.date) && whole(e.minutes, 1, 1440) && typeof e.done === 'boolean'
    default: return false
  }
}

/** A goal's tracker log: valid entries, unique IDs, revision sessions only for its own exams. */
export function isLog(value: unknown): value is Entry[] {
  if (!Array.isArray(value) || value.length > LIMITS.log || !value.every(isEntry)) return false
  const exams = new Set(value.filter(e => e.kind === 'exam').map(e => e.id))
  return new Set(value.map(e => e.id)).size === value.length
    && value.every(e => e.kind !== 'revision' || exams.has(e.exam))
}

export function isAlbumItem(value: unknown): value is AlbumItem {
  return isRecord(value) && typeof value.photo === 'string' && ID.test(value.photo)
    && typeof value.caption === 'string' && value.caption.length <= LIMITS.caption
}

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const text = (v: unknown) => typeof v === 'string' && v.length <= LIMITS.reflection

export function isReflection(value: unknown): value is Reflection {
  return isRecord(value) && typeof value.month === 'string' && MONTH.test(value.month)
    && text(value.highlight) && text(value.win) && text(value.next)
    && (value.photo === null || typeof value.photo === 'string' && ID.test(value.photo)) && isTime(value.updatedAt)
    && (value.voice === undefined || isVoiceNote(value.voice))
}

export function isVoiceNote(value: unknown): value is VoiceNote {
  return isRecord(value) && typeof value.id === 'string' && ID.test(value.id)
    && typeof value.seconds === 'number' && Number.isFinite(value.seconds) && value.seconds >= 0 && value.seconds <= LIMITS.voiceSeconds + 5
    && typeof value.transcript === 'string' && value.transcript.length <= LIMITS.transcript
}

/** Reflections: at most one per month. */
export function isReflections(value: unknown): value is Reflection[] {
  return Array.isArray(value) && value.length <= LIMITS.reflections && value.every(isReflection)
    && new Set(value.map(r => r.month)).size === value.length
}

export function isGoal(value: unknown): value is Goal {
  if (!isRecord(value)) return false
  const g = value
  return typeof g.id === 'string' && ID.test(g.id)
    && typeof g.title === 'string' && g.title.length <= LIMITS.title
    && typeof g.category === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(g.category)
    && isPhotoRef(g.photo) && isCrop(g.x) && isCrop(g.y)
    && typeof g.alt === 'string' && g.alt.length <= LIMITS.alt
    && typeof g.private === 'boolean'
    && typeof g.notes === 'string' && g.notes.length <= LIMITS.notes
    && isTime(g.createdAt) && isTime(g.updatedAt)
    && (g.milestones === null || Array.isArray(g.milestones) && g.milestones.length <= LIMITS.steps
      && g.milestones.every(isMilestone) && new Set(g.milestones.map(m => m.id)).size === g.milestones.length)
    && (g.pinned === null || typeof g.pinned === 'string' && Array.isArray(g.milestones) && g.milestones.some(m => m.id === g.pinned))
    && Array.isArray(g.checkins) && g.checkins.length <= LIMITS.checkins
    && g.checkins.every(w => typeof w === 'string' && WEEK.test(w))
    && g.checkins.every((w, i) => i === 0 || (g.checkins as string[])[i - 1] < w) // sorted, no duplicate weeks
    && isLog(g.log)
    && Array.isArray(g.album) && g.album.length <= LIMITS.album && g.album.every(isAlbumItem)
    && new Set(g.album.map(a => a.photo)).size === g.album.length
    && (g.after === null || typeof g.after === 'string' && Array.isArray(g.milestones) && g.milestones.some(m => m.id === g.after && m.photo))
    && typeof g.publicTitle === 'string' && g.publicTitle.length <= LIMITS.title
    && (g.collage === null || isCollagePlace(g.collage))
    && Array.isArray(g.captions) && g.captions.length <= LIMITS.captions && g.captions.every(isCaption)
    && new Set(g.captions.map(c => c.lang)).size === g.captions.length
}

const within = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
export function isCollagePlace(value: unknown): value is CollagePlace {
  return isRecord(value) && within(value.x, 0, 100) && within(value.y, 0, 100) && within(value.w, 10, 70) && within(value.r, -12, 12)
}
export const LANG = /^[a-z]{2,3}(-[A-Z]{2})?$/
export function isCaption(value: unknown): value is Caption {
  return isRecord(value) && typeof value.lang === 'string' && LANG.test(value.lang)
    && typeof value.text === 'string' && value.text.trim().length > 0 && value.text.length <= LIMITS.title
}

/** Up to six valid goals with unique IDs. */
export function isBoard(list: unknown): list is Goal[] {
  return Array.isArray(list) && list.length <= LIMITS.goals && list.every(isGoal)
    && new Set(list.map(g => g.id)).size === list.length
}

export function isSettings(value: unknown): value is Settings {
  return isRecord(value) && typeof value.contrast === 'boolean' && [1, 1.25, 1.5].includes(value.textScale as number)
    && ['auto', 'night', 'sunrise', 'paper', 'minimal'].includes(value.theme as string)
    && typeof value.motion === 'boolean' && typeof value.lite === 'boolean' && typeof value.swipe === 'boolean' && typeof value.keys === 'boolean'
    && typeof value.reminders === 'boolean' && ['gallery', 'list', 'collage'].includes(value.view as string) && typeof value.publicMode === 'boolean'
    && typeof value.matchCaptions === 'boolean' && ['off', 'north', 'south', ...SEASONS].includes(value.season as string)
    && typeof value.audio === 'boolean' && typeof value.affirmation === 'boolean'
    && Array.isArray(value.affirmations) && value.affirmations.length <= LIMITS.affirmations
    && value.affirmations.every(a => typeof a === 'string' && a.trim().length > 0 && a.length <= LIMITS.affirmation)
    && typeof value.weeklyWallpaper === 'boolean' && typeof value.snapshots === 'boolean'
    && (value.locale === '' || LOCALES.includes(value.locale as never))
    && typeof value.assistant === 'boolean'
}

/** Settings saved by an earlier version gain the newer options at their defaults. */
export function normalizeSettings(value: unknown): Settings {
  const merged = isRecord(value) ? { ...defaultSettings, ...value } : defaultSettings
  if (!isSettings(merged)) return defaultSettings
  const { contrast, textScale, theme, motion, lite, swipe, keys, reminders, view, publicMode, matchCaptions, season, audio, affirmation, affirmations, weeklyWallpaper, snapshots, locale, assistant } = merged
  return { contrast, textScale, theme, motion, lite, swipe, keys, reminders, view, publicMode, matchCaptions, season, audio, affirmation, affirmations: [...affirmations], weeklyWallpaper, snapshots, locale, assistant }
}
