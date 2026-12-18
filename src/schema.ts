/**
 * Storage schema version 2 and the migration from version 1.
 *
 * Version 1 kept the whole board, photos included as base64 text, in one record. Version 2
 * keeps linked records so a change writes only what changed:
 *   goals       one per goal                     key: id
 *   milestones  one per milestone, with goalId   key: id
 *   notes       one per goal with notes          key: goalId
 *   photos      one per uploaded image (a Blob)  key: id
 *   meta        schema, order, settings, flags   key: name
 * Everything here is pure so it can be tested without a browser database.
 */
import type { Goal, LegacyGoal, Milestone, PhotoRef } from './model'
import type { Sealed } from './vault'
import { categoryOf, legacyCategory } from './content'
import { isGoal, isLegacyBoard, LIMITS } from './validate'

export const SCHEMA_VERSION = 2

export type GoalRecord = Omit<Goal, 'milestones' | 'notes'> & { customMilestones: boolean }
export type MilestoneRecord = Milestone & { goalId: string, order: number }
/** A note; with `sealed`, it is encrypted (P2) and `text` is empty. */
export type NoteRecord = { goalId: string, text: string, updatedAt: number | null, sealed?: Sealed }
export type PhotoRecord = { id: string, blob: Blob, createdAt: number | null }
export type SchemaMeta = { version: number, migratedFrom?: number, migratedAt?: number }

export type Records = {
  goals: GoalRecord[]
  milestones: MilestoneRecord[]
  notes: NoteRecord[]
  photos: PhotoRecord[]
  order: string[]
}

export class MigrationError extends Error {}

