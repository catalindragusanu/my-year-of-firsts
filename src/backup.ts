/**
 * The .vision backup file: a JSON document with every record, photos as base64 JPEG.
 * Reading a backup validates everything before anything is written (RP03): file size,
 * structure, every goal and milestone, links between them, and each photo's bytes.
 */
import type { Journal, Reflection, Settings } from './model'
import { normalizeJournal } from './journal'
import { ARCHIVE_LIMIT, isArchive, type Archive } from './db'
import { base64ToBytes, fromRecords, isJpeg, type GoalRecord, type MilestoneRecord, type NoteRecord, type PhotoRecord, type Records, referencedPhotos, reflectionPhotos } from './schema'
import { dimensions, isStrippedJpeg, withinPixelLimits } from './image'
import { ID, isMilestone, isReflections, LIMITS, normalizeSettings } from './validate'
import { isLockRecord, isSealed, type LockRecord } from './vault'

export const BACKUP_FORMAT = 'vision-board-backup'
export const BACKUP_VERSION = 2
/** The board's and archives' photos (re-encoded, usually well under 1 MB each), base64-encoded, plus text. */
export const MAX_BACKUP_BYTES = 160 * 1024 * 1024

type BackupPhoto = { id: string, type: 'image/jpeg', data: string }
export type BackupFile = {
  format: typeof BACKUP_FORMAT
  version: number
  exportedAt: string
  goals: GoalRecord[]
  milestones: MilestoneRecord[]
  notes: NoteRecord[]
  order: string[]
  settings: Settings
  photos: BackupPhoto[]
  /** Present when notes are encrypted (P2): it opens them, with the passphrase. */
  lock?: LockRecord
  /** Monthly reflections (F7); absent in older backups. */
  reflections?: Reflection[]
  /** Archived boards (DB11), each with its own photos; absent in older backups. */
  archives?: (Omit<Archive, 'photos'> & { photos: BackupPhoto[] })[]
  /** Moods, focus sessions, monthly snapshots and celebrations (Wave 5); absent in older backups. */
  journal?: Journal
}

type Full = Records & { settings: Settings, lock: LockRecord | null, reflections: Reflection[], archives?: Archive[], journal?: Journal }

export type Preview = { goals: number, milestones: number, notes: number, photos: number, exportedAt: string, titles: string[], encrypted: boolean }
export type ParsedBackup =
  | { ok: true, records: Full, preview: Preview }
  | { ok: false, error: string }

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** One photo at a time, so a large backup never holds every photo's bytes at once. */
async function encodePhotos(list: { id: string, blob: Blob }[]): Promise<BackupPhoto[]> {
  const out: BackupPhoto[] = []
  for (const p of list) out.push({ id: p.id, type: 'image/jpeg', data: bytesToBase64(new Uint8Array(await p.blob.arrayBuffer())) })
  return out
}

export async function encodeBackup(records: Records & { settings: Settings, lock?: LockRecord | null, reflections?: Reflection[], archives?: Archive[], journal?: Journal }, now = new Date()): Promise<string> {
  const file: BackupFile = {
    format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(),
    goals: records.goals, milestones: records.milestones, notes: records.notes,
    order: records.order, settings: records.settings, photos: await encodePhotos(records.photos),
    ...(records.lock ? { lock: records.lock } : {}),
    reflections: records.reflections ?? [],
    ...(records.journal ? { journal: records.journal } : {}),
    archives: await Promise.all((records.archives ?? []).map(async a => ({ ...a, photos: await encodePhotos(a.photos) }))),
  }
  return JSON.stringify(file)
}

/** Checks backup photos: valid IDs, real JPEGs without location or camera metadata. */
function readPhotos(p: unknown[]): PhotoRecord[] | string {
  const photoRecords: PhotoRecord[] = []
  for (const item of p) {
    if (!isRecord(item) || typeof item.id !== 'string' || !ID.test(item.id) || item.type !== 'image/jpeg' || typeof item.data !== 'string')
      return 'A photo in this backup is damaged.'
    if (item.data.length > LIMITS.photoChars) return 'A photo in this backup is too large.'
    let bytes: Uint8Array
    try { bytes = base64ToBytes(item.data) } catch { return 'A photo in this backup is damaged.' }
    if (!isJpeg(bytes)) return 'A photo in this backup is not a JPEG.'
    if (!isStrippedJpeg(bytes)) return 'A photo in this backup contains hidden metadata such as location.'
    let size: [number, number] = [0, 0]
    try { size = dimensions(bytes) } catch { return 'A photo in this backup is damaged.' }
    if (!withinPixelLimits(size)) return 'A photo in this backup is too large.'
    photoRecords.push({ id: item.id, blob: new Blob([bytes as BlobPart], { type: 'image/jpeg' }), createdAt: null })
  }
  if (new Set(photoRecords.map(r => r.id)).size !== photoRecords.length) return 'A photo in this backup is repeated.'
  return photoRecords
}

/** Archived boards: each one complete, with every photo it shows. */
function readArchives(value: unknown): Archive[] | string {
  if (!Array.isArray(value) || value.length > ARCHIVE_LIMIT) return 'The archived boards in this backup are damaged.'
  const archives: Archive[] = []
  for (const item of value) {
    if (!isRecord(item) || !Array.isArray(item.photos)) return 'An archived board in this backup is damaged.'
    const photos = readPhotos(item.photos)
    if (typeof photos === 'string') return photos
    const archive = { ...item, photos: photos.map(p => ({ id: p.id, blob: p.blob })) }
    if (!isArchive(archive)) return 'An archived board in this backup is damaged.'
    archives.push({ id: archive.id, name: archive.name, archivedAt: archive.archivedAt, goals: archive.goals, reflections: archive.reflections, photos: archive.photos })
  }
  if (new Set(archives.map(a => a.id)).size !== archives.length) return 'An archived board in this backup is repeated.'
  return archives
}

