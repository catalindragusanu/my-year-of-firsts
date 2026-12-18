/*
  Celebration wallpaper (M11). When every step of a goal is done, its page offers one
  celebration image for that completion. Nothing is made or downloaded until you ask:
  the preview is drawn on request and the file only on "Download". Downloading it or saying
  "No thanks" uses up the offer; closing the preview keeps it. Finishing the goal again
  later is a new completion.
*/
import type { Goal } from './model'
import { categoryOf, inPublicMode, milestonesOf, shownTitle } from './content'
import { formatDate } from './locale'
import { photoUrl } from './photos'
import { fitText } from './text'
import { readTheme, withAlpha } from './theme'

export const CELEBRATION = { width: 1080, height: 1920 }

function image(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('The photo could not be loaded.')); i.src = src })
}

/** Draws the celebration for `goal` on `canvas` at `scale` of full size. */
export async function drawCelebration(canvas: HTMLCanvasElement, goal: Goal, scale = 1): Promise<void> {
  const t = readTheme()
  // In public mode a private goal is celebrated with its category's picture, not its own photo.
  const neutral = inPublicMode() && goal.private ? categoryOf(goal).album[0]?.src : undefined
  const photo = await image(neutral ?? photoUrl(goal.photo))
  const { width: w, height: h } = CELEBRATION
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Your browser could not create the image.')
  ctx.scale(scale, scale)
  // The photo fills the image, cropped around the goal's focus point.
  const k = Math.max(w / photo.naturalWidth, h / photo.naturalHeight)
  const sw = w / k, sh = h / k
  const sx = (photo.naturalWidth - sw) * goal.x / 100, sy = (photo.naturalHeight - sh) * goal.y / 100
  ctx.drawImage(photo, sx, sy, sw, sh, 0, 0, w, h)
  const shade = ctx.createLinearGradient(0, h * .35, 0, h)
  shade.addColorStop(0, withAlpha(t['ink-950'], .1)); shade.addColorStop(1, withAlpha(t['ink-950'], .92))
  ctx.fillStyle = shade; ctx.fillRect(0, 0, w, h)
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = t['gold-300']
  ctx.font = `800 140px ${t['font-display']}`
  ctx.fillText('Done!', 80, h * .62)
  const measure = (value: string, size: number) => { ctx.font = `600 ${size}px ${t['font-sans']}`; return ctx.measureText(value).width }
  const title = fitText(measure, shownTitle(goal), 920, 3, 64, 36)
  ctx.fillStyle = t['champagne-50']
  ctx.font = `600 ${title.size}px ${t['font-sans']}`
  title.lines.forEach((line, i) => ctx.fillText(line, 80, h * .62 + 90 + i * (title.size + 12)))
  const steps = milestonesOf(goal).length
  ctx.font = `500 34px ${t['font-sans']}`
  ctx.fillStyle = t['champagne-200']
  ctx.fillText(`${steps} ${steps === 1 ? 'step' : 'steps'} finished · ${formatDate(Date.now())}`, 80, h - 160)
}

export type CelebrationContext = {
  goal: () => Goal
  /** The offer has been used: by a download or by "No thanks". */
  done: (message: string) => void
}

/** The offer on a finished goal's page, and the preview dialog it opens. */
export function renderCelebration(parent: HTMLElement, ctx: CelebrationContext): void {
  const section = document.createElement('section')
  section.className = 'celebrate'
  section.setAttribute('aria-labelledby', 'celebrate-title')
  section.innerHTML = '<h2 id="celebrate-title">Goal complete</h2><p>Every step is done. Would you like a celebration wallpaper? It shows the photo, the title and the number of steps; notes are never included.</p><div class="celebrate-actions"><button type="button" class="celebrate-make">Make a celebration wallpaper</button><button type="button" class="celebrate-skip">No thanks</button></div>'
  parent.append(section)
  section.querySelector<HTMLButtonElement>('.celebrate-skip')!.onclick = () => { section.remove(); ctx.done('Celebration skipped') }
  section.querySelector<HTMLButtonElement>('.celebrate-make')!.onclick = () => open(section, ctx)
}

function open(section: HTMLElement, ctx: CelebrationContext): void {
  const trigger = document.activeElement as HTMLElement | null
  const dialog = document.createElement('dialog')
  dialog.className = 'celebrate-dialog'
  dialog.setAttribute('aria-labelledby', 'celebrate-dialog-title')
  dialog.innerHTML = '<h2 id="celebrate-dialog-title">Celebration wallpaper</h2><canvas role="img"></canvas><p class="celebrate-status" role="status">Preparing the preview…</p><div class="celebrate-actions"><button type="button" class="celebrate-download" disabled>Download PNG</button><button type="button" class="celebrate-close">Close</button></div>'
  document.body.append(dialog)
  const canvas = dialog.querySelector('canvas')!
  const status = dialog.querySelector<HTMLElement>('.celebrate-status')!
  const download = dialog.querySelector<HTMLButtonElement>('.celebrate-download')!
  const goal = ctx.goal(), steps = milestonesOf(goal).length
  canvas.setAttribute('aria-label', `Preview: Done! ${shownTitle(goal)}, ${steps} ${steps === 1 ? 'step' : 'steps'} finished`)
  // Work still running when the dialog closes must not touch it again.
  let closed = false
  dialog.querySelector<HTMLButtonElement>('.celebrate-close')!.onclick = () => dialog.close()
  dialog.addEventListener('close', () => { closed = true; canvas.width = canvas.height = 0; dialog.remove(); (section.isConnected ? trigger : document.querySelector<HTMLElement>('.story h1'))?.focus() }, { once: true })
  dialog.showModal()
  drawCelebration(canvas, ctx.goal(), .3).then(() => {
    if (closed) { canvas.width = canvas.height = 0; return }
    status.textContent = 'Preview ready: 1080 × 1920 px, for a phone.'; download.disabled = false
  }).catch(error => { if (!closed) status.textContent = error instanceof Error ? error.message : 'The preview could not be made.' })
  download.onclick = async () => {
    download.disabled = true
    status.textContent = 'Preparing the full-size image…'
    const full = document.createElement('canvas')
    try {
      await drawCelebration(full, ctx.goal())
      const blob = await new Promise<Blob | null>(r => full.toBlob(r, 'image/png'))
      full.width = full.height = 0
      if (closed) return // closed before it was ready: nothing is downloaded
      if (!blob) throw new Error('The download failed. Please try again.')
      const url = URL.createObjectURL(blob), link = document.createElement('a')
      link.href = url; link.download = 'my-2027-celebration.png'; link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 30000)
      status.textContent = 'Your celebration wallpaper is ready. Check your downloads.'
      section.remove()
      ctx.done('Celebration wallpaper downloaded')
      if (!closed) dialog.querySelector<HTMLButtonElement>('.celebrate-close')?.focus()
    } catch (error) {
      full.width = full.height = 0
      if (closed) return
      download.disabled = false
      status.textContent = error instanceof Error ? error.message : 'The download failed. Please try again.'
    }
  }
}
