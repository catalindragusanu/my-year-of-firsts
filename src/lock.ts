import './lock.css'
import { holdOpen } from './overlays'
import { coverTitle, uncoverTitle } from './title'
import type { Snapshot } from './db'
import { readLock, readNotes, writeLock } from './db'
import type { Goal } from './model'
import type { NoteRecord } from './schema'
import {
  changePassphrase, createLock, IDLE_CHOICES, MIN_PASSPHRASE, open, seal, unlock,
  type LockRecord,
} from './vault'

/*
  App lock and encrypted notes (P2): what the app does with the vault.

  Two separate protections share one passphrase:
  - Note encryption: notes are stored sealed. Without the passphrase they cannot be read,
    even from the browser's storage or a backup file.
  - Screen lock: the board asks for the passphrase when it opens and after a time away.
    It hides the board from someone at the screen; it does not encrypt anything itself.

  While the note key is in memory the notes are readable and editable. Locking, by hand or
  after the idle time, drops the key, removes every note from memory and clears undo.
  Locked notes are never written: other edits leave their stored records untouched.
*/

export type LockHost = {
  db: () => IDBDatabase | undefined
  goals: () => Goal[]
  /** Puts notes into the board in memory without recording a change or a save. */
  setNotes: (notes: Map<string, string>) => void
  /** Saves these goals' notes through the normal queue (which seals them). */
  saveNotes: (ids: string[]) => void
  /** Waits for writes in progress. */
  settled: () => Promise<void>
  /** Re-reads the board, e.g. after another tab changed the lock. */
  reload: () => Promise<void>
  /** This tab wrote a lock change: tell other tabs and drop any plain-text stash. */
  lockChanged: () => void
  /** Deletes every goal, photo and note: the way out of a forgotten screen lock. */
  wipeAll: () => Promise<void>
  forgetUndo: () => void
  /** The lock state changed: redraw what shows notes or lock controls. */
  changed: () => void
  notice: (message: string) => void
}

let host: LockHost
let record: LockRecord | null = null
let key: CryptoKey | null = null
/** The newest sealed record per goal, and the text it holds (null once locked). */
const sealed = new Map<string, { text: string | null, note: NoteRecord | null }>()
/** Sealed notes that could not be opened with this key: never overwritten. */
const unreadable = new Set<string>()
let failures = 0
let waitUntil = 0
let lastActivity = Date.now()
let idleTimer = 0

export const lockRecord = () => record
export const encrypting = () => !!record?.notes
/** Notes cannot be read or edited now. */
export const notesLocked = (goalId?: string) => !!record?.notes && (!key || (goalId !== undefined && unreadable.has(goalId)))
export const unlocked = () => !!key
export const screenUp = () => !!document.querySelector('dialog.lock-screen[open]')

/**
 * The note record to store for a goal (db.ts Snapshot.note). Plain text only when notes
 * are not encrypted; 'keep' when this tab cannot seal it, so nothing is lost or exposed.
 */
export function noteFor(goal: Goal): NoteRecord | null | 'keep' {
  if (!record?.notes) return goal.notes ? { goalId: goal.id, text: goal.notes, updatedAt: goal.updatedAt } : null
  if (unreadable.has(goal.id)) return 'keep'
  const entry = sealed.get(goal.id)
  if (!key) return entry ? entry.note : 'keep'
  if (!goal.notes) return null
  return entry && entry.text === goal.notes ? entry.note : 'keep'
}

async function sealGoal(goal: Goal): Promise<void> {
  if (!key || unreadable.has(goal.id)) return
  if (!goal.notes) { sealed.set(goal.id, { text: '', note: null }); return }
  if (sealed.get(goal.id)?.text === goal.notes) return
  const note: NoteRecord = { goalId: goal.id, text: '', updatedAt: goal.updatedAt, sealed: await seal(key, goal.id, goal.notes) }
  sealed.set(goal.id, { text: goal.notes, note })
}

