/*
  Year in review (#/year): tick the moments to keep, then watch them as a recap (F3),
  download the recap as a video, or download a printable yearbook PDF (RF10). Every frame
  and page is drawn from the ticked moments only (see framesFor); nothing is sent anywhere.
  The recap pauses, skips, and keeps still when motion is reduced.
*/
import type { Goal, PhotoRef, Reflection } from './model'
import { collectHighlights, defaultChosen, framesFor, highlightYears, type Frame, type Highlight } from './highlights'
import { formatDay } from './locale'
import { photoUrl } from './photos'
import { A4, imagesPdf, type PdfPage } from './poster'
import { monthName } from './reflections-view'
import { downloadBlob } from './store'
import { wrapText } from './text'

export const YEAR_PATH = '#/year'

export type YearContext = {
  goals: () => Goal[]
  reflections: () => Reflection[]
  /** Movement allowed: the setting is on and the system does not ask for reduced motion. */
  motion: () => boolean
}

const RECAP = { w: 1280, h: 720 }
/** A4 at 150 pixels per inch. */
const PAGE = { w: 1240, h: 1754 }
const SLIDE_MS = 4000
const VIDEO_MS = 2500
const FONT = '"Plus Jakarta Sans Variable", system-ui, sans-serif'

function make<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text) el.textContent = text
  parent.append(el)
  return el
}

const photoKey = (ref: PhotoRef | null) => !ref ? '' : ref.kind === 'stored' ? 's:' + ref.id : 'b:' + ref.path
const images = new Map<string, Promise<HTMLImageElement | null>>()
/** The photo, or null when it cannot be shown, e.g. it is not on this device. */
function loadImage(ref: PhotoRef | null): Promise<HTMLImageElement | null> {
  const key = photoKey(ref)
  if (!ref) return Promise.resolve(null)
  let found = images.get(key)
  if (!found) {
    found = new Promise(resolve => {
      const src = photoUrl(ref)
      if (!src) { resolve(null); return }
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => resolve(null)
      img.src = src
    })
    images.set(key, found)
  }
  return found
}

/** Describes a frame in words, for the canvas's label and the announcement. */
export function describeFrame(frame: Frame): string {
  const date = frame.date ? formatDay(frame.date, { day: 'numeric', month: 'long', year: 'numeric' }) + '. ' : ''
  return `${date}${frame.heading}. ${frame.text}${frame.detail ? '. ' + frame.detail : ''}`
}

function lines(ctx: CanvasRenderingContext2D, text: string, max: number, limit: number): string[] {
  const all = wrapText(s => ctx.measureText(s).width, text, max)
  if (all.length <= limit) return all
  const kept = all.slice(0, limit)
  kept[limit - 1] = kept[limit - 1].replace(/\s*\S*$/, '') + '…'
  return kept
}

/**
 * Draws one frame. Landscape (the recap) puts the photo full-bleed under a dark band;
 * portrait (a yearbook page) puts it above the words on white paper. `t` runs from 0 to 1
 * across the frame's time; with motion the photo drifts in slowly, otherwise it keeps still.
 */
