// Redaction mode's behaviour (spec 7.5), for the part that owns the band, the redact find bar and
// the page overlay (ViewerBody in Task 14). The draft comes from DocumentViewer, which also guards
// the way out (`useRedactionGuard`); everything else is here: the draw tool, Find & redact's Mark,
// the overlay's props, Apply with its reason, the burn lock and its explicit release.
//
// The tools and Apply are behind `viewer.drawnRedaction` (BB-410, off until DEF-14, B-C1): with it
// off nothing can be drawn, found or sent. Apply is refused under a hold, on a declared record or a
// WORM lock (`useRedactionLock`, B-I1), and while the queue holds approved candidates this burn would
// leave behind (B-I2): when pressed, in the open dialog, and once more as the request goes out.
//
//   const redaction = useRedactionMode(draft)
//   {mode === 'redact' && <RedactionBand {...redaction.band} />}
//   {redaction.findOpen && <FindBar source={useFindSource('redact')} flavour="redact"
//       onMark={redaction.onMark} onClose={redaction.closeFind} … />}
//   <PageCanvas … overlay={redaction.layer && <RedactionLayer {...redaction.layer} />} />
//   {redaction.dialogs}            // outside anything an Apply flips
//   onEscape: … || redaction.stopDrawing()
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { redactRegions } from '@/api/redaction'
import { useAppMutation } from '@/hooks/useAppMutation'
import { can } from '@/lib/capabilities'
import { formatNumber } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import { redactionErrorMessage } from '@/lib/refusals'
import { parseWordBoxes } from '@/lib/wordBoxes'

import { ApplyRedactionsDialog } from './ApplyRedactionsDialog'
import { FIND_CAP, type FindMatch } from './findText'
import { usePageGeometry, usePdf } from './pdfHooks'
import type { RedactionBandProps } from './RedactionBand'
import { useRedactionBurn } from './redactionBurn'
import { allCandidatesQuery } from './redactionCandidates'
import { pageRefusal, pageSize, toPdfRegion } from './redactionGeometry'
import type { RedactionLayerProps } from './RedactionLayer'
import { useRedactionLock } from './redactionLock'
import { measurePages, PageSizeMismatchError, planMarks, UnmeasuredPageError } from './redactionPages'
import { resolveMode } from './typeCaps'
import { useOcr } from './useOcr'
import type { DraftRegion, RedactionDraft } from './useRedactionDraft'
import { useViewer } from './ViewerContext'

export interface RedactionMode {
  band: RedactionBandProps
  /** The overlay of the page shown; null outside the mode, while the page is measured, or on a page the burn cannot place a box on. */
  layer: RedactionLayerProps | null
  /** Find & redact's bar is open (flavour `redact`). */
  findOpen: boolean
  closeFind(): void
  /** FindBar's `onMark`: the matches become `find` regions on the pages that may carry them. */
  onMark(matches: FindMatch[]): void
  /** Turns the draw tool off; true when it was on (the Escape chain's last step). */
  stopDrawing(): boolean
  /** The Apply dialog. */
  dialogs: ReactNode
}

/** The version moved between the dialog opening and the request: nothing is sent. */
class VersionMovedError extends Error {}
/** Another burn holds the lock (BB-405): nothing is sent, the regions stay in the draft. */
class BurnBusyError extends Error {}
/** The document may not change now (B-I1, B-I2); the message is the reason. Nothing is sent. */
class ApplyRefusedError extends Error {}

const strip = (rs: readonly DraftRegion[]) => rs.map(({ page, box, source }) => ({ page, box, source }))

// What the Apply dialog confirmed: the regions and version when it opened (fix round 1, M1).
type Applying = { open: boolean; regions: DraftRegion[]; versionId?: string }

