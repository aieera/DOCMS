// What the viewer shows before it has a document (spec §13): the skeleton while it loads, and the
// error page when it cannot have one. `viewerErrorKind` (viewerErrors.ts) reads the failure.
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { FileQuestion, Lock, X } from 'lucide-react'

import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Skeleton } from '@/components/ui/Skeleton'
import { Button } from '@/components/ui/shadcn/button'

import type { ViewerErrorKind } from './viewerErrors'

/** Quick look's way out while it has no header yet (spec §5): the header's Close, same id and name. */
function EmbeddedClose({ onClose }: { onClose(): void }) {
  const { t } = useTranslation('documents')
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={t('viewer.close')}
      title={t('viewer.close')}
      data-testid="document-viewer-modal-close"
      onClick={onClose}
    >
      <X aria-hidden="true" />
    </Button>
  )
}

/**
 * The viewer's shape while the document loads: the header, six thumbnails, one page and the
 * inspector's tabs. The root around it carries `aria-busy`; this says what is loading to a screen
 * reader and is otherwise drawn, not read. In Quick look the header keeps its Close.
 */
export function ViewerSkeleton({ embedded }: { embedded?: { onClose(): void } }) {
  const { t } = useTranslation('documents')
  return (
    <>
      <span role="status" className="sr-only">
        {t('viewer.state.loading')}
      </span>
      <div className="flex items-center gap-3 border-b px-4 py-2.5" data-testid="viewer-skeleton">
        <div aria-hidden="true" className="flex min-w-0 flex-1 items-center gap-3">
          {!embedded && <Skeleton className="h-9 w-9 shrink-0 rounded-[8px]" />}
          <Skeleton className="h-10 w-10 shrink-0 rounded-[10px]" />
          <div className="flex min-w-0 flex-col gap-1.5">
            <Skeleton className="h-4 w-[240px] max-w-full" />
            <Skeleton className="h-3 w-[320px] max-w-full" />
          </div>
        </div>
        {embedded && <EmbeddedClose onClose={embedded.onClose} />}
      </div>
      <div aria-hidden="true" className="flex min-h-0 flex-1">
        <div className="flex w-[120px] shrink-0 flex-col items-center gap-2.5 border-e bg-muted/45 px-2 py-3.5 max-[1100px]:hidden">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-[93px] w-[72px] shrink-0 rounded-[3px]" />
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="h-12 shrink-0 border-b" />
          <div className="min-h-0 flex-1 overflow-hidden bg-canvas px-6 py-8">
            <Skeleton className="mx-auto aspect-[8.5/11] w-[560px] max-w-full rounded-[4px]" />
          </div>
        </div>
        <div className="flex w-[380px] shrink-0 flex-col gap-2 border-s p-4 max-[900px]:hidden">
          <div className="grid grid-cols-4 gap-1">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-8" />
            ))}
          </div>
          <Skeleton className="mt-2 h-24" />
          <Skeleton className="h-16" />
        </div>
      </div>
    </>
  )
}

interface ViewerErrorProps {
  kind: ViewerErrorKind
  workspaceId: string
  onRetry(): void
  /** Quick look: Close in place of the way back (the explorer behind keeps its folder). */
  embedded?: { onClose(): void }
}

/**
 * The page in place of the viewer when the document cannot be shown. Its title is the h1: the
 * page's (the bare shell has none), or Quick look's (the dialog hides the page behind it, so its
 * outline is its own, as the loaded viewer's title is). On the full page every case has the way
 * back to the workspace: the bare shell has no rail or top bar to leave by.
 */
export function ViewerError({ kind, workspaceId, onRetry, embedded }: ViewerErrorProps) {
  const { t } = useTranslation('documents')
  const notFound = kind === 'not_found'
  const back = embedded ? undefined : (
    <Button asChild variant="outline">
      <Link to="/workspaces/$workspaceId" params={{ workspaceId }}>
        {t('viewer.back_workspace')}
      </Link>
    </Button>
  )
  return (
    <div className="flex flex-1 flex-col" data-testid="viewer-error">
      {embedded && (
        <div className="flex justify-end border-b px-4 py-2.5">
          <EmbeddedClose onClose={embedded.onClose} />
        </div>
      )}
      <div className="flex flex-1 items-center justify-center p-6">
        {kind === 'other' ? (
          <div className="flex flex-col items-center gap-3">
            {/* ErrorState has no heading of its own; the full page still needs its h1. */}
            {!embedded && <h1 className="sr-only">{t('viewer.section')}</h1>}
            <ErrorState message={t('viewer.state.failed')} onRetry={onRetry} />
            {back}
          </div>
        ) : (
          <EmptyState
            size="lg"
            headingLevel={1}
            className="w-full max-w-[560px]"
            icon={notFound ? <FileQuestion aria-hidden /> : <Lock aria-hidden />}
            title={notFound ? t('viewer.state.not_found') : t('viewer.state.forbidden')}
            description={notFound ? t('viewer.state.not_found_hint') : t('viewer.state.forbidden_hint')}
            action={back}
          />
        )}
      </div>
    </div>
  )
}
