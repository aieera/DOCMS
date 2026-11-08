import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/ui/ErrorState'
import { Skeleton } from '@/components/ui/Skeleton'
import { cn } from '@/lib/cn'

interface WidgetCardProps {
  title: string
  subtitle?: string
  /**
   * A decorative tile at the START edge of the header, before the title (the
   * design's "icon tile, title"). Cards without one render exactly as before.
   * Pass something `aria-hidden`: the title already names the card.
   */
  icon?: ReactNode
  action?: ReactNode
  /**
   * Where the action sits in the header. `title` (the default, and what every card has always
   * done) centres it on the title's 20px line, so a 32px button overhangs the line evenly (QA
   * #17.5). `start` leaves the slot as tall as the action and parks it at the top of the header,
   * for an action taller than a button (Reports' caption over a 28px total, PF-19).
   */
  actionAlign?: 'title' | 'start'
  isLoading?: boolean
  isError?: boolean
  isEmpty?: boolean
  emptyLabel?: string
  emptyAction?: ReactNode
  onRetry?: () => void
  /**
   * @deprecated The entrance stagger was removed with the card redesign; the
   * prop is accepted and ignored so existing callers keep compiling.
   */
  delayIndex?: number
  className?: string
  /**
   * Extra classes for the body. Dashboard widgets use it for a min-height that
   * the loading skeleton reserves; pass it only while loading, so every other
   * state sizes to its content.
   */
  bodyClassName?: string
  children: ReactNode
}

/**
 * The shared dashboard widget shell. It owns the state precedence so no
 * individual widget can get it wrong: FAILED beats LOADING beats EMPTY
 * beats content. The UX audit found six screens rendering the
 * success-empty state on a query failure ("You're all caught up" when
 * the fetch actually died) — centralising the branch here is what stops
 * that recurring.
 */
export function WidgetCard({
  title, subtitle, icon, action, actionAlign = 'title',
  isLoading, isError, isEmpty, emptyLabel, emptyAction, onRetry,
  className, bodyClassName, children,
}: WidgetCardProps) {
  const { t } = useTranslation('common')
  const titleId = useId()
  const settled = !isLoading && !isError
  const heading = (
    <div className="min-w-0">
      {/* A cut-off title or subtitle can be read whole in a tooltip (QA #17.6). */}
      <h2 id={titleId} title={title} className="truncate text-base leading-5 font-semibold tracking-[-0.01em] text-foreground">{title}</h2>
      {/* R17: the subtitle sits outside the state switch below, so it
          gets its own gate — a data-derived subtitle ("12 indexed
          documents") must never render above a skeleton or an error
          card. The slot itself always renders (min-h-4 = one text-caption
          line) so the header keeps its height across states. */}
      <p title={settled ? subtitle : undefined} className="mt-0.5 min-h-4 truncate text-caption text-muted-foreground">
        {settled ? subtitle : null}
      </p>
    </div>
  )
  return (
    <section
      aria-labelledby={titleId}
      aria-busy={Boolean(isLoading)}
      className={cn(
        'flex min-w-0 flex-col rounded-xl border border-border bg-card shadow-sm',
        className,
      )}
    >
      <header className="flex items-start justify-between gap-3 px-5 pb-3 pt-5">
        {icon ? (
          // Only when an icon is supplied: the tile and the title block share
          // one flex item, so `justify-between` still parks the action at the
          // far edge and every other card's header markup is unchanged.
          <div className="flex min-w-0 items-center gap-3">
            <div className="shrink-0">{icon}</div>
            {heading}
          </div>
        ) : heading}
        {/* Centred on the title's 20px line (QA #17.5): a 32px button overhangs it evenly instead of
            hanging below the title from its top edge. */}
        {action && !isError && (
          <div className={cn('flex shrink-0', actionAlign === 'start' ? 'items-start' : 'h-5 items-center')}>{action}</div>
        )}
      </header>

      {/* flex-col so the loading skeleton can fill the body's min-height. */}
      <div className={cn('flex min-w-0 flex-1 flex-col px-5 pb-5', bodyClassName)}>
        {isError ? (
          <ErrorState size="sm" message={t('dashboard.widgets.load_error')} onRetry={onRetry} />
        ) : isLoading ? (
          <>
            <span className="sr-only" role="status">{t('dashboard.widgets.loading_title', { title })}</span>
            {/* The skeleton fills the body. A widget passes `bodyClassName`
                (a min-height at its typical loaded height) only while it is
                loading, so a slow response does not push the page down.
                Once loaded, empty or failed the body sizes to its content.
                Not a strict CLS-0 guarantee: content taller than the
                reservation (more lifecycle states, longer lists) grows the
                card when it arrives, and shorter content shrinks it. */}
            <div className="flex flex-1 flex-col gap-3" aria-hidden>
              <Skeleton className="h-4 w-2/5 rounded-md" />
              <Skeleton className="min-h-12 w-full flex-1 rounded-xl" />
              <Skeleton className="h-4 w-3/5 rounded-md" />
            </div>
          </>
        ) : isEmpty ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg bg-muted px-4 py-10 text-center">
            <p className="text-sm font-medium text-foreground">{emptyLabel ?? t('dashboard.widgets.empty_default')}</p>
            {emptyAction}
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  )
}
