import { describe, expect, it } from 'vitest'
import { isStrippedJpeg, jpegMetadata } from '../../src/image'
import { adobeJpeg, cleanJpeg, geotaggedJpeg, iccJpeg, trailingJpeg, xmpJpeg } from '../fixtures/jpeg'

describe('JPEG metadata check (P3)', () => {
  it('finds GPS-bearing Exif and XMP blocks', () => {
    expect(jpegMetadata(geotaggedJpeg())).toEqual(['Exif'])
    expect(jpegMetadata(xmpJpeg())).toEqual(['XMP'])
    expect(isStrippedJpeg(geotaggedJpeg())).toBe(false)
    expect(isStrippedJpeg(xmpJpeg())).toBe(false)
  })

  it('accepts a re-encoded photo, with or without a colour profile', () => {
    expect(jpegMetadata(cleanJpeg())).toEqual([])
    expect(isStrippedJpeg(cleanJpeg())).toBe(true)
    expect(isStrippedJpeg(iccJpeg())).toBe(true)
  })

  it('treats unknown segments and data after the image as metadata', () => {
    expect(isStrippedJpeg(adobeJpeg())).toBe(false)
    expect(jpegMetadata(trailingJpeg())).toContain('Trailing data')
    expect(isStrippedJpeg(trailingJpeg())).toBe(false)
  })

  it('never reports unreadable data as clean', () => {
    expect(jpegMetadata(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull()
    expect(isStrippedJpeg(cleanJpeg().slice(0, 10))).toBe(false)
    expect(isStrippedJpeg(new Uint8Array())).toBe(false)
  })
})
