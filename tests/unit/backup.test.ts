import { describe, expect, it } from 'vitest'
import { encodeBackup, MAX_BACKUP_BYTES, parseBackup } from '../../src/backup'
import { boardRecords, fromRecords } from '../../src/schema'
import { sampleBoard } from '../../src/content'
import { defaultSettings, type Goal } from '../../src/model'
import { createLock, seal } from '../../src/vault'
import { cleanJpeg, geotaggedJpeg, hugeJpeg, toBase64, trailingJpeg } from '../fixtures/jpeg'

const goal: Goal = {
  id: 'g1', title: 'Run a 10k', category: 'fitness', photo: { kind: 'stored', id: 'p1' }, x: 20, y: 30,
  alt: 'A runner at dawn', private: true, notes: 'Knee feels fine',
  milestones: [
    { id: 'm1', text: 'Buy shoes', done: true, doneAt: 5, createdAt: 1, due: '2027-01-08', photo: 'p2' },
    { id: 'm2', text: 'Run 5k', done: false, doneAt: null, createdAt: 2, due: null, photo: null },
  ],
  createdAt: 1, updatedAt: 9, pinned: 'm2', checkins: ['2027-W01', '2027-W03'],
  log: [
    { kind: 'activity', id: 'a1', date: '2027-01-04', type: 'run', minutes: 30, weight: 71.5 },
    { kind: 'exam', id: 'e1', subject: 'Maths', date: '2027-06-01', sat: false, result: '' },
    { kind: 'revision', id: 'r1', exam: 'e1', date: '2027-05-20', minutes: 45, done: true },
  ],
  album: [{ photo: 'p3', caption: 'Race day' }], after: 'm1', publicTitle: 'Get fitter', collage: { x: 10, y: 20, w: 30, r: -4 }, captions: [{ lang: 'ro', text: 'Mai în formă' }],
}
const board = [goal, ...sampleBoard()]
const photo = new Blob([cleanJpeg() as BlobPart], { type: 'image/jpeg' })
const settings = { ...defaultSettings, contrast: true, textScale: 1.25 as const, theme: 'paper' as const, motion: false, lite: true }

async function file() {
  return JSON.parse(await encodeBackup({ ...boardRecords(board, () => photo), settings }, new Date('2026-12-18T00:00:00Z')))
}

describe('backup round trip (DB7)', () => {
  it('restores every field, photo byte and setting', async () => {
    const parsed = parseBackup(JSON.stringify(await file()))
    if (!parsed.ok) throw new Error(parsed.error)
    expect(fromRecords(parsed.records)).toEqual({ goals: board, skipped: 0 })
    expect(parsed.records.settings).toEqual(settings)
    expect(new Uint8Array(await parsed.records.photos[0].blob.arrayBuffer())).toEqual(cleanJpeg())
    expect(parsed.preview).toMatchObject({ goals: 5, milestones: 2, notes: 1, photos: 3, exportedAt: '2026-12-18T00:00:00.000Z' })
  })

  it('drops unknown fields instead of storing them', async () => {
    const data = await file()
    data.goals[0].payload = 'x'.repeat(1000)
    data.milestones[0].extra = true
    const parsed = parseBackup(JSON.stringify(data))
    if (!parsed.ok) throw new Error(parsed.error)
    const goals = fromRecords(parsed.records).goals
    expect(goals[0]).not.toHaveProperty('payload')
    expect(goals[0].milestones![0]).not.toHaveProperty('extra')
  })

  it('accepts a backup made before due dates, journal photos, check-ins and themes', async () => {
    const data = await file()
    for (const m of data.milestones) { delete m.due; delete m.photo }
    for (const g of data.goals) { delete g.pinned; delete g.checkins; delete g.log; delete g.album; delete g.after; delete g.publicTitle; delete g.collage; delete g.captions }
    data.photos = data.photos.filter((p: { id: string }) => p.id === 'p1')
    data.settings = { contrast: true, textScale: 1.25 }
    const parsed = parseBackup(JSON.stringify(data))
    if (!parsed.ok) throw new Error(parsed.error)
    const restored = fromRecords(parsed.records).goals[0]
    expect(restored.milestones!.map(m => [m.due, m.photo])).toEqual([[null, null], [null, null]])
    expect([restored.pinned, restored.checkins, restored.log, restored.album, restored.after, restored.publicTitle, restored.collage, restored.captions]).toEqual([null, [], [], [], null, '', null, []])
    expect(parsed.records.settings).toEqual({ ...defaultSettings, contrast: true, textScale: 1.25 })
  })

  it('rejects a milestone journal photo that is missing from the file', async () => {
    const data = await file()
    data.photos = data.photos.filter((p: { id: string }) => p.id === 'p1')
    expect(parseBackup(JSON.stringify(data))).toMatchObject({ ok: false, error: expect.stringMatching(/missing/) })
  })

  it('falls back to default settings when they are missing', async () => {
    const data = await file()
    delete data.settings
    const parsed = parseBackup(JSON.stringify(data))
    expect(parsed.ok && parsed.records.settings).toEqual(defaultSettings)
  })
})