/** Decodes standard base64 without the DOM. Throws on malformed input. */
export function base64ToBytes(base64: string): Uint8Array {
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new MigrationError('Malformed photo data')
  let binary: string
  try { binary = atob(base64) } catch { throw new MigrationError('Malformed photo data') }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff

/**
 * Converts a version 1 board into version 2 records. Validates everything first and
 * throws MigrationError instead of returning partial data, so nothing is written for a
 * board that cannot be converted completely.
 *
 * Unknown history stays unknown: creation, edit and completion times are null, never
 * the migration time. Suggested milestones that were ticked become real records so the
 * right ones stay ticked; duplicate and out-of-range marks are dropped.
 */
export function migrateV1(raw: unknown, newId: () => string): Records {
  if (!isLegacyBoard(raw)) throw new MigrationError('The saved board is not a readable version 1 board')
  const records: Records = { goals: [], milestones: [], notes: [], photos: [], order: [] }
  for (const legacy of raw as LegacyGoal[]) {
    const category = legacyCategory(legacy.id)
    let photo: PhotoRef
    if (legacy.src.startsWith('data:')) {
      const bytes = base64ToBytes(legacy.src.slice(legacy.src.indexOf(',') + 1))
      if (!isJpeg(bytes)) throw new MigrationError(`The photo for "${legacy.title}" is not a JPEG`)
      const id = newId()
      records.photos.push({ id, blob: new Blob([bytes as BlobPart], { type: 'image/jpeg' }), createdAt: null })
      photo = { kind: 'stored', id }
    } else photo = { kind: 'bundled', path: legacy.src }

    const done = new Set(legacy.done ?? [])
    const texts = legacy.steps ?? (done.size ? categoryOf({ category }).milestones : null)
    texts?.forEach((text, order) => {
      if (!text.trim()) return
      records.milestones.push({ id: newId(), goalId: legacy.id, order, text, done: done.has(order), doneAt: null, createdAt: null, due: null, photo: null })
    })
    records.goals.push({
      id: legacy.id, title: legacy.title, category, photo, x: legacy.x, y: legacy.y,
      alt: '', private: false, createdAt: null, updatedAt: null, customMilestones: !!texts, pinned: null, checkins: [], log: [], album: [], after: null, publicTitle: '', collage: null, captions: [],
    })
    if (legacy.notes) records.notes.push({ goalId: legacy.id, text: legacy.notes, updatedAt: null })
    records.order.push(legacy.id)
  }
  return records
}

/** Splits an in-memory goal into the records stored for it. */
export function toRecords(goal: Goal): { goal: GoalRecord, milestones: MilestoneRecord[], note: NoteRecord | null } {
  const { milestones, notes, ...rest } = goal
  return {
    goal: { ...rest, customMilestones: milestones !== null },
    milestones: (milestones ?? []).map((m, order) => ({ ...m, goalId: goal.id, order })),
    note: notes ? { goalId: goal.id, text: notes, updatedAt: goal.updatedAt } : null,
  }
}

/**
 * Rebuilds the board from records in the saved order. Records that fail validation are
 * counted in `skipped` rather than trusted.
 */
export function fromRecords(records: Omit<Records, 'photos'>): { goals: Goal[], skipped: number } {
  const byGoal = new Map<string, MilestoneRecord[]>()
  for (const m of records.milestones) {
    if (!byGoal.has(m.goalId)) byGoal.set(m.goalId, [])
    byGoal.get(m.goalId)!.push(m)
  }
  const notes = new Map(records.notes.map(n => [n.goalId, n.text]))
  const position = new Map(records.order.map((id, i) => [id, i]))
  const sorted = [...records.goals].sort((a, b) => (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity))
  const goals: Goal[] = []
  let skipped = 0
  for (const record of sorted) {
    // Rebuilt field by field so stray properties in stored or restored records are dropped.
    const milestones = record.customMilestones
      ? (byGoal.get(record.id) ?? []).sort((a, b) => a.order - b.order)
        .map(m => ({ id: m.id, text: m.text, done: m.done, doneAt: m.doneAt, createdAt: m.createdAt, due: m.due ?? null, photo: m.photo ?? null }))
      : null
    const goal: Goal = {
      id: record.id, title: record.title, category: record.category, photo: pickPhoto(record.photo),
      x: record.x, y: record.y, alt: record.alt, private: record.private, milestones,
      notes: notes.get(record.id) ?? '', createdAt: record.createdAt, updatedAt: record.updatedAt,
      // Fields added in later versions start empty for older records.
      pinned: record.pinned ?? null, checkins: record.checkins ?? [],
      log: record.log ?? [], album: record.album ?? [], after: record.after ?? null, publicTitle: record.publicTitle ?? '', collage: record.collage ?? null, captions: record.captions ?? [],
    }
    if (isGoal(goal) && goals.length < LIMITS.goals) goals.push(goal)
    else skipped++
  }
  return { goals, skipped }
}

const pickPhoto = (photo: PhotoRef): PhotoRef =>
  photo?.kind === 'stored' ? { kind: 'stored', id: photo.id } : { kind: 'bundled', path: photo?.path }

/** Photo IDs that goals still use, as covers, journal or album photos. Anything else can be deleted. */
export function referencedPhotos(goals: (Pick<Goal, 'photo' | 'milestones'> & { album?: Goal['album'] })[], extra: Iterable<string> = []): Set<string> {
  return new Set([...goals.flatMap(g => [
    ...(g.photo.kind === 'stored' ? [g.photo.id] : []),
    ...(g.milestones ?? []).flatMap(m => m.photo ? [m.photo] : []),
    ...(g.album ?? []).map(a => a.photo),
  ]), ...extra])
}

/** Photos used by monthly reflections (F7). */
export const reflectionPhotos = (reflections: { photo: string | null }[]) => reflections.flatMap(r => r.photo ? [r.photo] : [])

/** Every record for a board held in memory, e.g. for a backup or a full replace. */
export function boardRecords(goals: Goal[], photo: (id: string) => Blob | undefined): Records {
  const records: Records = { goals: [], milestones: [], notes: [], photos: [], order: goals.map(g => g.id) }
  for (const goal of goals) {
    const split = toRecords(goal)
    records.goals.push(split.goal)
    records.milestones.push(...split.milestones)
    if (split.note) records.notes.push(split.note)
  }
  for (const id of referencedPhotos(goals)) {
    const blob = photo(id)
    if (blob) records.photos.push({ id, blob, createdAt: null })
  }
  return records
}
