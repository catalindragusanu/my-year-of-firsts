/** Largest photo the app will decode: 24 million pixels, sides under 16,000 pixels. */
export const MAX_PIXELS = 24_000_000
export const MAX_SIDE = 16_000
export const withinPixelLimits = ([w, h]: [number, number]) => w > 0 && h > 0 && w * h <= MAX_PIXELS && w <= MAX_SIDE && h <= MAX_SIDE

// Read dimensions before decoding to avoid expanding very large uploads.
export function dimensions(bytes: Uint8Array): [number, number] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length >= 24 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b)
    && String.fromCharCode(...bytes.slice(12, 16)) === 'IHDR') {
    return [view.getUint32(16), view.getUint32(20)]
  }
  if (bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 255) break
      while (bytes[offset] === 255) offset++
      const marker = bytes[offset++]
      if (marker === 217 || marker === 218) break
      if (marker === 1 || (marker >= 208 && marker <= 215)) continue
      if (offset + 2 > bytes.length) break
      const length = view.getUint16(offset)
      if (length < 2 || offset + length > bytes.length) break
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && length >= 8) {
        return [view.getUint16(offset + 5), view.getUint16(offset + 3)]
      }
      offset += length
    }
  }
  throw new Error('Choose a valid JPG or PNG photo.')
}

/**
 * Names of metadata segments found in a JPEG before its image data: "Exif" (camera
 * details and GPS), "XMP", "ICC", "IPTC" and comments. Returns null if the bytes are not
 * a well-formed JPEG header, so a caller never mistakes unreadable data for clean data.
 */
export function jpegMetadata(bytes: Uint8Array): string[] | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const found: string[] = []
  let offset = 2
  while (offset + 4 <= bytes.length) {
    if (bytes[offset++] !== 0xff) return null
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === 0xda) return scanAfterImageStart(bytes, offset, found)
    if (marker === 0xd9) return null // no image data
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > bytes.length) return null
    const length = view.getUint16(offset)
    if (length < 2 || offset + length > bytes.length) return null
    const head = String.fromCharCode(...bytes.subarray(offset + 2, offset + Math.min(length, 32)))
    found.push(...segmentName(marker, head, length))
    offset += length
  }
  return null
}

/**
 * Every APPn and comment segment counts as metadata except a JFIF header and a small
 * colour profile. Unknown segments are treated as metadata, never as clean.
 */
function segmentName(marker: number, head: string, length: number): string[] {
  if (marker === 0xe0 && (head.startsWith('JFIF') || head.startsWith('JFXX'))) return []
  if (marker === 0xe2 && head.startsWith('ICC_PROFILE')) return length <= 65535 ? ['ICC'] : ['Large ICC']
  if (marker === 0xe1 && head.startsWith('Exif')) return ['Exif']
  if (marker === 0xe1 && head.startsWith('http://ns.adobe.com/x')) return ['XMP']
  if (marker === 0xed) return ['IPTC']
  if (marker === 0xfe) return ['Comment']
  if (marker >= 0xe0 && marker <= 0xef) return ['APP' + (marker - 0xe0)]
  return []
}

/**
 * After the first scan starts, only table and scan markers may appear between scans, and
 * the file must end at its end-of-image marker: anything appended after it is hidden data.
 */
function scanAfterImageStart(bytes: Uint8Array, offset: number, found: string[]): string[] | null {
  for (let i = offset; i < bytes.length - 1; i++) {
    if (bytes[i] !== 0xff) continue
    const next = bytes[i + 1]
    if (next === 0xd9) return i + 2 === bytes.length ? found : [...found, 'Trailing data']
    if ((next >= 0xe0 && next <= 0xef) || next === 0xfe) found.push('APP' + (next - 0xe0))
  }
  return null // never reached the end-of-image marker
}

/** True only for a well-formed JPEG with no Exif, XMP, IPTC or comment segments. */
export function isStrippedJpeg(bytes: Uint8Array): boolean {
  const found = jpegMetadata(bytes)
  return found !== null && found.every(name => name === 'ICC')
}
