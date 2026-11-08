// The OCR result of the shown version, and the small rules Text mode (and find, Task 9) derive
// from it. One query, `['ocr', id, vid]`, shared with the failure banner and the review panel, so
// React Query serves every reader from a single fetch.
import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { Entity } from '@/api/ner'
import { getOCR, type OCRPage, type OCRStatus } from '@/api/ocr'

import { useCanRerunOcr } from './ViewerContext'

/**
 * Surya's slowest path is about 30 s a page, so even a 200-page scan finishes inside 30 minutes.
 * A document still running past that lost its worker or carries a poisoned event.
 */
const STUCK_OCR_MS = 30 * 60_000
/** After a re-run the clock is the upload's, which is old: the stuck notice waits this long. */
const RERUN_GRACE_MS = 60_000
const POLL_MS = 5_000

/**
 * The OCR result of `versionId`, refetched every 5 s while the work is pending or running. A change
 * of status that this hook sees is toasted under `ocr-<version>`, so a second toast for the same
 * version replaces the first. The first reading is the baseline, not a change: opening a document
 * whose OCR finished long ago says nothing. A failure tells the reader to re-run only when they may
 * (`useCanRerunOcr`); every reader of the same version computes the same words, so whichever
 * toast lands last under the shared id says the same thing.
 */
export function useOcr(documentId: string, versionId?: string) {
  const { t } = useTranslation('documents')
  const canRerun = useCanRerunOcr()
  const query = useQuery({
    queryKey: ['ocr', documentId, versionId],
    queryFn: () => getOCR(documentId, versionId!),
    enabled: Boolean(versionId),
    refetchInterval: (q) => {
      const status = q.state.data?.status
      return status === 'running' || status === 'pending' ? POLL_MS : false
    },
  })

  const status = query.data?.status
  const totalPages = query.data?.total_pages ?? 0
  const seen = useRef<{ key: string; status: OCRStatus } | null>(null)
  useEffect(() => {
    if (status === undefined) return
    const key = `${documentId}:${versionId}`
    const prev = seen.current
    seen.current = { key, status }
    if (!prev || prev.key !== key || prev.status === status) return
    if (prev.status === 'unknown' && status === 'pending') return
    const id = `ocr-${versionId}`
    switch (status) {
      case 'running':
        toast.loading(t('viewer.ocr.toast_running'), { id, duration: 10000 })
        break
      case 'completed':
        toast.success(
          totalPages > 0
            ? t('viewer.ocr.toast_completed_pages', { pages: t('viewer.ocr.pages', { count: totalPages }) })
            : t('viewer.ocr.toast_completed'),
          { id },
        )
        break
      case 'failed':
        toast.error(t(canRerun ? 'viewer.ocr.toast_failed' : 'viewer.ocr.toast_failed_readonly'), { id })
        break
      case 'pending':
        toast(t('viewer.ocr.toast_pending'), { id, icon: '⏳' })
        break
    }
  }, [documentId, versionId, status, totalPages, t, canRerun])

  return query
}

/** How many layout boxes the pages hold, in the bare-array shape and the `{lines}` wrapper. */
export function countLayoutBoxes(pages: readonly Pick<OCRPage, 'bounding_boxes'>[]): number {
  return pages.reduce((count, p) => {
    const raw = p.bounding_boxes
    const boxes = Array.isArray(raw) ? raw : (raw as { lines?: unknown } | null)?.lines
    return count + (Array.isArray(boxes) ? boxes.length : 0)
  }, 0)
}

/**
 * The entities of one page, with offsets re-based onto that page. Entity offsets run over the
 * pages joined by a two-character separator ("\n\n"), as the worker handed them to NER; an entity
 * that does not lie inside the page is not the page's.
 */
export function entitiesForPage(all: readonly Entity[], pages: readonly { text_content: string }[], pageIndex: number): Entity[] {
  let pageStart = 0
  for (let i = 0; i < pageIndex; i++) pageStart += (pages[i].text_content?.length ?? 0) + 2
  const pageEnd = pageStart + (pages[pageIndex].text_content?.length ?? 0)
  return all
    .filter((e) => e.start_offset >= pageStart && e.end_offset <= pageEnd)
    .map((e) => ({ ...e, start_offset: e.start_offset - pageStart, end_offset: e.end_offset - pageStart }))
}

/**
 * What an OCR result with no pages is waiting on, when it is more than its plain status. `stuck`:
 * running for over 30 minutes since the upload. `queued`: the user re-ran it a moment ago, which
 * outranks `stuck` for a minute, while the worker picks the job up. `now` is a time in
 * milliseconds; a render has no clock of its own, so the caller hands it the time of its last reading.
 */
export function ocrWaitKind(
  status: OCRStatus,
  uploadedAt: string | undefined,
  lastRerunAt: number | null,
  now: number,
): 'stuck' | 'queued' | null {
  const recentlyRerun = lastRerunAt !== null && now - lastRerunAt < RERUN_GRACE_MS
  if (recentlyRerun && (status === 'running' || status === 'pending')) return 'queued'
  if (status !== 'running' || !uploadedAt) return null
  return now - new Date(uploadedAt).getTime() > STUCK_OCR_MS ? 'stuck' : null
}

/**
 * The OCR page the viewer's page number names (numbers can be sparse, so it is looked up, not
 * indexed), where it sits in `pages`, and the text to show for it: a reviewer's correction replaces
 * the engine's text.
 */
export function findOcrPage(
  pages: readonly OCRPage[],
  page: number,
): { index: number; ocrPage?: OCRPage; text: string } {
  const index = pages.findIndex((p) => p.page_number === page)
  const ocrPage = index >= 0 ? pages[index] : undefined
  return { index, ocrPage, text: ocrPage?.corrected_text ?? ocrPage?.text_content ?? '' }
}
