import './export.css';
import { categoryOf, personal, templates } from './content';
import { boardLayout, coverCrop, defaultWallpaper, HAND, logicalSize, milestoneMetrics, paginate, presets, previewScale, safeArea, SERIF, TYPE_STYLES, type Preset, type Rect, type TypeStyle, type WallpaperOptions } from './layout';
import { fitText, wrapText } from './text';
import { fontsReady, readTheme, withAlpha, type Theme } from './theme';
import { formatDate } from './locale';
import { collageRects, defaultPlace } from './collage';
import { POSTER_DPI, posterPdf } from './poster';
import type { CollagePlace } from './model';

/** A photo cover drawn over part of an image (RP07), in fractions of the image (0–1). */
export type Box = { x: number, y: number, w: number, h: number }

/** What an export needs from a goal. Notes are never part of it. */
export type ExportGoal = {
  title: string
  category: string
  /** Same-origin path or a blob: URL of a stored photo. */
  src: string
  x: number
  y: number
  alt: string
  private: boolean
  milestones: { text: string, done: boolean }[]
  /** The title in other languages (P7). */
  captions?: { lang: string, text: string }[]
  /** Its place in the collage (D6). */
  place?: CollagePlace
  /** The goal's own photos (RF09). */
  album?: { src: string, caption: string }[]
  /** Real photos from finished steps, for the goal and memory wallpaper (RF02). */
  real?: { src: string, caption: string, date: string | null }[]
}

export type ExportMode = 'board' | 'goal' | 'memory';
export type ExportExtras = {
  /** The board's countdown text (F5), such as "212 days to the end of 2027". */
  countdown?: () => string
  /** The board is shown as a collage (D6): offer the same layout for the image. */
  collage?: boolean
  /** Called after each image or poster is downloaded (F10). */
  onDownload?: () => void
}

function localImage(src: string): Promise<HTMLImageElement> {
  const url = new URL(src, location.href);
  const sameOrigin = url.origin === location.origin && (url.protocol === location.protocol || url.protocol === 'blob:');
  if (!sameOrigin) {
    return Promise.reject(new Error('Only local photos can be exported.'));
  }
  return new Promise((resolve, reject) => {
    const image = new Image();
    const timeout = window.setTimeout(() => { image.src = ''; reject(new Error('A photo took too long to load.')); }, 12000);
    image.onload = () => { clearTimeout(timeout); resolve(image); };
    image.onerror = () => { clearTimeout(timeout); reject(new Error('A photo could not be loaded. Please replace it and try again.')); };
    image.src = src;
  });
}

/** What a drawing reports, for the browser tests: marks, covers and whether every title fitted. */
/** `prints`: each board photo's resolution on a poster (F11). */
type Report = { marks: Mark[], covers: Rect[], fits: boolean[], prints: { title: string, dpi: number }[] };
const emptyReport = (): Report => ({ marks: [], covers: [], fits: [], prints: [] });

/** Covers are always this near-black, whatever the theme: light themes have a light "ink". */
const COVER_FILL = '#100f0f';

/**
 * Draws `image` to fill the box, then any covers (RP07) over the part of the box they
 * fall in. Covers are solid, so nothing of what is under them reaches the exported pixels.
 */
function cover(ctx: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, w: number, h: number, px = 50, py = 50, boxes: Box[] = [], report?: Report) {
  const crop = coverCrop(image.naturalWidth, image.naturalHeight, w, h, px, py);
  ctx.drawImage(image, crop.x, crop.y, crop.w, crop.h, x, y, w, h);
  if (!boxes.length) return;
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.fillStyle = COVER_FILL;
  const k = w / crop.w;
  for (const box of boxes) {
    const bx = x + (box.x * image.naturalWidth - crop.x) * k, by = y + (box.y * image.naturalHeight - crop.y) * k;
    const bw = box.w * image.naturalWidth * k, bh = box.h * image.naturalHeight * k;
    ctx.fillRect(bx, by, bw, bh);
    const left = Math.max(x, bx), top = Math.max(y, by), right = Math.min(x + w, bx + bw), bottom = Math.min(y + h, by + bh);
    if (right > left && bottom > top) report?.covers.push({ x: left, y: top, w: right - left, h: bottom - top });
  }
  ctx.restore();
}

/** The words written beside each milestone when written status is on (RA08). */
export const statusWord = (done: boolean) => done ? 'Done' : 'To do';

/** Lines of `text` in the context's current font, no wider than `width`. */
const lines = (ctx: CanvasRenderingContext2D, text: string, width: number) =>
  wrapText(value => ctx.measureText(value).width, text, width);

/** The canvas font for a title in the chosen lettering (RD07). */
function titleFont(t: Theme, style: TypeStyle | undefined, size: number): string {
  if (style === 'serif') return `600 ${size}px ${SERIF}`;
  if (style === 'hand') return `400 ${size}px ${HAND}`;
  return `700 ${size}px ${t['font-sans']}`;
}

/** Fits a title in `maxLines` lines, shrinking it first (RD07), and records whether it fitted. */
function fitTitle(ctx: CanvasRenderingContext2D, font: (size: number) => string, text: string, width: number, maxLines: number, largest: number, smallest: number, report: Report) {
  const fitted = fitText((value, size) => { ctx.font = font(size); return ctx.measureText(value).width; }, text, width, maxLines, largest, smallest);
  report.fits.push(!fitted.truncated);
  ctx.font = font(fitted.size);
  return fitted;
}

/** A drawn completion mark, in logical units: lets tests check it in greyscale (RA08). */
export type Mark = { x: number, y: number, r: number, done: boolean }

/** The countdown and the date it was made, so a wallpaper never looks current when it is not (F5). */
function countdownLine(options: WallpaperOptions): string | null {
  return options.countdown ? `${options.countdown} · as of ${options.madeOn ?? ''}` : null;
}

