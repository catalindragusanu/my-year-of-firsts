/*
  App lock and encrypted notes (P2): the cryptography, with no DOM and no storage.

  Keys
  - One random note key (AES-GCM, 256 bit) encrypts every note.
  - It is stored only wrapped (AES-KW): once under a key derived from the passphrase and
    once under a key derived from a recovery code shown a single time. A wrong passphrase
    fails AES-KW's integrity check, so nothing about it is stored.
  - Derivation is PBKDF2-SHA-256, 600 000 iterations, with a random 16-byte salt each.
  - Unwrapped for daily use, the note key is not extractable, and it lives only in memory:
    locking drops it.

  Notes
  - Each note is sealed with AES-GCM under a fresh 12-byte IV, with its goal's id as
    additional data, so a sealed note cannot be moved to another goal.

  Recovery
  - The recovery code (25 letters and digits, about 125 bits) unwraps the note key when
    the passphrase is forgotten; the person then sets a new passphrase. Without either,
    encrypted notes cannot be read by anyone, this app included.
*/

export const ITERATIONS = 600_000
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O or 1/I: easy to copy by hand

export type Wrapped = { salt: string, iterations: number, key: string }

/** What is stored about the lock: never a passphrase, a code or an unwrapped key. */
export type LockRecord = {
  v: 1
  /** Notes are stored encrypted. */
  notes: boolean
  /** The board asks for the passphrase when it opens and after `idleMinutes` idle. */
  screen: boolean
  idleMinutes: number
  passphrase: Wrapped
  recovery: Wrapped
}

export type Sealed = { iv: string, data: string }

export const IDLE_CHOICES = [1, 5, 15, 30] as const
export const MIN_PASSPHRASE = 12

const subtle = () => globalThis.crypto.subtle
const bytes = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n))
const text = new TextEncoder()

export function toBase64(data: ArrayBuffer | Uint8Array): string {
  const view = data instanceof Uint8Array ? data : new Uint8Array(data)
  let out = ''
  for (const b of view) out += String.fromCharCode(b)
  return btoa(out)
}
export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const raw = atob(value)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

/** A new recovery code, shown as five groups of five. */
export function recoveryCode(): string {
  const random = bytes(25)
  const chars = Array.from(random, b => ALPHABET[b % ALPHABET.length])
  return [0, 5, 10, 15, 20].map(i => chars.slice(i, i + 5).join('')).join('-')
}
/** Accepts a code typed with spaces, dashes or lower case. */
export const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '')

async function wrappingKey(secret: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', text.encode(secret), 'PBKDF2', false, ['deriveKey'])
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-KW', length: 256 }, false, ['wrapKey', 'unwrapKey'])
}

async function wrap(noteKey: CryptoKey, secret: string, iterations: number): Promise<Wrapped> {
  const salt = bytes(16)
  const kek = await wrappingKey(secret, salt, iterations)
  return { salt: toBase64(salt), iterations, key: toBase64(await subtle().wrapKey('raw', noteKey, kek, 'AES-KW')) }
}

/** Unwraps the note key, or returns null when the passphrase or code is wrong. */
async function unwrap(wrapped: Wrapped, secret: string, extractable: boolean): Promise<CryptoKey | null> {
  try {
    const kek = await wrappingKey(secret, fromBase64(wrapped.salt), wrapped.iterations)
    return await subtle().unwrapKey('raw', fromBase64(wrapped.key), kek, 'AES-KW', { name: 'AES-GCM', length: 256 }, extractable, ['encrypt', 'decrypt'])
  } catch {
    return null
  }
}

/**
 * Creates a lock: a new note key wrapped under the passphrase and a new recovery code.
 * The code is returned once, to show; it is not kept anywhere.
 */
export async function createLock(passphrase: string, options: { notes: boolean, screen: boolean, idleMinutes: number }, iterations = ITERATIONS):
  Promise<{ record: LockRecord, key: CryptoKey, code: string }> {
  const code = recoveryCode()
  const noteKey = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
  const [p, r] = await Promise.all([wrap(noteKey, passphrase, iterations), wrap(noteKey, normalizeCode(code), iterations)])
  const record: LockRecord = { v: 1, ...options, passphrase: p, recovery: r }
  // The extractable copy is dropped here; daily use gets a non-extractable one.
  const key = (await unwrap(p, passphrase, false))!
  return { record, key, code }
}

/** The note key for daily use, or null for a wrong passphrase. */
export const unlock = (record: LockRecord, passphrase: string) => unwrap(record.passphrase, passphrase, false)

/** The note key from the recovery code, or null for a wrong code. */
export const unlockWithCode = (record: LockRecord, code: string) => unwrap(record.recovery, normalizeCode(code), false)

/**
 * A new passphrase for the same note key, proven by the current passphrase or the
 * recovery code. Returns null if that proof is wrong. Notes need no re-encryption.
 */
