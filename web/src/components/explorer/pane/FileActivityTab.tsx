import { useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { Skeleton } from '@/components/ui/Skeleton'
import { Avatar, AvatarFallback, AvatarRoot } from '@/components/ui/shadcn/avatar'
import { Button } from '@/components/ui/shadcn/button'
import { useActivityForDocument, type GqlActivityEvent } from '@/hooks/useDocumentDetailGQL'
import { humanizeEventSummary } from '@/lib/eventSummary'
import { formatRelativeTime } from '@/lib/formatters'

// The pane's Activity tab (spec §4.4): the document's feed, newest first, a page at a time. The
// feed is keyset-paginated, so each page is a component of its own on the cursor the page before
// it returned; "Show more" appends the last page's cursor. A first page that fails shows nothing
// (as the old panel did): the Details and Versions tabs still work. A page added by "Show more"
// that fails offers the same button again, to try it once more.

/** An event the AI pipeline wrote: its kind says so (bare, or as an event-bus topic), or the person it names is the service. */
function isAiEvent(e: GqlActivityEvent): boolean {
  return /^(dms\.)?(intelligence|ai)[._]/i.test(e.kind) || /intelligence/i.test(e.actorName ?? '')
}

/**
 * Moves focus to `el`, but only while focus is nowhere (on the page body, as it is once the button
 * that was pressed has left). A page can take a while to arrive, and a user who has gone on to
 * another control in the meantime keeps it.
 */
function focusIfIdle(el: HTMLElement | null | undefined) {
  const active = document.activeElement
  if (!el || (active && active !== document.body)) return
  el.focus()
}

function ActivityRow({ event }: { event: GqlActivityEvent }) {
  const { t } = useTranslation('common')
  const actor = event.actorName || t('explorer.pane.unknown_actor')
  return (
    // Focusable by script only (focus lands on a row after "Show more"), so it draws its own ring.
    <li
      tabIndex={-1}
      className="flex gap-2.5 border-b py-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {isAiEvent(event) ? (
        <AvatarRoot size={28} aria-hidden="true">
          <AvatarFallback className="font-semibold text-foreground">AI</AvatarFallback>
        </AvatarRoot>
      ) : (
        <Avatar name={actor} size={28} />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-5 [overflow-wrap:anywhere]">
          <b dir="auto" className="font-medium">
            {actor}
          </b>{' '}
          <span dir="auto">{humanizeEventSummary(event.summary)}</span>
        </p>
        <p className="mt-0.5 text-xs leading-4 text-muted-foreground">{formatRelativeTime(event.occurredAt)}</p>
      </div>
    </li>
  )
}

type PageProps = {
  documentId: string
  cursor: string | undefined
  /** The page nothing follows yet: it offers "Show more" when the feed goes on. */
  last: boolean
  /** Added by "Show more": the button it came from is gone, so it hands focus on when it has settled. */
  appended: boolean
  /** The feed's root: where focus looks for the last row, or the tab panel, when the new page brings no rows. */
  feed: RefObject<HTMLDivElement | null>
  onMore(cursor: string): void
}

function ActivityPage({ documentId, cursor, last, appended, feed, onMore }: PageProps) {
  const { t } = useTranslation('common')
  const { data, isLoading, isError, refetch } = useActivityForDocument(documentId, cursor)
  const list = useRef<HTMLOListElement>(null)
  const nodes = data?.nodes ?? []
  const first = cursor === undefined
  // Rows already loaded stay when a refresh fails: a page has failed only when it has nothing to show.
  const failed = isError && nodes.length === 0

  // Once the page has settled, focus goes to its first row; a page with no rows (it failed, or the
  // feed had ended) gives focus to the last row before it, else to the tab panel.
  const outcome = isLoading ? 'loading' : nodes.length > 0 ? 'rows' : failed ? 'failed' : 'empty'
  useEffect(() => {
    if (!appended) return
    if (outcome === 'rows') {
      focusIfIdle(list.current?.querySelector<HTMLElement>('li'))
    } else if (outcome === 'failed' || outcome === 'empty') {
      const root = feed.current
      const rows = root?.querySelectorAll<HTMLElement>('li')
      focusIfIdle(rows && rows.length > 0 ? rows[rows.length - 1] : (root?.closest<HTMLElement>('[role="tabpanel"]') ?? root))
    }
  }, [appended, outcome, feed])

  if (isLoading) {
    return (
      <div className="space-y-2" aria-busy="true">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-12" />
        ))}
      </div>
    )
  }
  // A failed page is not an empty one: the first says nothing rather than claim there was no activity.
  if (failed) {
    return first ? null : (
      <Button type="button" variant="ghost" size="sm" className="mt-2 w-full" onClick={() => void refetch()}>
        {t('explorer.pane.show_more')}
      </Button>
    )
  }
  if (nodes.length === 0) {
    return first ? <p className="py-6 text-center text-sm text-muted-foreground">{t('explorer.pane.no_activity')}</p> : null
  }
  return (
    <>
      <ol ref={list} className="m-0 list-none p-0">
        {nodes.map((event) => (
          <ActivityRow key={event.id} event={event} />
        ))}
      </ol>
      {last && data?.nextCursor && (
        <Button type="button" variant="ghost" size="sm" className="mt-2 w-full" onClick={() => onMore(data.nextCursor as string)}>
          {t('explorer.pane.show_more')}
        </Button>
      )}
    </>
  )
}

function ActivityFeed({ documentId }: { documentId: string }) {
  // The cursors "Show more" has appended, in order; page 0 has none. They belong to this document.
  const [cursors, setCursors] = useState<string[]>([])
  const feed = useRef<HTMLDivElement>(null)
  const pages: Array<string | undefined> = [undefined, ...cursors]
  return (
    <div ref={feed} tabIndex={-1} className="p-4 focus-visible:outline-none">
      {pages.map((cursor, i) => (
        <ActivityPage
          key={cursor ?? 'first'}
          documentId={documentId}
          cursor={cursor}
          last={i === pages.length - 1}
          appended={i > 0}
          feed={feed}
          onMore={(next) => setCursors((cur) => (cur.includes(next) ? cur : [...cur, next]))}
        />
      ))}
    </div>
  )
}

// Keyed by the document: the pane shows one file at a time and moves between files, and the pages
// "Show more" appended for one file are cursors of that file's feed, never to be asked of another's.
export function FileActivityTab({ documentId }: { documentId: string }) {
  return <ActivityFeed key={documentId} documentId={documentId} />
}
