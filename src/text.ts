/** Width of a string in the current canvas font. Injected so wrapping is testable. */
export type Measure = (text: string) => number

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null

/** Splits into user-perceived characters so emoji and accents are never cut in half. */
export function graphemes(text: string): string[] {
  return segmenter ? Array.from(segmenter.segment(text), part => part.segment) : Array.from(text)
}

/**
 * Wraps text to lines no wider than `max`. Words stay whole whenever they fit on a line;
 * a word wider than a full line is split between characters. Runs of whitespace collapse
 * to one space, and no other character is ever dropped.
 */
export function wrapText(measure: Measure, text: string, max: number): string[] {
  const output: string[] = []
  let line = ''
  for (const word of text.replace(/\s+/g, ' ').trim().split(' ')) {
    if (!word) continue
    const candidate = line ? line + ' ' + word : word
    if (measure(candidate) <= max) { line = candidate; continue }
    if (line) { output.push(line); line = '' }
    if (measure(word) <= max) { line = word; continue }
    for (const character of graphemes(word)) {
      if (line && measure(line + character) > max) { output.push(line); line = '' }
      line += character
    }
  }
  if (line) output.push(line)
  return output
}

/** Width of `text` at font size `size`. */
export type SizedMeasure = (text: string, size: number) => number
export type Fitted = { size: number, lines: string[], truncated: boolean }

/**
 * Fits text in at most `maxLines` lines of `width`, shrinking the font from `largest` to
 * `smallest` in steps of 2 (RD07). Only if it still does not fit is the last line cut
 * short with an ellipsis, and `truncated` says so.
 */
export function fitText(measure: SizedMeasure, text: string, width: number, maxLines: number, largest: number, smallest: number): Fitted {
  for (let size = largest; size >= smallest; size -= 2) {
    const lines = wrapText(value => measure(value, size), text, width)
    if (lines.length <= maxLines) return { size, lines, truncated: false }
  }
  const lines = wrapText(value => measure(value, smallest), text, width).slice(0, maxLines)
  let last = graphemes(lines[maxLines - 1] ?? '')
  while (last.length && measure(last.join('') + '…', smallest) > width) last = last.slice(0, -1)
  lines[maxLines - 1] = last.join('').trimEnd() + '…'
  return { size: smallest, lines, truncated: true }
}
