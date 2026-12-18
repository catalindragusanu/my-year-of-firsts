/*
  Optional encrypted device sync (DB9), with no account and no server. You carry a sync
  file between your devices yourself (a cloud folder, a USB stick, an email to yourself);
  whoever stores or carries it sees only ciphertext.

  Design
  - Pairing: the first device makes a random 256-bit key and shows it once as a sync code
    (Crockford base32 with a two-byte checksum, so a typo is caught). Each device keeps the
    key as a non-extractable CryptoKey in IndexedDB. The code is also the recovery key: with
    it and the latest sync file, a new device can rebuild the board.
  - Files: AES-256-GCM over the payload, with the format name and the group (a fingerprint
    of the key) as additional data, so neither can be swapped. The group says which code a
    file needs; nothing else in the file is readable. File names hold only a date.
  - Content: the board in the backup format, so the receiving device validates it exactly
    like a backup before anything is shown. Notes, voice recordings, archives and settings
    are never in a sync file: they stay on each device.
  - Conflicts: each device remembers the other side's goals from the last file it opened
    (`base`) and its own goals as it last sent them (`sent`). A goal that matches either on
    one side has changed only on the other, which wins; a goal changed on both, or deleted on
    one side and changed on the other, is a conflict you decide. A goal missing from a file
    counts as deleted there only if an earlier file from there had it: making a file never
    proves the other device received it. Reflections keep the newer edit of
    each month; moods, sessions and snapshots are combined.
  - Removing a device makes a new key (and so a new code). Files made after that cannot be
    opened with the old code; your other devices join again with the new code.
*/
import type { Goal, Reflection } from './model'
import { LIMITS } from './validate'

export const SYNC_FORMAT = 'vision-board-sync'
export const SYNC_EXTENSION = '.vsync'

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const KEY_BYTES = 32, CHECK_BYTES = 2
const subtle = () => crypto.subtle
const encoder = new TextEncoder()

function toBase32(bytes: Uint8Array): string {
  let bits = 0, value = 0, out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5 }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}
function fromBase32(text: string): Uint8Array | null {
  let bits = 0, value = 0
  const out: number[] = []
  for (const ch of text) {
    const n = ALPHABET.indexOf(ch)
    if (n < 0) return null
    value = ((value << 5) | n) & 0xffff; bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  return new Uint8Array(out)
}
const toBase64 = (bytes: Uint8Array) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s) }
const fromBase64 = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0))
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
const digest = async (bytes: Uint8Array) => new Uint8Array(await subtle().digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))

/** Letters people confuse are read as the digits Crockford base32 means. */
export const normalizeSyncCode = (code: string) => code.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '')
/** The code in groups of five, for reading aloud or writing down. */
export const groupCode = (code: string) => normalizeSyncCode(code).match(/.{1,5}/g)?.join('-') ?? ''

/** A new sync code: 32 random bytes and a two-byte checksum. */
export async function newSyncCode(): Promise<string> {
  const raw = crypto.getRandomValues(new Uint8Array(KEY_BYTES))
  const check = (await digest(raw)).slice(0, CHECK_BYTES)
  const all = new Uint8Array(KEY_BYTES + CHECK_BYTES); all.set(raw); all.set(check, KEY_BYTES)
  return groupCode(toBase32(all))
}

export type SyncKey = { key: CryptoKey, group: string }

/** The key a code stands for, or null when the code is mistyped. */
export async function keyFromCode(code: string): Promise<SyncKey | null> {
  const all = fromBase32(normalizeSyncCode(code))
  if (!all || all.length !== KEY_BYTES + CHECK_BYTES) return null
  const raw = all.slice(0, KEY_BYTES)
  const hash = await digest(raw)
  if (hash[0] !== all[KEY_BYTES] || hash[1] !== all[KEY_BYTES + 1]) return null
  // Not extractable: once stored, the key can be used but never read back out.
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
  return { key, group: hex(hash.slice(2, 10)) }
}

export type SyncFile = { format: typeof SYNC_FORMAT, version: 1, group: string, iv: string, data: string }
const aad = (group: string) => encoder.encode(SYNC_FORMAT + ':' + group)