describe('backup validation (RP03)', () => {
  const broken: [string, (d: Record<string, any>) => void, RegExp][] = [
    ['another JSON file', d => { d.format = 'something-else' }, /not a vision board backup/],
    ['another version', d => { d.version = 99 }, /different version/],
    ['missing lists', d => { delete d.milestones }, /incomplete/],
    ['seven goals', d => { d.goals = Array.from({ length: 7 }, (_, i) => ({ ...d.goals[1], id: 'x' + i })) }, /more goals/],
    ['a damaged goal', d => { d.goals[0].x = 999 }, /goal in this backup is damaged/],
    ['a goal with a remote photo', d => { d.goals[1].photo = { kind: 'bundled', path: 'https://example.com/a.png' } }, /goal in this backup is damaged/],
    ['a milestone for an unknown goal', d => { d.milestones[0].goalId = 'nobody' }, /milestone/],
    ['a repeated milestone', d => { d.milestones.push(d.milestones[0]) }, /repeated/],
    ['a note for an unknown goal', d => { d.notes[0].goalId = 'nobody' }, /note/],
    ['a missing photo', d => { d.photos = [] }, /photo is missing/],
    ['a photo that is not a JPEG', d => { d.photos[0].data = btoa('<svg onload=alert(1)>') }, /not a JPEG/],
    ['a photo with GPS location', d => { d.photos[0].data = toBase64(geotaggedJpeg()) }, /metadata/],
    ['broken base64', d => { d.photos[0].data = '***' }, /damaged/],
    ['a duplicated order', d => { d.order = ['g1', 'g1'] }, /order/],
    ['an order that does not match the goals', d => { d.order = d.order.slice(1) }, /order/],
    ['two goals with one ID', d => { d.goals[2] = { ...d.goals[1] }; d.order[2] = d.order[1] }, /repeated|order/],
    ['a photo with data hidden after the image', d => { d.photos[0].data = toBase64(trailingJpeg()) }, /metadata/],
    ['a photo claiming 65535 × 65535 pixels', d => { d.photos[0].data = toBase64(hugeJpeg()) }, /too large/],
  ]
  it.each(broken)('rejects %s', async (_, damage, message) => {
    const data = await file()
    damage(data)
    const parsed = parseBackup(JSON.stringify(data))
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toMatch(message)
  })

  it('rejects files that are not JSON or too large', () => {
    expect(parseBackup('not json').ok).toBe(false)
    expect(parseBackup('{}', MAX_BACKUP_BYTES + 1)).toEqual({ ok: false, error: expect.stringMatching(/too large/) })
  })

  it('keeps encrypted notes and their lock consistent, and a malformed one fails cleanly (P2)', async () => {
    const { record, key } = await createLock('correct horse battery', { notes: true, screen: false, idleMinutes: 5 }, 100_000)
    const data = await file()
    const sealed = await seal(key, data.notes[0].goalId, 'Knee feels fine')
    const encrypted = () => ({ ...data, lock: record, notes: [{ ...data.notes[0], text: '', sealed }] })
    expect(parseBackup(JSON.stringify(encrypted()))).toMatchObject({ ok: true, preview: { encrypted: true } })
    // An IV the pattern accepts but atob rejects must fail validation, not throw.
    const odd = encrypted(); odd.notes[0].sealed = { ...sealed, iv: 'A' }
    expect(parseBackup(JSON.stringify(odd))).toMatchObject({ ok: false })
    // Sealed notes need a lock that encrypts notes; plain text may not sit beside such a lock.
    expect(parseBackup(JSON.stringify({ ...encrypted(), lock: { ...record, notes: false, screen: true } }))).toMatchObject({ ok: false })
    expect(parseBackup(JSON.stringify({ ...data, lock: record }))).toMatchObject({ ok: false, error: expect.stringMatching(/not encrypted/) })
  })
})

describe('reflections and archived boards in backups (F7, DB11)', () => {
  const reflection = { month: '2027-03', highlight: 'First 5k', win: 'Ran without stopping', next: 'Book a 10k', photo: 'p4', updatedAt: 3 }
  const archive = { id: 'arch1', name: '2026', archivedAt: 9, goals: [{ ...goal, notes: '' }], reflections: [], photos: ['p1', 'p2', 'p3'].map(id => ({ id, blob: photo })) }
  const full = async () => JSON.parse(await encodeBackup({ ...boardRecords(board, () => photo), photos: ['p1', 'p2', 'p3', 'p4'].map(id => ({ id, blob: photo, createdAt: null })), settings, reflections: [reflection], archives: [archive] }))
  it('round-trips reflections and archives with their own photos', async () => {
    const parsed = parseBackup(JSON.stringify(await full()))
    if (!parsed.ok) throw new Error(parsed.error)
    expect(parsed.records.reflections).toEqual([reflection])
    expect(parsed.records.archives?.map(a => [a.id, a.name, a.goals[0].title, a.photos.length])).toEqual([['arch1', '2026', 'Run a 10k', 3]])
  })
  it('rejects a reflection photo or an archive photo that is missing', async () => {
    const data = await full()
    data.photos = data.photos.filter((p: { id: string }) => p.id !== 'p4')
    expect(parseBackup(JSON.stringify(data))).toEqual({ ok: false, error: 'A photo is missing from this backup.' })
    const other = await full()
    other.archives[0].photos.pop()
    expect(parseBackup(JSON.stringify(other))).toEqual({ ok: false, error: 'An archived board in this backup is damaged.' })
  })
  it('never accepts notes inside an archive', async () => {
    const data = await full()
    data.archives[0].goals[0].notes = 'synthetic note'
    expect(parseBackup(JSON.stringify(data)).ok).toBe(false)
  })
  it('leaves archives alone when restoring a backup made before them', async () => {
    const data = await full()
    delete data.archives; delete data.reflections
    data.photos = data.photos.filter((p: { id: string }) => p.id !== 'p4')
    const parsed = parseBackup(JSON.stringify(data))
    if (!parsed.ok) throw new Error(parsed.error)
    expect(parsed.records).not.toHaveProperty('archives')
    expect(parsed.records.reflections).toEqual([])
  })
})
