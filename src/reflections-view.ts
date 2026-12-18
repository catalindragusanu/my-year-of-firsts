/*
  Monthly reflections and timeline (F7). One reflection per month: a highlight, a win, a
  next step and a photo. The timeline shows each month in order, oldest first, with the
  steps finished that month. Months with nothing are left out; skipping one is fine.
  Reflections stay on this device and are never part of an exported image. A reflection
  may also hold a voice note (RA09): see voice.ts.
*/
import type { Goal, Reflection } from './model'
import { milestonesOf, shownTitle } from './content'
import { localDate } from './planner'
import { photoUrl } from './photos'
import { LIMITS, MONTH } from './validate'
import { formatDate } from './locale'
import { releasePlayers, renderVoiceField, voicePlayer, type VoiceStore } from './voice'

export const REFLECTIONS_PATH = '#/reflections'

export type ReflectionContext = {
  reflections: () => Reflection[]
  /** Saves all reflections; `photo` is a newly added photo to store with them. */
  save: (next: Reflection[], message: string, photo?: string) => void
  addPhoto: (file: File) => Promise<string>
  goals: () => Goal[]
  /** Where voice notes' recordings are kept (RA09); absent when storage is unavailable. */
  voice?: VoiceStore
  newId: () => string
}

/** Adds or replaces the reflection for its month, keeping months in order. */
export function upsertReflection(list: readonly Reflection[], entry: Reflection): Reflection[] {
  return [...list.filter(r => r.month !== entry.month), entry].sort((a, b) => a.month.localeCompare(b.month))
}

export type TimelineMonth = { month: string, reflection: Reflection | null, finished: { goal: Goal, text: string }[] }

/** Every month with a reflection or a finished step, oldest first. */
export function timeline(reflections: readonly Reflection[], goals: readonly Goal[]): TimelineMonth[] {
  const months = new Map<string, TimelineMonth>()
  const at = (month: string) => months.get(month) ?? months.set(month, { month, reflection: null, finished: [] }).get(month)!
  for (const r of reflections) at(r.month).reflection = r
  for (const goal of goals) for (const m of milestonesOf(goal)) if (m.done && m.doneAt !== null) at(localDate(m.doneAt).slice(0, 7)).finished.push({ goal, text: m.text })
  return [...months.values()].sort((a, b) => a.month.localeCompare(b.month))
}

export const monthName = (month: string) => formatDate(new Date(month + '-15T12:00'), { month: 'long', year: 'numeric' })

function make<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text) el.textContent = text
  parent.append(el)
  return el
}