/**
 * Runs before every write (BoardStore prepare). It follows a lock changed in another tab
 * first, then seals the notes of the snapshot that is about to be written.
 */
export async function prepare(now: Snapshot): Promise<Snapshot> {
  const db = host.db()
  if (db && !changing) {
    const stored = await readLock(db)
    if (!changing && JSON.stringify(stored) !== JSON.stringify(record)) {
      await adopt(stored)
      // Only the notes follow the stored lock; other unsaved edits in this snapshot stay.
      const notes = new Map(host.goals().map(g => [g.id, g.notes]))
      return { ...now, goals: now.goals.map(g => notes.has(g.id) ? { ...g, notes: notes.get(g.id)! } : g), note: noteFor }
    }
  }
  if (record?.notes && key) for (const goal of now.goals) await sealGoal(goal)
  return { ...now, note: noteFor }
}

/** True while this tab writes a lock change, so prepare does not mistake it for another tab's. */
let changing = false
async function changeLock<T>(run: () => Promise<T>): Promise<T> {
  changing = true
  try { return await run() } finally { changing = false; host.lockChanged() }
}

/** Follows the stored lock if another tab changed it; called when that tab says so. */
export async function followStoredLock(): Promise<void> {
  const db = host?.db()
  if (!db || changing) return
  const stored = await readLock(db)
  if (JSON.stringify(stored) !== JSON.stringify(record)) await adopt(stored)
}

/**
 * Takes on a lock set, changed or removed elsewhere: this tab starts locked. Notes are
 * taken from storage only when they are stored as plain text now.
 */
async function adopt(stored: LockRecord | null): Promise<void> {
  const had = record
  record = stored
  if (key) purge()
  key = null
  sealed.clear(); unreadable.clear()
  const db = host.db()
  if (!stored?.notes && db) {
    const notes = new Map<string, string>()
    for (const note of await readNotes(db)) if (!note.sealed) notes.set(note.goalId, note.text)
    host.setNotes(notes)
  }
  if (stored && !had) host.notice('The lock was turned on in another tab. Unlock here to read your notes.')
  host.changed()
  if (stored?.screen) showLockScreen()
}

/** Connects the lock to the board; called once, before anything is saved. */
export function bindLock(h: LockHost): void { host = h }

/** Reads the stored lock when the board opens and after a restore. */
export async function initLock(): Promise<void> {
  const db = host.db()
  record = db ? await readLock(db) : null
  key = null
  sealed.clear(); unreadable.clear()
  watchIdle()
  if (record?.screen) showLockScreen()
  host.changed()
}

/** Forgets everything after all data was deleted. */
export function resetLock(): void {
  record = null; key = null; sealed.clear(); unreadable.clear()
  document.querySelector<HTMLDialogElement>('dialog.lock-screen')?.close()
}

/** Removes every note from memory and drops the key. */
function purge(): void {
  host.setNotes(new Map(host.goals().filter(g => g.notes).map(g => [g.id, ''])))
  for (const entry of sealed.values()) entry.text = null
  host.forgetUndo()
}

/** Locks now: unsaved notes are sealed and saved first, then the key is dropped. */
export async function lockNow(reason: 'idle' | 'manual' = 'manual'): Promise<void> {
  const rec = record
  if (!rec || !key) return
  if (rec.notes) {
    for (const goal of host.goals()) await sealGoal(goal)
    await host.settled()
    // Typing that arrived while waiting is sealed too, so the newest text is kept.
    for (const goal of host.goals()) await sealGoal(goal)
    host.saveNotes(host.goals().filter(g => g.notes).map(g => g.id))
    await host.settled()
  }
  if (record !== rec || !key) return // the lock changed meanwhile
  key = null
  purge()
  host.changed()
  if (rec.screen) showLockScreen()
  host.notice(reason === 'idle' ? 'Locked after a time away.' : rec.notes ? 'Locked. Your notes are encrypted.' : 'Locked.')
}

