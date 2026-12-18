/**
 * IndexedDB access for schema version 2. See schema.ts for the record layout.
 *
 * Upgrading from version 1 never modifies the old `board` store: its `current` record
 * stays as written by version 1 and serves as a rescue copy. The conversion happens in
 * one readwrite transaction across all new stores, so an interruption leaves nothing
 * behind and the next start simply tries again.
 */
import type { Goal, Journal, Reflection, Settings } from './model'
import { normalizeJournal } from './journal'
import { isLockRecord, type LockRecord } from './vault'
import type { Device } from './sync'
import { fromRecords, migrateV1, MigrationError, referencedPhotos, reflectionPhotos, SCHEMA_VERSION, toRecords,
  type GoalRecord, type MilestoneRecord, type NoteRecord, type PhotoRecord, type Records, type SchemaMeta } from './schema'
import { isBoard, isReflection, isReflections, LIMITS, normalizeSettings } from './validate'

export const DB_NAME = 'vision-2027'
/**
 * Version 3 adds the history store, version 4 the archives store (DB11). Goal records are
 * unchanged, so nothing is migrated: fields added later are filled in when read.
 */
const DB_VERSION = 4
export const LEGACY = 'board', GOALS = 'goals', MILESTONES = 'milestones', NOTES = 'notes', PHOTOS = 'photos', META = 'meta', HISTORY = 'history', ARCHIVES = 'archives'
export const ALL_STORES = [LEGACY, GOALS, MILESTONES, NOTES, PHOTOS, META, HISTORY, ARCHIVES]
/** Earlier versions of one goal kept for RB05; the oldest beyond this are pruned. */
export const HISTORY_PER_GOAL = 20

export type Loaded =
  /** Nothing saved anywhere: show onboarding. */
  | { kind: 'fresh' }
  | { kind: 'ok', goals: Goal[], photos: Map<string, Blob>, settings: Settings, onboarded: boolean, migrated: boolean, skipped: number, reflections: Reflection[], badges: string[], journal: Journal }
  /** A version 1 board that cannot be converted. Nothing has been written. */
  | { kind: 'unreadable', raw: unknown }
  /** Converting a readable version 1 board failed to save. The original is untouched. */
  | { kind: 'upgradeFailed', goals: Goal[], photos: Map<string, Blob>, error: unknown }

export const request = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  r.onsuccess = () => resolve(r.result)
  r.onerror = () => reject(r.error)
})
/** Errors thrown by our own code inside a transaction's callbacks, kept for the caller. */
const thrown = new WeakMap<IDBTransaction, unknown>()

/**
 * Resolves when a transaction commits; rejects if it aborts, which rolls everything back.
 * Rejects with the underlying cause (such as QuotaExceededError) so it can be explained.
 */
export const committed = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  let cause: unknown
  tx.oncomplete = () => resolve()
  tx.onerror = event => { cause ??= (event.target as IDBRequest | null)?.error }
  tx.onabort = () => reject(tx.error ?? cause ?? thrown.get(tx) ?? new DOMException('Transaction aborted', 'AbortError'))
})