export function drawFrame(ctx: CanvasRenderingContext2D, frame: Frame, w: number, h: number, img: HTMLImageElement | null, t: number, motion: boolean): void {
  const portrait = h > w
  const ink = portrait ? '#1b1d22' : '#ffffff', soft = portrait ? '#4b5060' : '#e3e6ee'
  ctx.save()
  ctx.fillStyle = portrait ? '#ffffff' : '#101418'
  ctx.fillRect(0, 0, w, h)
  const box = portrait ? { x: w * 0.08, y: h * 0.07, w: w * 0.84, h: h * 0.55 } : { x: 0, y: 0, w, h }
  if (img && frame.kind === 'moment') {
    const zoom = motion ? 1 + 0.06 * Math.min(1, Math.max(0, t)) : 1
    const k = Math.max(box.w / img.naturalWidth, box.h / img.naturalHeight) * zoom
    const sw = box.w / k, sh = box.h / k
    const sx = (img.naturalWidth - sw) * frame.x / 100, sy = (img.naturalHeight - sh) * frame.y / 100
    ctx.save()
    ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip()
    ctx.drawImage(img, sx, sy, sw, sh, box.x, box.y, box.w, box.h)
    ctx.restore()
    if (!portrait) {
      const shade = ctx.createLinearGradient(0, h * 0.3, 0, h)
      // Dark enough under the words for light text on any photo.
      shade.addColorStop(0, 'rgba(10,12,16,0)'); shade.addColorStop(0.45, 'rgba(10,12,16,0.7)'); shade.addColorStop(1, 'rgba(10,12,16,0.94)')
      ctx.fillStyle = shade; ctx.fillRect(0, 0, w, h)
    }
  }
  const unit = portrait ? w / 1240 * 1.6 : h / 720
  const left = portrait ? box.x : w * 0.06, width = portrait ? box.w : w * 0.82
  const centred = frame.kind !== 'moment'
  ctx.textAlign = centred ? 'center' : 'left'
  ctx.textBaseline = 'alphabetic'
  const x = centred ? w / 2 : left
  if (centred) {
    ctx.fillStyle = ink
    ctx.font = `700 ${Math.round(64 * unit)}px ${FONT}`
    ctx.fillText(frame.heading, x, h * 0.46)
    ctx.fillStyle = soft
    ctx.font = `500 ${Math.round(32 * unit)}px ${FONT}`
    lines(ctx, frame.text, w * 0.8, 3).forEach((line, i) => ctx.fillText(line, x, h * 0.46 + (64 + i * 42) * unit))
    ctx.restore()
    return
  }
  // Words from the bottom of the band (recap) or below the photo (page), top down.
  const blocks: { text: string, size: number, weight: number, colour: string, max: number }[] = [
    ...(frame.date ? [{ text: formatDay(frame.date, { day: 'numeric', month: 'long', year: 'numeric' }), size: 20, weight: 600, colour: soft, max: 1 }] : []),
    { text: frame.heading, size: 26, weight: 600, colour: soft, max: 1 },
    { text: frame.text, size: 40, weight: 700, colour: ink, max: 3 },
    ...(frame.detail ? [{ text: frame.detail, size: 24, weight: 500, colour: soft, max: 2 }] : []),
  ]
  const laid = blocks.map(b => {
    ctx.font = `${b.weight} ${Math.round(b.size * unit)}px ${FONT}`
    return { ...b, lines: lines(ctx, b.text, width, b.max), lead: b.size * 1.3 * unit }
  })
  const height = laid.reduce((sum, b) => sum + b.lines.length * b.lead, 0) + (laid.length - 1) * 10 * unit
  let y = portrait ? box.y + box.h + 70 * unit : h - 56 * unit - height
  if (!img && !portrait) y = (h - height) / 2
  for (const b of laid) {
    ctx.font = `${b.weight} ${Math.round(b.size * unit)}px ${FONT}`
    ctx.fillStyle = b.colour
    for (const line of b.lines) { y += b.lead; ctx.fillText(line, x, y) }
    y += 10 * unit
  }
  ctx.restore()
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const VIDEO_TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']
export const videoType = (): string | null => typeof MediaRecorder === 'undefined' || !('captureStream' in HTMLCanvasElement.prototype) ? null
  : VIDEO_TYPES.find(t => MediaRecorder.isTypeSupported(t)) ?? null

/** Records the frames as a video in real time; rejects with an AbortError if cancelled. */
async function recordVideo(frames: readonly Frame[], motion: boolean, signal: AbortSignal): Promise<Blob> {
  const type = videoType()
  if (!type) throw new Error('This browser cannot make videos.')
  const canvas = document.createElement('canvas')
  canvas.width = RECAP.w; canvas.height = RECAP.h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot draw the video.')
  const pictures = await Promise.all(frames.map(f => loadImage(f.photo)))
  const stream = canvas.captureStream(30)
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 4_000_000 })
  const chunks: Blob[] = []
  recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
  const stopped = new Promise<void>(r => { recorder.onstop = () => r() })
  drawFrame(ctx, frames[0], RECAP.w, RECAP.h, pictures[0], 0, motion)
  recorder.start(250)
  try {
    for (let i = 0; i < frames.length; i++) {
      const begin = performance.now()
      for (let elapsed = 0; elapsed < VIDEO_MS; elapsed = performance.now() - begin) {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError')
        drawFrame(ctx, frames[i], RECAP.w, RECAP.h, pictures[i], elapsed / VIDEO_MS, motion)
        await sleep(33)
      }
    }
  } finally {
    recorder.stop()
    await stopped
    stream.getTracks().forEach(track => track.stop())
  }
  return new Blob(chunks, { type: type.split(';')[0] })
}

/** The yearbook: one A4 page per frame, the title page first. */
async function yearbookPdf(frames: readonly Frame[]): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = PAGE.w; canvas.height = PAGE.h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot draw the yearbook.')
  const pages: PdfPage[] = []
  for (const frame of frames) {
    drawFrame(ctx, frame, PAGE.w, PAGE.h, await loadImage(frame.photo), 1, false)
    const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.88))
    if (!blob) throw new Error('A page could not be drawn.')
    pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: PAGE.w, height: PAGE.h })
  }
  return imagesPdf(pages, A4)
}

