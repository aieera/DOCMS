// The inspector's Activity tab (spec 8): the document's comments above its history. The comments
// are the CommentsPanel (threads, replies, resolve, reactions and @mentions as before), with the
// inline presence strip in its header. The history is a timeline of what happened to the document,
// newest first, and an "Insights" button that opens the audit visualisation in a wide sheet (it
// does not fit 380px).
import { AlertCircle, BarChart3 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AuditVisualization } from '@/components/documents/AuditVisualization'
import { CommentsPanel } from '@/components/documents/CommentsPanel'
import { InspectorSection } from '@/components/ui/InspectorPane'
import { Skeleton } from '@/components/ui/Skeleton'
import { Button } from '@/components/ui/shadcn/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/shadcn/sheet'
import { useActivityForDocument, type GqlActivityEvent } from '@/hooks/useDocumentDetailGQL'
import { cn } from '@/lib/cn'
import { humanizeEventSummary } from '@/lib/eventSummary'
import { formatDateTime } from '@/lib/formatters'

import { useViewer } from '../ViewerContext'
import { ViewerPresence } from '../ViewerPresence'

export function ActivityTab() {
  const { documentId } = useViewer()
  return (
    <>
      <InspectorSection data-testid="activity-comments">
        <CommentsPanel documentId={documentId} headerAddon={<ViewerPresence variant="inline" />} />
      </InspectorSection>
      <InspectorSection className="gap-3" data-testid="activity-history">
        <History documentId={documentId} />
      </InspectorSection>
    </>
  )
}

function History({ documentId }: { documentId: string }) {
  const { t } = useTranslation('documents')
  const { t: tc } = useTranslation('common')
  const [insightsOpen, setInsightsOpen] = useState(false)
  const { data, isLoading, isError, error, refetch, isFetching } = useActivityForDocument(documentId)
  const nodes = data?.nodes ?? []

  return (
    <>
      {/* The button's 32px sits inside the 20px heading row, so it is pulled in to the row's height. */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm leading-5 font-semibold">{t('viewer.activity.history')}</h2>
        <Button type="button" variant="ghost" size="sm" className="-my-1.5" onClick={() => setInsightsOpen(true)}>
          <BarChart3 aria-hidden="true" />
          {t('viewer.activity.insights')}
        </Button>
      </div>

      {isLoading ? (
        <div role="status" aria-busy="true" aria-label={t('viewer.activity.loading')} className="space-y-2" data-testid="activity-loading">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : isError ? (
        <div role="alert" className="flex items-start gap-3 rounded-md border border-border bg-card p-3 text-sm" data-testid="activity-error">
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">{t('viewer.activity.error_title')}</p>
            <p className="text-muted-foreground [overflow-wrap:anywhere]">{error instanceof Error ? error.message : String(error)}</p>
          </div>
          <Button type="button" variant="outline" size="sm" loading={isFetching} onClick={() => void refetch()}>
            {tc('actions.retry')}
          </Button>
        </div>
      ) : nodes.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground" data-testid="activity-empty">
          {t('viewer.activity.empty')}
        </p>
      ) : (
        <ol className="m-0 list-none p-0" data-testid="activity-feed">
          {nodes.map((event, i) => (
            <ActivityRow key={event.id} event={event} newest={i === 0} last={i === nodes.length - 1} />
          ))}
        </ol>
      )}

      <Sheet open={insightsOpen} onOpenChange={setInsightsOpen}>
        <SheetContent side="end" width={720} aria-describedby={undefined}>
          <SheetHeader>
            <SheetTitle>{t('viewer.activity.insights_title')}</SheetTitle>
          </SheetHeader>
          <div className="mt-4 max-h-[calc(100vh-120px)] overflow-y-auto">
            <AuditVisualization documentId={documentId} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}

/** One event: a dot in a 28px gutter (solid on the newest, muted on the rest) joined by a line to the next, then who and what, then when. */
function ActivityRow({ event, newest, last }: { event: GqlActivityEvent; newest: boolean; last: boolean }) {
  return (
    <li className="flex">
      <span aria-hidden="true" className="flex w-7 shrink-0 flex-col items-center">
        <span
          data-testid="activity-dot"
          className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', newest ? 'bg-foreground' : 'bg-muted-foreground/50')}
        />
        {!last && <span className="mt-1 w-px flex-1 bg-border" />}
      </span>
      <div className={cn('min-w-0 flex-1', !last && 'pb-4')}>
        <p className="text-sm leading-5 [overflow-wrap:anywhere]">
          {/* SD-11: the event kind (the machine name) stays one hover away; the visible line is product vocabulary. */}
          {event.actorName && (
            <>
              <span dir="auto" className="font-medium">
                {event.actorName}
              </span>{' '}
            </>
          )}
          <span dir="auto" title={event.kind}>
            {humanizeEventSummary(event.summary)}
          </span>
        </p>
        <p className="mt-0.5 text-xs leading-4 text-muted-foreground">
          <time dateTime={event.occurredAt}>{formatDateTime(event.occurredAt)}</time>
        </p>
      </div>
    </li>
  )
}