/** Runs `work` inside a request callback; any error aborts, so nothing is half-written. */
function abortOnThrow(tx: IDBTransaction, work: () => void): void {
  try { work() } catch (error) {
    thrown.set(tx, error)
    try { tx.abort() } catch { /* already finished */ }
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const hasString = (key: string) => (v: unknown) => isObject(v) && typeof v[key] === 'string'

export function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, DB_VERSION)
    let settled = false
    open.onupgradeneeded = () => {
      // Only adds stores. Version 1's `board` store and its data are left exactly as they are.
      const db = open.result
      if (!db.objectStoreNames.contains(LEGACY)) db.createObjectStore(LEGACY)
      if (!db.objectStoreNames.contains(GOALS)) db.createObjectStore(GOALS, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(MILESTONES)) db.createObjectStore(MILESTONES, { keyPath: 'id' }).createIndex('goalId', 'goalId')
      if (!db.objectStoreNames.contains(NOTES)) db.createObjectStore(NOTES, { keyPath: 'goalId' })
      if (!db.objectStoreNames.contains(PHOTOS)) db.createObjectStore(PHOTOS, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META)
      if (!db.objectStoreNames.contains(HISTORY)) db.createObjectStore(HISTORY, { keyPath: 'id' }).createIndex('goalId', 'goalId')
      if (!db.objectStoreNames.contains(ARCHIVES)) db.createObjectStore(ARCHIVES, { keyPath: 'id' })
    }
    open.onblocked = () => { settled = true; reject(new Error('Another tab is using an older version of the board. Close it and reload.')) }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      if (settled) { open.result.close(); return }
      // Let a newer version in another tab upgrade instead of being blocked by this one.
      open.result.onversionchange = () => open.result.close()
      resolve(open.result)
    }
  })
}

async function readV2(db: IDBDatabase) {
  const tx = db.transaction([GOALS, MILESTONES, NOTES, PHOTOS, META])
  const [goals, milestones, notes, photos, order, settings, onboarded, reflections, badges, journal] = await Promise.all([
    request(tx.objectStore(GOALS).getAll()) as Promise<GoalRecord[]>,
    request(tx.objectStore(MILESTONES).getAll()) as Promise<MilestoneRecord[]>,
    request(tx.objectStore(NOTES).getAll()) as Promise<NoteRecord[]>,
    request(tx.objectStore(PHOTOS).getAll()) as Promise<PhotoRecord[]>,
    request(tx.objectStore(META).get('order')),
    request(tx.objectStore(META).get('settings')),
    request(tx.objectStore(META).get('onboarded')),
    request(tx.objectStore(META).get('reflections')),
    request(tx.objectStore(META).get('badges')),
    request(tx.objectStore(META).get('journal')),
  ])
  // Records of an unexpected shape are left out here; fromRecords then validates the rest.
  const board = fromRecords({
    goals: goals.filter(hasString('id')), milestones: milestones.filter(hasString('goalId')),
    notes: notes.filter(n => hasString('goalId')(n) && typeof n.text === 'string'),
    order: Array.isArray(order) ? order : [],
  })
  return {
    ...board,
    photos: new Map(photos.filter(p => hasString('id')(p) && p.blob instanceof Blob).map(p => [p.id, p.blob])),
    settings: normalizeSettings(settings),
    onboarded: onboarded === true,
    // One damaged reflection is left out; the others are kept.
    reflections: Array.isArray(reflections) ? reflections.filter(isReflection).slice(0, LIMITS.reflections) : [],
    badges: Array.isArray(badges) ? badges.filter((b): b is string => typeof b === 'string') : [],
    journal: normalizeJournal(journal),
  }
}

/** Reads the stored board again, e.g. after another tab changed it (RB06). */
export async function readBoard(db: IDBDatabase): Promise<Awaited<ReturnType<typeof readV2>>> {
  return readV2(db)
}

/** Writes migrated records in one transaction, unless another tab already migrated. */
async function writeMigration(db: IDBDatabase, records: Records, now: number): Promise<void> {
  const tx = db.transaction([GOALS, MILESTONES, NOTES, PHOTOS, META], 'readwrite')
  const done = committed(tx)
  const meta = tx.objectStore(META)
  const check = meta.get('schema')
  check.onsuccess = () => abortOnThrow(tx, () => {
    if ((check.result as SchemaMeta | undefined)?.version === SCHEMA_VERSION) return // already done
    for (const g of records.goals) tx.objectStore(GOALS).put(g)
    for (const m of records.milestones) tx.objectStore(MILESTONES).put(m)
    for (const n of records.notes) tx.objectStore(NOTES).put(n)
    for (const p of records.photos) tx.objectStore(PHOTOS).put(p)
    meta.put(records.order, 'order')
    meta.put(true, 'onboarded')
    meta.put({ version: SCHEMA_VERSION, migratedFrom: 1, migratedAt: now } satisfies SchemaMeta, 'schema')
  })
  await done
}