/** Opens the notes and the screen with a key that has just been unwrapped. */
async function accept(next: CryptoKey): Promise<number> {
  key = next
  failures = 0
  lastActivity = Date.now()
  const db = host.db()
  const opened = db ? await refreshNotes() : 0
  host.forgetUndo()
  host.changed()
  return opened
}

/**
 * Decrypts the stored notes into the board in memory while unlocked, e.g. after reading
 * the board again. Returns how many were opened.
 */
export async function refreshNotes(): Promise<number> {
  const db = host?.db()
  if (!record?.notes || !key || !db) return 0
  const notes = new Map<string, string>()
  const plain: string[] = []
  unreadable.clear()
  for (const note of await readNotes(db)) {
    if (!note.sealed) { if (note.text) plain.push(note.goalId); continue }
    try {
      const text = await open(key, note.goalId, note.sealed)
      notes.set(note.goalId, text)
      sealed.set(note.goalId, { text, note })
    } catch { unreadable.add(note.goalId) }
  }
  host.setNotes(notes)
  // Notes left in plain text, e.g. by a tab closed mid-change, are sealed now.
  if (plain.length) host.saveNotes(plain)
  return notes.size
}

/* ---------- Dialogs ---------- */

function el<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text) node.textContent = text
  parent.append(node)
  return node
}
function field(parent: HTMLElement, label: string, autocomplete: AutoFill, hint = ''): HTMLInputElement {
  const wrap = el(parent, 'label', '', 'lock-field')
  el(wrap, 'span', label)
  const input = el(wrap, 'input')
  input.type = 'password'
  input.autocomplete = autocomplete
  input.spellcheck = false
  if (hint) { const note = el(parent, 'small', hint, 'lock-hint'); note.id = 'hint-' + Math.random().toString(36).slice(2); input.setAttribute('aria-describedby', note.id) }
  return input
}
function button(parent: HTMLElement, text: string, cls = ''): HTMLButtonElement {
  const b = el(parent, 'button', text, cls)
  b.type = 'button'
  return b
}
function modal(cls: string, title: string): { dialog: HTMLDialogElement, body: HTMLElement, status: HTMLElement } {
  const dialog = el(document.body, 'dialog', '', 'lock-dialog ' + cls)
  const id = 'lock-title-' + Math.random().toString(36).slice(2)
  dialog.setAttribute('aria-labelledby', id)
  el(dialog, 'h2', title).id = id
  const body = el(dialog, 'div', '', 'lock-body')
  const status = el(dialog, 'p', '', 'lock-status')
  status.setAttribute('role', 'status')
  return { dialog, body, status }
}

/** A wrong passphrase costs a pause after five tries, doubling each further five. */
function throttle(status: HTMLElement): boolean {
  const wait = waitUntil - Date.now()
  if (wait > 0) { status.textContent = `Too many tries. Wait ${Math.ceil(wait / 1000)} seconds, then try again.`; return false }
  return true
}
function wrong(status: HTMLElement, what: string): void {
  failures++
  if (failures % 5 === 0) waitUntil = Date.now() + 30_000 * 2 ** (failures / 5 - 1)
  status.textContent = `That ${what} is not right. Check it and try again.`
}

/**
 * The lock screen: covers the whole board until the passphrase or recovery code is given.
 * With `cancellable`, it only unlocks notes and can be closed.
 */