function drawMilestones(ctx: CanvasRenderingContext2D, t: Theme, goal: ExportGoal, photo: HTMLImageElement, preset: Preset, page: number, options: WallpaperOptions, report: Report, boxes: Box[]) {
  const desktop = !!preset.desktop;
  const m = milestoneMetrics(preset, options);
  const steps = goal.milestones.map(step => options.writtenStatus ? `${statusWord(step.done)} · ${step.text}` : step.text);
  const done = new Set(goal.milestones.flatMap((step, i) => step.done ? [i] : []));
  const font = t['font-sans'];
  const { x, width, top, bottom, size, lineHeight, titleSize } = m;
  const tx = desktop ? 144 : x;
  const titleOf = (s: number) => titleFont(t, options.typeStyle, s);
  const title = fitTitle(ctx, titleOf, goal.title, desktop ? 720 : width, 3, titleSize, Math.round(titleSize * .6), report);
  const titleY = top + 58;
  const step = title.size + 7;
  const photoY = titleY + title.lines.length * step + 22;
  const photoH = desktop ? bottom - photoY : Math.min(480, Math.max(240, (bottom - photoY) * (options.largePrint ? .3 : .36)));
  const listY = desktop ? top : photoY + photoH + 35;
  ctx.fillStyle = withAlpha(t['ink-950'], .91);
  ctx.beginPath(); ctx.roundRect(70, top - 32, desktop ? 1780 : 940, bottom - top + 66, 28); ctx.fill();
  ctx.textBaseline = 'top';
  ctx.fillStyle = t['gold-300']; ctx.font = `700 32px ${font}`;
  ctx.fillText('2027   /   MY GOAL', tx, top);
  ctx.fillStyle = t['champagne-50']; ctx.font = titleOf(title.size);
  title.lines.forEach((line, i) => ctx.fillText(line, tx, titleY + i * step));
  cover(ctx, photo, tx, photoY, desktop ? 720 : width, photoH, goal.x, goal.y, boxes, report);
  ctx.fillStyle = t['gold-300']; ctx.font = `700 32px ${font}`;
  ctx.fillText('Milestones', x, listY);
  ctx.textAlign = 'right'; ctx.fillText(done.size + ' of ' + steps.length + ' complete', x + width, listY); ctx.textAlign = 'left';
  ctx.fillStyle = withAlpha(t['copper-600'], .7); ctx.fillRect(x, listY + 54, width, 8);
  ctx.fillStyle = t['gold-400']; ctx.fillRect(x, listY + 54, width * done.size / Math.max(1, steps.length), 8);
  ctx.font = `500 ${size}px ${font}`;
  const start = listY + 93;
  const countdown = countdownLine(options);
  const reserve = countdown ? 40 : 0;
  const rows = steps.map(text => lines(ctx, text, width - 65));
  const pages = paginate(rows.map(row => row.length * lineHeight + m.gap), bottom - 34 - reserve - start, m.perPage);
  let y = start;
  const r = Math.round(size * .42);
  for (const i of pages[page] ?? []) {
    const cx = x + 18, cy = y + size / 2;
    report.marks.push({ x: cx, y: cy, r, done: done.has(i) });
    // A finished step is a filled disc with a dark tick, an open one a hollow ring:
    // the two differ in shape and in lightness, so they survive a greyscale print.
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    if (done.has(i)) {
      ctx.fillStyle = t['gold-400']; ctx.fill();
      ctx.strokeStyle = t['ink-950']; ctx.lineWidth = Math.max(3, size / 10);
      ctx.beginPath(); ctx.moveTo(cx - r * .5, cy); ctx.lineTo(cx - r * .1, cy + r * .4); ctx.lineTo(cx + r * .55, cy - r * .45); ctx.stroke();
    } else {
      ctx.strokeStyle = t['text-muted']; ctx.stroke();
    }
    ctx.fillStyle = done.has(i) ? t['gold-300'] : t['champagne-50'];
    for (const line of rows[i]) { ctx.fillText(line, x + 58, y); y += lineHeight; }
    y += m.gap;
  }
  if (pages.length > 1) { ctx.fillStyle = t['champagne-50']; ctx.font = `500 ${options.largePrint ? 34 : 26}px ${font}`; ctx.fillText('Page ' + (page + 1) + ' of ' + pages.length, x, bottom - (options.largePrint ? 34 : 26)); }
  if (countdown) {
    ctx.fillStyle = t['gold-300']; ctx.font = `600 24px ${font}`; ctx.textAlign = 'right';
    ctx.fillText(countdown, x + width, bottom - 26 - (pages.length > 1 ? 40 : 0)); ctx.textAlign = 'left';
  }
  return pages.length;
}

type MemoryChoice = { src: string, date: string | null, showDate: boolean };

/**
 * The goal and memory wallpaper (RF02): the original vision beside the real moment, with
 * the date it happened unless the person hides it.
 */
function drawMemory(ctx: CanvasRenderingContext2D, t: Theme, goal: ExportGoal, vision: HTMLImageElement, real: HTMLImageElement, preset: Preset, options: WallpaperOptions, memory: MemoryChoice, report: Report, covers: (src: string) => Box[]) {
  const desktop = !!preset.desktop;
  const { w } = logicalSize(preset);
  const safe = safeArea(preset);
  const font = t['font-sans'];
  const left = 70, right = w - 70;
  const top = desktop ? 90 : safe.y + 20, bottom = desktop ? 990 : safe.y + safe.h - 20;
  ctx.fillStyle = withAlpha(t['ink-950'], .91);
  ctx.beginPath(); ctx.roundRect(left, top, right - left, bottom - top, 28); ctx.fill();
  ctx.textBaseline = 'top';
  const x = left + 50, width = right - left - 100;
  ctx.fillStyle = t['gold-300']; ctx.font = `700 30px ${font}`;
  ctx.fillText('2027   /   VISION AND MEMORY', x, top + 40);
  const title = fitTitle(ctx, s => titleFont(t, options.typeStyle, s), goal.title, width, 2, desktop ? 58 : 60, 36, report);
  ctx.fillStyle = t['champagne-50'];
  title.lines.forEach((line, i) => ctx.fillText(line, x, top + 92 + i * (title.size + 7)));
  const photosTop = top + 92 + title.lines.length * (title.size + 7) + 30;
  const label = 58, gap = 30;
  const frames = desktop
    ? [0, 1].map(i => ({ x: x + i * ((width + gap) / 2), y: photosTop, w: (width - gap) / 2, h: bottom - 50 - photosTop - label }))
    : [0, 1].map(i => { const h = (bottom - 40 - photosTop - gap - 2 * label) / 2; return { x, y: photosTop + i * (h + label + gap), w: width, h }; });
  const captions = ['Vision', memory.showDate && memory.date ? `Real · ${memory.date}` : 'Real'];
  const sources: [HTMLImageElement, number, number, string][] = [[vision, goal.x, goal.y, goal.src], [real, 50, 50, memory.src]];
  sources.forEach(([image, px, py, src], i) => {
    const f = frames[i];
    cover(ctx, image, f.x, f.y, f.w, f.h, px, py, covers(src), report);
    ctx.strokeStyle = t['copper-500']; ctx.lineWidth = 2; ctx.strokeRect(f.x, f.y, f.w, f.h);
    ctx.fillStyle = i ? t['gold-300'] : t['champagne-50']; ctx.font = `700 32px ${font}`;
    ctx.fillText(captions[i], f.x, f.y + f.h + 14);
  });
}

