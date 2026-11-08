// Text mode (spec §7.4): the extracted text of the page being viewed, with the OCR tools that
// describe it. A stored text file shows the file itself. The page is the viewer's page: the
// toolbar turns it, and the layout viewer, drawn over the same OCR data, follows it.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Copy, Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { listEntities } from '@/api/ner'
import type { OCRPage, OCRStatus } from '@/api/ocr'
import { HighlightedText } from '@/components/intelligence/HighlightedText'
import { OcrQualityBadge } from '@/components/intelligence/OcrQualityBadge'
import { OcrQualityPanel } from '@/components/intelligence/OcrQualityPanel'
import { OcrTextReview } from '@/components/intelligence/OcrTextReview'
import { RerunOcrButton } from '@/components/intelligence/RerunOcrButton'
import { Spinner } from '@/components/ui/Spinner'
import { ErrorState } from '@/components/ui/ErrorState'
import { Button } from '@/components/ui/shadcn/button'
import { PDFLayoutViewer } from '@/components/viewer/PDFLayoutViewer'
import { copyText } from '@/lib/clipboard'
import { cn } from '@/lib/cn'
import { formatNumber, formatPercent } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import type { FindMatch } from './findText'
import { MarkedText } from './MarkedText'
import { LayoutSkippedNotice, Message, OcrStatusBadge, Toggle, Waiting } from './OcrTextParts'
import { useSignedUrl } from './pdfHooks'
import { StoredTextView } from './StoredTextView'
import { countLayoutBoxes, entitiesForPage, findOcrPage, ocrWaitKind, useOcr } from './useOcr'
import { canRerunOcr, useViewer } from './ViewerContext'

// The article's width; the panels under it keep to it.
const COLUMN = 'w-full max-w-[680px]'

interface TextModeViewProps {
  pageCount: number
  /** The find matches (any page; the page being viewed picks its own) to mark in the text. */
  findMatches?: FindMatch[]
  /** The match the find bar is on (`FindResult.current`, as it is): scrolled into view and drawn apart. */
  findCurrent?: FindMatch | null
}

export function TextModeView({ pageCount, findMatches, findCurrent }: TextModeViewProps) {
  const { t } = useTranslation('documents')
  const { caps, doc, documentId, versionId } = useViewer()
  if (!versionId) return <Message className={COLUMN}>{t('viewer.ocr.no_version')}</Message>
  if (caps.textMode !== 'stored') {
    return <OcrText pageCount={pageCount} versionId={versionId} findMatches={findMatches} findCurrent={findCurrent} />
  }
  return (
    <div className={COLUMN}>
      <StoredTextView
        documentId={documentId}
        versionId={versionId}
        mime={doc.mime_type}
        title={doc.title}
        findMatches={findMatches}
        findCurrent={findCurrent}
      />
    </div>
  )
}

