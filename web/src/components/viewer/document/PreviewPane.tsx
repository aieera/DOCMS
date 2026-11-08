// The original preview outside the viewer: the left pane of the translation viewer (a dialog over
// the inspector, so there is no `ViewerProvider` here and nothing is read from `useViewer()`).
// A PDF is drawn by the viewer's own page canvas at zoom 100 under a pager of its own, from the
// viewer's pdf.js document when it holds this version; an image is a picture; a text file is the
// stored-text view; anything else is the viewer's fallback card (without the co-authoring button:
// this pane only shows).
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'
import { formatNumber } from '@/lib/formatters'
import { saveVersionFile } from '@/lib/download'

import { PageCanvas } from './PageCanvas'
import { PdfSourceProvider } from './PdfSource'
import { usePdf, useSignedUrl } from './pdfHooks'
import { StoredTextView } from './StoredTextView'
import { FileFallbackCard } from './TypeCanvas'
import { typeCapsOf } from './typeCaps'
import { useWatermark, resolveCopy } from './useWatermark'
import { clampPage } from './viewerSearch'

interface PreviewPaneProps {
  documentId: string
  versionId: string
  mimeType?: string
  title?: string
}

// This pane never offers the other copy, so there is nothing for the canvas to switch to.
const NO_COPY_CHANGE = () => {}

function Preparing() {
  const { t } = useTranslation('documents')
  return (
    <div role="status" className="flex h-[40vh] items-center justify-center gap-2 text-xs text-muted-foreground">
      <Spinner className="h-5 w-5" /> {t('viewer.preview.preparing')}
    </div>
  )
}

function Pager({ page, pageCount, onPage }: { page: number; pageCount: number; onPage(next: number): void }) {
  const { t } = useTranslation('documents')
  return (
    <div className="flex shrink-0 items-center justify-center gap-1">
      <Button variant="ghost" size="icon-sm" aria-label={t('viewer.page.previous')} disabled={page <= 1} onClick={() => onPage(page - 1)}>
        <ChevronLeft aria-hidden className="rtl:-scale-x-100" />
      </Button>
      <span aria-live="polite" className="min-w-20 text-center text-xs tabular-nums text-muted-foreground">
        <bdi>{t('viewer.page.of', { page: formatNumber(page), count: pageCount })}</bdi>
      </span>
      <Button variant="ghost" size="icon-sm" aria-label={t('viewer.page.next')} disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
        <ChevronRight aria-hidden className="rtl:-scale-x-100" />
      </Button>
    </div>
  )
}

// The pages: inside the provider, because the page count is the loaded document's.
function Pages({ documentId, versionId }: { documentId: string; versionId: string }) {
  const signed = useSignedUrl(documentId, versionId)
  const wm = useWatermark(documentId, versionId)
  const { numPages } = usePdf()
  const [requested, setPage] = useState(1)
  const copy = resolveCopy(undefined, wm)
  // The watermarked copy has the page count of its own pages; the original, of the loaded PDF.
  const pageCount = copy === 'watermarked' ? wm.pageCount : numPages
  const page = clampPage(requested, pageCount)

  return (
    <div className="flex h-full min-h-[320px] flex-col gap-2">
      {pageCount > 1 && <Pager page={page} pageCount={pageCount} onPage={setPage} />}
      <div className="min-h-0 flex-1">
        <PageCanvas
          documentId={documentId}
          versionId={versionId}
          page={page}
          pageCount={pageCount}
          zoom={100}
          copy={copy}
          wm={wm}
          signedUrl={signed.data?.url ?? null}
          // A refetch that failed with an earlier URL in hand is not a failure.
          sourceFailed={signed.isError && !signed.data}
          onCopyChange={NO_COPY_CHANGE}
        />
      </div>
    </div>
  )
}

// The dialog renders inside the viewer's PDF source, which already holds this version's document
// once it has loaded: that one is drawn, rather than a second load of the whole file (decrypt-stream
// answers no ranges). Another version, or no document yet, gets a source of its own.
function PdfPane({ documentId, versionId }: { documentId: string; versionId: string }) {
  const outer = usePdf()
  const reuse = outer.versionId === versionId
  const signed = useSignedUrl(documentId, versionId)
  if (reuse) return <Pages documentId={documentId} versionId={versionId} />
  return (
    <PdfSourceProvider url={signed.data?.url ?? null} versionId={versionId}>
      <Pages documentId={documentId} versionId={versionId} />
    </PdfSourceProvider>
  )
}

function ImagePane({ documentId, versionId, title }: { documentId: string; versionId: string; title?: string }) {
  const { t } = useTranslation('documents')
  const signed = useSignedUrl(documentId, versionId)
  if (signed.data?.url) {
    return <img src={signed.data.url} alt={title ?? ''} className="mx-auto max-h-[80vh] max-w-full rounded object-contain" />
  }
  if (signed.isError) {
    return (
      <p role="alert" className="py-12 text-center text-sm text-muted-foreground">
        {t('viewer.pane.image_failed')}
      </p>
    )
  }
  return <Preparing />
}

export function PreviewPane({ documentId, versionId, mimeType, title }: PreviewPaneProps) {
  const kind = typeCapsOf(mimeType).kind
  if (kind === 'pdf') return <PdfPane documentId={documentId} versionId={versionId} />
  if (kind === 'image') return <ImagePane documentId={documentId} versionId={versionId} title={title} />
  if (kind === 'text') return <StoredTextView documentId={documentId} versionId={versionId} mime={mimeType ?? ''} title={title ?? ''} />
  return (
    <FileFallbackCard
      title={title ?? ''}
      mime={mimeType ?? ''}
      onDownload={() => void saveVersionFile(documentId, versionId, title)}
    />
  )
}