/**
 * Draws the image. `quality` scales the whole drawing: a preview is the download drawn
 * smaller, with the same layout (RI02, RI06).
 */
async function render(canvas: HTMLCanvasElement, goals: ExportGoal[], preset: Preset, page: number | null, options: WallpaperOptions = defaultWallpaper, quality = 1, report: Report = emptyReport(), covers: (src: string) => Box[] = () => [], memory: MemoryChoice | null = null) {
  const t = readTheme();
  const [room, photos, real] = await Promise.all([
    localImage('/room.jpg'),
    Promise.all(goals.map(goal => localImage(goal.src))),
    memory ? localImage(memory.src) : Promise.resolve(null),
    fontsReady(t),
  ]);
  canvas.width = Math.round(preset.width * quality);
  canvas.height = Math.round(preset.height * quality);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser could not create the image.');
  const { scale, w, h } = logicalSize(preset);
  ctx.scale(scale * canvas.width / preset.width, scale * canvas.height / preset.height);
  ctx.fillStyle = t['ink-950']; ctx.fillRect(0, 0, w, h);
  cover(ctx, room, 0, 0, w, h);
  ctx.fillStyle = withAlpha(t['ink-950'], .48);
  ctx.fillRect(0, 0, w, h);
  for (const [x, color] of [[0, t['steel-600']], [w, t['copper-700']]] as const) {
    const glow = ctx.createRadialGradient(x, h * .5, 0, x, h * .5, w * .8);
    glow.addColorStop(0, withAlpha(color, .4)); glow.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
  }
  if (memory && real) { drawMemory(ctx, t, goals[0], photos[0], real, preset, options, memory, report, covers); return 1; }
  if (page !== null) return drawMilestones(ctx, t, goals[0], photos[0], preset, page, options, report, covers(goals[0].src));

  const { title, cells } = boardLayout(preset, goals.length);
  // The collage (D6) uses the same area, each goal at its place, tilted, never clipped.
  let rects: (Rect & { r: number })[] = cells.map(c => ({ ...c, r: 0 }));
  if (options.collage && cells.length) {
    const left = Math.min(...cells.map(c => c.x)), top = Math.min(...cells.map(c => c.y));
    const area = { x: left, y: top, w: Math.max(...cells.map(c => c.x + c.w)) - left, h: Math.max(...cells.map(c => c.y + c.h)) - top };
    rects = collageRects(goals.map((g, i) => g.place ?? defaultPlace(i, goals.length)), area);
  }
  const titleGradient = ctx.createLinearGradient(0, title.y, 0, title.y + 135);
  titleGradient.addColorStop(0, '#ffffff'); titleGradient.addColorStop(.5, t['champagne-200']); titleGradient.addColorStop(1, t['copper-500']);
  ctx.fillStyle = titleGradient;
  ctx.font = options.typeStyle === 'serif' ? `italic 600 138px ${SERIF}` : options.typeStyle === 'hand' ? `400 138px ${HAND}` : `italic 800 138px ${t['font-display']}`;
  ctx.fillText('2027', title.x, title.y + 124);
  ctx.fillStyle = t['champagne-50']; ctx.font = `500 28px ${t['font-sans']}`;
  ctx.fillText('My year of firsts', title.x + 6, title.y + 173);
  const countdown = countdownLine(options);
  if (countdown) {
    ctx.fillStyle = t['gold-300']; ctx.font = `600 26px ${t['font-sans']}`;
    if (preset.desktop) ctx.fillText(countdown, title.x + 6, title.y + 225);
    else { ctx.textAlign = 'right'; ctx.fillText(countdown, w - 64, title.y + 173); ctx.textAlign = 'left'; }
  }
  // Board captions keep their medium weight in the bold style; the other styles letter them too.
  const captionFont = (size: number) => !options.typeStyle || options.typeStyle === 'bold' ? `500 ${size}px ${t['font-sans']}` : titleFont(t, options.typeStyle, size);
  goals.forEach((goal, index) => {
    const { x, y, w: cw, h: cellH, r } = rects[index];
    ctx.save();
    if (r) { ctx.translate(x + cw / 2, y + cellH / 2); ctx.rotate(r * Math.PI / 180); ctx.translate(-(x + cw / 2), -(y + cellH / 2)); }
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.73)'; ctx.shadowBlur = 28; ctx.shadowOffsetY = 14;
    ctx.fillStyle = t['ink-800']; ctx.fillRect(x, y, cw, cellH); ctx.restore();
    const caption = fitTitle(ctx, captionFont, goal.title.slice(0, 100), cw - 40, 3, 35, 22, report);
    const fontSize = caption.size;
    const captionH = Math.max(75, caption.lines.length * (fontSize + 7) + 30);
    cover(ctx, photos[index], x + 5, y + 5, cw - 10, cellH - captionH - 5, goal.x, goal.y, covers(goal.src), report);
    if (preset.print) {
      const image = photos[index];
      report.prints.push({ title: goal.title, dpi: Math.round(POSTER_DPI * Math.min(image.naturalWidth / ((cw - 10) * scale), image.naturalHeight / ((cellH - captionH - 5) * scale))) });
    }
    const glass = ctx.createLinearGradient(x, y + cellH - captionH, x + cw, y + cellH);
    glass.addColorStop(0, t['ink-800']); glass.addColorStop(1, t['ink-950']);
    ctx.fillStyle = glass; ctx.fillRect(x + 5, y + cellH - captionH, cw - 10, captionH - 5);
    ctx.strokeStyle = t['copper-500']; ctx.lineWidth = 2; ctx.strokeRect(x, y, cw, cellH);
    ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.beginPath(); ctx.moveTo(x + 5, y + 5); ctx.lineTo(x + cw - 5, y + 5); ctx.stroke();
    ctx.fillStyle = t['champagne-50'];
    ctx.font = captionFont(fontSize);
    caption.lines.forEach((text, line) => ctx.fillText(text, x + 20, y + cellH - captionH + 22 + fontSize + line * (fontSize + 7)));
    ctx.restore();
  });
}

