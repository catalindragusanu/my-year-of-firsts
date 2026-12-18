import { afterEach, describe, expect, it } from 'vitest'
import { applySuggestions, buildPrompt, defaultParts, parseReply } from '../../src/assistant'
import { collectHighlights, defaultChosen, framesFor } from '../../src/highlights'
import { imagesPdf, A4 } from '../../src/poster'
import { setPublicMode } from '../../src/content'
import { applyPlan, goalHash, groupCode, hashes, keyFromCode, knownDevices, mergeReflections, newSyncCode, normalizeSyncCode, openSync, parsePayload, planMerge, sealSync, syncHeader } from '../../src/sync'
import { isReflection, isReflections, LIMITS, normalizeSettings } from '../../src/validate'
import type { Reflection } from '../../src/model'
import { goal, step } from '../fixtures/goals'

const at = (day: string) => new Date(day + 'T12:00').getTime()
const reflection = (month: string, extra: Partial<Reflection> = {}): Reflection => ({ month, highlight: 'Highlight ' + month, win: '', next: '', photo: null, updatedAt: 1, ...extra })
let n = 0
const newId = () => 'id-' + ++n

afterEach(() => setPublicMode(false))

describe('text assistant (F9)', () => {
  const g = goal('g1', [step('a', 'Write CV', { done: true }), step('b', 'Apply to 3 jobs')], { title: 'First tech job', notes: 'my secret note', alt: 'A laptop on a desk' })

  it('puts only the ticked parts in the prompt, and never notes', () => {
    const titleOnly = buildPrompt(g, 'steps', new Set(['title']))
    expect(titleOnly).toContain('Goal: First tech job')
    expect(titleOnly).not.toContain('Write CV')
    expect(titleOnly).not.toContain('laptop')
    const all = buildPrompt(g, 'next', new Set(['title', 'open', 'done', 'alt']))
    expect(all).toContain('- Apply to 3 jobs')
    expect(all).toContain('Finished milestones:\n- Write CV')
    expect(all).toContain('Photo: A laptop on a desk')
    expect(all).not.toContain('secret')
    expect(buildPrompt(g, 'title', new Set())).toContain('(No details shared.)')
  })

  it('ticks nothing for a private goal to begin with', () => {
    expect([...defaultParts(g)]).toEqual(['title'])
    expect(defaultParts({ ...g, private: true }).size).toBe(0)
  })

  it('reads one suggestion per line, without list marks, headings, repeats or overlong lines', () => {
    const reply = 'Milestones:\n1. Update LinkedIn\n- **Practise interviews**\n• Update linkedin\n\n"Build a portfolio site"\n' + 'x'.repeat(LIMITS.step + 1)
    expect(parseReply(reply, 'steps')).toEqual(['Update LinkedIn', 'Practise interviews', 'Build a portfolio site'])
    expect(parseReply('1) One\n2) Two', 'next')).toEqual(['One'])
    expect(parseReply('Safe\u202e txt.exe\u0007', 'steps')).toEqual(['Safe txt.exe'])
    expect(parseReply('x'.repeat(LIMITS.title + 1) + '\nShort title', 'title')).toEqual(['Short title'])
  })

  it('applies only what was kept: milestones, a pinned next action or a title', () => {
    const steps = applySuggestions(g, 'steps', ['A', 'B'], newId, 5)
    expect(steps.milestones!.map(m => m.text)).toEqual(['Write CV', 'Apply to 3 jobs', 'A', 'B'])
    const next = applySuggestions(g, 'next', ['Call Sam'], newId, 5)
    expect(next.milestones!.find(m => m.id === next.pinned)!.text).toBe('Call Sam')
    expect(applySuggestions(g, 'title', ['New job'], newId, 5).title).toBe('New job')
    expect(applySuggestions(g, 'steps', [], newId, 5)).toBe(g)
    const full = goal('f', Array.from({ length: LIMITS.steps }, (_, i) => step('s' + i)))
    expect(applySuggestions(full, 'steps', ['More'], newId, 5)).toBe(full)
  })
})