export function showLockScreen(cancellable = false): void {
  if (!record || document.querySelector('dialog.lock-screen')) return
  const previous = document.activeElement as HTMLElement | null
  const screen = !cancellable
  const { dialog, body, status } = modal('lock-screen' + (screen ? ' lock-full' : ''), screen ? 'Board locked' : 'Unlock your notes')
  if (screen) { coverTitle(); document.documentElement.classList.add('curtained') }
  const form = el(body, 'form')
  const passphrase = field(form, 'Passphrase', 'current-password')
  const actions = el(form, 'div', '', 'lock-actions')
  const submit = button(actions, 'Unlock', 'lock-primary')
  submit.type = 'submit'
  if (cancellable) button(actions, 'Cancel').onclick = () => dialog.close()
  const forgot = button(body, 'Forgot your passphrase?', 'lock-link')
  let working = false
  form.onsubmit = async event => {
    event.preventDefault()
    const rec = record
    if (working || !throttle(status) || !rec) return
    working = true
    status.textContent = 'Checking…'
    try {
      const next = await unlock(rec, passphrase.value)
      if (!next) { wrong(status, 'passphrase'); passphrase.select(); return }
      passphrase.value = ''
      const opened = await accept(next)
      closing = true
      dialog.close()
      host.notice(rec.notes ? `Unlocked. ${opened} ${opened === 1 ? 'note' : 'notes'} decrypted.` : 'Unlocked.')
    } catch {
      status.textContent = 'Your notes could not be opened. Try again.'
    } finally { working = false }
  }
  let closing = !screen
  forgot.onclick = () => { closing = true; dialog.close(); showRecovery(screen) }
  if (screen) holdOpen(dialog, () => !closing)
  dialog.onclose = () => {
    if (!closing) return // holdOpen shows it again
    dialog.remove()
    if (screen) { uncoverTitle(); document.documentElement.classList.remove('curtained') }
    if (previous?.isConnected) previous.focus()
  }
  dialog.showModal()
  passphrase.focus()
}

/** Recovery code, then a new passphrase; or, with neither, start over without the notes. */
function showRecovery(screen: boolean): void {
  if (!record) return
  const { dialog, body, status } = modal('lock-screen' + (screen ? ' lock-full' : ''), 'Use your recovery code')
  if (screen) { coverTitle(); document.documentElement.classList.add('curtained') }
  el(body, 'p', 'Enter the recovery code you saved when you set your passphrase, then choose a new passphrase.')
  const form = el(body, 'form')
  const codeLabel = el(form, 'label', '', 'lock-field')
  el(codeLabel, 'span', 'Recovery code')
  const code = el(codeLabel, 'input', '', 'lock-code')
  code.autocomplete = 'off'; code.spellcheck = false
  const next = field(form, 'New passphrase', 'new-password', `At least ${MIN_PASSPHRASE} characters.`)
  const again = field(form, 'New passphrase again', 'new-password')
  const actions = el(form, 'div', '', 'lock-actions')
  const submit = button(actions, 'Unlock and save', 'lock-primary')
  submit.type = 'submit'
  const back = button(actions, 'Back')
  const lost = el(body, 'details', '', 'lock-lost')
  el(lost, 'summary', 'I have neither my passphrase nor my code')
  el(lost, 'p', record.notes
    ? 'Encrypted notes cannot be read without one of them, by anyone. You can remove the lock and delete those notes. Your goals, photos and milestones stay.'
    : 'You can remove the lock. Your goals, photos, milestones and notes stay.')
  // Without passphrase or code, a screen lock only opens onto an empty board: removing it
  // must not reveal the board it protects.
  const everything = screen && record.screen
  if (everything) lost.lastElementChild!.textContent = 'Without one of them the board cannot be opened, by anyone. You can delete everything on this board, goals, photos, milestones and notes, and start again.'
  const reset = button(lost, everything ? 'Delete everything and start again' : record.notes ? 'Delete encrypted notes and remove the lock' : 'Remove the lock', 'lock-danger')
  let working = false
  let closing = !screen
  form.onsubmit = async event => {
    event.preventDefault()
    const rec = record
    if (working || !throttle(status) || !rec) return
    if (next.value.length < MIN_PASSPHRASE) { status.textContent = `Choose a passphrase of at least ${MIN_PASSPHRASE} characters.`; next.focus(); return }
    if (next.value !== again.value) { status.textContent = 'The two new passphrases are different.'; again.focus(); return }
    working = true
    status.textContent = 'Checking…'
    try {
      const changed = await changePassphrase(rec, { code: code.value }, next.value)
      if (!changed) { wrong(status, 'recovery code'); code.select(); return }
      const db = host.db()
      if (!db) throw new Error('Storage is not available.')
      await changeLock(async () => { await writeLock(db, changed, []); record = changed })
      const key = await unlock(changed, next.value)
      next.value = again.value = code.value = ''
      if (!key) return
      await accept(key)
      closing = true
      dialog.close()
      host.notice('New passphrase saved. Your recovery code still works.')
    } catch {
      status.textContent = 'The new passphrase could not be saved. Nothing changed. Try again.'
    } finally { working = false }
  }
  confirmTwice(reset, status, everything ? 'Select again to delete everything. This cannot be undone.' : 'Select again to confirm. This cannot be undone.', async () => {
    const db = host.db()
    if (!db || !record) return
    try {
      if (everything) {
        closing = true
        dialog.close()
        await host.wipeAll()
        return
      }
      const notes = (await readNotes(db)).filter(n => n.sealed).map(n => n.goalId)
      await changeLock(async () => {
        await writeLock(db, null, [], notes)
        record = null; key = null; sealed.clear(); unreadable.clear()
      })
      await host.reload()
      closing = true
      dialog.close()
      host.changed()
      host.notice(notes.length ? 'Lock removed. Encrypted notes deleted.' : 'Lock removed.')
    } catch {
      status.textContent = 'That could not be done. Nothing changed. Try again.'
    }
  })
  back.onclick = () => { closing = true; dialog.close(); showLockScreen(!screen) }
  if (screen) holdOpen(dialog, () => !closing)
  dialog.onclose = () => {
    if (!closing) return
    dialog.remove()
    if (screen) { uncoverTitle(); document.documentElement.classList.remove('curtained') }
  }
  dialog.showModal()
  code.focus()
}

