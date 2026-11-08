// The band under the toolbar in Redaction mode (spec 7.5). Everyone reads what the mode is; managers
// on a PDF also get Draw area, Find & redact (when the version's OCR placed its words) and Apply.
// Those three are behind `viewer.drawnRedaction` (BB-410, off until DEF-14: the server leaves the
// original of such a redaction readable and restorable); while it is off the band offers none of
// them and its one line says why, for everyone, in the hint's place (B-C1).
// The two tools stay focusable but unavailable, with the reason, while a burn runs (BB-405: the
// new version would empty the draft) and on a page whose frame the burn does not share: a scaled
// page (`/UserUnit`), or a rotated or offset-cropped one until BB-403 (`viewer.redactRotatedPages`).
// Apply is locked, with the reason, under a hold, on a declared record or a WORM lock
// (`useRedactionLock`, B-I1: unavailable while those are read), while a burn runs, and while the
// review queue holds approved candidates this burn would leave behind (B-I2); and with nothing
// drawn. A burn that has not landed after two minutes shows a notice with the explicit "Unlock and
// try again". The state lives in `useRedactionMode` (its `band` is these props).
import { useId, useMemo, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
// lucide 0.311 names the spec's SquareDashed `BoxSelect` (renamed in later releases).
import { BoxSelect, Eraser, Search } from 'lucide-react'

import { Button } from '@/components/ui/shadcn/button'
import { can } from '@/lib/capabilities'
import { cn } from '@/lib/cn'
import { parseWordBoxes } from '@/lib/wordBoxes'

import { usePageGeometry } from './pdfHooks'
import { useRedactionBurn } from './redactionBurn'
import { pageRefusal } from './redactionGeometry'
import { useRedactionLock } from './redactionLock'
import { useOcr } from './useOcr'
import { useViewer } from './ViewerContext'

export interface RedactionBandProps {
  drawing: boolean
  onToggleDraw(): void
  findOpen: boolean
  onToggleFind(): void
  /** The regions marked and not applied. */
  draftCount: number
  onApply(): void
  /** After a stalled burn: the user's explicit choice to drop the lock (and get the regions back). */
  onUnlock(): void
  /** The review queue holds approved candidates, which this burn would leave on the old version (B-I2). */
  approvedWaiting?: boolean
  /** Receives "Find & redact", for the caller to give focus back to when its bar closes. */
  findButtonRef?: Ref<HTMLButtonElement>
}

function BandButton({
  reason,
  primary,
  pressed,
  buttonRef,
  onClick,
  children,
}: {
  /** Set when the button cannot act now: it stays focusable, ignores clicks and says why. */
  reason?: string | false
  primary?: boolean
  pressed?: boolean
  buttonRef?: Ref<HTMLButtonElement>
  onClick(): void
  children: ReactNode
}) {
  const reasonId = useId()
  const unavailable = reason !== undefined
  return (
    <>
      <Button
        ref={buttonRef}
        type="button"
        size="sm"
        variant={primary ? 'default' : 'outline'}
        aria-pressed={pressed}
        aria-disabled={unavailable || undefined}
        aria-describedby={reason ? reasonId : undefined}
        title={reason || undefined}
        className={cn('aria-disabled:cursor-not-allowed aria-disabled:opacity-50', pressed && 'bg-accent')}
        onClick={() => {
          if (!unavailable) onClick()
        }}
      >
        {children}
      </Button>
      {reason && (
        <span id={reasonId} className="sr-only">
          {reason}
        </span>
      )}
    </>
  )
}

export function RedactionBand({
  drawing,
  onToggleDraw,
  findOpen,
  onToggleFind,
  draftCount,
  onApply,
  onUnlock,
  approvedWaiting = false,
  findButtonRef,
}: RedactionBandProps) {
  const { t } = useTranslation('documents')
  const { documentId, versionId, caps, isManager, state } = useViewer()
  const { pending } = useRedactionBurn()
  const drawnOn = can('viewer.drawnRedaction')
  const tools = drawnOn && isManager && caps.redaction === 'full'
  const lock = useRedactionLock(tools)

  const geometry = usePageGeometry(state.page)
  const ocr = useOcr(documentId, tools ? versionId : undefined)
  const hasWordBoxes = useMemo(
    () => (ocr.data?.pages ?? []).some((p) => (parseWordBoxes(p.word_boxes)?.words.length ?? 0) > 0),
    [ocr.data],
  )

  // Why the tools cannot act: a burn running, then the page's frame. While the page is still
  // being measured they are unavailable without a reason (`false`).
  const refusal = geometry ? pageRefusal(geometry, can('viewer.redactRotatedPages')) : undefined
  const toolReason: string | false | undefined = pending
    ? t('viewer.redaction.blocked')
    : refusal === undefined
      ? false
      : refusal === 'scaled'
        ? t('viewer.redaction.scaled')
        : refusal === 'rotated'
          ? t('viewer.redaction.rotated')
          : undefined
  const applyReason: string | false | undefined =
    typeof lock === 'string'
      ? lock
      : pending
        ? t('viewer.redaction.blocked')
        : approvedWaiting
          ? t('viewer.redaction.approved_first')
          : lock === false || draftCount === 0
            ? false
            : undefined

  return (
    <div data-testid="redaction-band" className="flex flex-wrap items-center gap-2.5 border-b border-border bg-muted/60 px-3 py-2 text-sm">
      <Eraser aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="font-medium">{t('viewer.redaction.title')}</span>
      <span className="flex-[1_1_260px] text-muted-foreground">{drawnOn ? t('viewer.redaction.hint') : t('viewer.redaction.drawn_off')}</span>
      {tools && (
        <div className="flex flex-wrap items-center gap-2">
          <BandButton reason={toolReason} pressed={drawing} onClick={onToggleDraw}>
            <BoxSelect aria-hidden="true" />
            {t('viewer.redaction.draw')}
          </BandButton>
          {hasWordBoxes && (
            <BandButton reason={toolReason} pressed={findOpen} buttonRef={findButtonRef} onClick={onToggleFind}>
              <Search aria-hidden="true" />
              {t('viewer.redaction.find')}
            </BandButton>
          )}
          <BandButton primary reason={applyReason} onClick={onApply}>
            {t('viewer.redaction.apply', { count: draftCount })}
          </BandButton>
        </div>
      )}
      {pending?.stalled && (
        <div data-testid="redaction-stalled" className="flex basis-full flex-wrap items-center gap-2 text-xs text-warning-strong">
          <span className="flex-[1_1_260px]">{t('viewer.redaction.stalled')}</span>
          <Button type="button" size="sm" variant="outline" onClick={onUnlock}>
            {t('viewer.redaction.unlock')}
          </Button>
        </div>
      )}
    </div>
  )
}
