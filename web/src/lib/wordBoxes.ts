// The per-page word boxes the OCR worker writes (ADR 0078 follow-up), shared by the layout viewer
// (entity rectangles) and, later, find & redact (Task 13).

/** One word's character range in the page text and its box in the page's own coordinates. */
export interface WordBox {
  start: number
  end: number
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface WordBoxPayload {
  page_width: number
  page_height: number
  words: WordBox[]
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

// parseWordBoxes accepts the wrapper shape the worker writes
// ({page_width, page_height, words:[...]}) and the legacy empty-array
// shape. Returns null when there's nothing usable.
export function parseWordBoxes(raw: unknown): WordBoxPayload | null {
  if (!raw) return null
  if (Array.isArray(raw)) return null // legacy empty / Surya path
  if (typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const pw = num(r.page_width)
  const ph = num(r.page_height)
  if (pw === null || ph === null || pw <= 0 || ph <= 0) return null
  const words: WordBox[] = []
  if (Array.isArray(r.words)) {
    for (const w of r.words) {
      if (!w || typeof w !== 'object') continue
      const o = w as Record<string, unknown>
      const start = num(o.start)
      const end = num(o.end)
      const x0 = num(o.x0)
      const y0 = num(o.y0)
      const x1 = num(o.x1)
      const y1 = num(o.y1)
      if (
        start === null || end === null ||
        x0 === null || y0 === null || x1 === null || y1 === null
      ) continue
      words.push({ start, end, x0, y0, x1, y1 })
    }
  }
  return { page_width: pw, page_height: ph, words }
}