export async function sealSync(sync: SyncKey, payload: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad(sync.group) }, sync.key, encoder.encode(payload)))
  const file: SyncFile = { format: SYNC_FORMAT, version: 1, group: sync.group, iv: toBase64(iv), data: toBase64(data) }
  return JSON.stringify(file)
}

/** The header of a sync file, or null if `text` is not one. */
export function syncHeader(text: string): SyncFile | null {
  if (!text.startsWith('{"format":"' + SYNC_FORMAT + '"')) return null
  try {
    const v = JSON.parse(text) as Record<string, unknown>
    return v.format === SYNC_FORMAT && v.version === 1 && typeof v.group === 'string' && /^[0-9a-f]{16}$/.test(v.group)
      && typeof v.iv === 'string' && typeof v.data === 'string' ? v as SyncFile : null
  } catch { return null }
}

/** The payload, or null when the key is not the one the file was made with or it was changed. */
export async function openSync(sync: SyncKey, file: SyncFile): Promise<string | null> {
  if (file.group !== sync.group) return null
  try {
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64(file.iv), additionalData: aad(file.group) }, sync.key, fromBase64(file.data))
    return new TextDecoder().decode(plain)
  } catch { return null }
}

/* ---------- What a sync file carries ---------- */

export type Device = { id: string, name: string, seen: number }
export const DEVICE_NAME_MAX = 40
/** The decrypted payload: who made it, when, the devices it knows or removed, and the board as backup JSON. */
export type SyncPayload = { from: { id: string, name: string }, at: number, devices: Device[], removed: string[], board: string }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isDevice = (v: unknown): v is Device => isObject(v) && typeof v.id === 'string' && /^[a-z0-9-]{1,64}$/i.test(v.id)
  && typeof v.name === 'string' && v.name.length <= DEVICE_NAME_MAX && typeof v.seen === 'number' && Number.isFinite(v.seen) && v.seen >= 0 && v.seen <= 8.64e15

export function parsePayload(text: string): SyncPayload | null {
  try {
    const v = JSON.parse(text) as unknown
    if (!isObject(v) || !isObject(v.from) || typeof v.at !== 'number' || !Number.isFinite(v.at) || v.at <= 0 || v.at > 8.64e15 || typeof v.board !== 'string' || !Array.isArray(v.devices)) return null
    const from = v.from
    if (!isDevice({ ...from, seen: 1 })) return null
    if (v.devices.length > 50 || !v.devices.every(isDevice)) return null
    const removed = Array.isArray(v.removed) ? v.removed.filter((id): id is string => typeof id === 'string' && /^[a-z0-9-]{1,64}$/i.test(id)).slice(0, 50) : []
    return { from: { id: from.id as string, name: from.name as string }, at: v.at, devices: v.devices, removed, board: v.board }
  } catch { return null }
}

/** The device list after hearing from `from`, newest sighting kept, removed devices left out. */
export function knownDevices(mine: readonly Device[], theirs: readonly Device[], from: { id: string, name: string }, at: number, self: string, removed: readonly string[] = []): Device[] {
  const map = new Map<string, Device>()
  for (const d of [...mine, ...theirs, { ...from, seen: at }]) {
    if (d.id === self || removed.includes(d.id)) continue
    const had = map.get(d.id)
    if (!had || d.seen > had.seen) map.set(d.id, { ...d })
  }
  return [...map.values()].sort((a, b) => b.seen - a.seen).slice(0, 50)
}

/* ---------- Merging ---------- */

/** A stable fingerprint of a goal as synced: notes and edit times are left out. */
export function goalHash(goal: Goal): string {
  const { notes: _notes, createdAt: _c, updatedAt: _u, ...rest } = goal
  const canonical = (v: unknown): string => Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
    : isObject(v) ? `{${Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',')}}` : JSON.stringify(v) ?? 'null'
  // cyrb53: a quick 53-bit string hash; this only compares versions of the same goal.
  const s = canonical(rest)
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677) }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}
export const hashes = (goals: readonly Goal[]): Record<string, string> => Object.fromEntries(goals.map(g => [g.id, goalHash(g)]))

