import { useEffect, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Page } from 'react-pdf'
import type { CustomTextRenderer } from 'react-pdf/dist/shared/types.js'
// pdf.js's text layer is unstyled without this: the spans would show as plain text under the page.
import 'react-pdf/dist/Page/TextLayer.css'
import { Download, ExternalLink, FileText } from 'lucide-react'

import { EmptyState } from '@/components/ui/EmptyState'
import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'
import { saveVersionFile } from '@/lib/download'
import { formatNumber } from '@/lib/formatters'
import { openVersionInNewTab } from '@/lib/openVersion'
import type { Document } from '@/types/api'
import { usePageWidth, useRenderWatch } from './pageCanvasHooks'
import { usePageGeometry, usePdf, useReleasePage } from './pdfHooks'
import type { WatermarkInfo } from './typeCaps'
import type { ViewerCopy } from './viewerSearch'
import { WatermarkedPage } from './WatermarkedPage'

const PAGE_SHADOW = '0 1px 3px rgba(0, 0, 0, 0.12), 0 12px 32px -12px rgba(0, 0, 0, 0.25)'

export interface PageCanvasProps {
  documentId: string
  versionId: string
  /** 1-based. */
  page: number
  pageCount: number
  /** Percent; 100 draws the page 560 px wide. */
  zoom: number
  /** The copy to draw; null while it is still being decided. */
  copy: ViewerCopy | null
  wm: WatermarkInfo
  /**
   * The signed URL of the file (the `useSignedUrl` query's): the PDF source loads it, and the ways
   * out when the PDF cannot be drawn are offered once it is there.
   */
  signedUrl: string | null
  /**
   * The signed URL could not be fetched at all (pass `query.isError && !query.data`: a failed
   * refetch that kept an earlier URL is not a failure). The original copy then says it cannot be
   * displayed, without the open and download buttons, which need the URL. The watermarked copy does
   * not use the URL and is drawn as usual.
   */
  sourceFailed?: boolean
  onCopyChange(c: ViewerCopy): void
  /** Drawn over the page, in page space (redaction boxes). */
  overlay?: ReactNode
  /** Wraps the text pdf.js lays over the page (find highlights). */
  textRenderer?: CustomTextRenderer
}

function Notice({
  testId,
  dir,
  children,
}: {
  testId: string
  dir: 'ltr' | 'rtl'
  children: ReactNode
}) {
  return (
    <div
      data-testid={testId}
      dir={dir}
      role="status"
      className="mx-auto flex min-h-[40vh] max-w-[560px] flex-col items-center justify-center gap-3 rounded-[14px] border border-border bg-card px-6 py-12 text-center"
    >
      {children}
    </div>
  )
}

function Preparing({ dir }: { dir: 'ltr' | 'rtl' }) {
  const { t } = useTranslation('documents')
  return (
    <Notice testId="pdf-preview-resolving" dir={dir}>
      <div data-testid="preview-loading" className="flex flex-col items-center gap-3">
        <Spinner className="h-6 w-6" />
        <p className="text-xs text-muted-foreground">{t('viewer.preview.preparing')}</p>
      </div>
    </Notice>
  )
}

