// What Redaction mode draws over the page (spec 7.5), `PageCanvas`'s `overlay`: the regions marked
// and not applied, the candidates waiting for review (dashed, "Pending") and the approved ones
// (solid), and, while the draw tool is on, the box being dragged. The drawing is decoration
// (`aria-hidden`); the remove buttons sit in a sibling layer at the same places, so they can be
// reached and named (deviation 7). Boxes are fractions of the page placed with inline
// left/top/width/height percentages: page space, which never mirrors, hence `dir="ltr"`.
import { useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'

import type { RedactionCandidate } from '@/api/redaction'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'

import { dragBox, isTinyBox, localPoint, rectToNorm, type LocalPoint, type NormBox, type PageSize } from './redactionGeometry'
import type { DraftRegion } from './useRedactionDraft'

export interface RedactionLayerProps {
  /** The 1-based page under the layer. */
  page: number
  /** The whole draft; the layer draws the regions of its page and numbers them by place in the draft. */
  regions: DraftRegion[]
  candidates: RedactionCandidate[]
  /** The page's size in points, which the candidates' rectangles are measured in. */
  size: PageSize
  drawing: boolean
  onDraw(box: NormBox): void
  onRemove(id: string): void
}

// Physical page space: these are the page's own coordinates, never the reading direction's.
// physical-direction: intentional
const place = (b: NormBox): CSSProperties => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` })

const PENDING = 'rounded-[4px] border-2 border-dashed border-destructive bg-destructive/[.06]'
const APPROVED = 'rounded-[4px] border-2 border-solid border-destructive'

function Box({ box, approved, tag }: { box: NormBox; approved?: boolean; tag: string }) {
  return (
    <div data-testid="redaction-box" data-kind={approved ? 'approved' : 'pending'} className={cn('absolute', approved ? APPROVED : PENDING)} style={place(box)}>
      {!approved && (
        <span className="absolute bottom-full start-0 mb-0.5 flex h-5 items-center rounded-[4px] bg-destructive px-1.5 text-[11px] font-semibold whitespace-nowrap text-background">
          {tag}
        </span>
      )}
    </div>
  )
}

// The drag in CSS pixels from the page box's top-left, and the size of that box when last read.
type Drag = { pointerId: number; a: LocalPoint; b: LocalPoint; frame: { width: number; height: number } }

export function RedactionLayer({ page, regions, candidates, size, drawing, onDraw, onRemove }: RedactionLayerProps) {
  const { t } = useTranslation('documents')
  const [drag, setDrag] = useState<Drag | null>(null)
  // The tool turned off mid-drag (Escape): the half-drawn box goes (adjusting state while rendering).
  if (drag && !drawing) setDrag(null)

  const mine = regions.map((r, i) => ({ r, n: i + 1 })).filter(({ r }) => r.page === page)
  const marks = candidates.flatMap((c) =>
    c.status === 'pending' || c.status === 'approved'
      ? c.rectangles
          // Candidate rectangles carry a 0-based page; the layer's page is 1-based.
          .filter((rect) => rect.page === page - 1)
          .map((rect, i) => ({ key: `${c.id}:${i}`, box: rectToNorm(rect, size), approved: c.status === 'approved' }))
      : [],
  )

  // Where the pointer is on the page box, and that box's size now (a scroll moves the box, a zoom
  // resizes it: both are read at every event).
  const read = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return { at: localPoint(e.clientX, e.clientY, rect), frame: { width: rect.width, height: rect.height } }
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drawing || e.button !== 0) return
    e.preventDefault() // no text selection under the drag
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const { at, frame } = read(e)
    setDrag({ pointerId: e.pointerId, a: at, b: at, frame })
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag || e.pointerId !== drag.pointerId) return
    const { at, frame } = read(e)
    setDrag({ ...drag, b: at, frame })
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag || e.pointerId !== drag.pointerId) return
    const { at, frame } = read(e)
    const box = dragBox(drag.a, at, frame)
    setDrag(null)
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (drawing && !isTinyBox(box)) onDraw(box)
  }

  return (
    <div dir="ltr" data-testid="redaction-layer" className="absolute inset-0">
      <div
        aria-hidden="true"
        data-testid="redaction-surface"
        className={cn('absolute inset-0', drawing ? 'cursor-crosshair touch-none select-none' : 'pointer-events-none')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
        // Capture taken away (the window lost focus, say): no box is half drawn.
        onLostPointerCapture={() => setDrag(null)}
      >
        {marks.map((m) => (
          <Box key={m.key} box={m.box} approved={m.approved} tag={t('viewer.redaction.pending')} />
        ))}
        {mine.map(({ r }) => (
          <Box key={r.id} box={r.box} tag={t('viewer.redaction.pending')} />
        ))}
        {drag && (
          <div data-testid="redaction-draft-box" className={cn('absolute', PENDING)} style={place(dragBox(drag.a, drag.b, drag.frame))} />
        )}
      </div>
      <div className="pointer-events-none absolute inset-0">
        {mine.map(({ r, n }) => (
          <button
            key={r.id}
            type="button"
            aria-label={t('viewer.redaction.remove', { n: formatNumber(n) })}
            title={t('viewer.redaction.remove', { n: formatNumber(n) })}
            onClick={() => onRemove(r.id)}
            className="pointer-events-auto absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-destructive text-background shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
            // The top-end corner of the box, in page space.
            // physical-direction: intentional
            style={{ left: `${(r.box.x + r.box.w) * 100}%`, top: `${r.box.y * 100}%` }}
          >
            <X aria-hidden="true" className="h-3 w-3" />
          </button>
        ))}
      </div>
    </div>
  )
}
