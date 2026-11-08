import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle } from 'lucide-react'

import { wmPageUrl } from '@/api/watermark'
import { Button } from '@/components/ui/shadcn/button'
import { Spinner } from '@/components/ui/Spinner'
import { formatNumber } from '@/lib/formatters'

// One page of the server-rendered, per-viewer watermarked copy. It is a plain <img> at the
// /wm/pages/{n} endpoint: the session cookie rides the same-origin request, and the watermark is
// burned into the raster on the server, so the client cannot strip it. A CSS overlay could be. The
// server draws it per viewer and per request, so the sheet says it is working until the image lands.
export function WatermarkedPage({
  documentId,
  versionId,
  page,
  pageCount,
  width,
  aspect,
}: {
  documentId: string
  versionId: string
  page: number
  pageCount: number
  width: number
  /** The page's shape as a CSS ratio ("612 / 792"), for the box held until the image has loaded. */
  aspect?: string
}) {
  const { t, i18n } = useTranslation('documents')
  // The page and attempt that failed: another page, or a Retry, is a fresh try.
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState<{ page: number; attempt: number } | null>(null)
  const [loaded, setLoaded] = useState<string | null>(null)
  const imageKey = `${page}:${attempt}`

  // Fetch the next page now so turning to it is instant.
  useEffect(() => {
    if (page >= pageCount) return
    new Image().src = wmPageUrl(documentId, versionId, page + 1)
  }, [documentId, versionId, page, pageCount])

  if (failed?.page === page && failed.attempt === attempt) {
    return (
      <div
        data-testid="wm-page"
        dir={i18n.dir()}
        style={{ width, aspectRatio: aspect ?? '8.5 / 11' }}
        className="flex flex-col items-center justify-center gap-3 bg-card px-6 text-center text-sm text-foreground"
      >
        <AlertCircle className="h-8 w-8 text-destructive" aria-hidden />
        <p>{t('viewer.preview.page_error', { page: formatNumber(page) })}</p>
        <Button variant="outline" size="sm" onClick={() => setAttempt((a) => a + 1)}>
          {t('actions.retry', { ns: 'common' })}
        </Button>
      </div>
    )
  }

  const pending = loaded !== imageKey
  return (
    <div data-testid="wm-page" aria-busy={pending || undefined} style={{ width }} className="relative overflow-hidden rounded-[4px] bg-white">
      {pending && (
        <div
          role="status"
          aria-label={t('viewer.preview.preparing')}
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <Spinner className="h-6 w-6" />
        </div>
      )}
      <img
        // Keyed on the page and the attempt, so Retry (and a new page) mounts a fresh <img>.
        key={imageKey}
        src={wmPageUrl(documentId, versionId, page)}
        alt={t('viewer.copy.page_alt', { page: formatNumber(page), count: pageCount })}
        onLoad={() => setLoaded(imageKey)}
        onError={() => setFailed({ page, attempt })}
        // Until the image reports its own size, hold a letter-sized box so the frame does not collapse.
        style={pending ? { aspectRatio: aspect ?? '8.5 / 11' } : undefined}
        className="block h-auto w-full"
      />
    </div>
  )
}
