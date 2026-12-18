/*
  Focus sessions (M9). A timer on a goal page; the running session is kept in localStorage
  as times, not a countdown, so pausing, reloading or closing the tab loses nothing. A
  session that ended while the tab was closed is recorded the next time the app opens. It
  is recorded once: its ID is stored with it, the running record is cleared first, and the
  journal ignores an ID it already has.
*/
import type { FocusSession, Goal } from './model'
import { localDate } from './planner'
import { ID } from './validate'

const KEY = 'vision-2027-focus'
export const LENGTHS = [15, 25, 45, 60]

export type Running = { id: string, goalId: string, minutes: number, startedAt: number, pausedAt: number | null, pausedFor: number }

const isRunning = (v: unknown): v is Running => {
  const r = v as Running
  // Times must be plausible: started within the last two days, never in the future.
  const now = Date.now(), DAY = 86_400_000
  const time = (t: unknown) => typeof t === 'number' && Number.isFinite(t) && t > now - 2 * DAY && t <= now + 60_000
  return typeof r === 'object' && r !== null && typeof r.id === 'string' && ID.test(r.id) && typeof r.goalId === 'string' && ID.test(r.goalId)
    && LENGTHS.includes(r.minutes) && time(r.startedAt) && (r.pausedAt === null || time(r.pausedAt) && r.pausedAt >= r.startedAt)
    && typeof r.pausedFor === 'number' && Number.isFinite(r.pausedFor) && r.pausedFor >= 0 && r.pausedFor <= 2 * DAY
}
export function readRunning(): Running | null {
  try { const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return isRunning(v) ? v : null } catch { return null }
}
function write(r: Running | null): void {
  try { if (r) localStorage.setItem(KEY, JSON.stringify(r)); else localStorage.removeItem(KEY) } catch { /* private browsing: the timer still runs in this tab */ }
}

/** Time spent focusing, without pauses. */
export const elapsedMs = (r: Running, now: number) => Math.max(0, (r.pausedAt ?? now) - r.startedAt - r.pausedFor)
export const remainingMs = (r: Running, now: number) => Math.max(0, r.minutes * 60_000 - elapsedMs(r, now))
export function pause(r: Running, now: number): Running { return r.pausedAt === null ? { ...r, pausedAt: now } : r }
export function resume(r: Running, now: number): Running { return r.pausedAt === null ? r : { ...r, pausedFor: r.pausedFor + now - r.pausedAt, pausedAt: null } }
const session = (r: Running, minutes: number): FocusSession => ({ id: r.id, goalId: r.goalId, date: localDate(r.startedAt), minutes })

/** Records a session that has run its full length; true if one was recorded. */
export function settleFocus(now: number, record: (s: FocusSession) => void): boolean {
  const r = readRunning()
  if (!r || remainingMs(r, now) > 0) return false
  // Recorded first: if recording fails the record stays, and its ID prevents a second count.
  record(session(r, r.minutes))
  write(null)
  return true
}
/** Drops a running session whose goal is gone. */
export function forgetFocus(goalIds: readonly string[]): void {
  const r = readRunning()
  if (r && !goalIds.includes(r.goalId)) write(null)
}
export const clearFocus = () => write(null)

export type FocusContext = {
  goal: () => Goal
  newId: () => string
  record: (s: FocusSession, message: string) => void
  /** Minutes already focused on this goal. */
  total: () => number
  now?: () => number
}

const clock = (ms: number) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }

export function renderFocus(parent: HTMLElement, ctx: FocusContext): void {
  const now = ctx.now ?? Date.now
  const section = document.createElement('section')
  section.className = 'focus-session'
  parent.append(section)
  let timer = 0
  const status = document.createElement('p')
  status.className = 'tracker-status'
  status.setAttribute('role', 'status')
  // The status stays in place while the rest redraws, so screen readers announce each change.
  const body = document.createElement('div')
  section.append(body, status)
  const button = (row: HTMLElement, text: string, action: () => void) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = action; row.append(b); return b
  }
  function draw(focus?: string): void {
    clearInterval(timer)
    // A session that ran out while away is recorded before anything is drawn.
    const done = readRunning()
    if (done && remainingMs(done, now()) <= 0 && settleFocus(now(), s => ctx.record(s, `Focus session finished: ${s.minutes} minutes`)))
      status.textContent = `Focus session finished: ${done.minutes} minutes. Well done.`
    body.replaceChildren()
    const h = document.createElement('h2'); h.textContent = 'Focus session'; body.append(h)
    const total = document.createElement('p')
    total.className = 'focus-total'
    total.textContent = ctx.total() ? `${ctx.total()} minutes focused on this goal so far.` : 'Set a timer and work on this goal without distractions.'
    body.append(total)
    const running = readRunning()
    const row = document.createElement('div'); row.className = 'focus-controls'
    if (running && running.goalId !== ctx.goal().id) {
      const p = document.createElement('p'); p.textContent = 'A focus session for another goal is running. Finish it there first.'; body.append(p)
    } else if (!running) {
      const label = document.createElement('label'); label.textContent = 'Length '
      const select = document.createElement('select'); select.className = 'focus-length'
      for (const m of LENGTHS) select.add(new Option(`${m} minutes`, String(m), m === 25, m === 25))
      label.append(select); row.append(label)
      button(row, 'Start', () => {
        write({ id: ctx.newId(), goalId: ctx.goal().id, minutes: Number(select.value), startedAt: now(), pausedAt: null, pausedFor: 0 })
        status.textContent = `Focus session started: ${select.value} minutes.`
        draw('.focus-pause')
      }).className = 'focus-start'
    } else {
      const left = document.createElement('p')
      left.className = 'focus-left'
      left.setAttribute('role', 'timer')
      const tick = () => {
        const r = readRunning()
        if (!r) { draw(); return }
        if (remainingMs(r, now()) <= 0) {
          settleFocus(now(), s => ctx.record(s, `Focus session finished: ${s.minutes} minutes`))
          status.textContent = `Focus session finished: ${r.minutes} minutes. Well done.`
          draw('.focus-start')
          return
        }
        left.textContent = `${clock(remainingMs(r, now()))} left${r.pausedAt !== null ? ' (paused)' : ''}`
      }
      body.append(left)
      button(row, running.pausedAt === null ? 'Pause' : 'Resume', () => {
        const r = readRunning(); if (!r) return draw()
        const next = r.pausedAt === null ? pause(r, now()) : resume(r, now())
        write(next)
        status.textContent = next.pausedAt === null ? 'Focus session resumed.' : 'Focus session paused.'
        draw('.focus-pause')
      }).className = 'focus-pause'
      button(row, 'Stop and keep the time', () => {
        const r = readRunning(); if (!r) return draw()
        const minutes = Math.floor(elapsedMs(r, now()) / 60_000)
        write(null)
        if (minutes >= 1) ctx.record(session(r, minutes), `${minutes} focus ${minutes === 1 ? 'minute' : 'minutes'} kept`)
        status.textContent = minutes >= 1 ? `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} kept.` : 'Less than a minute: nothing kept.'
        draw('.focus-start')
      }).className = 'focus-stop'
      tick()
      timer = window.setInterval(() => { if (!section.isConnected) { clearInterval(timer); return } tick() }, 1000)
    }
    body.append(row)
    if (focus) body.querySelector<HTMLElement>(focus)?.focus()
  }
  draw()
}