/**
 * Deletes stored photos that no goal record refers to. Reads every raw goal record, even
 * ones that failed validation, and does the whole check in one transaction, so a photo
 * that another tab has just saved with its goal, or that belongs to a goal skipped as
 * unreadable, is never deleted.
 */
async function collectPhotos(db: IDBDatabase): Promise<void> {
  const tx = db.transaction([GOALS, MILESTONES, PHOTOS, META], 'readwrite')
  const done = committed(tx)
  const goals = tx.objectStore(GOALS).getAll()
  const reflections = tx.objectStore(META).get('reflections')
  const milestones = tx.objectStore(MILESTONES).getAll()
  milestones.onsuccess = () => {
    const keep = new Set<string>()
    for (const g of goals.result as Partial<GoalRecord>[]) {
      const photo = g?.photo as { kind?: unknown, id?: unknown } | undefined
      if (photo?.kind === 'stored' && typeof photo.id === 'string') keep.add(photo.id)
      // Album photos (RF09), even of goals that cannot be read.
      if (Array.isArray(g?.album)) for (const a of g.album as { photo?: unknown }[]) if (typeof a?.photo === 'string') keep.add(a.photo)
    }
    // Photos of monthly reflections (F7).
    if (Array.isArray(reflections.result)) for (const r of reflections.result as { photo?: unknown }[]) if (typeof r?.photo === 'string') keep.add(r.photo)
    // Journal photos of milestones (F4), including milestones of goals that cannot be read.
    for (const m of milestones.result as Partial<MilestoneRecord>[]) if (typeof m?.photo === 'string') keep.add(m.photo)
    const keys = tx.objectStore(PHOTOS).getAllKeys()
    keys.onsuccess = () => abortOnThrow(tx, () => {
      for (const key of keys.result) if (!keep.has(String(key))) tx.objectStore(PHOTOS).delete(key)
    })
  }
  await done
}

export async function load(db: IDBDatabase, newId: () => string, now = Date.now()): Promise<Loaded> {
  const schema = await request(db.transaction(META).objectStore(META).get('schema')) as SchemaMeta | undefined
  if (schema?.version !== SCHEMA_VERSION) {
    const raw = await request(db.transaction(LEGACY).objectStore(LEGACY).get('current'))
    if (raw === undefined) return { kind: 'fresh' }
    let records: Records
    try { records = migrateV1(raw, newId) } catch (error) {
      if (error instanceof MigrationError) return { kind: 'unreadable', raw }
      throw error
    }
    try {
      await writeMigration(db, records, now)
    } catch (error) {
      const { goals } = fromRecords(records)
      return { kind: 'upgradeFailed', goals, photos: new Map(records.photos.map(p => [p.id, p.blob])), error }
    }
    const loaded = await readV2(db)
    return { kind: 'ok', ...loaded, migrated: true }
  }
  const loaded = await readV2(db)
  await collectPhotos(db).catch(() => { /* cleanup can wait for the next start */ })
  const used = referencedPhotos(loaded.goals, reflectionPhotos(loaded.reflections))
  const photos = new Map([...loaded.photos].filter(([id]) => used.has(id)))
  return { kind: 'ok', ...loaded, photos, migrated: false }
}

/* ---------- Writes ---------- */

export type Change =
  | { type: 'goal', id: string }                       // goal record, its milestones and note
  | { type: 'note', id: string }                       // the note record only
  | { type: 'milestone', goalId: string, id: string }  // one milestone record only
  | { type: 'remove', id: string }                     // goal with its milestones and note
  | { type: 'photo', id: string }                      // an uploaded image
  | { type: 'order' }
  | { type: 'settings' }
  | { type: 'reset' }                                  // replace every goal, e.g. clear or restore
  | { type: 'reflections' }                            // monthly reflections (F7)
  | { type: 'badges' }                                 // badges already announced (M2)
  | { type: 'journal' }                                // moods, sessions, snapshots (Wave 5)