export function renderReflections(page: HTMLElement, ctx: ReflectionContext): void {
  const bar = make(page, 'div', '', 'detailbar')
  make(bar, 'a', '←  My board').href = '#/'
  const content = make(page, 'div', '', 'story reflections')
  const title = make(content, 'h1', 'Monthly reflections')
  title.tabIndex = -1
  make(content, 'p', 'Once a month, note one highlight, one win and your next step. Reflections stay on this device: they are in your backups but never in exported images. The passphrase lock encrypts notes only; its screen lock hides reflections too.', 'reflections-intro')

  const form = make(content, 'form', '', 'reflection-form')
  const monthLabel = make(form, 'label', 'Month ', 'tracker-field')
  const month = make(monthLabel, 'input')
  month.type = 'month'; month.required = true; month.value = localDate(Date.now()).slice(0, 7)
  const fields = (['highlight', 'win', 'next'] as const).map(key => {
    const label = make(form, 'label', { highlight: 'Highlight of the month', win: 'A win, big or small', next: 'My next step' }[key], 'tracker-field')
    const area = make(label, 'textarea')
    area.rows = 2; area.maxLength = LIMITS.reflection; area.name = key
    return area
  })
  const photoRow = make(form, 'div', '', 'reflection-photo')
  const voiceField = ctx.voice ? renderVoiceField(form, ctx.voice, ctx.newId) : null
  const status = make(form, 'p', '', 'tracker-status')
  status.setAttribute('role', 'status')
  const save = make(form, 'button', 'Save reflection')
  save.type = 'submit'
  let photo: string | null = null
  let added: string | undefined
  const timelineList = make(content, 'ol', '', 'timeline')

  function load() {
    const entry = ctx.reflections().find(r => r.month === month.value)
    fields[0].value = entry?.highlight ?? ''; fields[1].value = entry?.win ?? ''; fields[2].value = entry?.next ?? ''
    photo = entry?.photo ?? null
    added = undefined
    drawPhoto()
    voiceField?.reset(entry?.voice ?? null)
    save.textContent = entry ? `Update ${monthName(month.value)}` : 'Save reflection'
  }
  function drawPhoto() {
    photoRow.replaceChildren()
    if (photo) {
      const img = make(photoRow, 'img'); img.alt = 'Photo for this month'; img.src = photoUrl({ kind: 'stored', id: photo })
      const remove = make(photoRow, 'button', 'Remove photo'); remove.type = 'button'
      remove.onclick = () => { photo = null; added = undefined; drawPhoto(); photoRow.querySelector('input')?.focus() }
    } else {
      const pick = make(photoRow, 'label', 'Add a photo for this month', 'journal-add')
      const file = make(pick, 'input')
      file.type = 'file'; file.accept = 'image/jpeg,image/png,image/webp'
      file.onchange = async () => {
        const chosen = file.files?.[0]
        if (!chosen) return
        status.textContent = 'Preparing your photo…'
        try {
          photo = added = await ctx.addPhoto(chosen)
          status.textContent = 'Photo ready. Save the reflection to keep it.'
          drawPhoto()
          photoRow.querySelector<HTMLElement>('button')?.focus()
        } catch (error) { status.textContent = error instanceof Error ? error.message : 'This photo could not be added.' }
      }
    }
  }
  month.onchange = () => { if (MONTH.test(month.value)) load() }
  form.onsubmit = async e => {
    e.preventDefault()
    if (!MONTH.test(month.value)) { status.textContent = 'Choose a month.'; return }
    const [highlight, win, next] = fields.map(f => f.value.trim())
    const spoken = voiceField?.value() ?? { note: null, blob: null, removed: null }
    if (!highlight && !win && !next && !photo && !spoken.note) { status.textContent = 'Write at least one thing, add a photo or record a voice note.'; return }
    const entry: Reflection = { month: month.value, highlight, win, next, photo, updatedAt: Date.now(), ...(spoken.note ? { voice: { ...spoken.note, transcript: spoken.note.transcript.trim() } } : {}) }
    if (ctx.reflections().length >= LIMITS.reflections && !ctx.reflections().some(r => r.month === entry.month)) {
      status.textContent = `You can keep up to ${LIMITS.reflections} monthly reflections. Delete an old one to add another.`; return
    }
    // Taken now: switching month while the recording is stored must not change what is saved.
    const photoAdded = added
    // The recording is stored first: a reflection never points at audio that was not kept.
    if (spoken.blob && spoken.note && ctx.voice) {
      save.disabled = true
      try { await ctx.voice.save(spoken.note.id, spoken.blob) } catch {
        status.textContent = 'The voice note could not be saved, so nothing was changed. Free some space and try again.'; return
      } finally { save.disabled = false }
    }
    ctx.save(upsertReflection(ctx.reflections(), entry), `Reflection for ${monthName(entry.month)} saved`, photoAdded)
    if (spoken.removed) void ctx.voice?.remove(spoken.removed).catch(() => { status.textContent = 'Saved, but the old recording could not be deleted from this device.' })
    added = undefined
    month.value = entry.month
    status.textContent = `Saved ${monthName(entry.month)}.`
    drawTimeline()
    load()
  }

  function drawTimeline() {
    releasePlayers()
    timelineList.replaceChildren()
    const months = timeline(ctx.reflections(), ctx.goals())
    if (!months.length) make(timelineList, 'li', 'Your timeline starts with your first reflection or finished step.', 'timeline-empty')
    for (const entry of months) {
      const item = make(timelineList, 'li', '', 'timeline-month')
      item.dataset.month = entry.month
      make(item, 'h2', monthName(entry.month))
      const r = entry.reflection
      if (r) {
        if (r.photo) { const img = make(item, 'img', '', 'timeline-photo'); img.alt = `Photo for ${monthName(entry.month)}`; img.src = photoUrl({ kind: 'stored', id: r.photo }) }
        const list = make(item, 'dl')
        for (const [label, text] of [['Highlight', r.highlight], ['Win', r.win], ['Next step', r.next]] as const) {
          if (!text) continue
          make(list, 'dt', label); make(list, 'dd', text)
        }
        if (r.voice) {
          make(list, 'dt', 'Voice note')
          const dd = make(list, 'dd', '', 'timeline-voice')
          if (ctx.voice) voicePlayer(dd, r.voice, ctx.voice, `Voice note for ${monthName(entry.month)}`)
          if (r.voice.transcript) make(dd, 'p', r.voice.transcript, 'voice-said')
        }
        const actions = make(item, 'div', '', 'timeline-actions')
        const edit = make(actions, 'button', 'Edit'); edit.type = 'button'
        edit.setAttribute('aria-label', `Edit the reflection for ${monthName(entry.month)}`)
        edit.onclick = () => { month.value = entry.month; load(); fields[0].focus() }
        const remove = make(actions, 'button', 'Delete'); remove.type = 'button'
        remove.setAttribute('aria-label', `Delete the reflection for ${monthName(entry.month)}`)
        let armed = 0
        remove.onclick = () => {
          if (!armed) {
            remove.textContent = 'Press again to delete'
            status.textContent = `Press Delete again to remove ${monthName(entry.month)}.`
            armed = window.setTimeout(() => { armed = 0; remove.textContent = 'Delete' }, 6000)
            return
          }
          clearTimeout(armed)
          ctx.save(ctx.reflections().filter(x => x.month !== entry.month), `Reflection for ${monthName(entry.month)} deleted`)
          if (r.voice) void ctx.voice?.remove(r.voice.id).catch(() => {})
          drawTimeline(); load()
          title.focus()
        }
      }
      if (entry.finished.length) {
        make(item, 'h3', 'Finished this month')
        const done = make(item, 'ul')
        for (const f of entry.finished) make(done, 'li', f.goal.private ? `${f.text} (${shownTitle(f.goal)}, private)` : `${f.text} (${shownTitle(f.goal)})`)
      }
    }
  }
  load()
  drawTimeline()
  title.focus({ preventScroll: true })
}
