/** A goal as stored by version 1 of the app: one record holding the whole board. */
export type LegacyGoal = { id: string, title: string, src: string, x: number, y: number, steps?: string[], done?: number[], notes?: string }

/** Where a goal's cover photo comes from: an image shipped with the app, or an upload. */
export type PhotoRef = { kind: 'bundled', path: string } | { kind: 'stored', id: string }

/** Times are epoch milliseconds. null means unknown, e.g. data from before timestamps existed. */
export type Milestone = {
  id: string
  text: string
  done: boolean
  doneAt: number | null
  createdAt: number | null
  /** Local calendar date it is due, "YYYY-MM-DD", or null. */
  due: string | null
  /** A journal photo added when it was completed (a stored photo ID), or null. Never exported. */
  photo: string | null
}

export type Goal = {
  id: string
  title: string
  /** Template slug such as "career"; several goals may share one. */
  category: string
  photo: PhotoRef
  /** Crop focus, 0–100 on each axis. */
  x: number
  y: number
  /** Description of the photo for screen readers and text exports. */
  alt: string
  /** Private goals are left out of every export unless included for that export. */
  private: boolean
  /** null until the person changes the template's suggested milestones. */
  milestones: Milestone[] | null
  notes: string
  createdAt: number | null
  updatedAt: number | null
  /** The milestone pinned as this goal's next action, or null to use the nearest open one. */
  pinned: string | null
  /** Weeks with a check-in, as local ISO week keys such as "2027-W05", oldest first. */
  checkins: string[]
  /** Tracker entries for this goal (F2a–F2d): applications, activities, outings, exams, revision. */
  log: Entry[]
  /** The goal's own photos with captions (RF09), offered in the export picker. */
  album: AlbumItem[]
  /** The finished milestone whose journal photo is the "after" in Before and after (RD01). */
  after: string | null
  /** A shorter wording shown instead of the title in public mode (RP09); '' for none. */
  publicTitle: string
  /** Where the tile sits in the collage view (D6), or null for its default place. */
  collage: CollagePlace | null
  /** The title in other languages (P7), for exports in that language. */
  captions: Caption[]
}

/** A tile in the collage (D6): left and top in percent of the board, width in percent, tilt in degrees. */
export type CollagePlace = { x: number, y: number, w: number, r: number }
/** A title in another language (P7); `lang` is a language tag such as "ro" or "es". */
export type Caption = { lang: string, text: string }

export type AlbumItem = { photo: string, caption: string }

export const STAGES = ['interested', 'applied', 'interview', 'offer', 'closed'] as const
export type Stage = typeof STAGES[number]
export const ACTIVITIES = ['walk', 'run', 'ride', 'swim', 'workout', 'other'] as const
export type ActivityType = typeof ACTIVITIES[number]
export const BUDGETS = ['free', 'low', 'medium'] as const
export type Budget = typeof BUDGETS[number]

/** A job application in the career pipeline (F2a). `date` is the next interview or follow-up. */
export type Application = { kind: 'application', id: string, role: string, org: string, stage: Stage, date: string | null }
/** A walk, ride or workout (F2c). Weight is optional, private and never exported. */
export type Activity = { kind: 'activity', id: string, date: string, type: ActivityType, minutes: number, weight: number | null }
/** A family outing idea (F2d); `date` once it is scheduled. */
export type Outing = { kind: 'outing', id: string, title: string, hours: number, budget: Budget, indoor: boolean, date: string | null }
/** An exam (F2b). Sitting it and its result are separate: a sat exam is not a pass. */
export type Exam = { kind: 'exam', id: string, subject: string, date: string | null, sat: boolean, result: string }
/** A revision session for one exam (F2b). */
export type Revision = { kind: 'revision', id: string, exam: string, date: string, minutes: number, done: boolean }
/** A portfolio project for a career goal (RF05). `url` is '' or an http(s) link. */
export type Project = { kind: 'project', id: string, title: string, url: string, summary: string }
export type Entry = Application | Activity | Outing | Exam | Revision | Project

/** One month's reflection (F7), "YYYY-MM". */
export type Reflection = { month: string, highlight: string, win: string, next: string, photo: string | null, updatedAt: number | null, voice?: VoiceNote }
/**
 * A spoken reflection (RA09). The recording stays on the device that made it (an IndexedDB
 * meta record "voice:<id>"); backups and sync carry only the transcript you typed.
 */
