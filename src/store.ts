import { changeKey, load, openDb, replaceAll, wipe, writeChanges, type Change, type Loaded, type Snapshot, type Snapshotted } from './db'

/** Waits before retrying a failed write. The last delay repeats. */
const RETRY_DELAYS = [1000, 4000, 15000, 30000]

export type SaveState =
  | { kind: 'pending' }
  | { kind: 'saving' }
  | { kind: 'saved', message?: string, quiet?: boolean } // after commit; quiet for autosave while typing
  | { kind: 'failed', reason: string, retryIn: number }
  | { kind: 'unavailable', reason?: string, message?: string } // changes live in memory only
  | { kind: 'blocked' }                                    // recovery is open: nothing may be written

function reason(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'QuotaExceededError') return 'This device is out of storage space for the board.'
  return 'The browser could not save your board.'
}

/**
 * Saves board changes to IndexedDB. Changes are queued by what they touch, so a notes
 * edit writes one notes record. Each write is one transaction using the newest values,
 * one at a time; a failed write keeps its changes queued and retries them with whatever
 * is newest by then. "saved" is reported only after the commit.
 */
export class BoardStore {
  db?: IDBDatabase
  private queue = new Map<string, Change>()
  private message?: string
  private writing = false
  private timer = 0
  private retryTimer = 0
  private attempts = 0
  private blocked = false
  /** Bumped by discard and replace so a write already under way cannot re-queue old changes. */
  private generation = 0
  /** True once storage records that this board is set up in version 2. */
  private marked = false

  constructor(
    private readonly snapshot: () => Snapshot,
    private readonly report: (state: SaveState) => void,
    /** Called after each commit with what it wrote, e.g. to tell other tabs. */
    private readonly onCommit: (changes: Change[]) => void = () => {},
    /**
     * Runs before each write with the snapshot it will use, e.g. to encrypt notes (P2).
     * Sealing that same snapshot means a keystroke arriving meanwhile is never written
     * unsealed: it waits for the next write.
     */
    private readonly prepare: (now: Snapshot) => Promise<Snapshot> = async now => now,
  ) {}

  private waiters: (() => void)[] = []
  /** Resolves once nothing is waiting to be written or being written, or after `timeout`. */
  settled(timeout = 5000): Promise<void> {
    if (!this.hasUnsaved) return Promise.resolve()
    return new Promise(resolve => {
      const done = () => { clearTimeout(timer); this.waiters = this.waiters.filter(w => w !== done); resolve() }
      const timer = window.setTimeout(done, timeout)
      this.waiters.push(done)
    })
  }

  /** Goals with changes waiting to be written. 'board' stands for order, settings and resets. */
  pendingGoals(): Set<string> {
    const ids = new Set<string>()
    // Changes being written count too: storage may not hold them yet.
    for (const c of [...this.queue.values(), ...this.inFlight]) ids.add(c.type === 'journal' ? 'journal' : 'goalId' in c ? c.goalId : 'id' in c && c.type !== 'photo' ? c.id : 'board')
    return ids
  }
  private inFlight: Change[] = []
  /** Why storage is unavailable, repeated with every later save so the reason is not lost. */
  private unavailable?: string

  get isBlocked(): boolean { return this.blocked }

  async open(newId: () => string): Promise<Loaded | { kind: 'unavailable' }> {
    try {
      this.db = await openDb()
    } catch (error) {
      this.unavailable = error instanceof Error && error.message.includes('Another tab') ? error.message : undefined
      this.report({ kind: 'unavailable', reason: this.unavailable })
      return { kind: 'unavailable' }
    }
    const loaded = await load(this.db, newId)
    this.marked = loaded.kind === 'ok' && loaded.onboarded
    if (loaded.kind === 'upgradeFailed') {
      // The original is untouched; keep it that way until the next start retries.
      this.db = undefined
      this.unavailable = 'Your board could not be upgraded, so changes are kept in memory only. Reload to try again.'
      this.report({ kind: 'unavailable', reason: this.unavailable })
    }
    return loaded
  }

  block(): void {
    this.blocked = true
    clearTimeout(this.timer); clearTimeout(this.retryTimer)
    this.timer = 0
    this.report({ kind: 'blocked' })
  }
  unblock(): void { this.blocked = false }

  /** Holds writes while the person decides something, such as a conflict with another tab. */
  hold(): void {
    this.blocked = true
    clearTimeout(this.timer); clearTimeout(this.retryTimer)
    this.timer = 0
  }
  /** Ends a hold and writes whatever is waiting. */
  release(): void {
    this.blocked = false
    if (this.queue.size) this.write()
  }

