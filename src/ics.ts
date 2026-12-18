/*
  Calendar export (F6): an iCalendar (RFC 5545) file of dates the person chose, made on
  the device and downloaded. Each event is an all-day event on its local date. Text is
  escaped, lines are folded at 75 bytes and end in CRLF, as the standard requires.
*/
import { addDays } from './planner'

export type CalendarEvent = { uid: string, date: string, summary: string }

/** Escapes text for a TEXT value: backslash, semicolon, comma and line breaks. */
export function escapeText(text: string): string {
  // Other line and control characters some calendars treat as breaks are dropped.
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u0085\u2028\u2029]/g, '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n')
}

/** Folds a content line into lines of at most 75 bytes, never splitting a character. */
export function fold(line: string): string {
  const encoder = new TextEncoder()
  const parts: string[] = []
  let current = '', bytes = 0
  for (const char of line) {
    const size = encoder.encode(char).length
    // Continuation lines begin with a space, which counts towards their 75 bytes.
    const limit = parts.length ? 74 : 75
    if (bytes + size > limit) { parts.push(current); current = ''; bytes = 0 }
    current += char; bytes += size
  }
  parts.push(current)
  return parts.join('\r\n ')
}

const compact = (date: string) => date.replace(/-/g, '')
const stampOf = (time: Date) => time.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

/** The calendar file for `events`, stamped with `now`. */
export function buildIcs(events: readonly CalendarEvent[], now: Date): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vision 2027//Board//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH']
  for (const event of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.uid.replace(/[^A-Za-z0-9:.-]/g, '-')}@vision-2027.local`,
      `DTSTAMP:${stampOf(now)}`,
      `DTSTART;VALUE=DATE:${compact(event.date)}`,
      // All-day events end on the next day, exclusive.
      `DTEND;VALUE=DATE:${compact(addDays(event.date, 1))}`,
      `SUMMARY:${escapeText(event.summary)}`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    )
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
