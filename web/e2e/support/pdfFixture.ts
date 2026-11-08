// Real file bytes for the viewer journeys: a small PDF that pdf.js parses, draws and reads the text
// of (thumbnails, find on the text layer, PageUp/PageDown over a drawn page), and a PNG that stands
// in for the server's watermarked page raster (`/wm/pages/{n}`).
//
// Both are built here, byte by byte, so no binary fixture is committed and a test can say exactly
// what each page reads.

import { deflateSync } from 'node:zlib'

/** The page box of every fixture page, in PDF points: US Letter. */
export const PDF_PAGE = { width: 612, height: 792 } as const

// A PDF string literal: backslash, and both parentheses, are escaped.
function pdfString(text: string): string {
  return `(${text.replace(/[\\()]/g, (c) => `\\${c}`)})`
}

/**
 * A minimal PDF 1.4: one Letter page per entry of `pageTexts`, each drawn in Helvetica (a standard
 * Type 1 font, so pdf.js needs no embedded font program), with the cross-reference table's offsets
 * computed from the bytes so pdf.js reads it without a repair pass. A page's text is split on `\n`:
 * the first line is drawn as a 20 pt heading, the rest as 11 pt body lines. `rotate` sets `/Rotate`
 * on every page. ASCII only (Helvetica's standard encoding).
 */
export function makePdf(pageTexts: string[], opts: { rotate?: number } = {}): Buffer {
  const n = pageTexts.length
  // Object numbers: 1 catalog, 2 page tree, 3 font, then a page and its content stream per page.
  const pageObj = (i: number) => 4 + i * 2
  const contentObj = (i: number) => 5 + i * 2
  const objects: string[] = []
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = `<< /Type /Pages /Kids [${pageTexts.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] /Count ${n} >>`
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
  pageTexts.forEach((text, i) => {
    const [heading, ...body] = text.split('\n')
    const lines = [`BT /F1 20 Tf 72 700 Td ${pdfString(heading)} Tj ET`]
    body.forEach((line, j) => lines.push(`BT /F1 11 Tf 72 ${664 - j * 18} Td ${pdfString(line)} Tj ET`))
    const stream = lines.join('\n')
    const rotate = opts.rotate ? ` /Rotate ${opts.rotate}` : ''
    objects[pageObj(i)] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_PAGE.width} ${PDF_PAGE.height}]${rotate}` +
      ` /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObj(i)} 0 R >>`
    objects[contentObj(i)] = `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`
  })

  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let num = 1; num < objects.length; num++) {
    offsets[num] = Buffer.byteLength(out, 'latin1')
    out += `${num} 0 obj\n${objects[num]}\nendobj\n`
  }
  const xref = Buffer.byteLength(out, 'latin1')
  // Every entry is exactly 20 bytes: ten digits, space, five digits, space, the type, space, \n.
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`
  for (let num = 1; num < objects.length; num++) out += `${String(offsets[num]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

// ---- PNG -------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Buffer): number {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/**
 * A stand-in for one watermarked page raster: a white Letter page (612 × 792 px) with grey bars for
 * lines of text and a pale diagonal band where the server burns its watermark. Real PNG bytes (8-bit
 * RGB, deflated), so an <img> decodes and sizes it.
 */
export function makeWatermarkedPng(): Buffer {
  const { width, height } = PDF_PAGE
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1)
    raw[row] = 0 // filter: none
    // A heading bar, then body lines every 18 px, inside 72 px margins.
    const heading = y >= 84 && y < 100
    const line = y >= 124 && y < 520 && (y - 124) % 18 < 7
    for (let x = 0; x < width; x++) {
      let [r, g, b] = [255, 255, 255]
      const inMargin = x >= 72 && x < width - 72
      if (inMargin && heading && x < 360) [r, g, b] = [60, 60, 66]
      else if (inMargin && line && x < width - 72 - ((y * 7) % 90)) [r, g, b] = [150, 150, 158]
      // The watermark: a 70 px band from bottom left to top right, tinted under whatever is there.
      const band = Math.abs(x + y * (width / height) - width) < 35
      if (band) [r, g, b] = [Math.round(r * 0.86), Math.round(g * 0.9), Math.round(b * 0.98)]
      const p = row + 1 + x * 3
      raw[p] = r
      raw[p + 1] = g
      raw[p + 2] = b
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