export type Snapshot = {
  goals: Goal[], settings: Settings, photo: (id: string) => Blob | undefined
  reflections?: Reflection[]
  badges?: string[]
  journal?: Journal
  /**
   * The note record to store for a goal (P2): a sealed one while notes are encrypted, or
   * 'keep' to leave the stored record untouched, e.g. while the notes are locked. Without
   * it, notes are stored as plain text.
   */
  note?: (goal: Goal) => NoteRecord | null | 'keep'
}

/** The records a board change touches: changed goals, new photos, removals and order. */
export function changesBetween(before: Goal[], after: Goal[]): Change[] {
  const changes: Change[] = []
  const old = new Map(before.map(g => [g.id, g]))
  for (const goal of after) {
    const prev = old.get(goal.id)
    if (!prev || JSON.stringify(prev) !== JSON.stringify(goal)) changes.push({ type: 'goal', id: goal.id })
    const had = prev ? referencedPhotos([prev]) : new Set<string>()
    for (const id of referencedPhotos([goal])) if (!had.has(id)) changes.push({ type: 'photo', id })
  }
  for (const goal of before) if (!after.some(g => g.id === goal.id)) changes.push({ type: 'remove', id: goal.id })
  if (before.map(g => g.id).join() !== after.map(g => g.id).join()) changes.push({ type: 'order' })
  return changes
}

export const changeKey = (c: Change) => c.type + ':' + ('goalId' in c ? c.goalId + ':' : '') + ('id' in c ? c.id : '')

function storesFor(changes: Change[], mark: boolean): string[] {
  const stores = new Set<string>(mark ? [META] : [])
  for (const c of changes) {
    if (c.type === 'note') stores.add(NOTES)
    else if (c.type === 'milestone') stores.add(MILESTONES)
    else if (c.type === 'photo') stores.add(PHOTOS)
    else if (c.type === 'order' || c.type === 'settings' || c.type === 'reflections' || c.type === 'badges' || c.type === 'journal') stores.add(META)
    else if (c.type === 'remove' || c.type === 'reset') [GOALS, MILESTONES, NOTES, META, HISTORY].forEach(s => stores.add(s))
    else [GOALS, MILESTONES, NOTES, META].forEach(s => stores.add(s))
  }
  return [...stores]
}

/**
 * Applies changes in a single transaction using the newest in-memory values, so a retry
 * always writes the latest state. Either every change commits or none does. `mark`
 * also records that the board is set up in version 2; it is needed only on the first
 * write, so later notes and milestone edits touch nothing but their own record.
 */