describe('year recap and yearbook (F3, RF10)', () => {
  const goals = [
    goal('g1', [step('a', 'Passed driving test', { done: true, doneAt: at('2027-03-02'), photo: 'p1' }), step('b', 'Old step', { done: true, doneAt: at('2026-12-30') }), step('c', 'Open step')], { title: 'Drive' }),
    goal('g2', [step('d', 'Secret step', { done: true, doneAt: at('2027-05-01') })], { title: 'Private thing', publicTitle: 'Health', private: true }),
  ]
  const reflections = [reflection('2027-04', { win: 'Ran 5k', photo: 'p2' }), reflection('2026-11'), reflection('2027-06', { highlight: '', win: '' })]

  it('collects the finished steps and reflections of one year, oldest first', () => {
    const list = collectHighlights(goals, reflections, 2027)
    expect(list.map(h => h.id)).toEqual(['s:g1:a', 'r:2027-04', 's:g2:d'])
    expect(list[0].photo).toEqual({ kind: 'stored', id: 'p1' })
    expect(list[1]).toMatchObject({ text: 'Highlight 2027-04', detail: 'Ran 5k', photo: { kind: 'stored', id: 'p2' } })
    expect([...defaultChosen(list)]).toEqual(['s:g1:a', 'r:2027-04'])
  })

  it('makes frames from the chosen moments only: no frame shows an excluded one', () => {
    const list = collectHighlights(goals, reflections, 2027)
    const frames = framesFor(list, new Set(['s:g1:a']), 2027)
    expect(frames.map(f => f.kind)).toEqual(['title', 'moment', 'end'])
    const shown = JSON.stringify(frames)
    for (const excluded of ['Secret step', 'Private thing', 'Ran 5k', 'Highlight 2027-04', 'p2', 'Old step', 'Open step']) expect(shown).not.toContain(excluded)
    expect(frames[1]).toMatchObject({ heading: 'Drive', text: 'Passed driving test' })
    expect(frames[2].text).toBe('1 step finished')
    expect(framesFor(list, new Set(), 2027).length).toBe(2)
  })

  it('in public mode, a private goal shows its public wording and no photo of its own', () => {
    setPublicMode(true)
    // Reflections' own words might mention a private goal, so they start unticked too.
    expect([...defaultChosen(collectHighlights(goals, reflections, 2027))]).toEqual(['s:g1:a'])
    const secret = collectHighlights(goals, reflections, 2027).find(h => h.id === 's:g2:d')!
    expect(secret.heading).toBe('Health')
    expect(secret.text).toBe('Private step')
    expect(secret.photo?.kind).not.toBe('stored')
  })

  it('writes one PDF page per frame, all A4', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
    const pdf = await imagesPdf([0, 1, 2].map(() => ({ jpeg, width: 1240, height: 1754 })), A4).text()
    expect(pdf).toContain('/Count 3')
    expect(pdf.match(/\/Type \/Page /g)!.length).toBe(3)
    expect(pdf.match(/\/MediaBox \[0 0 595\.28 841\.89\]/g)!.length).toBe(3)
    expect(pdf).toContain('trailer\n<< /Size 12 /Root 1 0 R >>')
  })
})