  /** Queues changes. `delay` coalesces typing; 0 writes straight away. */
  save(changes: Change[], options: { delay?: number, message?: string, quiet?: boolean } = {}): void {
    for (const change of changes) this.queue.set(changeKey(change), change)
    if (options.message !== undefined) this.message = options.message
    if (this.blocked) return
    if (!this.db) { this.report({ kind: 'unavailable', reason: this.unavailable, message: options.message }); this.queue.clear(); return }
    clearTimeout(this.timer)
    clearTimeout(this.retryTimer)
    this.attempts = 0
    if (options.delay) {
      this.report({ kind: 'pending' })
      this.timer = window.setTimeout(() => this.write(true), options.delay)
    } else this.write(options.quiet)
  }

  /** Writes waiting changes now, for blur, navigation and page hide. */
  flush(): void {
    if (this.blocked || !this.queue.size) return
    clearTimeout(this.timer); clearTimeout(this.retryTimer)
    this.write()
  }

  retryNow(): void {
    if (this.blocked || !this.queue.size) return
    clearTimeout(this.retryTimer)
    this.write()
  }

  /** Forgets queued changes, e.g. after everything was deleted. */
  discard(): void {
    this.generation++
    this.queue.clear()
    this.message = undefined
    clearTimeout(this.timer); clearTimeout(this.retryTimer)
    this.timer = 0
  }

  /**
   * Replaces the whole stored board in one transaction. Writes are held meanwhile, so the
   * old board in memory cannot overwrite the new one. Queued changes are dropped only if
   * the replace succeeds; if it fails they are kept and saved as usual.
   */
  async replace(records: Snapshotted, run: (db: IDBDatabase, records: Snapshotted) => Promise<void> = replaceAll): Promise<void> {
    if (!this.db) throw new Error('Storage is unavailable')
    const wasBlocked = this.blocked
    this.blocked = true
    clearTimeout(this.timer); clearTimeout(this.retryTimer)
    this.timer = 0
    try {
      await run(this.db, records)
    } catch (error) {
      this.blocked = wasBlocked
      if (!this.blocked && this.queue.size) this.write()
      throw error
    }
    this.discard()
    this.marked = true
    this.blocked = false
  }

  /** Deletes every stored record. */
  async wipe(): Promise<void> {
    this.discard()
    if (this.db) await wipe(this.db)
    this.marked = false
    this.unblock()
  }

  get hasUnsaved(): boolean { return this.queue.size > 0 || this.writing }

  /** `quiet` marks a debounced autosave, which should not interrupt a screen reader. */
  private write(quiet = false): void {
    this.timer = 0
    if (this.writing || !this.queue.size || !this.db || this.blocked) return
    const changes = [...this.queue.values()]
    const message = this.message
    this.queue.clear()
    this.message = undefined
    this.writing = true
    this.inFlight = changes
    const generation = this.generation
    this.report({ kind: 'saving' })
    const snapshot = this.snapshot()
    Promise.resolve().then(() => this.prepare(snapshot)).then(now => writeChanges(this.db!, changes, now, !this.marked)).then(() => {
      this.writing = false
      this.inFlight = []
      if (generation === this.generation) this.marked = true
      this.attempts = 0
      try { this.onCommit(changes) } catch { /* telling others must never fail a save */ }
      if (this.queue.size) { this.message ??= message; this.write(quiet) } // newer changes arrived
      else {
        this.report({ kind: 'saved', message, quiet })
        for (const done of this.waiters.splice(0)) done()
      }
    }, error => {
      this.writing = false
      this.inFlight = []
      if (generation !== this.generation) {
        // These changes were discarded, but newer ones may have arrived meanwhile.
        if (this.queue.size && !this.blocked) this.write()
        return
      }
      // Re-queue unless a newer change to the same record is already waiting.
      for (const change of changes) if (!this.queue.has(changeKey(change))) this.queue.set(changeKey(change), change)
      this.message ??= message
      if (this.blocked) return
      const retryIn = RETRY_DELAYS[Math.min(this.attempts++, RETRY_DELAYS.length - 1)]
      this.report({ kind: 'failed', reason: reason(error), retryIn })
      this.retryTimer = window.setTimeout(() => this.write(), retryIn)
    })
  }
}

/** Saves `data` as a JSON file through a temporary object URL. */
export function downloadJson(data: unknown, filename: string): void {
  let text: string
  try { text = JSON.stringify(data, null, 2) ?? String(data) } catch { text = String(data) }
  downloadBlob(new Blob([text], { type: 'application/json' }), filename)
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url; link.download = filename; link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}