export async function changePassphrase(record: LockRecord, proof: { passphrase: string } | { code: string }, next: string, iterations = Math.max(ITERATIONS, record.passphrase.iterations)):
  Promise<LockRecord | null> {
  const key = 'passphrase' in proof
    ? await unwrap(record.passphrase, proof.passphrase, true)
    : await unwrap(record.recovery, normalizeCode(proof.code), true)
  if (!key) return null
  return { ...record, passphrase: await wrap(key, next, iterations) }
}

/** Encrypts a note for one goal. */
export async function seal(key: CryptoKey, goalId: string, note: string): Promise<Sealed> {
  const iv = bytes(12)
  const data = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(goalId) }, key, text.encode(note))
  return { iv: toBase64(iv), data: toBase64(data) }
}

/** Decrypts a note; throws if it was changed, moved to another goal or sealed with another key. */
export async function open(key: CryptoKey, goalId: string, sealed: Sealed): Promise<string> {
  const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64(sealed.iv), additionalData: text.encode(goalId) }, key, fromBase64(sealed.data))
  return new TextDecoder().decode(plain)
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
const isWrapped = (w: unknown): w is Wrapped => {
  const v = w as Wrapped
  return typeof v === 'object' && v !== null && typeof v.salt === 'string' && BASE64.test(v.salt) && typeof v.key === 'string' && BASE64.test(v.key)
    && Number.isInteger(v.iterations) && v.iterations >= 100_000 && v.iterations <= 10_000_000
}
export function isLockRecord(value: unknown): value is LockRecord {
  const v = value as LockRecord
  return typeof v === 'object' && v !== null && v.v === 1 && typeof v.notes === 'boolean' && typeof v.screen === 'boolean'
    && (v.notes || v.screen) && (IDLE_CHOICES as readonly number[]).includes(v.idleMinutes)
    && isWrapped(v.passphrase) && isWrapped(v.recovery)
}
export function isSealed(value: unknown): value is Sealed {
  const v = value as Sealed
  if (typeof v !== 'object' || v === null || typeof v.iv !== 'string' || !BASE64.test(v.iv)
    || typeof v.data !== 'string' || !BASE64.test(v.data) || v.data.length > 16_000) return false
  try { return fromBase64(v.iv).length === 12 && fromBase64(v.data).length >= 16 } catch { return false } // atob rejects some strings the pattern allows
}

/*
  Passphrase-protected backups (RP05). The whole backup file is sealed with AES-GCM under
  a key derived from a passphrase chosen for that backup (PBKDF2-SHA-256, a fresh salt).
  The format name is the additional data, so the header cannot be swapped. A wrong
  passphrase fails AES-GCM's check: nothing of the backup is decrypted or shown.
*/
export const PROTECTED_FORMAT = 'vision-board-protected-backup'
/** A hostile file could ask for far more work than this, stalling the tab. */
const MAX_BACKUP_ITERATIONS = 2_000_000
export type ProtectedBackup = { format: typeof PROTECTED_FORMAT, version: 1, salt: string, iterations: number, iv: string, data: string }

async function backupKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  // NFC, so the same typed passphrase opens the backup on any device or keyboard.
  const base = await subtle().importKey('raw', text.encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveKey'])
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function protectBackup(plain: string, passphrase: string, iterations = ITERATIONS): Promise<string> {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error(`A backup passphrase needs at least ${MIN_PASSPHRASE} characters.`)
  const salt = bytes(16), iv = bytes(12)
  const key = await backupKey(passphrase, salt, iterations)
  const data = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(PROTECTED_FORMAT) }, key, text.encode(plain))
  const file: ProtectedBackup = { format: PROTECTED_FORMAT, version: 1, salt: toBase64(salt), iterations, iv: toBase64(iv), data: toBase64(data) }
  return JSON.stringify(file)
}

/** Reads the header of a protected backup, or null if `content` is not one. */
export function protectedHeader(content: string): ProtectedBackup | null {
  if (!content.startsWith('{"format":"' + PROTECTED_FORMAT + '"')) return null
  try {
    const value = JSON.parse(content) as Record<string, unknown>
    const ok = value.format === PROTECTED_FORMAT && value.version === 1 && typeof value.salt === 'string' && typeof value.iv === 'string'
      && typeof value.data === 'string' && Number.isInteger(value.iterations) && (value.iterations as number) >= 100_000 && (value.iterations as number) <= MAX_BACKUP_ITERATIONS
    return ok ? value as ProtectedBackup : null
  } catch { return null }
}

/** The backup text, or null when the passphrase is wrong or the file was changed. */
export async function openBackup(file: ProtectedBackup, passphrase: string): Promise<string | null> {
  try {
    const key = await backupKey(passphrase, fromBase64(file.salt), file.iterations)
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64(file.iv), additionalData: text.encode(PROTECTED_FORMAT) }, key, fromBase64(file.data))
    return new TextDecoder().decode(plain)
  } catch { return null }
}