export async function writeChanges(db: IDBDatabase, changes: Change[], now: Snapshot, mark = true): Promise<void> {
  const tx = db.transaction(storesFor(changes, mark), 'readwrite')
  const done = committed(tx)
  const store = (name: string) => tx.objectStore(name)
  const putNote = (goal: Goal) => {
    const record = now.note ? now.note(goal) : toRecords(goal).note
    if (record === 'keep') return
    if (record) store(NOTES).put(record); else store(NOTES).delete(goal.id)
  }
  const replaceMilestones = (goalId: string, keep: MilestoneRecord[]) => {
    const keys = store(MILESTONES).index('goalId').getAllKeys(goalId)
    keys.onsuccess = () => abortOnThrow(tx, () => {
      const ids = new Set(keep.map(m => m.id))
      for (const key of keys.result) if (!ids.has(String(key))) store(MILESTONES).delete(key)
      for (const m of keep) store(MILESTONES).put(m)
    })
  }
  const putGoal = (goal: Goal) => {
    const records = toRecords(goal)
    store(GOALS).put(records.goal)
    replaceMilestones(goal.id, records.milestones)
    putNote(goal)
  }
  const removeGoal = (id: string) => {
    store(GOALS).delete(id)
    store(NOTES).delete(id)
    replaceMilestones(id, [])
    const versions = store(HISTORY).index('goalId').getAllKeys(id)
    versions.onsuccess = () => abortOnThrow(tx, () => { for (const key of versions.result) store(HISTORY).delete(key) })
  }
  try {
    for (const change of changes) {
      const goal = 'id' in change ? now.goals.find(g => g.id === ('goalId' in change ? change.goalId : change.id)) : undefined
      switch (change.type) {
        case 'goal': if (goal) putGoal(goal); break
        case 'note': if (goal) putNote(goal); break
        case 'milestone': {
          const record = goal && toRecords(goal).milestones.find(m => m.id === change.id)
          if (record) store(MILESTONES).put(record)
          break
        }
        case 'remove': if (!now.goals.some(g => g.id === change.id)) removeGoal(change.id); break
        case 'photo': {
          const blob = now.photo(change.id)
          if (blob) store(PHOTOS).put({ id: change.id, blob, createdAt: Date.now() } satisfies PhotoRecord)
          break
        }
        case 'order': store(META).put(now.goals.map(g => g.id), 'order'); break
        case 'settings': store(META).put(now.settings, 'settings'); break
        case 'reflections': store(META).put(now.reflections ?? [], 'reflections'); break
        case 'badges': store(META).put(now.badges ?? [], 'badges'); break
        case 'journal': if (now.journal) store(META).put(now.journal, 'journal'); break
        case 'reset': {
          // Notes kept as they are stored (locked ones) must survive the reset.
          const kept = new Set(now.goals.filter(g => now.note?.(g) === 'keep').map(g => g.id))
          store(GOALS).clear(); store(MILESTONES).clear(); store(HISTORY).clear()
          // Only notes of goals that no longer exist are deleted; the rest are written below.
          const ids = new Set(now.goals.map(g => g.id))
          const notes = store(NOTES).getAllKeys()
          notes.onsuccess = () => abortOnThrow(tx, () => { for (const key of notes.result) if (!ids.has(String(key))) store(NOTES).delete(key) })
          for (const g of now.goals) {
            const records = toRecords(g)
            store(GOALS).put(records.goal)
            for (const m of records.milestones) store(MILESTONES).put(m)
            if (!kept.has(g.id)) putNote(g)
          }
          store(META).put(now.goals.map(g => g.id), 'order')
          break
        }
      }
    }
    // Marks the board as set up in version 2, so it is never reseeded or re-migrated.
    if (mark) {
      store(META).put(true, 'onboarded')
      store(META).put({ version: SCHEMA_VERSION } satisfies SchemaMeta, 'schema')
    }
  } catch (error) {
    thrown.set(tx, error)
    try { tx.abort() } catch { /* already finished */ }
    await done.catch(() => {})
    throw error
  }
  await done
}

/* ---------- Whole-database operations ---------- */

export type Snapshotted = Records & {
  settings: Settings
  lock?: LockRecord | null
  reflections?: Reflection[]
  badges?: string[]
  /** Archived boards (DB11). Left as they are when absent, e.g. restoring an older backup. */
  archives?: Archive[]
  /** Moods, sessions and snapshots (Wave 5). Left as they are when absent. */
  journal?: Journal
}

