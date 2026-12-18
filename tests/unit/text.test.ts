import { describe, expect, it } from 'vitest'
import { graphemes, wrapText } from '../../src/text'

// Monospace stand-in for canvas measureText: 10 units per visible character.
const measure = (text: string) => graphemes(text).length * 10
const squash = (text: string) => text.replace(/\s+/g, '')

describe('wrapText', () => {
  it('keeps words whole when they fit', () => {
    expect(wrapText(measure, 'Land my first job in tech', 120)).toEqual(['Land my', 'first job in', 'tech'])
  })

  it('never exceeds the width', () => {
    const lines = wrapText(measure, 'Practise a technical interview with a friend every Sunday', 90)
    for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(90)
  })

  it('splits a word longer than a line without losing characters', () => {
    const text = 'W'.repeat(120)
    const lines = wrapText(measure, text, 300)
    expect(lines.length).toBe(4)
    expect(lines.join('')).toBe(text)
  })

  it('keeps short words intact around a long one', () => {
    const lines = wrapText(measure, 'go supercalifragilistic now', 60)
    expect(lines[0]).toBe('go')
    // The long word's tail may share a line with the next word, but "now" is never split.
    expect(lines.at(-1)).toMatch(/(^| )now$/)
    expect(squash(lines.join(' '))).toBe(squash('go supercalifragilistic now'))
  })

  it('collapses whitespace and ignores blank input', () => {
    expect(wrapText(measure, '  Feel \n\t fitter  ', 500)).toEqual(['Feel fitter'])
    expect(wrapText(measure, '   ', 500)).toEqual([])
  })

  it('does not split emoji or accented characters', () => {
    const text = '👩🏽‍💻👨‍👩‍👧é'.repeat(4)
    const lines = wrapText(measure, text, 30)
    expect(lines.join('')).toBe(text)
    for (const line of lines) expect(graphemes(line).length).toBeLessThanOrEqual(3)
  })

  it('places at least one character per line even when the width is tiny', () => {
    expect(wrapText(measure, 'abc', 1)).toEqual(['a', 'b', 'c'])
  })
})