/** Frees a canvas's pixels at once instead of waiting for garbage collection (RI10). */
function release(canvas: HTMLCanvasElement): void {
  canvas.width = 0; canvas.height = 0;
}

const longDate = () => formatDate(Date.now());

/**
 * Opens a local-only export preview. Social exports require an explicit selection.
 * Private goals start excluded. They are added only by ticking them for this export,
 * and that choice is forgotten when the dialog closes.
 */
export function showExport(goals: ExportGoal[], modeOrMilestones: ExportMode | boolean = 'board', extras: ExportExtras = {}): void {
  document.querySelector<HTMLDialogElement>('.export-dialog')?.close();
  const mode: ExportMode = modeOrMilestones === true ? 'goal' : modeOrMilestones === false ? 'board' : modeOrMilestones;
  const milestones = mode !== 'board';
  const source = goals.slice(0, 6).map(goal => ({ ...goal }));
  const trigger = document.activeElement as HTMLElement | null;
  const dialog = document.createElement('dialog');
  dialog.className = 'export-dialog'; dialog.setAttribute('aria-labelledby', 'export-heading');
  dialog.innerHTML = `<div class="export-heading"><div><h2 id="export-heading">Take your vision with you</h2><p>Make a wallpaper or a post to share.</p></div><button type="button" class="export-close" aria-label="Close export">×</button></div>
    <div class="export-layout"><div class="export-controls"><label class="export-format-label" for="export-format">Image format</label><select id="export-format"></select>
    <fieldset class="include"><legend>Choose a photo for each goal</legend><div class="export-goals"></div></fieldset>
    <p class="export-privacy">The first photo is your board cover. Changes apply only to this download.</p>
    <details class="export-review"><summary>What this image shares</summary><ul></ul><p>Notes are never included.</p></details>
    <p class="export-status" role="status" aria-live="polite"></p><button type="button" class="export-download" disabled>Download PNG</button>
    <button type="button" class="export-cancel" hidden>Cancel download</button>
    <button type="button" class="export-description" disabled>Download text description</button><p class="export-local">Created on this device. Nothing is posted automatically.</p></div>
    <div class="export-preview"><div class="export-canvas-wrap"><div class="export-frame"><canvas aria-label="Preview of your selected goals"></canvas><div class="device-guides" aria-hidden="true" hidden><span class="guide-clock"><b>9:41</b>Monday 4 January</span><span class="guide-dock"><i></i><i></i><i></i><i></i></span></div></div></div><p class="export-dimensions"></p>
    <label class="export-guides-toggle"><input type="checkbox"> Show where the clock and app icons go (preview only)</label></div></div>`;
  const format = dialog.querySelector<HTMLSelectElement>('select')!;
  const formats=milestones?presets.slice(0,4):presets;
  formats.forEach((preset, index) => { const option = new Option(preset.name, String(index)); format.add(option); });
  let page=0,total=1
  const pager=document.createElement('div')
  pager.className='goal-pages';pager.hidden=true
  const prev=document.createElement('button'), next=document.createElement('button'), indicator=document.createElement('span')
  prev.textContent='Previous page';next.textContent='Next page'
  indicator.setAttribute('aria-live','polite')
  prev.onclick=()=>{if(page>0){page--;void update()}}
  next.onclick=()=>{if(page+1<total){page++;void update()}}
  pager.append(prev,indicator,next)
  dialog.querySelector('.export-download')!.before(pager)
  const wallpaper: WallpaperOptions = { ...defaultWallpaper, typeStyle: 'bold' }
  // Readability options for goal wallpapers (RA01, RA08).
  if (mode === 'goal') {
    const options = document.createElement('fieldset')
    options.className = 'export-options'
    options.innerHTML = `<legend>Easier to read</legend>
      <label><input type="checkbox" class="large-print"> Large print: bigger text, at most four milestones per image</label>
      <label><input type="checkbox" class="written-status"> Write “Done” or “To do” beside each milestone</label>`
    dialog.querySelector('.export-privacy')!.before(options)
    const large = options.querySelector<HTMLInputElement>('.large-print')!
    const written = options.querySelector<HTMLInputElement>('.written-status')!
    large.onchange = () => { wallpaper.largePrint = large.checked; page = 0; void update() }
    written.onchange = () => { wallpaper.writtenStatus = written.checked; void update() }
  }
  // Lettering (RD07) and a dated countdown (F5).
  const style = document.createElement('fieldset')
  style.className = 'export-options export-style'
  style.innerHTML = `<legend>Style</legend><label class="export-type">Title lettering <select class="type-style"></select></label>`
  const typeSelect = style.querySelector<HTMLSelectElement>('.type-style')!
  for (const [value, name] of TYPE_STYLES) typeSelect.add(new Option(name, value))
  typeSelect.onchange = () => { wallpaper.typeStyle = typeSelect.value as TypeStyle; page = 0; void update() }
  if (extras.countdown && mode !== 'memory') {
    const label = document.createElement('label')
    label.innerHTML = '<input type="checkbox" class="add-countdown"> <span></span>'
    label.querySelector('span')!.textContent = `Add a countdown (${extras.countdown()}), with today’s date`
    style.append(label)
    const box = label.querySelector('input')!
    box.onchange = () => { wallpaper.countdown = box.checked ? extras.countdown!() : null; page = 0; void update() }
  }
  if (extras.collage && mode === 'board') {
    const label = document.createElement('label')
    label.innerHTML = '<input type="checkbox" class="export-collage" checked> Collage layout, as on your board'
    style.append(label)
    wallpaper.collage = true
    const box = label.querySelector('input')!
    box.onchange = () => { wallpaper.collage = box.checked; void update() }
  }
  // Titles in another language (P7), for goals that have one.
  const languages = [...new Set(goals.flatMap(g => (g.captions ?? []).map(c => c.lang)))].sort()
  let lang = ''
  if (languages.length) {
    const label = document.createElement('label')
    label.className = 'export-type'
    label.textContent = 'Title language '
    const select = document.createElement('select')
    select.className = 'export-lang'
    select.add(new Option('As written', ''))
    const names = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(undefined, { type: 'language' }) : null
    for (const code of languages) select.add(new Option(names?.of(code) ?? code, code))
    label.append(select)
    style.append(label)
    select.onchange = () => { lang = select.value; page = 0; void update() }
  }
  const titleIn = (goal: ExportGoal) => (lang && goal.captions?.find(c => c.lang === lang)?.text) || goal.title
  dialog.querySelector('.export-privacy')!.before(style)
  if(milestones){
    dialog.querySelector('h2')!.textContent=mode === 'memory' ? 'Goal and memory wallpaper' : 'Goal wallpaper'
    dialog.querySelector('.export-heading p')!.textContent=mode === 'memory' ? 'Your vision beside the real moment. Notes stay private.' : 'Your photo, milestones and progress. Notes stay private.'
    dialog.querySelector('legend')!.textContent=mode === 'memory' ? 'Choose the vision photo' : 'Choose a photo'
    dialog.querySelector('.export-privacy')!.textContent=mode === 'memory' ? 'Anyone who sees your screen can see both photos.' : 'Anyone who sees your screen can read these milestones.'
  }
  /** Covers per image (RP07), by image source, for this download only. */
  const covers = new Map<string, Box[]>()
  const coversOf = (src: string) => covers.get(src) ?? []
  const goalList = dialog.querySelector<HTMLElement>('.export-goals')!;
  const thumbnails: HTMLImageElement[] = [];
  /** A grid of photo buttons; `pick` runs when one is chosen. */
  function photoGrid(group: HTMLElement, label: string, choices: { title: string, src: string }[], pick: (index: number) => void) {
    const grid = document.createElement('div');
    grid.className='photo-options';
    grid.setAttribute('role','group');
    grid.setAttribute('aria-label',label);
    group.append(grid);
    choices.forEach((choice,i)=>{
      const btn=document.createElement('button');
      btn.type='button';
      btn.title=choice.title;
      btn.setAttribute('aria-pressed',String(i===0));
      const image=new Image();
      image.src=choice.src; image.alt=choice.title;
      thumbnails.push(image);
      btn.append(image);grid.append(btn);
      btn.onclick=()=>{
        grid.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
        btn.setAttribute('aria-pressed','true');
        pick(i);
      };
    });
  }
  /** A button that opens the cover editor for whichever photo `current` returns. */
  function coverButton(group: HTMLElement, label: string, current: () => string) {
    const open = document.createElement('button');
    open.type = 'button'; open.className = 'export-cover';
    open.setAttribute('aria-haspopup', 'dialog');
    const refresh = () => {
      const n = coversOf(current()).length;
      open.textContent = n ? `${n} ${n === 1 ? 'cover' : 'covers'} on this photo. Change…` : 'Cover a face or name…';
      open.setAttribute('aria-label', `${label}${n ? `: ${n} ${n === 1 ? 'cover' : 'covers'}` : ''}`);
    };
    open.onclick = () => { const src = current(); showCovers(src, coversOf(src), boxes => { covers.set(src, boxes); refresh(); void update(); }); };
    group.append(open);
    refresh();
    return refresh;
  }
  let memory: MemoryChoice | null = null;
  const boxes = source.map(goal => {
    const label = document.createElement('label'); label.className = 'export-goal';
    const input = document.createElement('input'); input.type = 'checkbox'; input.checked = !goal.private;
    const text = document.createElement('span'); text.textContent = goal.private ? goal.title + ' (private)' : goal.title;
    const group = document.createElement('div');
    if (milestones && goal.private) text.textContent = 'Include this private goal in the wallpaper';
    label.append(input, text); label.hidden = milestones && !goal.private;
    group.append(label);
    goalList.append(group);
    const category = categoryOf(goal);
    const options = category === personal ? templates : [category];
    const choices = [
      {title:'Board cover',src:goal.src,x:goal.x,y:goal.y,alt:goal.alt},
      // The goal's own photos (RF09), then the example photos.
      ...(goal.album ?? []).map(p=>({title:p.caption||'My photo',src:p.src,x:50,y:50,alt:p.caption})),
      ...options.flatMap(t=>t.album.map(p=>({title:p.caption,src:p.src,x:50,y:50,alt:p.caption})))
    ];
    const holder = document.createElement('div');
    holder.className = 'export-photo-group';
    group.append(holder);
    let refreshCover = () => {};
    photoGrid(holder, goal.title, choices, i => {
      const choice = choices[i];
      goal.src=choice.src; goal.x=choice.x; goal.y=choice.y; goal.alt=choice.alt;
      refreshCover();
      void update();
    });
    refreshCover = coverButton(holder, 'Cover part of the photo for ' + goal.title, () => goal.src);
    if (mode === 'memory') {
      // The real photo and its date (RF02).
      const real = goal.real ?? [];
      memory = { src: real[0]?.src ?? goal.src, date: real[0]?.date ?? null, showDate: true };
      const legend = document.createElement('p'); legend.className = 'export-real-label'; legend.textContent = 'Choose the real photo';
      group.append(legend);
      const realGroup = document.createElement('div'); realGroup.className = 'export-photo-group';
      group.append(realGroup);
      let refreshReal = () => {};
      photoGrid(realGroup, 'Real photo for ' + goal.title, real.map(p => ({ title: p.caption, src: p.src })), i => {
        memory = { ...memory!, src: real[i].src, date: real[i].date };
        refreshReal();
        void update();
      });
      refreshReal = coverButton(realGroup, 'Cover part of the real photo', () => memory!.src);
      const dateLabel = document.createElement('label'); dateLabel.className = 'export-show-date';
      dateLabel.innerHTML = '<input type="checkbox" checked> Show the date it happened';
      const dateBox = dateLabel.querySelector('input')!;
      dateBox.onchange = () => { memory = { ...memory!, showDate: dateBox.checked }; void update(); };
      group.append(dateLabel);
    }
    return input;
  });
  const canvas = dialog.querySelector('canvas')!;
  const status = dialog.querySelector<HTMLElement>('.export-status')!;
  const download = dialog.querySelector<HTMLButtonElement>('.export-download')!;
  const cancel = dialog.querySelector<HTMLButtonElement>('.export-cancel')!;
  /** Hides Cancel without dropping focus to the page. */
  const hideCancel = () => { if (document.activeElement === cancel) download.focus(); cancel.hidden = true; };
  const description = dialog.querySelector<HTMLButtonElement>('.export-description')!;
  const wrap = dialog.querySelector<HTMLElement>('.export-canvas-wrap')!;
  const guides = dialog.querySelector<HTMLElement>('.device-guides')!;
  const guidesToggle = dialog.querySelector<HTMLLabelElement>('.export-guides-toggle')!;
  const guidesBox = guidesToggle.querySelector('input')!;
  guidesBox.onchange = () => { guides.hidden = !guidesBox.checked; };
  const review = dialog.querySelector<HTMLDetailsElement>('.export-review')!;
  const printNote = document.createElement('p');
  printNote.className = 'export-print'; printNote.hidden = true;
  dialog.querySelector('.export-dimensions')!.after(printNote);
  /** What the download will be made from, fixed when its preview was drawn. */
  type Snapshot = { goals: ExportGoal[], preset: Preset, page: number | null, options: WallpaperOptions, covers: Map<string, Box[]>, memory: MemoryChoice | null };
  let revision = 0, live = true, ready: Snapshot | null = null;
  /** Bumped to abandon a full-size download being drawn (RI03). */
  let downloading = 0;
  const selected = () => source.filter((_, index) => boxes[index].checked);
  /** The sharing review (RP01): exactly what the image and its description will contain. */
  function showReview(goals: ExportGoal[]) {
    const list = review.querySelector('ul')!;
    list.replaceChildren();
    const steps = mode === 'goal' ? goals[0]?.milestones.length ?? 0 : 0;
    const photoCount = goals.length + (mode === 'memory' && goals.length ? 1 : 0);
    const counts = [`${goals.length} ${goals.length === 1 ? 'goal' : 'goals'}`, `${photoCount} ${photoCount === 1 ? 'photo' : 'photos'}`];
    if (mode === 'goal') counts.push(`${steps} ${steps === 1 ? 'milestone' : 'milestones'}`);
    const covered = [...goals.map(g => g.src), ...(mode === 'memory' && memory ? [memory.src] : [])].reduce((n, src) => n + coversOf(src).length, 0);
    if (covered) counts.push(`${covered} ${covered === 1 ? 'area' : 'areas'} covered`);
    review.querySelector('summary')!.textContent = 'What this image shares: ' + counts.join(', ');
    for (const goal of goals) {
      const item = document.createElement('li');
      const name = document.createElement('span'); name.className = 'review-title'; name.textContent = goal.title;
      const photo = document.createElement('span'); photo.className = 'review-photo';
      photo.textContent = goal.alt ? 'Photo: ' + goal.alt : 'A photo without a description';
      item.append(name, photo);
      if (mode === 'memory' && memory) {
        const real = document.createElement('span'); real.className = 'review-photo';
        real.textContent = 'Real photo' + (memory.showDate && memory.date ? ', dated ' + memory.date : ', without its date');
        item.append(real);
      }
      if (mode === 'goal') {
        const sub = document.createElement('ul');
        for (const step of goal.milestones) {
          const li = document.createElement('li'); li.textContent = `${statusWord(step.done)}: ${step.text}`; sub.append(li);
        }
        item.append(sub);
      }
      list.append(item);
    }
  }
  async function update() {
    const request = ++revision; ready = null; download.disabled = description.disabled = true;
    downloading++; cancel.hidden = true;
    const preset = presets[Number(format.value)];
    const goals = selected();
    boxes.forEach(box=>{
      const group = box.closest('.export-goal')!.parentElement!;
      group.querySelectorAll<HTMLElement>(':scope > :not(.export-goal)').forEach(el => el.toggleAttribute('hidden',!box.checked));
    });
    wrap.classList.toggle('export-phone', preset.phone);
    guidesToggle.hidden = !preset.phone;
    guides.hidden = !preset.phone || !guidesBox.checked;
    showReview(goals);
    canvas.style.aspectRatio = `${preset.width} / ${preset.height}`;
    canvas.style.visibility = 'hidden';
    dialog.querySelector('.export-dimensions')!.textContent = preset.print
      ? `${preset.print} poster, ${preset.print === 'A3' ? '297 × 420' : '420 × 594'} mm, ${preset.width} × ${preset.height} px at ${POSTER_DPI} dpi`
      : `${preset.width} × ${preset.height} px${preset.phone ? ' · Space reserved for your clock and controls' : preset.desktop ? ' · 16:9 desktop wallpaper' : ''}`;
    printNote.hidden = !preset.print;
    if (!goals.length) {
      status.textContent = milestones ? 'This goal is private. Tick it above to include it in this wallpaper.' : 'Choose at least one goal to create your image.';
      return;
    }
    status.textContent = 'Preparing your preview…';
    const staging = document.createElement('canvas');
    try {
      const snapshot: Snapshot = {
        goals: goals.map(goal => ({ ...goal, title: titleIn(goal) })), preset, page: mode === 'goal' ? page : null,
        options: { ...wallpaper, madeOn: longDate() }, covers: new Map(covers), memory: mode === 'memory' && memory ? { ...memory } : null,
      };
      // A small preview draws fast; the download is drawn at full size from the same snapshot.
      const report = emptyReport();
      const count = await render(staging, snapshot.goals, preset, snapshot.page, snapshot.options, previewScale(preset), report, src => snapshot.covers.get(src) ?? [], snapshot.memory);
      if (!live || revision !== request) return;
      total=count??1
      // Fewer pages than before (an option or a milestone changed): show the last one.
      if (page>=total) { page=total-1; void update(); return }
      pager.hidden=total<2
      indicator.textContent=(page+1)+' / '+total
      // A pager button about to be disabled hands focus to the other one.
      if (document.activeElement===next&&page+1>=total) prev.focus()
      if (document.activeElement===prev&&page===0) next.focus()
      prev.disabled=page===0;next.disabled=page+1>=total
      const kind = preset.print ? 'PDF' : 'PNG'
      download.textContent=total>1?'Download page '+(page+1)+' '+kind:'Download '+kind
      if (preset.print) {
        // Photos that will print softly are named, with the resolution they reach (F11).
        const soft = report.prints.filter(p => p.dpi < POSTER_DPI)
        printNote.textContent = !report.prints.length ? `Drawn at ${POSTER_DPI} dpi, with margins of at least 10 mm.`
          : soft.length ? `${soft.map(p => `“${p.title}” prints at ${p.dpi} dpi`).join('; ')}: it may look soft at this size. Margins are at least 10 mm.`
          : `Every photo prints at ${POSTER_DPI} dpi or more. Margins are at least 10 mm.`
        canvas.dataset.prints = JSON.stringify(report.prints)
      }
      canvas.width = staging.width; canvas.height = staging.height;
      canvas.getContext('2d')!.drawImage(staging, 0, 0);
      // Positions in preview pixels, for the browser tests: marks (RA08) and covers (RP07).
      const k = staging.width / logicalSize(preset).w;
      canvas.dataset.marks = JSON.stringify(report.marks.map(mark => ({ x: mark.x * k, y: mark.y * k, r: mark.r * k, done: mark.done })));
      canvas.dataset.covers = JSON.stringify(report.covers.map(c => ({ x: c.x * k, y: c.y * k, w: c.w * k, h: c.h * k })));
      canvas.dataset.titleFit = report.fits.every(Boolean) ? 'yes' : 'no';
      canvas.style.visibility = 'visible'; ready = snapshot;
      status.textContent = milestones ? (total>1?'Download each page separately to keep every milestone readable.':'Your wallpaper is ready.') : `${goals.length} ${goals.length === 1 ? 'goal' : 'goals'} included. Your image is ready.`;
      download.disabled = description.disabled = false;
    } catch (error) {
      if (live && revision === request) status.textContent = error instanceof Error ? error.message : 'Could not prepare this image. Try again.';
    } finally { release(staging); }
  }
  boxes.forEach(box => box.addEventListener('change', () => { void update(); }));
  format.addEventListener('change', () => {
    page=0;
    const preset = presets[Number(format.value)];
    // Posts start empty so you choose what to share; posters, like wallpapers, are for you.
    if (!preset.phone && !preset.desktop && !preset.print && !milestones) boxes.forEach(box => { box.checked = false; });
    void update();
  });
  function save(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = filename; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  // A full-size image can take a moment: it can be cancelled, and choosing another photo
  // or option abandons it too, so the controls never wait for it (RI03).
  cancel.addEventListener('click', () => {
    downloading++;
    cancel.hidden = true; download.disabled = !ready;
    status.textContent = 'Download cancelled.';
    download.focus();
  });
  download.addEventListener('click', async () => {
    const snapshot = ready, request = revision, token = ++downloading;
    if (!snapshot) return;
    const current = () => live && request === revision && token === downloading;
    download.disabled = true; cancel.hidden = false;
    status.textContent = 'Preparing the full-size image…';
    const image = document.createElement('canvas');
    try {
      await render(image, snapshot.goals, snapshot.preset, snapshot.page, snapshot.options, 1, emptyReport(), src => snapshot.covers.get(src) ?? [], snapshot.memory);
    } catch (error) {
      release(image);
      if (current()) { download.disabled = false; hideCancel(); status.textContent = error instanceof Error ? error.message : 'The download failed. Please try again.'; }
      return;
    }
    if (!current()) { release(image); return; }
    if (snapshot.preset.print) {
      const paper = snapshot.preset.print;
      image.toBlob(async blob => {
        const width = image.width, height = image.height;
        release(image);
        if (!current()) return;
        // The button comes back only once the PDF is saved or has failed: no second export meanwhile.
        try {
          if (!blob) throw new Error('The download failed. Please try again.');
          const pdf = posterPdf(new Uint8Array(await blob.arrayBuffer()), width, height, paper);
          if (!current()) return;
          save(pdf, `my-2027-${paper}-poster.pdf`);
          status.textContent = `Your ${paper} poster PDF is ready. Check your downloads.`;
        } catch (error) {
          if (current()) status.textContent = error instanceof Error ? error.message : 'The download failed. Please try again.';
        } finally {
          if (current()) { download.disabled = false; hideCancel(); }
        }
      }, 'image/jpeg', .92);
      return;
    }
    image.toBlob(blob => {
      const size = `${image.width}x${image.height}`;
      release(image);
      if (!current()) return;
      download.disabled = false; hideCancel();
      if (!blob) { status.textContent = 'The download failed. Please try again.'; return; }
      save(blob, `my-2027-${mode === 'memory' ? 'memory-' : milestones ? 'goal-'+(page+1)+'-' : ''}${size}.png`);
      status.textContent = 'Your PNG download is ready. Check your downloads.';
      // The weekly reminder (F10) is answered by a wallpaper, not by a post.
      if (snapshot.preset.phone || snapshot.preset.desktop) extras.onDownload?.();
    }, 'image/png');
  });
  description.addEventListener('click', () => {
    if (ready) save(new Blob([describe(ready.goals, mode === 'goal')], { type: 'text/plain;charset=utf-8' }), 'my-2027-description.txt');
  });
  dialog.querySelector('.export-close')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    live = false; revision++; downloading++; ready = null;
    // Full-size pixels and photo thumbnails are let go as soon as the dialog closes (RI10).
    release(canvas);
    for (const image of thumbnails) image.removeAttribute('src');
    dialog.remove(); trigger?.focus();
  }, { once: true });
  document.body.append(dialog); dialog.showModal(); void update();
}