/** Every record, for a backup file. */
export async function exportAll(db: IDBDatabase): Promise<Snapshotted> {
  const tx = db.transaction([GOALS, MILESTONES, NOTES, PHOTOS, META])
  const [goals, milestones, notes, photos, order, settings, reflections, journal] = await Promise.all([
    request(tx.objectStore(GOALS).getAll()), request(tx.objectStore(MILESTONES).getAll()),
    request(tx.objectStore(NOTES).getAll()), request(tx.objectStore(PHOTOS).getAll()),
    request(tx.objectStore(META).get('order')), request(tx.objectStore(META).get('settings')),
    request(tx.objectStore(META).get('reflections')),
    request(tx.objectStore(META).get('journal')),
  ])
  // Encrypted notes stay encrypted in a backup; the lock that opens them goes with them.
  const lock = await readLock(db)
  return {
    goals, milestones, notes, photos, order: Array.isArray(order) ? order : [], settings: normalizeSettings(settings), lock,
    reflections: Array.isArray(reflections) ? reflections.filter(isReflection).slice(0, LIMITS.reflections) : [], archives: await listArchives(db), journal: normalizeJournal(journal),
  }
}

/** The stored journal (Wave 5), read again when another tab changes it. */
export async function readJournal(db: IDBDatabase): Promise<Journal> {
  return normalizeJournal(await request(db.transaction(META).objectStore(META).get('journal')))
}

/** The stored lock (P2), or null when there is none or it is damaged. */
export async function readLock(db: IDBDatabase): Promise<LockRecord | null> {
  const value = await request(db.transaction(META).objectStore(META).get('lock'))
  return isLockRecord(value) ? value : null
}

/** Every stored note, sealed or not (P2). */
export async function readNotes(db: IDBDatabase): Promise<NoteRecord[]> {
  const notes = await request(db.transaction(NOTES).objectStore(NOTES).getAll()) as NoteRecord[]
  return notes.filter(n => hasString('goalId')(n) && typeof n.text === 'string')
}

/**
 * Turns the lock on, changes it or turns it off (P2) together with the notes it covers,
 * in one transaction: notes are never left encrypted without the lock that opens them,
 * nor the lock written while plain notes it should cover remain.
 */
export async function writeLock(db: IDBDatabase, lock: LockRecord | null, notes: NoteRecord[], remove: string[] = []): Promise<void> {
  const tx = db.transaction([NOTES, META], 'readwrite')
  const done = committed(tx)
  for (const note of notes) tx.objectStore(NOTES).put(note)
  for (const id of remove) tx.objectStore(NOTES).delete(id)
  if (lock) tx.objectStore(META).put(lock, 'lock'); else tx.objectStore(META).delete('lock')
  await done
}

/** Replaces the whole board with `records` in one transaction. On failure nothing changes. */
export async function replaceAll(db: IDBDatabase, records: Snapshotted): Promise<void> {
  const tx = db.transaction([GOALS, MILESTONES, NOTES, PHOTOS, META, HISTORY, ARCHIVES], 'readwrite')
  const done = committed(tx)
  replaceIn(tx, records)
  await done
}

/**
 * Archives the current board and starts the next one in one transaction (DB11): the
 * archive is written with its own copies of every photo, so nothing done to the new
 * board can change it. On failure neither happens.
 */
export async function archiveAndStart(db: IDBDatabase, archive: Archive, next: Snapshotted): Promise<void> {
  if (!isArchive(archive)) throw new Error('This board could not be archived.')
  const tx = db.transaction([GOALS, MILESTONES, NOTES, PHOTOS, META, HISTORY, ARCHIVES], 'readwrite')
  const done = committed(tx)
  tx.objectStore(ARCHIVES).put(archive)
  replaceIn(tx, next)
  await done
}

