/**
 * Category templates: the copy, suggested milestones, example photos and sample-board
 * goal for each kind of goal. They live in templates.json so a category can be added
 * without touching routing or rendering code. Every entry is validated before use.
 */

export type AlbumPhoto = { src: string, caption: string }
export type Template = {
  slug: string
  name: string
  headline: string
  why: string
  tipTitle: string
  tip: string
  milestones: string[]
  album: AlbumPhoto[]
  /** The goal this template contributes to the sample board, if any. */
  sample?: { title: string, cover: string, x: number, y: number }
}

/** Only images shipped in public/, by bare file name: no folders, schemes or traversal. */
export const IMAGE_PATH = /^\/[a-z0-9][a-z0-9-]{0,62}\.(?:jpg|png)$/
const SLUG = /^[a-z][a-z0-9-]{0,31}$/

const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max

/** Returns the reasons a template is invalid; empty when it is valid. */
export function templateProblems(value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ['not an object']
  const t = value as Record<string, unknown>
  const problems: string[] = []
  if (typeof t.slug !== 'string' || !SLUG.test(t.slug)) problems.push('slug must be lowercase letters, digits and dashes')
  for (const [key, max] of [['name', 40], ['headline', 80], ['why', 400], ['tipTitle', 60], ['tip', 400]] as const)
    if (!text(t[key], max)) problems.push(`${key} must be 1–${max} characters`)
  if (!Array.isArray(t.milestones) || t.milestones.length > 30 || !t.milestones.every(m => text(m, 120)))
    problems.push('milestones must be up to 30 texts of up to 120 characters')
  if (!Array.isArray(t.album) || t.album.length > 12) problems.push('album must be a list of up to 12 photos')
  else for (const photo of t.album) {
    const p = photo as Record<string, unknown>
    if (typeof p?.src !== 'string' || !IMAGE_PATH.test(p.src)) problems.push(`invalid image path ${JSON.stringify(p?.src)}`)
    if (!text(p?.caption, 80)) problems.push('album captions must be 1–80 characters')
  }
  if (t.sample !== undefined) {
    const s = t.sample as Record<string, unknown>
    if (!text(s?.title, 60)) problems.push('sample title must be 1–60 characters')
    if (typeof s?.cover !== 'string' || !IMAGE_PATH.test(s.cover)) problems.push(`invalid sample cover ${JSON.stringify(s?.cover)}`)
    if (![s?.x, s?.y].every(n => typeof n === 'number' && n >= 0 && n <= 100)) problems.push('sample crop must be 0–100')
  }
  return problems
}

/** Keeps valid templates with unique slugs, reporting the rest to the console. */
export function loadTemplates(data: unknown): Template[] {
  if (!Array.isArray(data)) { console.error('templates.json must contain a list'); return [] }
  const seen = new Set<string>()
  const valid: Template[] = []
  for (const item of data) {
    const problems = templateProblems(item)
    const slug = (item as Template)?.slug
    if (!problems.length && seen.has(slug)) problems.push('duplicate slug')
    if (problems.length) { console.error(`Template ${JSON.stringify(slug)} skipped: ${problems.join('; ')}`); continue }
    seen.add(slug)
    valid.push(item as Template)
  }
  return valid
}