export type VoiceNote = { id: string, seconds: number, transcript: string }

export type Theme = 'auto' | 'night' | 'sunrise' | 'paper' | 'minimal'

export type Settings = {
  contrast: boolean
  /** Interface text scale. */
  textScale: 1 | 1.25 | 1.5
  /** 'auto' follows the system: Gallery Night when dark, Minimal Light when light. */
  theme: Theme
  /** Camera movement in the 3D gallery. Off whenever the system asks for reduced motion. */
  motion: boolean
  /** Static gallery: the 3D renderer stays off. */
  lite: boolean
  /** Swiping sideways on a goal page opens the next or previous goal (touch screens). */
  swipe: boolean
  /** The single-key shortcut "?" for the shortcut guide (WCAG 2.1.4: it can be turned off). */
  keys: boolean
  /** Opt-in reminders (M3): in the app always, as system notifications if allowed. */
  reminders: boolean
  /** The board as the 3D gallery, a plain list (RA05) or a freeform collage (D6). */
  view: 'gallery' | 'list' | 'collage'
  /** Public mode (RP09): each goal shows its public wording, if it has one. */
  publicMode: boolean
  /** Caption colours taken from each photo, always readable (RD04). */
  matchCaptions: boolean
  /** Room lighting (D7): off, by the season where you are, or one season kept. */
  season: SeasonSetting
  /** Quiet ambient sound in the gallery (M10); starts silent, off by default. */
  audio: boolean
  /** A daily affirmation of your own words (M7), and whether it is shown. */
  affirmation: boolean
  affirmations: string[]
  /** A weekly prompt to make a fresh wallpaper with current progress (F10). */
  weeklyWallpaper: boolean
  /** A progress snapshot once a month (DB10). */
  snapshots: boolean
  /** Language and region for dates and numbers (P7); '' follows the device. */
  locale: string
  /** The copy-and-paste text assistant on goal pages (F9); off by default. */
  assistant: boolean
}

export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const
export type Season = typeof SEASONS[number]
export type SeasonSetting = 'off' | 'north' | 'south' | Season
/** Locales offered for dates and numbers (P7). */
export const LOCALES = ['en-GB', 'en-US', 'ro-RO', 'es-ES', 'fr-FR', 'de-DE', 'it-IT', 'pt-BR'] as const

/** How you felt on a day (M5), 1 to 5 each. Never exported or shared. */
export type Mood = { date: string, mood: number, energy: number }
/** A finished focus session (M9). The ID makes recording it twice impossible. */
export type FocusSession = { id: string, goalId: string, date: string, minutes: number }
/** A goal as it stood in a monthly snapshot (DB10): progress only, never notes. */
export type SnapshotGoal = { id: string, title: string, publicTitle: string, private: boolean, category: string, photo: string | null, x: number, y: number, done: number, total: number }
export type MonthSnapshot = { month: string, at: number, goals: SnapshotGoal[] }
/** Board-wide personal records kept on this device: one IndexedDB meta record. */
export type Journal = {
  moods: Mood[]
  sessions: FocusSession[]
  snapshots: MonthSnapshot[]
  /** Goal ID → the completion already celebrated (M11), so each is offered once. */
  celebrated: Record<string, number>
  /** When a wallpaper was last downloaded (F10). */
  wallpaperAt: number | null
  /** A month ("YYYY-MM") whose snapshots were deleted: none is taken again that month (DB10). */
  skipMonth: string | null
}
export const emptyJournal = (): Journal => ({ moods: [], sessions: [], snapshots: [], celebrated: {}, wallpaperAt: null, skipMonth: null })

export const defaultSettings: Settings = {
  contrast: false, textScale: 1, theme: 'auto', motion: true, lite: false, swipe: true, keys: true, reminders: false, view: 'gallery', publicMode: false,
  matchCaptions: false, season: 'off', audio: false, affirmation: false, affirmations: [], weeklyWallpaper: false, snapshots: true, locale: '', assistant: false,
}
export const THEMES: Exclude<Theme, 'auto'>[] = ['night', 'sunrise', 'paper', 'minimal']
