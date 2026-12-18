/*
  Reminders on screen (M3): a banner in the app and, if allowed, one system notification
  for what is new. Checked when the app opens, every 15 minutes while it is open, and when
  it comes back into view. Nothing can be shown while the app is closed.
*/
import type { Goal } from './model'
import { dueReminders, notificationFor, reminderText, unsent, type Reminder } from './reminders'
import { localDate } from './planner'

const SENT = 'vision-2027-reminders-sent'
const HIDDEN = 'vision-2027-reminders-hidden'
const INTERVAL = 15 * 60_000

export type ReminderHost = {
  enabled: () => boolean
  goals: () => Goal[]
  titleOf: (goalId: string) => string
  /** A full screen such as the lock screen is up: show nothing over it. */
  blocked: () => boolean
}

const readJson = (key: string): Record<string, string> => {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}') as unknown
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, string> : {}
  } catch { return {} }
}
const writeJson = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* best effort */ } }

/** Asks for permission to show notifications; the answer, or 'unsupported'. */
export async function askNotifications(): Promise<NotificationPermission | 'unsupported'> {
  if (!('Notification' in window)) return 'unsupported'
  if (Notification.permission !== 'default') return Notification.permission
  try { return await Notification.requestPermission() } catch { return 'denied' }
}

export const notificationState = (): NotificationPermission | 'unsupported' => 'Notification' in window ? Notification.permission : 'unsupported'

let host: ReminderHost | undefined
let timer = 0

function draw(list: Reminder[]): void {
  let box = document.querySelector<HTMLElement>('.reminder-banner')
  const today = localDate(Date.now())
  if (!list.length || readJson(HIDDEN).date === today) { box?.remove(); return }
  if (!box) {
    box = document.createElement('section')
    box.className = 'reminder-banner'
    box.setAttribute('aria-label', 'Reminders')
    document.querySelector('header')?.after(box)
  }
  box.replaceChildren()
  const heading = document.createElement('h2')
  heading.textContent = list.length === 1 ? 'Reminder' : `${list.length} reminders`
  const ul = document.createElement('ul')
  for (const r of list.slice(0, 5)) {
    const li = document.createElement('li')
    li.textContent = reminderText(r, host!.titleOf)
    li.dataset.when = r.when
    ul.append(li)
  }
  if (list.length > 5) { const li = document.createElement('li'); li.textContent = `and ${list.length - 5} more in This week.`; ul.append(li) }
  const week = document.createElement('a')
  week.href = '#/this-week'; week.textContent = 'Open This week'
  const hide = document.createElement('button')
  hide.type = 'button'; hide.textContent = 'Hide for today'
  hide.onclick = () => { writeJson(HIDDEN, { date: today }); box!.remove(); document.getElementById('week')?.focus() }
  box.append(heading, ul, week, hide)
}

/** Shows what is due now and sends one notification for anything new. */
export function checkReminders(): void {
  if (!host) return
  if (!host.enabled() || host.blocked()) { document.querySelector('.reminder-banner')?.remove(); return }
  const list = dueReminders(host.goals(), Date.now())
  draw(list)
  const fresh = unsent(list, readJson(SENT))
  if (!fresh.length || notificationState() !== 'granted' || document.visibilityState === 'visible') return
  // A notification only when the app is in the background: on screen, the banner is enough.
  try {
    const { title, body } = notificationFor(fresh, host.titleOf)
    new Notification(title, { body, tag: 'vision-2027-reminders' })
    const sent = readJson(SENT)
    for (const r of fresh) sent[r.key] = r.date + '|' + r.when
    // Keys of items no longer due are dropped, so the stored map stays small.
    const keep = new Set(list.map(r => r.key))
    writeJson(SENT, Object.fromEntries(Object.entries(sent).filter(([k]) => keep.has(k))))
  } catch { /* notifications are optional; the banner remains */ }
}

export function startReminders(next: ReminderHost): void {
  host = next
  clearInterval(timer)
  timer = window.setInterval(checkReminders, INTERVAL)
  document.removeEventListener('visibilitychange', checkReminders) // added once, however often this runs
  document.addEventListener('visibilitychange', checkReminders)
  checkReminders()
}

/** Forgets what was sent and hidden, e.g. after deleting all data. */
export function resetReminders(): void {
  try { localStorage.removeItem(SENT); localStorage.removeItem(HIDDEN) } catch { /* nothing to clear */ }
  document.querySelector('.reminder-banner')?.remove()
}
