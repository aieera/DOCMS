import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { Check, Copy, Info, Pencil, Tag, Trash2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { Clause } from '@/api/clauses'
import { InspectorPane } from '@/components/ui/InspectorPane'
import { KebabMenu, type KebabItem } from '@/components/ui/KebabMenu'
import { Badge } from '@/components/ui/shadcn/badge'
import { Button } from '@/components/ui/shadcn/button'
import { afterMenuClose } from '@/lib/afterMenuClose'
import { isolate } from '@/lib/bidi'
import { Capable } from '@/lib/capabilities'
import { copyText } from '@/lib/clipboard'
import { cn } from '@/lib/cn'
import { formatDate, formatNumber } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import { jurisdictionOf, tagsOf } from './clauseFilters'
import { DETAIL_PANE_FIT } from './clausePanes'
import { ClauseStatusBadge } from './ClauseStatusBadge'
import { clauseStatusOf } from './clauseStatus'
import { ClauseUsage } from './ClauseUsage'
import { useClauseVariations } from './useClauseVariations'

/** How long "Copied" stays before the button reads "Copy" again. */
const COPIED_MS = 2000

// `aria-disabled`, never `disabled`: the browser moves focus off a disabled button, to the body,
// where Esc cannot reach the pane. The press is refused in the handler instead (`whenIdle`).
const HELD = 'aria-disabled:pointer-events-none aria-disabled:opacity-50 aria-disabled:shadow-none'

export interface ClauseDetailProps {
  clause: Clause
  /** An admin or owner: the only roles that approve and revoke. */
  canManage: boolean
  /** A change to this clause is in flight: Approve, Revoke, Edit and Delete wait for it. */
  busy?: boolean
  onEdit: () => void
  onApprove: () => void
  onRevoke: () => void
  onDelete: () => void
  /** The pane is not permanent below 901px; this is its Close button. */
  onClose: () => void
  /** Esc pressed inside the pane (the page returns focus to the selected row). */
  onEscape?: () => void
  /** The clause name, so the page can move focus to it after a selection. */
  headingRef?: RefObject<HTMLHeadingElement>
}

/**
 * The permanent pane beside the clause list: the clause, its wording, where it is used, and what to
 * do with it. One clause per mount (the page keys it by id): a new clause starts at the top of the
 * pane, with "Copied" and "Show N more" back as they were.
 */
export function ClauseDetail({
  clause,
  canManage,
  busy = false,
  onEdit,
  onApprove,
  onRevoke,
  onDelete,
  onClose,
  onEscape,
  headingRef,
}: ClauseDetailProps) {
  const { t } = useTranslation('common')
  const usage = useClauseVariations(clause.id)
  const status = clauseStatusOf(clause)

  const jurisdiction = jurisdictionOf(clause)
  const tags = [...new Set(tagsOf(clause))].filter(Boolean)

  const [copied, setCopied] = useState(false)
  const timer = useRef<number>()
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const copy = async (from: 'button' | 'menu') => {
    try {
      await copyText(clause.body_text)
    } catch {
      notify.error(t('clauses.copy_error'))
      return
    }
    // "Copied" appears in the wording's header, which the pane may have scrolled away from the menu.
    if (from === 'menu') {
      notify.success(t('clauses.copied_inline'))
      return
    }
    setCopied(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), COPIED_MS)
  }

  const whenIdle = (action: () => void) => () => {
    if (!busy) action()
  }

  const meta = [
    t('clauses.meta', { version: isolate(formatNumber(clause.version)), date: isolate(formatDate(clause.updated_at)) }),
    clause.approved_at && t('clauses.meta_approved', { date: isolate(formatDate(clause.approved_at)) }),
    // Only once the count is known: not while it loads, and not when the read failed.
    usage.data && t('clauses.used_in_count', { count: Number(usage.data.total_documents) || 0 }),
  ]
    .filter(Boolean)
    .join(' · ')

  const menu: KebabItem[] = [
    { id: 'copy', label: t('clauses.copy_wording'), icon: Copy, onSelect: () => void copy('menu') },
    {
      id: 'delete',
      label: t('clauses.delete'),
      icon: Trash2,
      destructive: true,
      separatorBefore: true,
      disabled: busy,
      // The page opens a confirmation: let the menu hand focus back first, so closing it returns here.
      onSelect: () => afterMenuClose(onDelete),
    },
  ]

  const footer = (
    <div data-testid="clause-detail-footer" aria-busy={busy || undefined} className="flex items-center gap-2">
      {canManage &&
        (status === 'approved' ? (
          <Button
            variant="outline"
            size="sm"
            className={cn('flex-1', HELD)}
            aria-disabled={busy || undefined}
            onClick={whenIdle(onRevoke)}
          >
            {t('clauses.revoke_approval')}
          </Button>
        ) : (
          <Button size="sm" className={cn('flex-1', HELD)} aria-disabled={busy || undefined} onClick={whenIdle(onApprove)}>
            {t('clauses.approve')}
          </Button>
        ))}
      <Button
        variant="outline"
        size="sm"
        className={cn(!canManage && 'flex-1', HELD)}
        aria-disabled={busy || undefined}
        onClick={whenIdle(onEdit)}
      >
        <Pencil aria-hidden />
        {t('clauses.edit')}
      </Button>
      <KebabMenu
        label={t('clauses.more_actions', { name: isolate(clause.name) })}
        items={menu}
        size="sm"
        triggerVariant="outline"
        data-testid="clause-more-menu"
      />
    </div>
  )

  // Radix marks the Esc that closes the More menu as handled; only an Esc nothing took reaches the page.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) onEscape?.()
  }

  return (
    // `contents`: the wrapper only listens; the pane stays the layout's child.
    <div className="contents" onKeyDown={onKeyDown}>
      <InspectorPane
        aria-label={t('clauses.detail_label')}
        width={440}
        padding={20}
        footer={footer}
        className={DETAIL_PANE_FIT}
        data-testid="clause-detail"
      >
        <header className="flex flex-col gap-2.5 border-b px-5 pt-5 pb-4">
          <div className="flex items-start gap-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              {jurisdiction && (
                <Badge variant="secondary" className="max-w-full">
                  <span dir="auto" title={jurisdiction} className="truncate">
                    {jurisdiction}
                  </span>
                </Badge>
              )}
              <ClauseStatusBadge status={status} size="md" />
              {tags.map((tag) => (
                <Badge key={tag} variant="secondary" size="sm" className="max-w-full">
                  <Tag aria-hidden className="size-3 shrink-0" />
                  <span dir="auto" title={tag} className="truncate">
                    {tag}
                  </span>
                </Badge>
              ))}
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('actions.close')}
              className="-me-2 -mt-1 shrink-0 text-muted-foreground min-[901px]:hidden"
              onClick={onClose}
            >
              <X aria-hidden />
            </Button>
          </div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            dir="auto"
            className="break-words text-xl font-semibold leading-7 tracking-[-0.02em] outline-none"
          >
            {clause.name}
          </h2>
          <p className="text-xs leading-4 text-muted-foreground">{meta}</p>
        </header>

        <div className="flex flex-col gap-5 px-5 py-4">
          <section className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold leading-5">{t('clauses.standard_wording')}</h3>
              <Button
                variant="ghost"
                size="sm"
                className="-me-2 h-7 gap-1.5 px-2 text-xs"
                onClick={() => void copy('button')}
              >
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                {!copied && t('clauses.copy')}
                <span aria-live="polite">{copied ? t('clauses.copied_inline') : null}</span>
              </Button>
            </div>
            <blockquote
              dir="auto"
              className="whitespace-pre-wrap break-words rounded-[10px] bg-muted px-4 py-3.5 text-sm leading-[23px]"
            >
              {clause.body_text}
            </blockquote>
            <p className="text-xs text-muted-foreground">
              {t('clauses.characters', { count: clause.body_text.length })}
            </p>
          </section>

          <Capable cap="clauses.fallback">
            {clause.fallback_position && (
              <section className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold leading-5">{t('clauses.fallback_position')}</h3>
                <p dir="auto" className="whitespace-pre-wrap text-sm leading-[22px] text-muted-foreground">
                  {clause.fallback_position}
                </p>
              </section>
            )}
          </Capable>

          <Capable cap="clauses.guidance">
            {clause.guidance && (
              <section className="flex gap-2.5 rounded-[10px] border p-3">
                <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold leading-5">{t('clauses.guidance')}</h3>
                  <p dir="auto" className="mt-0.5 whitespace-pre-wrap text-sm leading-5 text-muted-foreground">
                    {clause.guidance}
                  </p>
                </div>
              </section>
            )}
          </Capable>

          <ClauseUsage clauseId={clause.id} />
        </div>
      </InspectorPane>
    </div>
  )
}
