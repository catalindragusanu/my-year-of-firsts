import type { Caption, Goal } from './model'
import './editor.css'
import { dimensions, isStrippedJpeg, MAX_PIXELS, withinPixelLimits } from './image'
import { choosable } from './content'
import { addPhoto, photoUrl } from './photos'
import { LIMITS } from './validate'
import { clampPlace, placeOf } from './collage'

const LIMIT = 12 * 1024 * 1024

/**
 * Decodes, resizes and re-encodes an upload as JPEG. Re-encoding drops camera details
 * and GPS location; the result is checked, and a photo is never accepted unless the check
 * confirms the metadata is gone.
 */
export async function preparePhoto(file: File): Promise<Blob> {
  if (file.size === 0 || file.size > LIMIT) throw new Error('Choose a photo smaller than 12 MB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!withinPixelLimits(dimensions(bytes))) {
    throw new Error('Choose a photo with up to 24 million pixels and sides below 16,000 pixels.')
  }
  const blob = await encodeInWorker(file).catch(() => null) ?? await encodeHere(file)
  if (!blob) throw new Error('This photo could not be converted. Try another.')
  if (blob.size > LIMITS.photoBytes) throw new Error('This photo is too detailed to store. Try another.')
  if (!isStrippedJpeg(new Uint8Array(await blob.arrayBuffer())))
    throw new Error('Location and camera details could not be removed from this photo, so it was not added.')
  return blob
}

const LONGEST = 1600, QUALITY = 0.88, FILL = '#10181b'

/** Scales and re-encodes on the page: the fallback where workers cannot draw (RI03). */
async function encodeHere(file: File): Promise<Blob | null> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  try {
    if (bitmap.width * bitmap.height > MAX_PIXELS) throw new Error('This photo is too large.')
    const scale = Math.min(1, LONGEST / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Photo processing is unavailable. Please try again.')
    ctx.fillStyle = FILL
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', QUALITY))
    canvas.width = canvas.height = 0
    return blob
  } finally { bitmap.close() }
}

/*
  Background processing (RI03): one worker, started on first use, prepares photos off the
  main thread. Where it is unavailable or fails, the page does the work itself.
*/
let worker: Worker | null | undefined
let requestId = 0
const waiting = new Map<number, (result: { blob?: Blob, pixels?: number, error?: boolean }) => void>()
function photoWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    if (typeof OffscreenCanvas === 'undefined' || typeof Worker === 'undefined') return worker = null
    worker = new Worker(new URL('./photo-worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<{ id: number, blob?: Blob, pixels?: number, error?: boolean }>) => {
      waiting.get(event.data.id)?.(event.data)
      waiting.delete(event.data.id)
    }
    worker.onmessageerror = () => { for (const done of waiting.values()) done({ error: true }); waiting.clear() }
    worker.onerror = () => { for (const done of waiting.values()) done({ error: true }); waiting.clear(); worker?.terminate(); worker = null }
  } catch { worker = null }
  return worker
}
function encodeInWorker(file: File): Promise<Blob | null> {
  const w = photoWorker()
  if (!w) return Promise.resolve(null)
  const id = ++requestId
  return new Promise(resolve => {
    waiting.set(id, result => {
      if (result.pixels !== undefined && result.pixels > MAX_PIXELS) { resolve(null); return }
      resolve(result.error ? null : result.blob ?? null)
    })
    w.postMessage({ id, file, longest: LONGEST, quality: QUALITY, fill: FILL })
    // A worker that never answers falls back to encoding on the page.
    window.setTimeout(() => { if (waiting.delete(id)) resolve(null) }, 15_000)
  })
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, content?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (content) el.textContent = content
  return el
}