function replaceIn(tx: IDBTransaction, records: Snapshotted): void {
  // The history of the old board does not belong to the restored one.
  for (const name of [GOALS, MILESTONES, NOTES, PHOTOS, HISTORY]) tx.objectStore(name).clear()
  for (const g of records.goals) tx.objectStore(GOALS).put(g)
  for (const m of records.milestones) tx.objectStore(MILESTONES).put(m)
  for (const n of records.notes) tx.objectStore(NOTES).put(n)
  for (const p of records.photos) tx.objectStore(PHOTOS).put(p)
  tx.objectStore(META).put(records.order, 'order')
  tx.objectStore(META).put(records.settings, 'settings')
  if (records.lock) tx.objectStore(META).put(records.lock, 'lock'); else tx.objectStore(META).delete('lock')
  tx.objectStore(META).put(records.reflections ?? [], 'reflections')
  if (records.journal) tx.objectStore(META).put(records.journal, 'journal')
  // Badges earned by the board that is coming in are not announced again.
  if (records.badges) tx.objectStore(META).put(records.badges, 'badges')
  if (records.archives) {
    tx.objectStore(ARCHIVES).clear()
    for (const archive of records.archives) tx.objectStore(ARCHIVES).put(archive)
  }
  tx.objectStore(META).put(true, 'onboarded')
  tx.objectStore(META).put({ version: SCHEMA_VERSION } satisfies SchemaMeta, 'schema')
}

/* ---------- Device sync (DB9) ---------- */

/**
 * This device's sync settings, the meta record "sync": the key (a non-extractable
 * CryptoKey, so it can be used but never read back), the other devices heard from, and
 * each goal's fingerprint at the last sync. Never in backups.
 */
export type SyncRecord = {
  key: CryptoKey
  group: string
  device: { id: string, name: string }
  devices: Device[]
  /** Devices removed here or on another device: never listed again. */
  removed: string[]
  base: Record<string, string>
  /** This device's goals as it last sent them; absent in records from before it was added. */
  sent?: Record<string, string>
  exportedAt: number | null
  importedAt: number | null
}
function isSyncRecord(v: unknown): v is SyncRecord {
  return isObject(v) && typeof CryptoKey !== 'undefined' && v.key instanceof CryptoKey && typeof v.group === 'string'
    && isObject(v.device) && typeof v.device.id === 'string' && typeof v.device.name === 'string'
    && Array.isArray(v.devices) && Array.isArray(v.removed) && isObject(v.base)
}
export async function readSync(db: IDBDatabase): Promise<SyncRecord | null> {
  const value = await request(db.transaction(META).objectStore(META).get('sync'))
  return isSyncRecord(value) ? value : null
}
export async function writeSync(db: IDBDatabase, record: SyncRecord | null): Promise<void> {
  const tx = db.transaction(META, 'readwrite')
  const done = committed(tx)
  if (record) tx.objectStore(META).put(record, 'sync'); else tx.objectStore(META).delete('sync')
  await done
}

/* ---------- Voice notes (RA09) ---------- */

/** Recordings are meta records "voice:<id>": on this device only, never in backups or sync. */
const voiceKey = (id: string) => 'voice:' + id
export async function putVoice(db: IDBDatabase, id: string, blob: Blob): Promise<void> {
  const tx = db.transaction(META, 'readwrite')
  const done = committed(tx)
  tx.objectStore(META).put(blob, voiceKey(id))
  await done
}
export async function readVoice(db: IDBDatabase, id: string): Promise<Blob | null> {
  const value = await request(db.transaction(META).objectStore(META).get(voiceKey(id)))
  return value instanceof Blob ? value : null
}
export async function deleteVoice(db: IDBDatabase, id: string): Promise<void> {
  const tx = db.transaction(META, 'readwrite')
  const done = committed(tx)
  tx.objectStore(META).delete(voiceKey(id))
  await done
}

/* ---------- Archived boards (DB11) ---------- */

/** A finished board kept read-only: goals without notes, reflections and its own photo copies. */
export type Archive = {
  id: string
  name: string
  archivedAt: number
  goals: Goal[]
  reflections: Reflection[]
  photos: { id: string, blob: Blob }[]
}
export const ARCHIVE_LIMIT = 10

