/*
  Sync between devices (#/sync, DB9): start or join with a sync code, make an encrypted
  sync file, open one from another device and review what it changes before anything is
  saved, and remove a device. See sync.ts for the design.

  Every change to the stored sync record is read, changed and written again at that moment,
  so two tabs never put back each other's old key or device list. A new code is stored only
  once you confirm you have kept it: leaving the page before that changes nothing.
*/
import type { Goal, Journal, Reflection } from './model'
import type { SyncRecord } from './db'
import { MAX_BACKUP_BYTES, parseBackup } from './backup'
import { fromRecords, referencedPhotos, reflectionPhotos } from './schema'
import { mergeJournal } from './journal'
import { emptyJournal } from './model'
import { formatDateTime } from './locale'
import { shownTitle } from './content'
import { downloadBlob } from './store'
import {
  applyPlan, DEVICE_NAME_MAX, groupCode, hashes, keyFromCode, knownDevices, mergeReflections, newSyncCode, openSync, parsePayload, planMerge,
  sealSync, SYNC_EXTENSION, syncHeader, type Choice, type MergePlan, type SyncKey, type SyncPayload,
} from './sync'

export const SYNC_PATH = '#/sync'
const MAX_REMOVED = 50

export type SyncResult = { goals: Goal[], photos: Map<string, Blob>, reflections: Reflection[], journal: Journal }
export type SyncContext = {
  read: () => Promise<SyncRecord | null>
  write: (record: SyncRecord | null) => Promise<void>
  goals: () => Goal[]
  reflections: () => Reflection[]
  journal: () => Journal
  /** The board in the backup format for a sync file: no notes, recordings, archives, lock or settings. */
  boardJson: () => Promise<string>
  /** Saves the synced board; Undo brings back the goals as they were. */
  apply: (result: SyncResult, message: string) => Promise<void>
  newId: () => string
}