/** Opens the goal editor. `index` -1 adds a goal. `commit` receives the whole new board. */
export function edit(goals: Goal[], index: number, commit: (next: Goal[]) => void, options: { collage?: boolean } = {}): void {
  if (document.querySelector('.goal-editor')) return
  const adding = index === -1
  if (adding && goals.length >= 6) return
  if (!adding && !goals[index]) return
  const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const now = Date.now()
  const original: Goal = adding
    ? { id: crypto.randomUUID(), title: '', category: 'personal', photo: { kind: 'bundled', path: '' }, x: 50, y: 50,
      alt: '', private: false, milestones: null, notes: '', createdAt: now, updatedAt: now, pinned: null, checkins: [],
      log: [], album: [], after: null, publicTitle: '', collage: null, captions: [] }
    : goals[index]
  const draft: Goal = { ...original }
  /** A newly chosen photo, held until the goal is saved. */
  let pending: { id: string, blob: Blob, url: string } | undefined
  const hasPhoto = () => !!pending || !!photoUrl(draft.photo)
  let position = adding ? goals.length : index
  let active = true
  let busy = false
  let upload = 0
  let confirmation = ''
  let saved = false
  const dialog = node('dialog', 'goal-editor')
  dialog.setAttribute('aria-labelledby', 'goal-editor-heading')
  const form = node('form', 'goal-editor-form')
  const header = node('div', 'goal-editor-header')
  const heading = node('h2', '', adding ? 'Make room for a dream' : 'Shape your vision')
  heading.id = 'goal-editor-heading'
  const close = node('button', 'goal-editor-close', '×')
  close.type = 'button'
  close.setAttribute('aria-label', 'Close editor')
  header.append(heading, close)
  const intro = node('p', 'goal-editor-intro', 'A photo, a few words, a little possibility.')
  const preview = node('div', 'goal-editor-preview')
  const image = node('img')
  image.alt = 'Photo crop preview'
  const placeholder = node('span', '', 'Your next chapter starts here')
  preview.append(image, placeholder)
  function renderPhoto() {
    const src = pending?.url ?? photoUrl(draft.photo)
    image.hidden = !src
    placeholder.hidden = !!src
    if (src) image.src = src
    image.style.objectPosition = `${draft.x}% ${draft.y}%`
  }
  renderPhoto()
  const titleLabel = node('label', '', 'Words to live by')
  titleLabel.htmlFor = 'goal-caption'
  const title = node('input')
  title.id = 'goal-caption'
  title.type = 'text'
  title.required = true
  title.maxLength = LIMITS.title
  title.value = draft.title
  title.placeholder = 'What are you moving towards?'
  title.autofocus = true
  const photoLabel = node('label', 'goal-editor-upload', adding ? 'Choose a photo' : 'Replace photo')
  const photo = node('input')
  photo.type = 'file'
  photo.accept = 'image/jpeg,image/png'
  photoLabel.append(photo)
  const hint = node('p', 'goal-editor-hint', 'JPG or PNG · up to 12 MB. Location and camera details are removed. Your photo stays in this browser.')
  const kindLabel = node('label', '', 'Kind of goal')
  kindLabel.htmlFor = 'goal-kind'
  const kind = node('select')
  kind.id = 'goal-kind'
  for (const template of choosable) kind.add(new Option(template.name, template.slug, false, template.slug === draft.category))
  if (kind.value !== draft.category) kind.add(new Option('Personal goal', draft.category, true, true))
  const kindHint = node('p', 'goal-editor-hint', 'Sets the suggested milestones and photos on the goal page.')
  kindHint.id = 'goal-kind-hint'
  kind.setAttribute('aria-describedby', kindHint.id)
  const altLabel = node('label', '', 'Describe the photo (optional)')
  altLabel.htmlFor = 'goal-alt'
  const alt = node('textarea')
  alt.id = 'goal-alt'
  alt.rows = 2
  alt.maxLength = LIMITS.alt
  alt.value = draft.alt
  const altHint = node('p', 'goal-editor-hint', 'Read out by screen readers and added to text downloads.')
  altHint.id = 'goal-alt-hint'
  alt.setAttribute('aria-describedby', altHint.id)
  const privacy = node('label', 'goal-editor-private')
  const privateBox = node('input')
  privateBox.type = 'checkbox'
  privateBox.checked = draft.private
  privacy.append(privateBox, node('span', '', 'Private goal: leave it out of downloads unless I include it'))
  // Public wording (RP09): shown instead of the title whenever public mode is on.
  const publicLabel = node('label', '', 'Public wording (optional)')
  publicLabel.htmlFor = 'goal-public'
  const publicTitle = node('input')
  publicTitle.id = 'goal-public'
  publicTitle.type = 'text'
  publicTitle.maxLength = LIMITS.title
  publicTitle.value = draft.publicTitle
  publicTitle.placeholder = 'For example: A health goal'
  const publicHint = node('p', 'goal-editor-hint', 'A shorter, less personal version. Public mode in Settings shows it everywhere instead of the words above, including downloads.')
  publicHint.id = 'goal-public-hint'
  publicTitle.setAttribute('aria-describedby', publicHint.id)
  // The title in other languages (P7), chosen in the export dialog.
  const languages = node('fieldset', 'goal-editor-langs')
  languages.append(node('legend', '', 'Title in other languages (optional)'))
  const langRows = node('div', 'goal-editor-lang-rows')
  const addLang = node('button', '', 'Add a language')
  addLang.type = 'button'
  languages.append(langRows, addLang)
  const names = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(undefined, { type: 'language' }) : null
  const LANGS: string[] = ['ro', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'hu', 'uk', 'ar', 'zh', 'ja', 'en']
  /** Numbers every row again, so names stay unique after one is removed. */
  const renumber = () => [...langRows.children].forEach((row, i) => {
    row.querySelector('select')!.setAttribute('aria-label', `Language ${i + 1}`)
    row.querySelector('input')!.setAttribute('aria-label', `Title in language ${i + 1}`)
    row.querySelector('button')!.setAttribute('aria-label', `Remove language ${i + 1}`)
  })
  const langRow = (caption: Caption = { lang: '', text: '' }) => {
    const row = node('div', 'goal-editor-lang')
    const pick = node('select')
    pick.add(new Option('Choose a language', ''))
    // A language from a backup that is not in the list stays choosable, so it is not lost.
    const codes = caption.lang && !LANGS.includes(caption.lang) ? [caption.lang, ...LANGS] : LANGS
    for (const code of codes) pick.add(new Option(names?.of(code) ?? code, code, false, caption.lang === code))
    const text = node('input')
    text.type = 'text'; text.maxLength = LIMITS.title; text.value = caption.text; text.dir = 'auto'
    // Screen readers pronounce the title in its own language (WCAG 3.1.2).
    const setLang = () => { if (pick.value) text.lang = pick.value; else text.removeAttribute('lang') }
    pick.addEventListener('change', setLang); setLang()
    const pickLabel = node('label', 'goal-editor-lang-field', 'Language ')
    pickLabel.append(pick)
    const textLabel = node('label', 'goal-editor-lang-field', 'Title ')
    textLabel.append(text)
    const drop = node('button', '', 'Remove')
    drop.type = 'button'
    drop.onclick = () => { row.remove(); renumber(); addLang.hidden = false; addLang.focus() }
    row.append(pickLabel, textLabel, drop)
    langRows.append(row)
    renumber()
    addLang.hidden = langRows.childElementCount >= LIMITS.captions
    return pick
  }
  draft.captions.forEach(c => langRow(c))
  addLang.hidden = draft.captions.length >= LIMITS.captions
  addLang.onclick = () => langRow().focus()
  const crops = node('fieldset', 'goal-editor-crops')
  crops.append(node('legend', '', 'Find the right focus'))
  for (const [key, label] of [['x', 'Horizontal crop'], ['y', 'Vertical crop']] as const) {
    const row = node('label', 'goal-editor-range', label)
    const slider = node('input')
    slider.type = 'range'
    slider.min = '0'
    slider.max = '100'
    slider.value = String(draft[key])
    slider.addEventListener('input', () => { draft[key] = Number(slider.value); renderPhoto() })
    row.append(slider)
    crops.append(row)
  }
  // The goal's place in the collage (D6) with sliders: no dragging needed (WCAG 2.5.7).
  const collage = node('fieldset', 'goal-editor-crops goal-editor-collage')
  collage.append(node('legend', '', 'Place in the collage'))
  collage.hidden = !options.collage
  const start = placeOf(draft.collage, adding ? goals.length : index, goals.length + (adding ? 1 : 0))
  for (const [key, label, min, max] of [['x', 'Left', 0, 100], ['y', 'Top', 0, 100], ['w', 'Size', 18, 70], ['r', 'Tilt', -12, 12]] as const) {
    const row = node('label', 'goal-editor-range', label)
    const slider = node('input')
    slider.type = 'range'; slider.min = String(min); slider.max = String(max); slider.value = String(start[key])
    slider.addEventListener('input', () => { draft.collage = clampPlace({ ...(draft.collage ?? start), [key]: Number(slider.value) }) })
    row.append(slider)
    collage.append(row)
  }
  const placement = node('div', 'goal-editor-placement')
  const earlier = node('button', '', '← Move earlier')
  const later = node('button', '', 'Move later →')
  const location = node('span')
  location.setAttribute('aria-live', 'polite')
  for (const button of [earlier, later]) button.type = 'button'
  function renderPosition() {
    const total = goals.length + (adding ? 1 : 0)
    earlier.disabled = position === 0
    later.disabled = position === total - 1
    location.textContent = `${position + 1} of ${total}`
  }
  earlier.onclick = () => { position--; renderPosition(); if (earlier.disabled) later.focus() }
  later.onclick = () => { position++; renderPosition(); if (later.disabled) earlier.focus() }
  renderPosition()
  placement.append(earlier, location, later)
  const error = node('p', 'goal-editor-error')
  error.id = 'goal-editor-error'
  error.setAttribute('role', 'alert')
  title.setAttribute('aria-describedby', error.id)
  const status = node('p', 'goal-editor-hint')
  status.setAttribute('role', 'status')
  const footer = node('div', 'goal-editor-footer')
  const cancel = node('button', '', 'Cancel')
  cancel.type = 'button'
  const save = node('button', 'goal-editor-save', 'Save vision')
  save.type = 'submit'
  footer.append(cancel, save)
  const danger = node('div', 'goal-editor-danger')
  const remove = node('button', '', 'Remove this goal')
  const clear = node('button', '', 'Clear board')
  remove.type = clear.type = 'button'
  remove.hidden = adding
  clear.hidden = goals.length === 0
  const confirmBox = node('div', 'goal-editor-confirm')
  confirmBox.hidden = true
  const confirmText = node('p')
  const confirmYes = node('button', '', 'Remove')
  const confirmNo = node('button', '', 'Keep it')
  confirmYes.type = confirmNo.type = 'button'
  confirmBox.append(confirmText, confirmNo, confirmYes)
  const confirmRemove = (all: boolean) => {
    confirmation = all ? 'all' : 'one'
    confirmText.textContent = all ? 'Clear every goal and photo from this board?' : 'Remove this goal from your board?'
    confirmYes.textContent = all ? 'Clear board' : 'Remove goal'
    confirmBox.hidden = false
    confirmNo.focus()
  }
  remove.onclick = () => confirmRemove(false)
  clear.onclick = () => confirmRemove(true)
  confirmNo.onclick = () => { confirmBox.hidden = true; (confirmation === 'all' ? clear : remove).focus(); confirmation = '' }
  confirmYes.onclick = () => {
    dialog.close()
    commit(confirmation === 'all' ? [] : goals.filter((_, i) => i !== index))
  }
  danger.append(remove, clear)
  form.append(header, intro, preview, titleLabel, title, photoLabel, hint, crops, kindLabel, kind, kindHint,
    altLabel, alt, altHint, privacy, publicLabel, publicTitle, publicHint, languages, collage, placement, error, status, footer, danger, confirmBox)
  dialog.append(form)
  document.body.append(dialog)
  dialog.showModal()
  const dismiss = () => dialog.close()
  close.onclick = cancel.onclick = dismiss
  dialog.addEventListener('close', () => {
    active = false
    if (pending && !saved) URL.revokeObjectURL(pending.url)
    upload++
    dialog.remove()
    if (trigger?.isConnected) trigger.focus()
  }, { once: true })
  photo.onchange = async () => {
    const file = photo.files?.[0]
    if (!file) return
    const revision = ++upload
    busy = true
    save.disabled = true
    error.textContent = ''
    status.textContent = 'Preparing your photo…'
    try {
      const blob = await preparePhoto(file)
      if (!active || revision !== upload) return
      if (pending) URL.revokeObjectURL(pending.url)
      pending = { id: crypto.randomUUID(), blob, url: URL.createObjectURL(blob) }
      draft.x = draft.y = 50
      crops.querySelectorAll('input').forEach(input => { input.value = '50' })
      renderPhoto()
      status.textContent = 'Photo ready. Location and camera details removed. Adjust the crop if you like.'
    } catch (reason) {
      if (active && revision === upload) {
        error.textContent = reason instanceof Error ? reason.message : 'Could not open this photo. Try another.'
        status.textContent = ''
      }
    } finally {
      if (active && revision === upload) { busy = false; save.disabled = false; photo.value = '' }
    }
  }
  form.onsubmit = event => {
    event.preventDefault()
    if (busy) return
    draft.title = title.value.trim()
    if (!draft.title) { error.textContent = 'Add a few words for this goal.'; title.focus(); return }
    if (!hasPhoto()) { error.textContent = 'Choose a photo to bring this goal to life.'; photo.focus(); return }
    if (pending) {
      addPhoto(pending.id, pending.blob)
      URL.revokeObjectURL(pending.url)
      draft.photo = { kind: 'stored', id: pending.id }
    }
    draft.category = kind.value
    draft.alt = alt.value.trim()
    draft.private = privateBox.checked
    draft.publicTitle = publicTitle.value.trim()
    // One title per language; rows without a language or words are left out.
    const seen = new Set<string>()
    draft.captions = [...langRows.querySelectorAll('.goal-editor-lang')].flatMap(row => {
      const lang = row.querySelector('select')!.value, text = row.querySelector('input')!.value.trim()
      if (!lang || !text || seen.has(lang)) return []
      seen.add(lang)
      return [{ lang, text }]
    })
    if (!adding) draft.updatedAt = Date.now()
    const next = goals.filter((_, i) => adding || i !== index)
    next.splice(position, 0, { ...draft })
    saved = true
    dialog.close()
    commit(next)
  }
}