// The page drawn by pdf.js (original) or by the server (watermarked), on the canvas behind it.
export function PageCanvas(p: PageCanvasProps) {
  const { t, i18n } = useTranslation('documents')
  const qc = useQueryClient()
  const { pdf, numPages, status } = usePdf()
  const geometry = usePageGeometry(p.page)
  const { regionRef, width, renderWidth, fits } = usePageWidth(p.zoom)
  const aspect = geometry ? `${geometry.width} / ${geometry.height}` : undefined

  // Warm the next page so turning to it is quick.
  useEffect(() => {
    if (!pdf || p.page >= numPages) return
    pdf.getPage(p.page + 1).catch(() => {})
  }, [pdf, numPages, p.page])

  // Never draw the original while the watermark status is unknown, whatever copy the caller passed.
  const deciding = p.copy === null || p.wm.status === 'loading'
  const showWatermarked = !deciding && p.copy === 'watermarked' && p.wm.status === 'ready' && p.wm.pageCount > 0
  const processing = !deciding && p.copy === 'watermarked' && p.wm.status === 'processing'
  const drawOriginal = !deciding && !showWatermarked && !processing
  // The 12 s watch starts once the document is here: the file arrives whole (decrypt-stream has no
  // Range support), so a large one takes a while, and a load that stalls is the source's failure.
  const { result, rendered, failed } = useRenderWatch(`${p.versionId}:${p.page}`, pdf, drawOriginal && pdf !== null)
  useReleasePage(pdf, p.page, drawOriginal)

  // The page itself never mirrors, but the words around it follow the UI language.
  const uiDir = i18n.dir()

  let body: ReactNode
  if (deciding) {
    body = <Preparing dir={uiDir} />
  } else if (processing) {
    body = (
      <Notice testId="wm-preview-processing" dir={uiDir}>
        <Spinner className="h-6 w-6" />
        <p className="text-sm font-medium text-foreground">{t('viewer.preview.wm_processing')}</p>
        <p className="max-w-[360px] text-xs text-muted-foreground">{t('viewer.preview.wm_processing_hint')}</p>
        <Button variant="outline" size="sm" onClick={() => p.onCopyChange('original')}>
          {t('viewer.preview.show_original')}
        </Button>
      </Notice>
    )
  } else if (showWatermarked) {
    // No forced aspect or clip on the frame: the image sizes it, so a page that is not Letter-shaped
    // is whole. The image's placeholder takes the real page shape once the PDF has told it.
    body = (
      <PageFrame width={width}>
        <WatermarkedPage
          documentId={p.documentId}
          versionId={p.versionId}
          page={p.page}
          pageCount={p.pageCount}
          width={width}
          aspect={aspect}
        />
      </PageFrame>
    )
  } else if (p.sourceFailed || status === 'error' || result === false) {
    body = (
      <div dir={uiDir} role="alert">
        <EmptyState
          data-testid="preview-unavailable"
          icon={<FileText aria-hidden />}
          title={t('viewer.preview.unavailable')}
          description={p.signedUrl ? t('viewer.preview.unavailable_hint') : undefined}
          variant="plain"
          action={
            p.signedUrl ? (
              // Never links to the cached URL: the tab opens on a URL that has not expired, and the
              // file is saved under its document's title (decrypt-stream names none). The title is
              // the document query's, which every surface that draws a page has loaded.
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button type="button" variant="outline" onClick={() => openVersionInNewTab(qc, p.documentId, p.versionId)}>
                  <ExternalLink aria-hidden /> {t('viewer.preview.open_new_tab')}
                </Button>
                <Button
                  type="button"
                  onClick={() =>
                    void saveVersionFile(p.documentId, p.versionId, qc.getQueryData<Document>(['document', p.documentId])?.title)
                  }
                >
                  <Download aria-hidden /> {t('viewer.preview.download')}
                </Button>
              </div>
            ) : undefined
          }
        />
      </div>
    )
  } else if (!pdf) {
    body = <Preparing dir={uiDir} />
  } else {
    const scale = renderWidth === width ? undefined : `scale(${width / renderWidth})`
    body = (
      <PageFrame width={width} aspect={aspect ?? '8.5 / 11'} clip maxFull={fits} busy={result !== true}>
        <div data-testid="page-scale" style={{ width: renderWidth, transform: scale, transformOrigin: '0 0' }}>
          <Page
            key={p.page}
            pdf={pdf}
            pageNumber={p.page}
            width={renderWidth}
            devicePixelRatio={Math.min(window.devicePixelRatio || 1, 2)}
            renderTextLayer
            renderAnnotationLayer={false}
            customTextRenderer={p.textRenderer}
            loading={null}
            error={null}
            noData={null}
            onRenderSuccess={rendered}
            onRenderError={failed}
            onLoadError={failed}
          />
        </div>
        {p.overlay}
      </PageFrame>
    )
  }

  return (
    <div
      ref={regionRef}
      role="region"
      aria-label={t('viewer.page.of', { page: formatNumber(p.page), count: p.pageCount })}
      tabIndex={0}
      // The page is content, not interface: it never mirrors, and a wide page scrolls from its left
      // edge in Arabic too. The notices below set the UI direction again for their words.
      dir="ltr"
      className="h-full min-h-0 w-full overflow-auto bg-canvas px-6 py-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {body}
    </div>
  )
}

// The sheet of paper: white in both themes, 4 px radius, the spec shadow, centred while it fits and
// scrolling from its start when it does not. With `aspect` the frame holds that shape and `clip`
// cuts what overflows it (the scaled page during a zoom); without them its content sizes it.
function PageFrame({
  width,
  aspect,
  clip,
  maxFull,
  busy,
  children,
}: {
  width: number
  aspect?: string
  clip?: boolean
  maxFull?: boolean
  busy?: boolean
  children: ReactNode
}) {
  return (
    <div
      data-testid="page-frame"
      aria-busy={busy || undefined}
      style={{ width, aspectRatio: aspect, boxShadow: PAGE_SHADOW }}
      className={`relative mx-auto rounded-[4px] bg-white ${clip ? 'overflow-hidden' : ''} ${maxFull ? 'max-w-full' : ''}`}
    >
      {busy && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Spinner className="h-6 w-6" />
        </div>
      )}
      {children}
    </div>
  )
}