export type ConflictKind = 'both' | 'deletedHere' | 'deletedThere'
export type Conflict = { id: string, kind: ConflictKind, mine: Goal | null, theirs: Goal | null }
export type Choice = 'mine' | 'theirs'
export type MergePlan = { added: string[], updated: string[], removed: string[], conflicts: Conflict[] }

/**
 * What a sync file would change here, before anything is chosen or saved. `base` holds the
 * goals in the last file opened here, `sent` this device's goals in the last file it made.
 */
export function planMerge(local: readonly Goal[], remote: readonly Goal[], base: Readonly<Record<string, string>>, sent: Readonly<Record<string, string>> = {}): MergePlan {
  const plan: MergePlan = { added: [], updated: [], removed: [], conflicts: [] }
  const theirs = new Map(remote.map(g => [g.id, g]))
  const ours = new Map(local.map(g => [g.id, g]))
  for (const mine of local) {
    const other = theirs.get(mine.id), was = base[mine.id], lh = goalHash(mine)
    const known = (h: string) => h === was || h === sent[mine.id]
    if (other) {
      const rh = goalHash(other)
      if (lh === rh || known(rh)) continue
      if (known(lh)) plan.updated.push(mine.id)
      else plan.conflicts.push({ id: mine.id, kind: 'both', mine, theirs: other })
    } else if (was !== undefined) {
      // Deleted on the other device after the last sync.
      if (lh === was) plan.removed.push(mine.id)
      else plan.conflicts.push({ id: mine.id, kind: 'deletedThere', mine, theirs: null })
    }
  }
  for (const other of remote) {
    if (ours.has(other.id)) continue
    const was = base[other.id] ?? sent[other.id]
    if (was === undefined) plan.added.push(other.id)
    // Deleted here after the last sync: it stays deleted unless it was changed there.
    else if (goalHash(other) !== base[other.id] && goalHash(other) !== sent[other.id]) plan.conflicts.push({ id: other.id, kind: 'deletedHere', mine: null, theirs: other })
  }
  return plan
}

/**
 * The board after the sync: this device's order, with goals taken from the other device in
 * place and new goals after them. Notes always stay this device's. Goals beyond the board's
 * limit are left out and listed in `overflow`.
 */
export function applyPlan(local: readonly Goal[], remote: readonly Goal[], plan: MergePlan, choices: Readonly<Record<string, Choice>>, replace = false): { goals: Goal[], overflow: Goal[] } {
  const theirs = new Map(remote.map(g => [g.id, g]))
  const notes = new Map(local.map(g => [g.id, g.notes]))
  const take = (g: Goal): Goal => ({ ...g, notes: notes.get(g.id) ?? '' })
  if (replace) return { goals: remote.slice(0, LIMITS.goals).map(take), overflow: remote.slice(LIMITS.goals) }
  const choice = (id: string): Choice => choices[id] ?? 'mine'
  const conflict = new Map(plan.conflicts.map(c => [c.id, c]))
  const out: Goal[] = []
  for (const mine of local) {
    if (plan.removed.includes(mine.id)) continue
    const c = conflict.get(mine.id)
    if (c?.kind === 'deletedThere' && choice(mine.id) === 'theirs') continue
    const useTheirs = plan.updated.includes(mine.id) || (c?.kind === 'both' && choice(mine.id) === 'theirs')
    out.push(useTheirs ? take(theirs.get(mine.id)!) : mine)
  }
  for (const other of remote) {
    const c = conflict.get(other.id)
    if (plan.added.includes(other.id) || (c?.kind === 'deletedHere' && choice(other.id) === 'theirs')) out.push(take(other))
  }
  return { goals: out.slice(0, LIMITS.goals), overflow: out.slice(LIMITS.goals) }
}

/** Reflections: one per month, the more recent edit kept. */
export function mergeReflections(mine: readonly Reflection[], theirs: readonly Reflection[]): Reflection[] {
  const map = new Map(mine.map(r => [r.month, r]))
  for (const r of theirs) {
    const had = map.get(r.month)
    if (!had || (r.updatedAt ?? 0) > (had.updatedAt ?? 0)) map.set(r.month, r)
  }
  return [...map.values()].sort((a, b) => a.month.localeCompare(b.month)).slice(-LIMITS.reflections)
}