export function useRedactionMode(draft: RedactionDraft): RedactionMode {
  const { t } = useTranslation('documents')
  const { documentId, versionId, state, caps, isManager } = useViewer()
  const burn = useRedactionBurn()
  const { pdf, versionId: pdfVersion } = usePdf()
  const inMode = caps.redaction === 'full' && resolveMode(state.mode, caps) === 'redact'
  const tools = inMode && isManager && can('viewer.drawnRedaction')
  const lock = useRedactionLock(tools)
  const lifted = can('viewer.redactRotatedPages')
  const locked = burn.pending !== null

  const [drawingOn, setDrawing] = useState(false)
  const [findOn, setFind] = useState(false)
  const [applying, setApplying] = useState<Applying>({ open: false, regions: [] })
  // Leaving the mode, or a burn starting, puts the tools away; a version change closes the dialog
  // (its regions belonged to the old pages). All three adjust state while rendering.
  const [seen, setSeen] = useState({ inMode, locked })
  if (seen.inMode !== inMode || seen.locked !== locked) {
    setSeen({ inMode, locked })
    if (!inMode || locked) {
      setDrawing(false)
      setFind(false)
    }
  }
  if (applying.open && applying.versionId !== versionId) setApplying({ ...applying, open: false })

  const geometry = usePageGeometry(state.page)
  const pageOk = geometry !== null && pageRefusal(geometry, lifted) === null
  const drawing = tools && drawingOn && pageOk && !locked
  const findOpen = tools && findOn && !locked

  const ocr = useOcr(documentId, inMode ? versionId : undefined)
  const ocrPages = ocr.data?.pages
  const candidates = useQuery(allCandidatesQuery(documentId, versionId, inMode))
  const approvedWaiting = (candidates.data?.candidates ?? []).some((c) => c.status === 'approved')
  // Why Apply may not send now, as a sentence (B-I1, B-I2); `false` while the lock is still read.
  const refusal: string | false | undefined =
    typeof lock === 'string' ? lock : approvedWaiting ? t('viewer.redaction.approved_first') : lock

  // The version a Mark started on; one that ends after the version changed adds nothing. The
  // refusal is read the same way as the request goes out.
  const liveVersion = useRef(versionId)
  const liveRefusal = useRef(refusal)
  useLayoutEffect(() => {
    liveVersion.current = versionId
    liveRefusal.current = refusal
  })

  const onMark = useCallback(
    (matches: FindMatch[]) => {
      const startedOn = versionId
      if (!pdf || pdfVersion !== versionId || !ocrPages) {
        notify.info(t('viewer.redaction.mark_not_ready'))
        return
      }
      void (async () => {
        const { regions, skipped } = await planMarks(pdf, ocrPages, matches, lifted)
        if (liveVersion.current !== startedOn) {
          notify.warning(t('viewer.redaction.mark_stale'))
          return
        }
        draft.addMany(regions)
        // The bar hands over at most FIND_CAP matches: at the cap there may be more.
        const capped = matches.length >= FIND_CAP ? t('viewer.redaction.capped', { cap: formatNumber(FIND_CAP) }) : null
        if (skipped > 0) notify.warning(t('viewer.redaction.skipped', { count: skipped }), capped ? { description: capped } : undefined)
        else if (capped) notify.warning(capped)
      })()
    },
    [versionId, pdf, pdfVersion, ocrPages, lifted, draft, t],
  )

  const apply = useAppMutation({
    mutationFn: async ({ reason, regions, versionId: confirmedOn }: { reason: string; regions: DraftRegion[]; versionId?: string }) => {
      if (!confirmedOn || confirmedOn !== versionId) throw new VersionMovedError()
      if (!pdf || pdfVersion !== versionId) throw new UnmeasuredPageError(regions[0]?.page ?? 0)
      // Every page is measured (and checked) before anything is sent: no region is dropped or guessed.
      const sizes = await measurePages(pdf, ocrPages ?? [], regions.map((r) => r.page), lifted)
      const body = { reason, version_id: confirmedOn, regions: regions.map((r) => toPdfRegion(r.page, r.box, sizes.get(r.page)!)) }
      // The version may have moved while the pages were measured: nothing goes out from an old one.
      if (liveVersion.current !== confirmedOn) throw new VersionMovedError()
      // Nor from a document that may not change, or that could not be checked (fail closed).
      const refused = liveRefusal.current
      if (refused !== undefined) throw new ApplyRefusedError(refused === false ? t('viewer.redaction.lock_unchecked') : refused)
      // The lock is taken as the request goes out (read at once, not from a render): if the queue's
      // Apply took it meanwhile, nothing is sent (N1). The burn holds the regions from here on.
      const id = burn.reserve('regions', strip(regions), confirmedOn)
      if (id === null) throw new BurnBusyError()
      draft.removeMany(regions.map((r) => r.id))
      try {
        await redactRegions(documentId, body, { suppressErrorToast: true })
      } catch (e) {
        burn.cancel(id)
        // The regions go back to the draft, or, if the version moved meanwhile, are said to be gone.
        if (liveVersion.current === confirmedOn) draft.restore(regions)
        else notify.warning(t('viewer.redaction.dropped', { count: regions.length }))
        throw e
      }
      burn.confirm(id)
      return regions
    },
    onSuccess: () => {
      notify.success(t('viewer.redaction.queued'))
      // The confirmed regions stay with the closing dialog, so its title keeps its count.
      setApplying((a) => ({ ...a, open: false }))
    },
    onError: (e) =>
      notify.error(
        e instanceof VersionMovedError
          ? t('viewer.redaction.version_moved')
          : e instanceof BurnBusyError
            ? t('viewer.redaction.blocked')
            : e instanceof ApplyRefusedError
              ? e.message
              : e instanceof PageSizeMismatchError
                ? t('viewer.redaction.size_mismatch', { page: formatNumber(e.page) })
                : e instanceof UnmeasuredPageError || e instanceof RangeError
                  ? t('viewer.redaction.unmeasured')
                  : redactionErrorMessage(e, t('viewer.redaction.failed')),
      ),
  })

  const count = draft.regions.length
  const band: RedactionBandProps = {
    drawing,
    onToggleDraw: () => setDrawing((on) => !on),
    findOpen,
    onToggleFind: () => setFind((on) => !on),
    draftCount: count,
    approvedWaiting,
    onApply: () => {
      // The band locks the button too; this is the same rule for a click that raced the lock. A
      // lock still being read is checked again in the dialog and as the request goes out.
      if (!tools || count === 0 || locked || typeof refusal === 'string') return
      setApplying({ open: true, regions: draft.regions, versionId })
    },
    onUnlock: () => {
      // The user chose to try again. On the version the burn started from, what it sent goes back
      // into the draft; on another version its boxes describe other pages, so they are dropped,
      // and said to be (N3).
      const released = burn.release()
      const sent = released?.regions ?? []
      if (sent.length === 0) return
      if (released?.fromVersionId === versionId) draft.addMany(sent)
      else notify.warning(t('viewer.redaction.dropped', { count: sent.length }))
    },
  }

  const currentWords = useMemo(
    () => parseWordBoxes(ocrPages?.find((p) => p.page_number === state.page)?.word_boxes),
    [ocrPages, state.page],
  )
  const size = pageSize(currentWords, geometry)
  const layer: RedactionLayerProps | null =
    inMode && pageOk && size
      ? {
          page: state.page,
          regions: draft.regions,
          candidates: candidates.data?.candidates ?? [],
          size,
          drawing,
          onDraw: (box) => draft.add({ page: state.page, box, source: 'draw' }),
          onRemove: draft.remove,
        }
      : null

  const dialogs = (
    <ApplyRedactionsDialog
      open={applying.open}
      onOpenChange={(open) => setApplying((a) => ({ ...a, open }))}
      count={applying.regions.length}
      // A burn started while the dialog was open (the queue's Apply): this one cannot run now (N1).
      // Nor once the document is known to be held, a record or WORM-locked, or the queue has
      // approved candidates waiting (B-I1, B-I2).
      blockedReason={
        apply.isPending ? undefined : locked ? t('viewer.redaction.blocked') : typeof refusal === 'string' ? refusal : undefined
      }
      onConfirm={async (reason) => {
        await apply.mutateAsync({ reason, regions: applying.regions, versionId: applying.versionId })
      }}
    />
  )

  return {
    band,
    layer,
    findOpen,
    closeFind: () => setFind(false),
    onMark,
    stopDrawing: () => {
      if (!drawing) return false
      setDrawing(false)
      return true
    },
    dialogs,
  }
}
