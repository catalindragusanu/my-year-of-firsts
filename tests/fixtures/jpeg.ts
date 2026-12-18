/**
 * Synthetic JPEG byte fixtures. Only headers matter to the code under test, so these are
 * not decodable pictures. No personal content.
 */
const segment = (marker: number, payload: number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload]
const ascii = (text: string) => Array.from(text, c => c.charCodeAt(0))

const JFIF = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])
const FRAME = segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0])
const SCAN = [...segment(0xda, [1, 1, 0, 0, 0x3f, 0]), 0x12, 0x34, 0xff, 0xd9]
/** An Exif block holding a GPS IFD pointer (tag 0x8825), as a phone would write. */
const EXIF_GPS = segment(0xe1, [...ascii('Exif'), 0, 0, ...ascii('MM'), 0, 42, 0, 0, 0, 8, 0, 1, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0])
const XMP = segment(0xe1, [...ascii('http://ns.adobe.com/xap/1.0/'), 0, ...ascii('<x:xmpmeta/>')])
const ICC = segment(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1])

export const cleanJpeg = () => new Uint8Array([0xff, 0xd8, ...JFIF, ...FRAME, ...SCAN])
export const iccJpeg = () => new Uint8Array([0xff, 0xd8, ...JFIF, ...ICC, ...FRAME, ...SCAN])
export const geotaggedJpeg = () => new Uint8Array([0xff, 0xd8, ...EXIF_GPS, ...JFIF, ...FRAME, ...SCAN])
export const xmpJpeg = () => new Uint8Array([0xff, 0xd8, ...JFIF, ...XMP, ...FRAME, ...SCAN])

const ADOBE = segment(0xee, [...ascii('Adobe'), 0, 100, 0, 0, 0, 0, 1])
export const adobeJpeg = () => new Uint8Array([0xff, 0xd8, ...JFIF, ...ADOBE, ...FRAME, ...SCAN])
/** Hidden bytes appended after the end-of-image marker. */
export const trailingJpeg = () => new Uint8Array([...cleanJpeg(), ...ascii('GPS 51.5N')])
/** A valid header claiming an enormous picture. */
export const hugeJpeg = () => {
  const bytes = cleanJpeg()
  const sof = bytes.indexOf(0xc0, 2)
  bytes.set([0xff, 0xff, 0xff, 0xff], sof + 4) // height and width 65535
  return bytes
}

export const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
