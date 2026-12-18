import type { PhotoRef } from './model'

/**
 * Uploaded photos held in memory as Blobs for this session, each with one object URL.
 * Bundled photos are plain paths. Photos are not dropped during a session, so undo can
 * bring back a removed goal; unreferenced records are deleted from storage at start-up.
 */
const blobs = new Map<string, Blob>()
const urls = new Map<string, string>()

export function setPhotos(map: Map<string, Blob>): void {
  clearPhotos()
  for (const [id, blob] of map) blobs.set(id, blob)
}

export function addPhoto(id: string, blob: Blob): void {
  blobs.set(id, blob)
}

export function photoBlob(id: string): Blob | undefined {
  return blobs.get(id)
}

/** A URL an <img> can show, or '' when an uploaded photo is missing. */
export function photoUrl(ref: PhotoRef): string {
  if (ref.kind === 'bundled') return ref.path
  const blob = blobs.get(ref.id)
  if (!blob) return ''
  let url = urls.get(ref.id)
  if (!url) { url = URL.createObjectURL(blob); urls.set(ref.id, url) }
  return url
}

/** Forgets every photo and releases its URL, e.g. after deleting all data. */
export function clearPhotos(): void {
  for (const url of urls.values()) URL.revokeObjectURL(url)
  urls.clear()
  blobs.clear()
}