export function renderYear(page: HTMLElement, ctx: YearContext): void {
  // Photo addresses change when the board does, so each visit loads them afresh.
  images.clear()
  const bar = make(page, 'div', '', 'detailbar')
  make(bar, 'a', '←  My board').href = '#/'
  const content = make(page, 'div', '', 'story year-review')
  const title = make(content, 'h1', 'Year in review')
  title.tabIndex = -1
  make(content, 'p', 'Tick the moments to keep. Only ticked moments appear in the recap, the video and the yearbook. Private goals start unticked; notes are never included. Everything is made on this device.', 'year-intro')

  const thisYear = new Date().getFullYear()
  const yearLabel = make(content, 'label', 'Year ', 'tracker-field')
  const yearSelect = make(yearLabel, 'select')
  for (const y of highlightYears(ctx.goals(), ctx.reflections(), thisYear)) {
    const option = make(yearSelect, 'option', String(y)); option.value = String(y)
  }
  yearSelect.value = String(thisYear)

  const picker = make(content, 'fieldset', '', 'year-moments')
  const legend = make(picker, 'legend', 'Moments')
  const tools = make(picker, 'div', '', 'year-tools')
  const all = make(tools, 'button', 'Tick all'); all.type = 'button'
  const none = make(tools, 'button', 'Untick all'); none.type = 'button'
  const listEl = make(picker, 'ul', '', 'year-list')

  const recap = make(content, 'section', '', 'year-recap')
  make(recap, 'h2', 'Recap')
  const canvas = make(recap, 'canvas', '', 'year-canvas')
  canvas.width = RECAP.w; canvas.height = RECAP.h
  // The picture repeats the words below it, which are the real text.
  canvas.setAttribute('aria-hidden', 'true')
  const draw2d = canvas.getContext('2d')!
  const controls = make(recap, 'div', '', 'year-controls')
  const prev = make(controls, 'button', 'Previous'); prev.type = 'button'
  const play = make(controls, 'button', 'Play', 'year-play'); play.type = 'button'
  const next = make(controls, 'button', 'Next'); next.type = 'button'
  const counter = make(controls, 'span', '', 'year-counter')
  // The frame's words, readable at any screen size and by screen readers.
  const words = make(recap, 'p', '', 'year-words')
  const caption = make(recap, 'p', '', 'year-caption visually-hidden')
  caption.setAttribute('aria-live', 'polite')

  const exportsRow = make(content, 'div', '', 'year-exports')
  const video = make(exportsRow, 'button', 'Download video', 'year-video'); video.type = 'button'
  const book = make(exportsRow, 'button', 'Download yearbook (PDF)', 'year-book'); book.type = 'button'
  const status = make(content, 'p', '', 'year-status')
  status.setAttribute('role', 'status')
  if (!videoType()) { video.disabled = true; video.title = 'This browser cannot make videos.' }

  let highlights: Highlight[] = []
  let chosen = new Set<string>()
  let frames: Frame[] = []
  let index = 0
  let playing = false
  let startedAt = 0
  let timer = 0
  let recording: AbortController | null = null
  const year = () => Number(yearSelect.value)

  function load() {
    highlights = collectHighlights(ctx.goals(), ctx.reflections(), year())
    chosen = defaultChosen(highlights)
    legend.textContent = `Moments of ${year()}`
    listEl.replaceChildren()
    if (!highlights.length) make(listEl, 'li', `No finished milestones or reflections in ${year()} yet.`, 'year-empty')
    for (const h of highlights) {
      const li = make(listEl, 'li'), label = make(li, 'label'), box = make(label, 'input')
      box.type = 'checkbox'; box.checked = chosen.has(h.id); box.value = h.id
      box.onchange = () => { if (box.checked) chosen.add(h.id); else chosen.delete(h.id); rebuild(true) }
      const when = h.kind === 'month' ? monthName(h.heading) : formatDay(h.date, { day: 'numeric', month: 'short' })
      label.append(` ${when} · ${h.kind === 'month' ? 'Reflection' : h.heading}: ${h.text}${h.private ? ' (private)' : ''}`)
    }
    all.disabled = none.disabled = !highlights.length
    rebuild(false)
  }
  function rebuild(announce: boolean) {
    stop()
    frames = framesFor(highlights, chosen, year(), monthName)
    index = 0
    const empty = chosen.size === 0
    book.disabled = empty || !!recording
    if (videoType()) video.disabled = empty && !recording
    show(false)
    if (announce) status.textContent = `${chosen.size} ${chosen.size === 1 ? 'moment' : 'moments'} ticked.`
  }
  function render(t: number) {
    const frame = frames[index]
    void loadImage(frame.photo).then(img => {
      // A later slide may be on show by the time this photo loads.
      if (frames[index] === frame) drawFrame(draw2d, frame, RECAP.w, RECAP.h, img, t, ctx.motion())
    })
  }
  function show(announce: boolean) {
    const frame = frames[index]
    render(0)
    counter.textContent = `${index + 1} of ${frames.length}`
    words.textContent = describeFrame(frame)
    // A button about to be disabled under focus hands focus to Play first.
    for (const [b, off] of [[prev, index === 0], [next, index === frames.length - 1]] as const) {
      if (off && document.activeElement === b) play.focus()
      b.disabled = off
    }
    caption.textContent = announce ? `Slide ${index + 1} of ${frames.length}: ${describeFrame(frame)}` : ''
  }
  function go(to: number, announce = true) {
    index = Math.max(0, Math.min(frames.length - 1, to))
    startedAt = performance.now()
    show(announce)
  }
  function tick() {
    if (!playing) return
    if (!canvas.isConnected) { stop(); return }
    const t = (performance.now() - startedAt) / SLIDE_MS
    if (t >= 1) {
      if (index === frames.length - 1) { stop(); caption.textContent = 'End of the recap.'; return }
      go(index + 1, false)
    } else if (ctx.motion()) render(t)
    timer = ctx.motion() ? requestAnimationFrame(tick) : window.setTimeout(tick, 250)
  }
  function stop() {
    playing = false
    cancelAnimationFrame(timer); clearTimeout(timer)
    play.textContent = 'Play'
  }
  play.onclick = () => {
    if (playing) { stop(); caption.textContent = 'Paused.'; return }
    if (index === frames.length - 1) go(0, false)
    playing = true
    play.textContent = 'Pause'
    startedAt = performance.now()
    // Slides are not read out one by one while playing; Pause, then Previous or Next, reads each.
    caption.textContent = `Playing from slide ${index + 1} of ${frames.length}. Each slide shows for ${SLIDE_MS / 1000} seconds.`
    tick()
  }
  prev.onclick = () => go(index - 1)
  next.onclick = () => go(index + 1)
  all.onclick = () => { chosen = new Set(highlights.map(h => h.id)); listEl.querySelectorAll('input').forEach(b => { b.checked = true }); rebuild(true) }
  none.onclick = () => { chosen.clear(); listEl.querySelectorAll('input').forEach(b => { b.checked = false }); rebuild(true) }
  yearSelect.onchange = () => { load(); status.textContent = `Showing ${year()}.` }

  video.onclick = async () => {
    if (recording) { recording.abort(); return }
    const controller = new AbortController()
    recording = controller
    stop()
    const list = frames.slice(), forYear = year()
    // Leaving the page cancels the video: nothing is downloaded from another page.
    const watchdog = window.setInterval(() => { if (!canvas.isConnected) controller.abort() }, 300)
    video.textContent = 'Cancel video'
    book.disabled = true
    status.textContent = `Making the video: about ${Math.ceil(list.length * VIDEO_MS / 1000)} seconds. Keep this page open.`
    try {
      const blob = await recordVideo(list, ctx.motion(), controller.signal)
      if (controller.signal.aborted || !canvas.isConnected) throw new DOMException('Cancelled', 'AbortError')
      downloadBlob(blob, `my-${forYear}-recap.${blob.type === 'video/mp4' ? 'mp4' : 'webm'}`)
      status.textContent = 'Video downloaded. Check your downloads.'
    } catch (error) {
      status.textContent = error instanceof DOMException && error.name === 'AbortError' ? 'Video cancelled. Nothing was downloaded.'
        : error instanceof Error ? error.message : 'The video could not be made.'
    } finally {
      clearInterval(watchdog)
      recording = null
      video.textContent = 'Download video'
      book.disabled = chosen.size === 0
      video.disabled = chosen.size === 0
    }
  }
  book.onclick = async () => {
    book.disabled = true
    status.textContent = 'Making the yearbook…'
    try {
      const list = frames.slice(), forYear = year()
      const pdf = await yearbookPdf(list)
      if (!canvas.isConnected) return
      downloadBlob(pdf, `my-${forYear}-yearbook.pdf`)
      status.textContent = `Yearbook downloaded: ${list.length} pages. Check your downloads.`
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'The yearbook could not be made.'
    } finally { book.disabled = chosen.size === 0 || !!recording }
  }

  void document.fonts?.ready.then(() => { if (canvas.isConnected) render(0) })
  load()
  title.focus({ preventScroll: true })
}