/*
  Covering part of a photo (RP07). Drag across a face, a badge or a name; or add a cover
  with the button and move it with the arrow keys (Shift and an arrow resizes it). Covers
  are solid and apply only to the download being made: the stored photo never changes.
*/
function showCovers(src: string, initial: Box[], done: (boxes: Box[]) => void): void {
  const trigger = document.activeElement as HTMLElement | null;
  const dialog = document.createElement('dialog');
  dialog.className = 'cover-dialog';
  dialog.setAttribute('aria-labelledby', 'cover-title');
  dialog.innerHTML = `<h2 id="cover-title">Cover part of this photo</h2>
    <p id="cover-help">Drag across a face, badge or name to cover it, or add a cover and move it with the arrow keys. Shift with an arrow key changes its size; Delete removes it. Covers apply only to this download; your photo is not changed.</p>
    <div class="cover-stage"><img alt="The photo to cover"></div>
    <p class="cover-status" role="status"></p>
    <div class="cover-actions"><button type="button" class="cover-add">Add a cover</button><button type="button" class="cover-clear">Remove all covers</button><button type="button" class="cover-cancel">Cancel</button><button type="button" class="cover-done">Use these covers</button></div>`;
  const stage = dialog.querySelector<HTMLElement>('.cover-stage')!;
  const image = dialog.querySelector('img')!;
  const status = dialog.querySelector<HTMLElement>('.cover-status')!;
  let boxes = initial.map(b => ({ ...b }));
  const clamp = (b: Box): Box => {
    const w = Math.min(1, Math.max(.02, b.w)), h = Math.min(1, Math.max(.02, b.h));
    return { x: Math.min(1 - w, Math.max(0, b.x)), y: Math.min(1 - h, Math.max(0, b.y)), w, h };
  };
  const describe = (box: Box, i: number) => `Cover ${i + 1} of ${boxes.length}: ${Math.round(box.x * 100)} percent from the left, ${Math.round(box.y * 100)} from the top, ${Math.round(box.w * 100)} by ${Math.round(box.h * 100)} percent of the photo`;
  const place = (el: HTMLElement, box: Box) => Object.assign(el.style, { left: box.x * 100 + '%', top: box.y * 100 + '%', width: box.w * 100 + '%', height: box.h * 100 + '%' });
  function draw(focus = -1, said = '') {
    stage.querySelectorAll('.cover-box').forEach(el => el.remove());
    boxes.forEach((box, i) => {
      const el = document.createElement('div');
      el.className = 'cover-box'; el.tabIndex = 0; el.setAttribute('role', 'group');
      el.setAttribute('aria-roledescription', 'movable cover');
      el.setAttribute('aria-describedby', 'cover-help');
      el.setAttribute('aria-label', describe(box, i));
      place(el, box);
      el.onkeydown = e => {
        const step = .02;
        const d = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, number[]>)[e.key];
        if (d) {
          e.preventDefault();
          // Updated in place, so focus stays put and the new position is announced once.
          const next = boxes[i] = clamp(e.shiftKey ? { ...boxes[i], w: boxes[i].w + d[0], h: boxes[i].h + d[1] } : { ...boxes[i], x: boxes[i].x + d[0], y: boxes[i].y + d[1] });
          place(el, next);
          el.setAttribute('aria-label', describe(next, i));
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          boxes.splice(i, 1); draw(Math.min(i, boxes.length - 1), 'Cover removed.');
          if (!boxes.length) dialog.querySelector<HTMLElement>('.cover-add')!.focus();
        }
      };
      stage.append(el);
      if (i === focus) el.focus();
    });
    const count = boxes.length ? `${boxes.length} ${boxes.length === 1 ? 'cover' : 'covers'} on this photo.` : 'No covers yet.';
    status.textContent = said ? `${said} ${count}` : count;
  }
  image.onload = () => { stage.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`; };
  image.src = src;
  stage.onpointerdown = e => {
    if ((e.target as HTMLElement).classList.contains('cover-box')) return;
    e.preventDefault();
    const rect = stage.getBoundingClientRect();
    const at = (p: PointerEvent) => ({ x: Math.min(1, Math.max(0, (p.clientX - rect.left) / rect.width)), y: Math.min(1, Math.max(0, (p.clientY - rect.top) / rect.height)) });
    const start = at(e);
    stage.setPointerCapture(e.pointerId);
    const preview = document.createElement('div');
    preview.className = 'cover-box drawing';
    stage.append(preview);
    let end = start;
    const place = () => {
      const b = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w: Math.abs(end.x - start.x), h: Math.abs(end.y - start.y) };
      Object.assign(preview.style, { left: b.x * 100 + '%', top: b.y * 100 + '%', width: b.w * 100 + '%', height: b.h * 100 + '%' });
      return b;
    };
    stage.onpointermove = p => { end = at(p); place(); };
    stage.onpointerup = p => {
      stage.onpointermove = stage.onpointerup = null;
      end = at(p);
      const b = place();
      preview.remove();
      if (b.w > .01 && b.h > .01) { boxes.push(clamp(b)); draw(boxes.length - 1); }
    };
  };
  dialog.querySelector<HTMLButtonElement>('.cover-add')!.onclick = () => { boxes.push({ x: .35, y: .35, w: .3, h: .3 }); draw(boxes.length - 1); };
  dialog.querySelector<HTMLButtonElement>('.cover-clear')!.onclick = () => { boxes = []; draw(); };
  dialog.querySelector<HTMLButtonElement>('.cover-cancel')!.onclick = () => dialog.close();
  dialog.querySelector<HTMLButtonElement>('.cover-done')!.onclick = () => { done(boxes.map(clamp)); dialog.close(); };
  dialog.addEventListener('close', () => { image.removeAttribute('src'); dialog.remove(); trigger?.focus(); }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  draw();
}

/**
 * The text download: only the goals in the image, with the description of each chosen
 * photo. Notes and goals left out of the image are never included.
 */
export function describe(goals: ExportGoal[], milestones: boolean): string {
  const photo = (goal: ExportGoal) => goal.alt ? `  Photo: ${goal.alt}` : '';
  if (milestones) {
    const goal = goals[0];
    if (!goal) return '';
    return [goal.title, photo(goal), ...goal.milestones.map(m => (m.done ? '[x] ' : '[ ] ') + m.text)].filter(Boolean).join('\n');
  }
  return `My 2027 vision board\nMy year of firsts\n\n${goals.map(goal => [`• ${goal.title}`, photo(goal)].filter(Boolean).join('\n')).join('\n')}`;
}
