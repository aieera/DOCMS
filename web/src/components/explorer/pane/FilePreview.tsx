import { Image as ImageIcon } from 'lucide-react'
import { useState } from 'react'

import { extOf, toFileItem } from '@/components/explorer/explorerItem'
import { fileKindColor, fileKindOf } from '@/components/ui/FileIcon'
import { cn } from '@/lib/cn'
import type { Document } from '@/types/api'

// The pane's picture of a file (spec §4.4): the thumbnail when the document has one, else a
// stand-in drawn from its kind (an image frame, or a page of grey lines), with the extension chip
// in the corner. Purely decorative: the name and the kind are written beside it.

// The widths of the lines on the stand-in page, as percentages (the canvas's text block).
const PAGE_LINES: Array<{ width: number; height: number; tone: 'strong' | 'soft' | 'body' | 'gap' }> = [
  { width: 62, height: 6, tone: 'strong' },
  { width: 40, height: 4, tone: 'soft' },
  { width: 0, height: 4, tone: 'gap' },
  { width: 100, height: 4, tone: 'body' },
  { width: 94, height: 4, tone: 'body' },
  { width: 98, height: 4, tone: 'body' },
  { width: 72, height: 4, tone: 'body' },
  { width: 0, height: 2, tone: 'gap' },
  { width: 100, height: 4, tone: 'body' },
  { width: 88, height: 4, tone: 'body' },
  { width: 96, height: 4, tone: 'body' },
  { width: 54, height: 4, tone: 'body' },
]

const LINE_BACKGROUND = {
  strong: 'color-mix(in oklab, var(--foreground) 70%, transparent)',
  soft: 'color-mix(in oklab, var(--foreground) 25%, transparent)',
  body: 'color-mix(in oklab, var(--foreground) 14%, transparent)',
  gap: 'transparent',
} as const

// On a short screen (1366x768, 1280x720: QA #3) the 176px preview would take most of the pane. Below
// 840px of height the frame is a 64px strip and the picture inside it is scaled down to fit (a
// transform: the picture keeps its layout box, which the frame clips). The picture's grid row
// stays as tall as that box (150px), more than the strip: `content-center` centres the row on the
// strip (review I2), else the row starts at the top and the scaled picture, centred on it, is drawn
// half below the strip and clipped.
const SHORT_SCALE = '[@media(max-height:840px)]:scale-[.38]'

export function FilePreview({ doc }: { doc: Document }) {
  // The thumbnail address that failed to load: that one is not tried again, and a new address gets its turn.
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const thumbnail = doc.has_thumbnail && doc.thumbnail_url && doc.thumbnail_url !== failedUrl ? doc.thumbnail_url : null
  const item = toFileItem(doc)
  const kind = fileKindOf(doc.mime_type, doc.doc_type)
  const color = fileKindColor(kind)
  const ext = extOf(item)

  return (
    <div
      aria-hidden="true"
      className="relative grid h-[176px] place-items-center content-center overflow-hidden rounded-[10px] bg-muted [@media(max-height:840px)]:h-16"
    >
      {thumbnail ? (
        <img
          alt=""
          src={thumbnail}
          onError={() => setFailedUrl(thumbnail)}
          className={cn('max-h-[150px] max-w-[168px] rounded-md object-contain shadow-sm', SHORT_SCALE)}
        />
      ) : kind === 'image' ? (
        <div
          className={cn('grid h-[124px] w-[168px] place-items-center rounded-md border shadow-sm', SHORT_SCALE)}
          style={{ color, backgroundColor: `color-mix(in oklab, ${color} 14%, var(--background))` }}
        >
          <ImageIcon className="size-8" strokeWidth={1.5} />
        </div>
      ) : (
        <div className={cn('flex h-[150px] w-[116px] flex-col gap-1.5 rounded border bg-background px-3 py-3.5 shadow-sm', SHORT_SCALE)}>
          {PAGE_LINES.map((line, i) => (
            <span
              key={i}
              className="rounded-[2px]"
              style={{ width: line.width ? `${line.width}%` : undefined, height: line.height, background: LINE_BACKGROUND[line.tone] }}
            />
          ))}
        </div>
      )}
      {ext && (
        // The wrapper is what is positioned, and it has no direction of its own: `start-2.5` then
        // reads the pane's direction (the chip sits at the preview's start edge in Arabic too). A
        // `dir="ltr"` on the positioned element itself stretched it across the whole preview in an
        // Arabic pane (both `left` and `right` resolved to 10px); the letters take their LTR
        // isolate from the span inside.
        <span className="absolute bottom-2.5 start-2.5">
          {/* The kind's colour rides on the border: the chart tokens do not reach 4.5:1 as 11px text on
              the chip's background in either palette (the orange of a PDF is 3.6:1 on white, the blue
              2.9:1 on dark), so the letters are the foreground colour. */}
          <span
            dir="ltr"
            className="inline-flex h-5 items-center rounded border bg-background px-1.5 text-[11px] leading-[14px] font-semibold tracking-[.02em] text-foreground"
            style={{ borderColor: color }}
          >
            {ext}
          </span>
        </span>
      )}
    </div>
  )
}