const fail = (error: string): ParsedBackup => ({ ok: false, error })
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Validates a backup completely. Returns records only when every part is valid. */
export function parseBackup(text: string, size = text.length): ParsedBackup {
  if (size > MAX_BACKUP_BYTES) return fail('This file is too large to be a vision board backup.')
  let data: unknown
  try { data = JSON.parse(text) } catch { return fail('This file is not a vision board backup.') }
  if (!isRecord(data) || data.format !== BACKUP_FORMAT) return fail('This file is not a vision board backup.')
  if (data.version !== BACKUP_VERSION) return fail('This backup was made by a different version of the app.')
  const { goals, milestones, notes, order, photos } = data
  if (![goals, milestones, notes, order, photos].every(Array.isArray)) return fail('This backup is incomplete.')
  const g = goals as unknown[], m = milestones as unknown[], n = notes as unknown[], o = order as unknown[], p = photos as unknown[]
  if (g.length > LIMITS.goals) return fail('This backup has more goals than a board can hold.')
  if (!o.every(id => typeof id === 'string') || new Set(o).size !== o.length) return fail('The goal order in this backup is damaged.')

  const photoRecords = readPhotos(p)
  if (typeof photoRecords === 'string') return fail(photoRecords)

  // Milestones and notes must belong to goals in the file.
  const goalIds = new Set(g.map(item => isRecord(item) ? item.id : undefined))
  for (const item of m) {
    const linked = isRecord(item) && typeof item.goalId === 'string' && goalIds.has(item.goalId) && Number.isInteger(item.order)
    // Backups from before due dates and journal photos simply lack those fields.
    if (!linked || !isMilestone({ due: null, photo: null, ...item }))
      return fail('A milestone in this backup is damaged.')
  }
  if (new Set(m.map(item => (item as MilestoneRecord).id)).size !== m.length) return fail('A milestone in this backup is repeated.')
  // An encrypted note needs the lock that opens it, and holds no plain text beside it.
  if (data.lock !== undefined && !isLockRecord(data.lock)) return fail('The lock in this backup is damaged.')
  const lock = data.lock === undefined ? null : data.lock as LockRecord
  for (const item of n) {
    if (!isRecord(item) || typeof item.goalId !== 'string' || !goalIds.has(item.goalId) || typeof item.text !== 'string'
      || item.text.length > LIMITS.notes || !(item.updatedAt === null || typeof item.updatedAt === 'number'))
      return fail('A note in this backup is damaged.')
    if (item.sealed !== undefined && (!lock?.notes || !isSealed(item.sealed) || item.text !== ''))
      return fail('An encrypted note in this backup is damaged.')
    // With note encryption on, no note may be left readable.
    if (item.sealed === undefined && lock?.notes && item.text !== '')
      return fail('A note in this encrypted backup is not encrypted.')
  }
  if (new Set(n.map(item => (item as NoteRecord).goalId)).size !== n.length) return fail('A note in this backup is repeated.')

  // Goals: every one must rebuild into a valid goal whose stored photo is in the file.
  const records = {
    goals: g as GoalRecord[], milestones: m as MilestoneRecord[], notes: n as NoteRecord[],
    order: o as string[], photos: photoRecords,
  }
  if (!g.every(item => isRecord(item) && typeof item.customMilestones === 'boolean')) return fail('A goal in this backup is damaged.')
  if (goalIds.size !== g.length) return fail('A goal in this backup is repeated.')
  if (o.length !== g.length || !o.every(id => goalIds.has(id))) return fail('The goal order in this backup is damaged.')
  const { goals: rebuilt, skipped } = fromRecords(records)
  if (skipped) return fail('A goal in this backup is damaged.')
  const reflections = data.reflections === undefined ? [] : data.reflections
  if (!isReflections(reflections)) return fail('A monthly reflection in this backup is damaged.')
  const ids = new Set(photoRecords.map(r => r.id))
  if ([...referencedPhotos(rebuilt, reflectionPhotos(reflections))].some(id => !ids.has(id))) return fail('A photo is missing from this backup.')
  const archives = data.archives === undefined ? undefined : readArchives(data.archives)
  if (typeof archives === 'string') return fail(archives)

  if (data.journal !== undefined && (typeof data.journal !== 'object' || data.journal === null || Array.isArray(data.journal))) return fail('The progress records in this backup are damaged.')
  const journal = data.journal === undefined ? undefined : normalizeJournal(data.journal)
  const settings = normalizeSettings(data.settings)
  return {
    ok: true,
    records: { ...records, settings, lock, reflections, ...(archives ? { archives } : {}), ...(journal ? { journal } : {}) },
    preview: {
      goals: rebuilt.length, milestones: m.length, notes: n.filter(item => (item as NoteRecord).text || (item as NoteRecord).sealed).length,
      encrypted: n.some(item => (item as NoteRecord).sealed !== undefined),
      photos: photoRecords.length, exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : '',
      titles: rebuilt.map(goal => goal.title),
    },
  }
}
