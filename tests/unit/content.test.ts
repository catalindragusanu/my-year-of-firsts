import { describe, expect, it } from 'vitest'
import { choosable, categoryOf, goalPath, legacyCategory, milestonesOf, personal, sampleBoard, templates } from '../../src/content'
import { loadTemplates, templateProblems } from '../../src/templates'
import { isBoard } from '../../src/validate'
import { dimensions } from '../../src/image'

describe('templates and content (I5, DB5)', () => {
  it('routes the sample goals by category and every other goal by ID', () => {
    expect(sampleBoard().map(goalPath)).toEqual(['#/career', '#/family', '#/fitness', '#/exams'])
    expect(goalPath({ id: '4f1c-b2', category: 'career' })).toBe('#/4f1c-b2')
    // A sample goal moved to another kind gets its own route instead of a wrong one.
    expect(goalPath({ id: '0', category: 'fitness' })).toBe('#/0')
    expect(categoryOf({ category: 'unknown' })).toBe(personal)
  })

  it('lets two goals of the same kind have separate pages', () => {
    const a = { id: 'a1', category: 'career' }, b = { id: 'b2', category: 'career' }
    expect(goalPath(a)).not.toBe(goalPath(b))
    expect(categoryOf(a)).toBe(categoryOf(b))
  })

  it('loads every shipped template', () => {
    expect(templates.map(t => t.slug)).toEqual(['career', 'family', 'fitness', 'exams', 'travel', 'personal'])
    expect(choosable.at(-1)).toBe(personal)
    for (const t of templates) expect(templateProblems(t)).toEqual([])
    for (const t of templates.filter(t => t.slug !== 'personal')) expect(t.album).toHaveLength(4)
  })

  it('makes the sample board from templates with unknown history', () => {
    const board = sampleBoard()
    expect(isBoard(board)).toBe(true)
    expect(board.map(g => g.category)).toEqual(['career', 'family', 'fitness', 'exams'])
    expect(board.every(g => g.createdAt === null && g.milestones === null)).toBe(true)
  })

  it('shows suggested milestones with stable IDs until the goal has its own', () => {
    const goal = { id: 'g', category: 'exams', milestones: null }
    expect(milestonesOf(goal).map(s => s.id)).toEqual(milestonesOf(goal).map(s => s.id))
    expect(milestonesOf(goal)[0].id).toBe('g-suggested-0')
    expect(milestonesOf({ ...goal, milestones: [] })).toEqual([])
  })

  it('maps version 1 IDs to their categories', () => {
    expect(['0', '1', '2', '3', '4', 'abc'].map(legacyCategory)).toEqual(['career', 'family', 'fitness', 'exams', 'personal', 'personal'])
  })
})

describe('template validation (I5)', () => {
  const valid = { slug: 'travel', name: 'Travel', headline: 'Go', why: 'Why', tipTitle: 'Tip', tip: 'Do it', milestones: ['Book'], album: [{ src: '/travel-1.jpg', caption: 'Beach' }] }

  it('adds a category from data alone', () => {
    const loaded = loadTemplates([valid])
    expect(loaded).toHaveLength(1)
    expect(templateProblems(valid)).toEqual([])
  })

  it.each([
    ['remote image', { album: [{ src: 'https://example.com/a.jpg', caption: 'x' }] }],
    ['image in a folder', { album: [{ src: '/../secret.jpg', caption: 'x' }] }],
    ['protocol-relative image', { album: [{ src: '//example.com/a.jpg', caption: 'x' }] }],
    ['SVG image', { album: [{ src: '/a.svg', caption: 'x' }] }],
    ['data URL', { album: [{ src: 'data:image/jpeg;base64,AA', caption: 'x' }] }],
    ['bad slug', { slug: 'Travel Plans' }],
    ['empty name', { name: '' }],
    ['long milestone', { milestones: ['x'.repeat(121)] }],
    ['bad sample crop', { sample: { title: 'x', cover: '/0.png', x: 200, y: 0 } }],
  ])('rejects a template with %s', (_, over) => {
    expect(templateProblems({ ...valid, ...over })).not.toEqual([])
    expect(loadTemplates([{ ...valid, ...over }])).toEqual([])
  })

  it('skips duplicate slugs and non-lists', () => {
    expect(loadTemplates([valid, valid])).toHaveLength(1)
    expect(loadTemplates({ valid })).toEqual([])
  })
})

/** Minimal byte headers. Only the dimension fields matter to the parser. */
function png(width: number, height: number) {
  const bytes = new Uint8Array(24)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  new DataView(bytes.buffer).setUint32(16, width)
  new DataView(bytes.buffer).setUint32(20, height)
  return bytes
}
function jpeg(width: number, height: number, marker = 0xc0) {
  // SOI, an APP0 segment to skip, then a start-of-frame segment.
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, marker, 0, 11, 8, 0, 0, 0, 0, 3, 1, 1, 0])
  new DataView(bytes.buffer).setUint16(13, height)
  new DataView(bytes.buffer).setUint16(15, width)
  return bytes
}

describe('image dimensions', () => {
  it('reads PNG and JPEG headers before decoding', () => {
    expect(dimensions(png(1600, 900))).toEqual([1600, 900])
    expect(dimensions(jpeg(4000, 3000))).toEqual([4000, 3000])
    expect(dimensions(jpeg(640, 480, 0xc2))).toEqual([640, 480]) // progressive
  })

  it.each([
    ['SVG text', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ['HTML', new TextEncoder().encode('<!doctype html><script>')],
    ['empty file', new Uint8Array()],
    ['truncated PNG', png(10, 10).slice(0, 20)],
    ['JPEG without a frame', new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
  ])('rejects %s', (_, bytes) => {
    expect(() => dimensions(bytes)).toThrow(/valid JPG or PNG/)
  })
})
