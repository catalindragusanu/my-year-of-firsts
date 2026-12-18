/*
  A3 and A2 poster PDFs (F11), and the A4 yearbook (RF10). The poster is drawn like any export, at 150 pixels per inch
  of the printed page, and placed full-page in a one-page PDF as a JPEG. The PDF is written
  here, without a library: a catalogue, one page, one image.
*/
export const MM_PER_INCH = 25.4
export const POSTER_DPI = 150
export const PAPER = { A3: { w: 297, h: 420 }, A2: { w: 420, h: 594 } } as const
export type Paper = keyof typeof PAPER

/** The pixel size that prints `paper` at POSTER_DPI. */
export function posterPixels(paper: Paper): { width: number, height: number } {
  const { w, h } = PAPER[paper]
  return { width: Math.round(w / MM_PER_INCH * POSTER_DPI), height: Math.round(h / MM_PER_INCH * POSTER_DPI) }
}
const points = (mm: number) => mm / MM_PER_INCH * 72

/** The resolution a photo prints at: its own pixels over the inches it covers. */
export function effectiveDpi(sourcePixels: number, drawnPixels: number, posterDpi = POSTER_DPI): number {
  return drawnPixels > 0 ? Math.round(sourcePixels / (drawnPixels / posterDpi)) : 0
}

/** A one-page PDF of `paper` showing the JPEG full page. */
export function posterPdf(jpeg: Uint8Array, pixelWidth: number, pixelHeight: number, paper: Paper): Blob {
  return imagesPdf([{ jpeg, width: pixelWidth, height: pixelHeight }], PAPER[paper])
}

/** A4 portrait, for the printable yearbook (RF10). */
export const A4 = { w: 210, h: 297 } as const
export type PdfPage = { jpeg: Uint8Array, width: number, height: number }

/** A PDF with one page per JPEG, each shown full page on paper of `size` millimetres. */
export function imagesPdf(pages: readonly PdfPage[], size: { w: number, h: number }): Blob {
  const pw = points(size.w).toFixed(2), ph = points(size.h).toFixed(2)
  const encoder = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (chunk: string | Uint8Array) => { const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : chunk; parts.push(bytes); length += bytes.length }
  const object = (n: number, body: string | (() => void)) => {
    offsets[n] = length
    push(`${n} 0 obj\n`)
    if (typeof body === 'string') push(body); else body()
    push('\nendobj\n')
  }
  // Objects: 1 catalogue, 2 page list, then a page, its image and its drawing per JPEG.
  const page = (i: number) => 3 + i * 3
  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n')
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${page(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`)
  pages.forEach((p, i) => {
    const n = page(i)
    object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`)
    object(n + 1, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`)
      push(p.jpeg)
      push('\nendstream')
    })
    const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`
    object(n + 2, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  })
  const count = 3 + pages.length * 3
  const xref = length
  push(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`)
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}