function OcrText({ pageCount, versionId, findMatches, findCurrent }: TextModeViewProps & { versionId: string }) {
  const { t } = useTranslation('documents')
  const viewer = useViewer()
  const { doc, documentId, caps, state, isManager } = viewer
  // Re-run and correct: the server's gate (role, edit, no hold), in one place.
  const canRerun = canRerunOcr(viewer)
  const { page, set } = state
  const ocr = useOcr(documentId, versionId)
  const [highlight, setHighlight] = useState(true)
  const [showLayout, setShowLayout] = useState(false)
  const [lastRerunAt, setLastRerunAt] = useState<number | null>(null)

  const pages = ocr.data?.pages ?? []
  const status = ocr.data?.status ?? 'unknown'
  const avgConfidence = ocr.data?.avg_confidence ?? 0
  const isPdf = caps.kind === 'pdf'
  const boxCount = countLayoutBoxes(pages)
  const canShowLayout = isPdf && boxCount > 0
  // Boxes can disappear under the view (an engine swap, a re-run). The choice goes with them, so the
  // view does not turn itself back on if they return.
  if (showLayout && !canShowLayout) setShowLayout(false)
  const layoutOn = showLayout && canShowLayout

  if (ocr.isLoading) {
    return <div role="status" className="flex items-center gap-2 py-12 text-xs text-muted-foreground"><Spinner /> {t('viewer.ocr.loading')}</div>
  }

  const { text } = findOcrPage(pages, page)
  const engine = pages.find((p) => p.engine)?.engine
  const copy = async () => {
    try {
      await copyText(text)
      notify.success(t('viewer.text.copied'))
    } catch {
      notify.error(t('viewer.text.copy_failed'))
    }
  }

  return (
    <div className="flex w-full flex-col items-center gap-4">
      <article className={cn(COLUMN, 'flex flex-col gap-4 rounded-[14px] border bg-card px-7 py-6 shadow-sm')}>
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold leading-[22px]">{t('viewer.text.title')}</h2>
            <p className="text-xs leading-4 text-muted-foreground">
              {t('viewer.page.of', { page: formatNumber(page), count: pageCount })}
            </p>
          </div>
          <Button variant="outline" size="sm" disabled={!text} onClick={() => void copy()}>
            <Copy aria-hidden /> {t('viewer.text.copy')}
          </Button>
        </header>

        <div className="flex items-start gap-2 rounded-[8px] bg-muted px-3 py-2.5 text-xs leading-4 text-muted-foreground">
          <Info aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
          <p>{t('viewer.text.info')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
          <OcrStatusBadge status={status} />
          {pages.length > 0 && <span>{t('viewer.ocr.pages', { count: pages.length })}</span>}
          {avgConfidence > 0 && (
            <span title={t('viewer.ocr.avg_conf_hint')}>{t('viewer.ocr.avg_conf', { percent: formatPercent(avgConfidence, 1) })}</span>
          )}
          {engine && <span dir="ltr">{engine}</span>}
          <OcrQualityBadge documentId={documentId} />
          <Toggle label={t('viewer.text.highlight')} checked={highlight} onCheckedChange={setHighlight} />
          {isPdf && (
            <Toggle
              label={t('viewer.text.layout')}
              checked={layoutOn}
              disabled={!canShowLayout}
              // With no boxes, the reason points at the full layout analysis only for whoever can run it.
              hint={canShowLayout ? t('viewer.ocr.layout_hint') : t(canRerun ? 'viewer.ocr.layout_hint_none' : 'viewer.ocr.layout_hint_none_readonly')}
              testId="ocr-show-layout"
              onCheckedChange={setShowLayout}
            />
          )}
          <RerunOcrButton
            documentId={documentId}
            versionId={versionId}
            canRerun={canRerun}
            label={t('viewer.ocr.rerun')}
            successMessage={t('viewer.ocr.rerun_done')}
            testId="ocr-panel-rerun"
            onRerunSuccess={() => setLastRerunAt(Date.now())}
          />
        </div>

        {isPdf && boxCount === 0 && pages.length > 0 && (
          <LayoutSkippedNotice documentId={documentId} versionId={versionId} canRerun={canRerun} />
        )}

        {ocr.isError && !ocr.data ? (
          <ErrorState size="sm" message={t('viewer.ocr.load_failed')} onRetry={() => void ocr.refetch()} />
        ) : (
          <PageBody
            documentId={documentId}
            versionId={versionId}
            pages={pages}
            status={status}
            // "Now" is the time of the last reading: the result is read again every 5 s while it is waiting.
            waitKind={ocrWaitKind(status, doc.created_at, lastRerunAt, ocr.dataUpdatedAt)}
            startedAt={doc.created_at}
            page={page}
            highlight={highlight}
            layoutOn={layoutOn}
            findMatches={findMatches}
            findCurrent={findCurrent}
            onPageChange={(n) => set({ page: n })}
            canRerun={canRerun}
          />
        )}
      </article>

      <div className={COLUMN}>
        <OcrQualityPanel documentId={documentId} onJumpToPage={(n) => set({ page: n })} />
      </div>
      {/* The heat-map is a manager's review surface; its correction and re-run are offered only
          where the server takes them (edit, no hold). */}
      {isManager && (
        <section className={cn(COLUMN, 'rounded-[14px] border bg-card p-4 shadow-sm')}>
          <h3 className="mb-2 text-sm font-semibold">{t('viewer.ocr.review')}</h3>
          <OcrTextReview documentId={documentId} versionId={versionId} canCorrect={canRerun} canRerun={canRerun} />
        </section>
      )}
    </div>
  )
}

interface PageBodyProps {
  documentId: string
  versionId: string
  pages: OCRPage[]
  status: OCRStatus
  waitKind: 'stuck' | 'queued' | null
  startedAt?: string
  /** The viewer's page (1-based). */
  page: number
  highlight: boolean
  layoutOn: boolean
  findMatches?: FindMatch[]
  findCurrent?: FindMatch | null
  onPageChange(n: number): void
  /** Whether the re-run control is there, so the waiting text can point at it. */
  canRerun: boolean
}

// What fills the article under its controls: what OCR is waiting on, the layout viewer, or the
// page's text. It fetches what only it draws: the entities to mark, and the file for the layout.
function PageBody(p: PageBodyProps) {
  const { t } = useTranslation('documents')
  const entities = useQuery({
    queryKey: ['entities', p.documentId, 'for-raw-text'],
    queryFn: () => listEntities(p.documentId, { limit: 1000 }),
    enabled: p.highlight || p.layoutOn,
  })
  // The signed URL is fetched once the boxes are asked for: the text view needs no file.
  const signed = useSignedUrl(p.documentId, p.layoutOn ? p.versionId : undefined)

  if (p.pages.length === 0) return <Waiting status={p.status} kind={p.waitKind} startedAt={p.startedAt} canRerun={p.canRerun} />
  if (p.layoutOn) {
    if (signed.isLoading) {
      return <div className="flex justify-center py-12" data-testid="ocr-layout-loading"><Spinner className="h-6 w-6" /></div>
    }
    if (!signed.data?.url) return <Message>{t('viewer.ocr.layout_url_error')}</Message>
    return (
      <>
        {/* The layout viewer is the page image with boxes: there is no text to mark. Find still counts
            the matches and turns the pages, so the view says why nothing is marked. */}
        {p.findMatches && p.findMatches.length > 0 && (
          <p className="text-xs leading-4 text-muted-foreground">{t('viewer.find.layout_note')}</p>
        )}
        {/* The page is content, not interface: it never mirrors and a wide page scrolls inside. */}
        <div dir="ltr" className="overflow-x-auto rounded-lg border border-border p-3">
          <PDFLayoutViewer
            url={signed.data.url}
            pages={p.pages}
            page={p.page}
            onPageChange={p.onPageChange}
            entities={p.highlight ? entities.data?.entities : undefined}
          />
        </div>
      </>
    )
  }
  const { index, ocrPage, text } = findOcrPage(p.pages, p.page)
  if (!text) return <p className="text-xs italic text-muted-foreground">{t('viewer.ocr.page_empty')}</p>
  // Find marks replace the entity marks on a page that has matches: the two would share one text.
  const found = p.findMatches?.filter((m) => m.page === p.page) ?? []
  // The bar's match is on one page; another page may have a match at the same offsets.
  const current = p.findCurrent?.page === p.page ? p.findCurrent : null
  if (found.length > 0) return <MarkedText dir="auto" text={text} matches={found} current={current} />
  // A reviewer's correction replaces the engine text, and the entities were read from the engine
  // text: their offsets no longer fit a corrected page.
  const marked = p.highlight && ocrPage?.corrected_text == null ? entitiesForPage(entities.data?.entities ?? [], p.pages, index) : []
  return <HighlightedText dir="auto" text={text} entities={marked} />
}