function make<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text) el.textContent = text
  parent.append(el)
  return el
}
const button = (parent: HTMLElement, text: string, cls = '') => { const b = make(parent, 'button', text, cls); b.type = 'button'; return b }
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const stamp = (time: number) => { const d = new Date(time), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}` }
const message = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback

/**
 * A button that needs a second press. It stays armed until it is pressed again, loses focus
 * or Escape is pressed: there is no time limit (WCAG 2.2.1). Its name says it is armed.
 */
function armed(b: HTMLButtonElement, again: string, say: (text: string) => void, prompt: string, act: () => Promise<void>): void {
  const label = b.textContent ?? '', name = b.getAttribute('aria-label')
  let on = false
  const disarm = () => { on = false; b.textContent = label; if (name) b.setAttribute('aria-label', name) }
  b.onblur = () => { if (on) disarm() }
  b.onkeydown = e => { if (e.key === 'Escape' && on) { e.preventDefault(); disarm(); say('Cancelled.') } }
  b.onclick = async () => {
    if (!on) { on = true; b.textContent = again; if (name) b.setAttribute('aria-label', `${again}: ${name}`); say(prompt); return }
    disarm()
    b.disabled = true
    try { await act() } catch (error) { say(message(error, 'That did not work. Nothing was changed.')) } finally { b.disabled = false }
  }
}

export function renderSync(page: HTMLElement, ctx: SyncContext): void {
  const bar = make(page, 'div', '', 'detailbar')
  make(bar, 'a', '←  My board').href = '#/'
  const content = make(page, 'div', '', 'story sync-page')
  const title = make(content, 'h1', 'Sync between devices')
  title.tabIndex = -1
  make(content, 'p', 'Keep your board the same on your phone and computer without an account or a server. You make an encrypted sync file here and open it on your other device; carry it any way you like, such as a cloud folder or a USB stick. Only devices with your sync code can read it. Notes, voice recordings and settings stay on each device.', 'sync-intro')
  const body = make(content, 'div', '', 'sync-body')
  const status = make(content, 'p', '', 'sync-status')
  status.setAttribute('role', 'status')
  /** Clears first, so the same message said twice is announced twice. */
  const say = (text: string) => { status.textContent = ''; if (text) window.setTimeout(() => { status.textContent = text }, 30) }

  /** Reads the stored record, changes it and writes it back, refusing if the code changed meanwhile. */
  async function update(group: string, change: (current: SyncRecord) => SyncRecord): Promise<SyncRecord> {
    const current = await ctx.read()
    if (!current || current.group !== group) throw new Error('Sync was changed in another tab. Reload this page to see it.')
    const next = change(current)
    await ctx.write(next)
    return next
  }

  async function draw(focus?: string) {
    let record: SyncRecord | null = null
    let failed = false
    try { record = await ctx.read() } catch { failed = true }
    if (!page.contains(body)) return
    body.replaceChildren()
    if (failed) { make(body, 'p', 'Sync settings on this device could not be read. Reload the page to try again.', 'sync-summary'); return }
    if (record) drawPaired(record); else drawStart()
    if (focus) body.querySelector<HTMLElement>(focus)?.focus()
  }

  function nameField(parent: HTMLElement, value: string): HTMLInputElement {
    const label = make(parent, 'label', 'Name of this device ', 'tracker-field')
    const input = make(label, 'input', '', 'sync-name')
    input.maxLength = DEVICE_NAME_MAX; input.value = value; input.autocomplete = 'off'
    return input
  }
  /** Marks a field as wrong, with the reason next to it (WCAG 3.3.1). */
  function fieldError(input: HTMLInputElement, id: string, text: string) {
    let error = document.getElementById(id)
    if (!error) { error = document.createElement('p'); error.id = id; error.className = 'sync-error'; input.closest('label')?.after(error) }
    error.textContent = text
    input.setAttribute('aria-invalid', text ? 'true' : 'false')
    if (text) input.setAttribute('aria-describedby', id); else input.removeAttribute('aria-describedby')
  }

  /**
   * Shows a new code once. Nothing is stored until "I have saved the code": leaving the page,
   * reloading or closing the tab before then keeps the previous state, so a code is never lost.
   */
  function showCode(code: string, heading: string, text: string, commit: () => Promise<void>) {
    body.replaceChildren()
    const panel = make(body, 'section', '', 'sync-code-panel')
    const h = make(panel, 'h2', heading); h.tabIndex = -1
    const shown = make(panel, 'p', '', 'sync-code')
    make(shown, 'span', groupCode(code)).setAttribute('aria-hidden', 'true')
    make(shown, 'span', `Sync code: ${groupCode(code).split('').map(c => c === '-' ? ', ' : c).join(' ')}`, 'visually-hidden')
    make(panel, 'p', text)
    make(panel, 'p', 'Nothing changes until you press "I have saved the code".', 'sync-note')
    const row = make(panel, 'div', '', 'sync-actions')
    const copy = button(row, 'Copy code')
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(groupCode(code)); say('Code copied. Paste it into a password manager, then copy something else: clipboard history may keep a copy.') }
      catch { say('Copying is not allowed here. Write the code down instead.') }
    }
    const done = button(row, 'I have saved the code', 'sync-code-done')
    done.onclick = async () => {
      done.disabled = true
      try { await commit(); void draw('.sync-make') }
      catch (error) { done.disabled = false; say(message(error, 'Sync could not be saved on this device.')) }
    }
    h.focus()
  }
  const fresh = (key: SyncKey, id: string, name: string): SyncRecord => ({ ...key, device: { id, name }, devices: [], removed: [], base: {}, sent: {}, exportedAt: null, importedAt: null })

  function drawStart() {
    const name = nameField(body, 'My device')
    const start = make(body, 'section', '', 'sync-start')
    make(start, 'h2', 'First device')
    make(start, 'p', 'Make a sync code on the device that has your board.')
    const begin = button(start, 'Start syncing on this device', 'sync-begin')
    begin.onclick = async () => {
      try {
        const code = await newSyncCode()
        const key = await keyFromCode(code)
        if (!key) throw new Error('The sync code could not be made. Try again.')
        const record = fresh(key, ctx.newId(), name.value.trim() || 'My device')
        showCode(code, 'Your sync code', 'Write this code down or keep it in a password manager: the app shows it only now. Enter it on your other devices to pair them. It is also your recovery key: with it and your latest sync file, a new device can get your board back. Anyone with the code and a sync file can read your board.', async () => {
          if (await ctx.read()) throw new Error('Sync was started in another tab. Reload this page to see it.')
          await ctx.write(record)
          say('Syncing started on this device.')
        })
      } catch (error) { say(message(error, 'The sync code could not be made.')) }
    }
    const join = make(body, 'form', '', 'sync-join')
    make(join, 'h2', 'Another device')
    const label = make(join, 'label', 'Sync code from your first device ', 'tracker-field')
    const code = make(label, 'input', '', 'sync-code-input')
    code.autocomplete = 'off'; code.spellcheck = false; code.setAttribute('autocapitalize', 'characters'); code.required = true
    make(join, 'button', 'Join', 'sync-join-button').type = 'submit'
    join.onsubmit = async e => {
      e.preventDefault()
      try {
        const key = await keyFromCode(code.value)
        if (!key) { fieldError(code, 'sync-code-error', 'That code is not right. Check it for typos: it has 55 letters and digits.'); code.focus(); return }
        fieldError(code, 'sync-code-error', '')
        if (await ctx.read()) throw new Error('Sync was started in another tab. Reload this page to see it.')
        await ctx.write(fresh(key, ctx.newId(), name.value.trim() || 'My device'))
        say('Joined. Now open a sync file made on your other device.')
        void draw('.sync-open-input')
      } catch (error) { say(message(error, 'Sync could not be saved on this device: storage is unavailable.')) }
    }
  }

  function drawPaired(record: SyncRecord) {
    const group = record.group
    make(body, 'p', `Syncing as “${record.device.name}”. Last file made here: ${record.exportedAt ? formatDateTime(record.exportedAt) : 'never'}. Last file opened here: ${record.importedAt ? formatDateTime(record.importedAt) : 'never'}.`, 'sync-summary')
    const nameForm = make(body, 'form', '', 'sync-rename')
    const name = nameField(nameForm, record.device.name)
    make(nameForm, 'button', 'Rename').type = 'submit'
    nameForm.onsubmit = async e => {
      e.preventDefault()
      const next = name.value.trim()
      if (!next) { fieldError(name, 'sync-name-error', 'Give this device a name.'); name.focus(); return }
      try {
        await update(group, r => ({ ...r, device: { ...r.device, name: next } }))
        say(`This device is now called “${next}”.`)
        void draw('.sync-name')
      } catch (error) { say(message(error, 'The name could not be saved.')) }
    }

    const makeSection = make(body, 'section', '', 'sync-make-section')
    make(makeSection, 'h2', 'Send changes')
    make(makeSection, 'p', 'Make a sync file, then open it on your other device. The file name holds only the date.')
    const makeButton = button(makeSection, 'Make a sync file', 'sync-make')
    makeButton.onclick = async () => {
      makeButton.disabled = true
      try {
        const now = Date.now()
        const current = await ctx.read()
        if (!current || current.group !== group) throw new Error('Sync was changed in another tab. Reload this page to see it.')
        // The goals as they go into the file, taken in the same moment the file's board is.
        const sent = hashes(ctx.goals())
        const board = ctx.boardJson()
        const payload: SyncPayload = { from: current.device, at: now, devices: current.devices, removed: current.removed, board: await board }
        const text = await sealSync(current, JSON.stringify(payload))
        if (text.length > MAX_BACKUP_BYTES) throw new Error('The sync file would be too large. Delete some photos and try again.')
        downloadBlob(new Blob([text], { type: 'application/octet-stream' }), `vision-sync-${stamp(now)}${SYNC_EXTENSION}`)
        // Only what was sent is noted: making a file never proves the other device opened it.
        await update(group, r => ({ ...r, sent, exportedAt: now }))
        say('Sync file downloaded. Open it on your other device.')
      } catch (error) { say(message(error, 'The sync file could not be made.')) }
      finally { makeButton.disabled = false }
    }

    const openSection = make(body, 'section', '', 'sync-open-section')
    make(openSection, 'h2', 'Receive changes')
    const pick = make(openSection, 'label', 'Open a sync file from another device ', 'tracker-field')
    const file = make(pick, 'input', '', 'sync-open-input')
    file.type = 'file'; file.accept = SYNC_EXTENSION + ',application/octet-stream'
    const review = make(openSection, 'div', '', 'sync-review')
    file.onchange = async () => {
      const chosen = file.files?.[0]
      file.value = ''
      review.replaceChildren()
      if (!chosen) return
      try {
        if (chosen.size > MAX_BACKUP_BYTES * 1.4) { say('This file is too large to be a sync file.'); return }
        const current = await ctx.read()
        if (!current || current.group !== group) throw new Error('Sync was changed in another tab. Reload this page to see it.')
        const text = await chosen.text()
        const header = syncHeader(text)
        if (!header) { say('This is not a sync file.'); return }
        if (header.group !== current.group) { say('This file was made with a different sync code. If you removed a device, join again on that device with the new code.'); return }
        const plain = await openSync(current, header)
        const payload = plain ? parsePayload(plain) : null
        if (!payload) { say('This sync file is damaged or was changed after it was made, so nothing was read.'); return }
        if (payload.from.id === current.device.id) { say('This file was made on this device. Open it on your other device.'); return }
        const parsed = parseBackup(payload.board, payload.board.length)
        if (!parsed.ok) { say(`This sync file could not be read: ${parsed.error}`); return }
        const remote = fromRecords(parsed.records).goals
        showReview(current, payload, remote, new Map(parsed.records.photos.map(p => [p.id, p.blob])), parsed.records.reflections, parsed.records.journal ?? emptyJournal())
      } catch (error) { say(message(error, 'This file could not be opened.')) }
    }

    function showReview(rec: SyncRecord, payload: SyncPayload, remote: Goal[], photos: Map<string, Blob>, theirReflections: Reflection[], theirJournal: Journal) {
      const local = ctx.goals()
      const reviewed = JSON.stringify(hashes(local))
      const plan: MergePlan = planMerge(local, remote, rec.base, rec.sent ?? {})
      const choices: Record<string, Choice> = {}
      const firstTime = rec.importedAt === null && !Object.keys(rec.base).length && local.length > 0
      let replace = false
      const panel = make(review, 'section', '', 'sync-review-panel')
      panel.setAttribute('aria-labelledby', 'sync-review-title')
      const h = make(panel, 'h3', `From “${payload.from.name}”, made ${formatDateTime(payload.at)}`); h.id = 'sync-review-title'; h.tabIndex = -1
      make(panel, 'p', 'The device name is written in the file. Apply only files you made yourself.', 'sync-note')
      const lastSeen = rec.devices.find(d => d.id === payload.from.id)?.seen
      if (lastSeen && payload.at < lastSeen) make(panel, 'p', `This file is older than one you already opened from “${payload.from.name}”. Applying it may bring back old versions.`, 'sync-warning')
      const months = mergeReflections(ctx.reflections(), theirReflections).filter(r => !ctx.reflections().some(m => m.month === r.month && m.updatedAt === r.updatedAt)).length
      const list = make(panel, 'ul', '', 'sync-changes')
      const name = (id: string) => { const g = remote.find(x => x.id === id) ?? local.find(x => x.id === id); return g ? `“${shownTitle(g)}”` : 'a goal' }
      if (plan.added.length) make(list, 'li', `${plural(plan.added.length, 'goal', 'goals')} added: ${plan.added.map(name).join(', ')}`)
      if (plan.updated.length) make(list, 'li', `${plural(plan.updated.length, 'goal', 'goals')} updated: ${plan.updated.map(name).join(', ')}`)
      if (plan.removed.length) make(list, 'li', `${plural(plan.removed.length, 'goal', 'goals')} removed: ${plan.removed.map(name).join(', ')}`)
      if (months) make(list, 'li', `${plural(months, 'monthly reflection', 'monthly reflections')} added or updated`)
      if (plan.conflicts.length) make(list, 'li', `${plural(plan.conflicts.length, 'goal needs', 'goals need')} your choice`)
      if (!list.childElementCount) make(list, 'li', 'No goal changes: both devices already match.')

      if (firstTime && remote.length) {
        const set = make(panel, 'fieldset', '', 'sync-first')
        make(set, 'legend', 'This device already has a board')
        for (const [value, text] of [['combine', 'Combine both boards'], ['replace', `Use only “${payload.from.name}”'s goals`]] as const) {
          const label = make(set, 'label'), radio = make(label, 'input')
          radio.type = 'radio'; radio.name = 'sync-first'; radio.value = value; radio.checked = value === 'combine'
          radio.onchange = () => { replace = value === 'replace'; preview(true) }
          label.append(' ' + text)
        }
      }
      for (const c of plan.conflicts) {
        const set = make(panel, 'fieldset', '', 'sync-conflict')
        const goal = c.mine ?? c.theirs!
        make(set, 'legend', `“${shownTitle(goal)}”`)
        make(set, 'p', c.kind === 'both' ? 'Changed on both devices since the last sync.' : c.kind === 'deletedHere' ? 'Deleted on this device, but changed on the other.' : 'Changed on this device, but deleted on the other.')
        const options: [Choice, string][] = c.kind === 'both' ? [['mine', 'Keep this device\'s version'], ['theirs', `Use “${payload.from.name}”'s version`]]
          : c.kind === 'deletedHere' ? [['mine', 'Keep it deleted'], ['theirs', 'Bring it back']] : [['mine', 'Keep it'], ['theirs', 'Delete it here too']]
        for (const [value, text] of options) {
          const label = make(set, 'label'), radio = make(label, 'input')
          radio.type = 'radio'; radio.name = 'sync-conflict-' + c.id; radio.value = value; radio.checked = value === 'mine'
          radio.onchange = () => { choices[c.id] = value; preview(true) }
          label.append(' ' + text)
        }
      }
      const overflow = make(panel, 'p', '', 'sync-overflow')
      overflow.id = 'sync-overflow'
      overflow.hidden = true
      const row = make(panel, 'div', '', 'sync-actions')
      const apply = button(row, 'Apply changes', 'sync-apply')
      const cancel = button(row, 'Cancel')
      let tooMany = false
      function preview(announce = false) {
        const { overflow: left } = applyPlan(local, remote, plan, choices, replace)
        tooMany = left.length > 0
        overflow.hidden = !tooMany
        overflow.textContent = tooMany ? `A board holds up to 6 goals, so ${left.map(g => `“${shownTitle(g)}”`).join(', ')} would be left out. Delete a goal on one device first, or choose differently.` : ''
        apply.setAttribute('aria-disabled', String(tooMany))
        if (tooMany) apply.setAttribute('aria-describedby', overflow.id); else apply.removeAttribute('aria-describedby')
        if (announce && tooMany) say(overflow.textContent)
      }
      preview(true)
      cancel.onclick = () => { review.replaceChildren(); say('Nothing was changed.'); file.focus() }
      let applying = false
      apply.onclick = async () => {
        if (tooMany) { say(overflow.textContent ?? ''); return }
        if (applying) return
        // The choices were made for the board as it was; a board changed since needs a fresh look.
        if (JSON.stringify(hashes(ctx.goals())) !== reviewed) { review.replaceChildren(); say('The board changed while you were reviewing. Open the sync file again.'); file.focus(); return }
        applying = true
        apply.setAttribute('aria-disabled', 'true')
        const { goals } = applyPlan(local, remote, plan, choices, replace)
        const reflections = mergeReflections(ctx.reflections(), theirReflections)
        const needed = referencedPhotos(goals, reflectionPhotos(reflections))
        const incoming = new Map([...photos].filter(([id]) => needed.has(id)))
        try {
          await ctx.apply({ goals, photos: incoming, reflections, journal: mergeJournal(ctx.journal(), theirJournal) }, `Synced with “${payload.from.name}”`)
        } catch (error) {
          applying = false
          apply.setAttribute('aria-disabled', 'false')
          say(message(error, 'The changes could not be saved. Nothing was changed.'))
          return
        }
        try {
          const now = Date.now()
          // What the other device had is now common ground: its goals as they were in the file.
          await update(group, r => {
            const removed = [...new Set([...r.removed, ...payload.removed])].filter(id => id !== r.device.id).slice(-MAX_REMOVED)
            return { ...r, base: hashes(remote), importedAt: now, removed, devices: knownDevices(r.devices, payload.devices, payload.from, payload.at, r.device.id, removed) }
          })
          review.replaceChildren()
          say(`Synced with “${payload.from.name}”. Saved on this device.`)
          void draw('.sync-make')
        } catch {
          review.replaceChildren()
          say(`Your board was updated from “${payload.from.name}”, but this device could not note the sync. The next file you open may ask about goals that already match.`)
          void draw('.sync-make')
        }
      }
      h.focus()
    }

    const devices = make(body, 'section', '', 'sync-devices')
    make(devices, 'h2', 'Other devices')
    if (!record.devices.length) make(devices, 'p', 'Devices appear here once you open a sync file they made.')
    const ul = make(devices, 'ul')
    for (const d of record.devices) {
      const li = make(ul, 'li')
      make(li, 'span', `${d.name} · last file ${formatDateTime(d.seen)}`)
      const remove = button(li, 'Remove', 'sync-remove')
      remove.setAttribute('aria-label', `Remove ${d.name}`)
      armed(remove, 'Press again to remove', say, `Removing “${d.name}” makes a new sync code. Your other devices must join again with it. Press Remove again to continue, or Escape to cancel.`, async () => {
        const code = await newSyncCode()
        const key = await keyFromCode(code)
        if (!key) throw new Error('A new code could not be made. Try again.')
        showCode(code, 'Your new sync code', `Once you continue, “${d.name}” can no longer open new sync files. Join again with this code on each of your other devices; until they do, they still accept files made with the old code. Write it down: the app shows it only now.`, async () => {
          await update(group, r => ({ ...r, ...key, devices: r.devices.filter(x => x.id !== d.id), removed: [...r.removed, d.id].slice(-MAX_REMOVED) }))
          say(`“${d.name}” removed. The new sync code is in use.`)
        })
      })
    }

    const stopSection = make(body, 'section', '', 'sync-stop')
    const stop = button(stopSection, 'Stop syncing on this device', 'sync-stop-button')
    armed(stop, 'Press again to stop syncing', say, 'This forgets the sync code on this device. Your board stays. Press again to stop, or Escape to cancel.', async () => {
      await ctx.write(null)
      say('Syncing stopped on this device. Your board is unchanged.')
      void draw('.sync-begin')
    })
  }

  void draw()
  title.focus({ preventScroll: true })
}
