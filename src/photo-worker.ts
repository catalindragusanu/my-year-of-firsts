/*
  Background photo processing (RI03): decodes, scales and re-encodes an added photo off
  the main thread, so the page stays responsive while a large photo is prepared. The
  caller has already checked its size and dimensions, and checks the result again.
*/
type PhotoJob = { id: number, file: Blob, longest: number, quality: number, fill: string }

self.onmessage = async (event: MessageEvent<PhotoJob>) => {
  const { id, file, longest, quality, fill } = event.data
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    try {
      const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height))
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('no context')
      ctx.fillStyle = fill
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
      ;(self as unknown as Worker).postMessage({ id, blob, pixels: bitmap.width * bitmap.height })
    } finally { bitmap.close() }
  } catch {
    ;(self as unknown as Worker).postMessage({ id, error: true })
  }
}

export {}