export function isArchive(value: unknown): value is Archive {
  if (typeof value !== 'object' || value === null) return false
  const a = value as Record<string, unknown>
  if (typeof a.id !== 'string' || !/^[a-z0-9-]{1,64}$/i.test(a.id) || typeof a.name !== 'string' || !a.name.trim() || a.name.length > 60) return false
  if (typeof a.archivedAt !== 'number' || !isBoard(a.goals) || !isReflections(a.reflections) || !Array.isArray(a.photos)) return false
  const photos = a.photos as { id?: unknown, blob?: unknown }[]
  if (!photos.every(p => typeof p?.id === 'string' && p.blob instanceof Blob)) return false
  // Every photo it shows is its own copy, and no goal keeps notes.
  const ids = new Set(photos.map(p => p.id as string))
  return [...referencedPhotos(a.goals as Goal[], reflectionPhotos(a.reflections as Reflection[]))].every(id => ids.has(id))
    && (a.goals as Goal[]).every(g => g.notes === '')
}

/** Every archive, newest first. Damaged ones are left out. */
export async function listArchives(db: IDBDatabase): Promise<Archive[]> {
  const all = await request(db.transaction(ARCHIVES).objectStore(ARCHIVES).getAll()) as unknown[]
  return all.filter(isArchive).sort((a, b) => b.archivedAt - a.archivedAt)
}

export async function deleteArchive(db: IDBDatabase, id: string): Promise<void> {
  const tx = db.transaction(ARCHIVES, 'readwrite')
  const done = committed(tx)
  tx.objectStore(ARCHIVES).delete(id)
  await done
}

/** Deletes everything this app stores in IndexedDB, including the version 1 rescue copy. */
export async function wipe(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(ALL_STORES, 'readwrite')
  const done = committed(tx)
  for (const name of ALL_STORES) tx.objectStore(name).clear()
  await done
}

/** Counts for the privacy panel. */
export async function inventory(db: IDBDatabase): Promise<{ goals: number, milestones: number, notes: number, photos: number, photoBytes: number, rescue: number }> {
  const tx = db.transaction(ALL_STORES)
  const [goals, milestones, notes, photos, legacyKeys] = await Promise.all([
    request(tx.objectStore(GOALS).count()), request(tx.objectStore(MILESTONES).count()),
    request(tx.objectStore(NOTES).count()), request(tx.objectStore(PHOTOS).getAll()) as Promise<PhotoRecord[]>,
    request(tx.objectStore(LEGACY).getAllKeys()),
  ])
  return { goals, milestones, notes, photos: photos.length, photoBytes: photos.reduce((n, p) => n + (p.blob?.size ?? 0), 0), rescue: legacyKeys.length }
}

/* ---------- Change history (RB05) ---------- */

/** An earlier version of one goal's caption, photo description, crop and milestones. */
export type HistoryEntry = {
  id: string
  goalId: string
  at: number
  title: string
  alt: string
  x: number
  y: number
  milestones: Goal['milestones']
}

/** Adds a version and prunes that goal's oldest versions beyond HISTORY_PER_GOAL, in one transaction. */
export async function addHistory(db: IDBDatabase, entry: HistoryEntry): Promise<void> {
  const tx = db.transaction(HISTORY, 'readwrite')
  const done = committed(tx)
  const history = tx.objectStore(HISTORY)
  history.put(entry)
  const all = history.index('goalId').getAll(entry.goalId)
  all.onsuccess = () => abortOnThrow(tx, () => {
    const versions = (all.result as HistoryEntry[]).sort((a, b) => b.at - a.at)
    for (const old of versions.slice(HISTORY_PER_GOAL)) history.delete(old.id)
  })
  await done
}

/** A goal's earlier versions, newest first. */
export async function listHistory(db: IDBDatabase, goalId: string): Promise<HistoryEntry[]> {
  const entries = await request(db.transaction(HISTORY).objectStore(HISTORY).index('goalId').getAll(goalId)) as HistoryEntry[]
  return entries.sort((a, b) => b.at - a.at)
}

export type { Settings }