describe('encrypted device sync (DB9)', () => {
  it('makes codes that catch typos and read confusable letters as digits', async () => {
    const code = await newSyncCode()
    expect(normalizeSyncCode(code)).toMatch(/^[0-9A-HJKMNP-TV-Z]{55}$/)
    expect(await keyFromCode(code)).not.toBeNull()
    expect(await keyFromCode(code.toLowerCase().replace(/0/g, 'o').replace(/-/g, ' '))).not.toBeNull()
    const chars = normalizeSyncCode(code).split('')
    chars[10] = chars[10] === 'A' ? 'B' : 'A'
    expect(await keyFromCode(chars.join(''))).toBeNull()
    expect(await keyFromCode(code.slice(0, -3))).toBeNull()
    expect(groupCode('abcdefghij')).toBe('ABCDE-FGH1J')
  })

  it('hides everything from whoever stores the file, and opens only with the same code', async () => {
    const code = await newSyncCode(), other = await newSyncCode()
    const key = (await keyFromCode(code))!, wrong = (await keyFromCode(other))!
    const payload = JSON.stringify({ title: 'Synthetic goal: learn the cello', note: 'Synthetic note' })
    const text = await sealSync(key, payload)
    expect(text).not.toMatch(/cello|Synthetic/)
    expect(atob(JSON.parse(text).data)).not.toMatch(/cello|Synthetic/)
    const header = syncHeader(text)!
    expect(await openSync(key, header)).toBe(payload)
    expect(await openSync(wrong, header)).toBeNull()
    expect(await openSync({ ...wrong, group: key.group }, header)).toBeNull()
    // Changing one byte of the ciphertext, or the group it claims, is caught.
    const bytes = Uint8Array.from(atob(header.data), c => c.charCodeAt(0)); bytes[3] ^= 1
    expect(await openSync(key, { ...header, data: btoa(String.fromCharCode(...bytes)) })).toBeNull()
    expect(await openSync({ ...key, group: '0123456789abcdef' }, { ...header, group: '0123456789abcdef' })).toBeNull()
    expect(syncHeader('{"format":"vision-board-backup"}')).toBeNull()
  })

  it('after a device is removed, the old code cannot open new files', async () => {
    const before = (await keyFromCode(await newSyncCode()))!
    const after = (await keyFromCode(await newSyncCode()))!
    const header = syncHeader(await sealSync(after, '{"board":"x"}'))!
    expect(await openSync(before, header)).toBeNull()
    expect(await openSync(after, header)).toBe('{"board":"x"}')
  })

  it('fingerprints goals without their notes or edit times', () => {
    const g = goal('g', [step('a')])
    expect(goalHash({ ...g, notes: 'private', updatedAt: 99, createdAt: 7 })).toBe(goalHash(g))
    expect(goalHash({ ...g, title: 'Other' })).not.toBe(goalHash(g))
    // Key order does not matter.
    const reordered = Object.fromEntries(Object.entries(g).reverse()) as typeof g
    expect(goalHash(reordered)).toBe(goalHash(g))
  })

  it('takes one-sided changes and asks about edits made on both devices', () => {
    const a = goal('a'), b = goal('b'), c = goal('c'), d = goal('d')
    const base = hashes([a, b, c, d])
    const local = [{ ...a, title: 'A here', notes: 'my note' }, { ...b, title: 'B here' }, c, d]
    const remote = [a, { ...b, title: 'B there' }, { ...d, title: 'D there' }, goal('e')]
    const plan = planMerge(local, remote, base)
    expect(plan.updated).toEqual(['d'])
    expect(plan.removed).toEqual(['c'])
    expect(plan.added).toEqual(['e'])
    expect(plan.conflicts.map(x => [x.id, x.kind])).toEqual([['b', 'both']])
    const mine = applyPlan(local, remote, plan, {}).goals
    expect(mine.map(g => g.id)).toEqual(['a', 'b', 'd', 'e'])
    expect(mine.find(g => g.id === 'a')!.title).toBe('A here')
    expect(mine.find(g => g.id === 'b')!.title).toBe('B here')
    expect(mine.find(g => g.id === 'd')!.title).toBe('D there')
    const theirs = applyPlan(local, remote, plan, { b: 'theirs' }).goals
    expect(theirs.find(g => g.id === 'b')!.title).toBe('B there')
  })

  it('asks before a deletion on one device overrides a change on the other, and keeps notes local', () => {
    const a = goal('a'), b = goal('b')
    const base = hashes([a, b])
    const local = [{ ...a, title: 'Changed here', notes: 'note here' }]
    const remote = [{ ...b, title: 'Changed there', notes: '' }]
    const plan = planMerge(local, remote, base)
    expect(plan.conflicts.map(x => [x.id, x.kind])).toEqual([['a', 'deletedThere'], ['b', 'deletedHere']])
    expect(applyPlan(local, remote, plan, {}).goals.map(g => g.id)).toEqual(['a'])
    expect(applyPlan(local, remote, plan, { a: 'theirs', b: 'theirs' }).goals.map(g => g.id)).toEqual(['b'])
    // Replacing with the other device's goals still keeps this device's notes.
    const replaced = applyPlan([{ ...a, notes: 'kept' }], [{ ...a, title: 'There' }], planMerge([a], [a], {}), {}, true).goals
    expect(replaced[0]).toMatchObject({ title: 'There', notes: 'kept' })
  })

  it('never treats a goal only sent, not yet received there, as deleted (crossing files)', () => {
    // A made goal g and sent it; B's file crossed it and never had g.
    const a = goal('a'), g = goal('g')
    const plan = planMerge([a, g], [a], {}, hashes([a, g]))
    expect(plan.removed).toEqual([])
    expect(plan.conflicts).toEqual([])
    expect(applyPlan([a, g], [a], plan, {}).goals.map(x => x.id)).toEqual(['a', 'g'])
  })

  it('uses what was sent to tell a change made here from one made there', () => {
    const x = goal('x'), mine = { ...x, title: 'Changed here after sending' }
    // The other device did not change x: this device's edit is kept, with no question.
    expect(planMerge([mine], [x], {}, hashes([x]))).toEqual({ added: [], updated: [], removed: [], conflicts: [] })
    // This device did not change x since sending: the other device's edit is taken.
    expect(planMerge([x], [{ ...x, title: 'There' }], {}, hashes([x])).updated).toEqual(['x'])
  })

  it('never makes a board of more than six goals', () => {
    const local = ['1', '2', '3', '4'].map(id => goal(id))
    const remote = ['5', '6', '7'].map(id => goal(id))
    const result = applyPlan(local, remote, planMerge(local, remote, {}), {})
    expect(result.goals.length).toBe(LIMITS.goals)
    expect(result.overflow.map(g => g.id)).toEqual(['7'])
  })

  it('keeps the newer reflection of each month, and reads only valid payloads', () => {
    const merged = mergeReflections([reflection('2027-01', { updatedAt: 5, win: 'mine' })], [reflection('2027-01', { updatedAt: 9, win: 'theirs' }), reflection('2027-02')])
    expect(merged.map(r => [r.month, r.win])).toEqual([['2027-01', 'theirs'], ['2027-02', '']])
    expect(parsePayload('{"from":{"id":"x","name":"Phone"},"at":1,"devices":[],"board":"{}"}')).toMatchObject({ removed: [] })
    expect(parsePayload('{"from":{"id":"../x","name":"Phone"},"at":1,"devices":[],"board":"{}"}')).toBeNull()
    expect(parsePayload('not json')).toBeNull()
  })

  it('lists other devices, never this one or a removed one', () => {
    const list = knownDevices([{ id: 'p', name: 'Phone', seen: 1 }, { id: 'old', name: 'Old', seen: 1 }], [{ id: 'me', name: 'Me', seen: 3 }], { id: 'p', name: 'Phone' }, 5, 'me', ['old'])
    expect(list).toEqual([{ id: 'p', name: 'Phone', seen: 5 }])
  })
})

describe('Wave 6 validation (RA09, F9)', () => {
  it('accepts reflections with or without a voice note, within limits', () => {
    expect(isReflection(reflection('2027-01'))).toBe(true)
    expect(isReflection(reflection('2027-01', { voice: { id: 'v1', seconds: 12.5, transcript: 'Said this' } }))).toBe(true)
    expect(isReflection(reflection('2027-01', { voice: { id: '../v', seconds: 1, transcript: '' } }))).toBe(false)
    expect(isReflection(reflection('2027-01', { voice: { id: 'v1', seconds: 9999, transcript: '' } }))).toBe(false)
    expect(isReflection(reflection('2027-01', { voice: { id: 'v1', seconds: 1, transcript: 'x'.repeat(LIMITS.transcript + 1) } }))).toBe(false)
    expect(isReflections([reflection('2027-01'), reflection('2027-02', { voice: { id: 'v2', seconds: 3, transcript: '' } })])).toBe(true)
  })

  it('keeps the assistant off unless it was turned on', () => {
    expect(normalizeSettings({}).assistant).toBe(false)
    expect(normalizeSettings({ assistant: true }).assistant).toBe(true)
    expect(normalizeSettings({ assistant: 'yes' }).assistant).toBe(false)
  })
})