/** Settings → Privacy: turn the lock on, change it, lock now or remove it. */
export function renderLockSettings(parent: HTMLElement, closeSettings: () => void): void {
  const section = el(parent, 'div', '', 'lock-settings')
  el(section, 'h4', 'Passphrase lock')
  if (!record) {
    el(section, 'p', 'Encrypt your notes, lock the board when you are away, or both. Nothing leaves this device.')
    button(section, 'Set a passphrase…').onclick = () => { closeSettings(); showSetup() }
    return
  }
  const parts = [record.notes ? 'Notes encrypted' : '', record.screen ? `Screen locks after ${record.idleMinutes} ${record.idleMinutes === 1 ? 'minute' : 'minutes'} away` : '']
  el(section, 'p', parts.filter(Boolean).join(' · ') + (key ? '' : ' · Locked now'), 'lock-summary')
  const row = el(section, 'div', '', 'lock-actions')
  if (key) button(row, 'Lock now').onclick = () => { closeSettings(); void lockNow() }
  else button(row, 'Unlock…').onclick = () => { closeSettings(); showLockScreen(true) }
  button(row, 'Change passphrase or options…').onclick = () => { closeSettings(); showSetup() }
}

/** Sets up the lock, or changes its passphrase and options. */
export function showSetup(): void {
  const current = record
  const previous = document.activeElement as HTMLElement | null
  const { dialog, body, status } = modal('lock-setup', current ? 'Passphrase lock' : 'Set a passphrase')
  const form = el(body, 'form')
  const now = current ? field(form, 'Current passphrase', 'current-password') : null
  const next = field(form, current ? 'New passphrase (leave empty to keep it)' : 'Passphrase', 'new-password', `At least ${MIN_PASSPHRASE} characters. A few unrelated words are easy to remember and hard to guess.`)
  const again = field(form, current ? 'New passphrase again' : 'Passphrase again', 'new-password')
  const options = el(form, 'fieldset', '', 'lock-options')
  el(options, 'legend', 'Protect')
  const check = (text: string, on: boolean) => {
    const label = el(options, 'label', '', 'lock-check')
    const input = el(label, 'input'); input.type = 'checkbox'; input.checked = on
    el(label, 'span', text)
    return input
  }
  const notes = check('Encrypt my notes. Without the passphrase they cannot be read, even from a backup.', current?.notes ?? true)
  const screen = check('Lock the screen when the board opens and after a time away.', current?.screen ?? false)
  const idleLabel = el(options, 'label', '', 'lock-idle')
  el(idleLabel, 'span', 'Lock after')
  const idle = el(idleLabel, 'select')
  for (const minutes of IDLE_CHOICES) idle.add(new Option(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'} away`, String(minutes)))
  idle.value = String(current?.idleMinutes ?? 5)
  el(options, 'p', 'Away means no typing, tapping or scrolling. The time also locks encrypted notes.', 'lock-note')
  const actions = el(form, 'div', '', 'lock-actions')
  const submit = button(actions, current ? 'Save' : 'Continue', 'lock-primary')
  submit.type = 'submit'
  button(actions, 'Cancel').onclick = () => dialog.close()
  if (current) {
    const remove = button(body, 'Remove the lock…', 'lock-danger')
    confirmTwice(remove, status, 'Select again to remove the lock. Notes will be stored as plain text.', async () => {
      if (!throttle(status)) return
      try {
        const key = await unlock(current, now!.value)
        if (!key) { wrong(status, 'passphrase'); return }
        await removeLock(key)
        dialog.close()
      } catch { status.textContent = 'The lock could not be removed. Nothing changed. Try again.' }
    }, () => {
      if (now!.value) return true
      status.textContent = 'Enter your current passphrase to remove the lock.'; now!.focus(); return false
    })
  }
  let working = false
  form.onsubmit = async event => {
    event.preventDefault()
    if (working || !throttle(status)) return
    if (!notes.checked && !screen.checked) { status.textContent = 'Choose at least one thing to protect.'; return }
    if ((!current || next.value) && next.value.length < MIN_PASSPHRASE) { status.textContent = `Choose a passphrase of at least ${MIN_PASSPHRASE} characters.`; next.focus(); return }
    if (next.value !== again.value) { status.textContent = 'The two passphrases are different.'; again.focus(); return }
    const settings = { notes: notes.checked, screen: screen.checked, idleMinutes: Number(idle.value) }
    working = true
    status.textContent = current ? 'Saving…' : 'Creating your keys…'
    try {
      if (!current) {
        const made = await createLock(next.value, settings)
        next.value = again.value = ''
        dialog.close()
        showCode(made.record, made.key, made.code)
        return
      }
      const key = await unlock(current, now!.value)
      if (!key) { wrong(status, 'passphrase'); now!.select(); return }
      let changed: LockRecord | null = { ...current, ...settings }
      if (next.value) changed = await changePassphrase(changed, { passphrase: now!.value }, next.value)
      if (!changed) return
      await apply(changed, key)
      now!.value = next.value = again.value = ''
      dialog.close()
      host.notice('Lock settings saved.')
    } catch {
      status.textContent = 'The lock settings could not be saved. Nothing changed. Try again.'
    } finally { working = false }
  }
  dialog.onclose = () => { dialog.remove(); if (previous?.isConnected) previous.focus() }
  dialog.showModal()
  ;(now ?? next).focus()
}

/** Shows the recovery code once; the lock is written only after it is confirmed saved. */
function showCode(made: LockRecord, madeKey: CryptoKey, code: string): void {
  const { dialog, body, status } = modal('lock-setup', 'Save your recovery code')
  el(body, 'p', 'If you forget your passphrase, this code is the only way back in. It is shown once and not stored anywhere. Write it down or keep it in a password manager.')
  const shown = el(body, 'p', '', 'lock-code-shown')
  el(shown, 'span', code).setAttribute('aria-hidden', 'true')
  // Screen readers spell it out, character by character, instead of reading one long word.
  el(shown, 'span', 'Recovery code: ' + code.replace(/-/g, '').split('').join(' '), 'lock-sr')
  const label = el(body, 'label', '', 'lock-check')
  const saved = el(label, 'input'); saved.type = 'checkbox'
  el(label, 'span', 'I have saved my recovery code somewhere safe')
  const actions = el(body, 'div', '', 'lock-actions')
  const done = button(actions, 'Turn on the lock', 'lock-primary')
  done.disabled = true
  button(actions, 'Cancel').onclick = () => dialog.close()
  saved.onchange = () => { done.disabled = !saved.checked }
  done.onclick = async () => {
    done.disabled = true
    status.textContent = 'Encrypting your notes…'
    try {
      await apply(made, madeKey)
    } catch {
      done.disabled = false
      status.textContent = 'The lock could not be saved. Nothing changed. Try again.'
      return
    }
    shown.textContent = ''
    dialog.close()
    host.notice(made.notes ? 'Lock on. Your notes are encrypted.' : 'Lock on.')
  }
  dialog.oncancel = event => event.preventDefault()
  dialog.onclose = () => dialog.remove()
  dialog.showModal()
  saved.focus()
}

/**
 * Writes a new or changed lock with every note sealed or opened to match it, in one
 * transaction, after any save in progress has finished.
 */
async function apply(next: LockRecord, nextKey: CryptoKey): Promise<void> {
  const db = host.db()
  if (!db) throw new Error('Storage is not available.')
  // While locked, the notes are not in memory: open them first, so none is lost.
  if (record && !key) await accept(nextKey)
  await host.settled()
  const goals = host.goals()
  const notes: NoteRecord[] = []
  const entries = new Map<string, { text: string | null, note: NoteRecord | null }>()
  for (const goal of goals) {
    if (!goal.notes || unreadable.has(goal.id)) continue
    const note: NoteRecord = next.notes
      ? { goalId: goal.id, text: '', updatedAt: goal.updatedAt, sealed: await seal(nextKey, goal.id, goal.notes) }
      : { goalId: goal.id, text: goal.notes, updatedAt: goal.updatedAt }
    notes.push(note)
    if (next.notes) entries.set(goal.id, { text: goal.notes, note })
  }
  await changeLock(async () => { await writeLock(db, next, notes); record = next })
  key = nextKey
  sealed.clear()
  for (const [id, entry] of entries) sealed.set(id, entry)
  lastActivity = Date.now()
  host.changed()
}

/** Removes the lock: notes are stored as plain text again, in the same transaction. */
async function removeLock(current: CryptoKey): Promise<void> {
  const db = host.db()
  if (!db) return
  if (!key) await accept(current)
  await host.settled()
  const notes = host.goals().filter(g => g.notes && !unreadable.has(g.id)).map(g => ({ goalId: g.id, text: g.notes, updatedAt: g.updatedAt }))
  await changeLock(async () => {
    await writeLock(db, null, notes)
    record = null; key = null; sealed.clear(); unreadable.clear()
  })
  host.changed()
  host.notice('Lock removed. Notes are stored as plain text on this device.')
}

/**
 * A destructive button that needs a second select within 8 seconds. The status line says
 * so, as a changed button label alone is not reliably announced.
 */
function confirmTwice(target: HTMLButtonElement, status: HTMLElement, prompt: string, run: () => Promise<void>, ready: () => boolean = () => true): void {
  const label = target.textContent
  let armed = false, timer = 0
  const disarm = () => { armed = false; clearTimeout(timer); target.textContent = label }
  target.addEventListener('blur', disarm)
  target.onclick = async () => {
    if (!ready()) return
    if (!armed) {
      armed = true; target.textContent = 'Select again to confirm'; status.textContent = prompt
      timer = window.setTimeout(disarm, 8000)
      return
    }
    disarm()
    await run()
  }
}

/* ---------- Idle relock ---------- */

function watchIdle(): void {
  if (idleTimer) return
  const active = () => { lastActivity = Date.now() }
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart', 'input'] as const)
    document.addEventListener(type, active, { passive: true, capture: true })
  idleTimer = window.setInterval(() => {
    if (record && key && Date.now() - lastActivity >= record.idleMinutes * 60_000) void lockNow('idle')
  }, 5_000)
}
