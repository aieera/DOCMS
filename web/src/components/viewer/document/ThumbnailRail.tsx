import { forwardRef, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Page } from 'react-pdf'

import { wmPageUrl } from '@/api/watermark'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'

import { usePageGeometry, usePdf, useReleasePage, type PageGeometry } from './pdfHooks'
import { useThumbWindow } from './thumbnailWindow'
import { clampPage } from './viewerSearch'

/** Which pictures the rail draws: pdf.js pages of the original, or the server's watermarked pages. */
export type ThumbSource = { kind: 'original' } | { kind: 'watermarked'; documentId: string; versionId: string }

const WIDTH = 72
/** A Letter page at 72px wide. */
const LETTER_HEIGHT = 93

function heightOf(geometry: Pick<PageGeometry, 'width' | 'height'> | null): number {
  return geometry && geometry.width > 0 ? Math.round((WIDTH * geometry.height) / geometry.width) : LETTER_HEIGHT
}

// The picture's box: it holds its shape (and so the rail's scroll height) before the picture is
// there, and reads left to right whatever the UI direction (a page never mirrors).
function Frame({ height, current, children }: { height: number; current: boolean; children?: ReactNode }) {
  return (
    <span
      data-testid="thumb-frame"
      dir="ltr"
      style={{ width: WIDTH, height }}
      className={cn(
        'relative block shrink-0 overflow-hidden rounded-[3px] bg-white',
        current ? 'ring-2 ring-foreground' : 'ring-1 ring-border',
      )}
    >
      {children}
    </span>
  )
}

// A thumbnail that is being drawn. It reports to the rail once the picture is done or has failed
// (settle), so the rail can start the next one; a failed picture is left as the empty frame.
// A failure belongs to the source it happened on: the rail restarts its window when the source
// changes, but a page admitted before and after is one frame to React, which keeps its state.
function DrawnFrame({
  page,
  source,
  sourceKey,
  current,
  fallbackHeight,
  settle,
}: {
  page: number
  source: ThumbSource
  sourceKey: unknown
  current: boolean
  fallbackHeight: number
  settle(page: number): void
}) {
  const { pdf } = usePdf()
  const geometry = usePageGeometry(page)
  const [failedOn, setFailedOn] = useState<{ sourceKey: unknown } | null>(null)
  const failed = failedOn !== null && Object.is(failedOn.sourceKey, sourceKey)
  const done = useCallback(() => settle(page), [settle, page])
  // A thumbnail that leaves the window gives pdf.js back the page's decoded data too.
  useReleasePage(pdf, page, source.kind === 'original')
  const fail = useCallback(() => {
    setFailedOn({ sourceKey })
    settle(page)
  }, [settle, page, sourceKey])

  let picture: ReactNode = null
  if (!failed && source.kind === 'watermarked') {
    picture = (
      <img
        src={wmPageUrl(source.documentId, source.versionId, page)}
        loading="lazy"
        decoding="async"
        alt=""
        draggable={false}
        onLoad={done}
        onError={fail}
        className="block h-full w-full object-contain"
      />
    )
  } else if (!failed && pdf) {
    picture = (
      <Page
        pdf={pdf}
        pageNumber={page}
        width={WIDTH}
        devicePixelRatio={1.5}
        renderTextLayer={false}
        renderAnnotationLayer={false}
        loading={null}
        error={null}
        noData={null}
        onRenderSuccess={done}
        onRenderError={fail}
        onLoadError={fail}
      />
    )
  }
  return (
    <Frame height={geometry ? heightOf(geometry) : fallbackHeight} current={current}>
      {picture}
    </Frame>
  )
}

export interface ThumbnailRailProps {
  source: ThumbSource
  pageCount: number
  /** The current page, 1-based. */
  page: number
  onPick(page: number): void
}

/**
 * The page thumbnails (spec §7.7): one button per page, pictures only for the pages near what is on
 * screen. The ref is the `nav`, for the viewer's keyboard model (Home/End from inside the rail).
 */
export const ThumbnailRail = forwardRef<HTMLElement, ThumbnailRailProps>(function ThumbnailRail(
  { source, pageCount, page, onPick },
  ref,
) {
  const { t } = useTranslation('documents')
  const { pdf } = usePdf()
  const firstPage = usePageGeometry(1)
  const navRef = useRef<HTMLElement | null>(null)
  const setNav = useCallback(
    (el: HTMLElement | null) => {
      navRef.current = el
      if (typeof ref === 'function') ref(el)
      else if (ref) ref.current = el
    },
    [ref],
  )

  const current = clampPage(page, pageCount)
  // A swapped pdf.js document (a refreshed URL for the same version) is another source: its
  // canvases are drawn again from the start, two at a time.
  const sourceKey = source.kind === 'original' ? pdf : `${source.documentId}\n${source.versionId}`
  const { started, settle } = useThumbWindow({
    navRef,
    page: current,
    pageCount,
    ready: source.kind === 'watermarked' || pdf !== null,
    sourceKey,
  })

  // One tab stop (roving): the current page, until focus moves within the rail. A new current page
  // takes the stop back.
  const [moved, setMoved] = useState<{ from: number; to: number } | null>(null)
  if (moved && moved.from !== current) setMoved(null)
  // Held within the pages there are: a shorter document (a new version) must not leave the rail
  // with no tab stop.
  const tabStop = Math.min(moved ? moved.to : current, pageCount)

  const focusPage = (n: number) => {
    const target = Math.min(Math.max(n, 1), pageCount)
    setMoved({ from: current, to: target })
    navRef.current?.querySelector<HTMLElement>(`[data-page="${target}"]`)?.focus()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, n: number) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    let target: number
    switch (event.key) {
      case 'ArrowDown':
        target = n + 1
        break
      case 'ArrowUp':
        target = n - 1
        break
      case 'Home':
        target = 1
        break
      case 'End':
        target = pageCount
        break
      default:
        return
    }
    event.preventDefault()
    focusPage(target)
  }

  // The current thumbnail stays on screen as the page turns.
  useEffect(() => {
    navRef.current
      ?.querySelector(`[data-page="${current}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [current])

  const fallbackHeight = heightOf(firstPage)
  return (
    <nav
      ref={setNav}
      aria-label={t('viewer.pages')}
      className="flex w-[120px] shrink-0 flex-col items-center gap-2.5 overflow-y-auto border-e bg-muted/45 px-2 py-3.5"
    >
      {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
        <button
          key={n}
          type="button"
          data-page={n}
          aria-label={t('viewer.page.thumbnail', { page: formatNumber(n) })}
          aria-current={n === current ? 'page' : undefined}
          tabIndex={n === tabStop ? 0 : -1}
          onClick={() => onPick(n)}
          onFocus={() => {
            if (n !== tabStop) setMoved({ from: current, to: n })
          }}
          onKeyDown={(event) => onKeyDown(event, n)}
          className="flex shrink-0 flex-col items-center gap-1.5 rounded-[8px] p-1.5 hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo"
        >
          {started.has(n) ? (
            <DrawnFrame
              page={n}
              source={source}
              sourceKey={sourceKey}
              current={n === current}
              fallbackHeight={fallbackHeight}
              settle={settle}
            />
          ) : (
            <Frame height={fallbackHeight} current={n === current} />
          )}
          <span
            className={cn(
              'text-xs leading-4 tabular-nums',
              n === current ? 'font-semibold text-foreground' : 'font-normal text-muted-foreground',
            )}
          >
            {formatNumber(n)}
          </span>
        </button>
      ))}
    </nav>
  )
})
