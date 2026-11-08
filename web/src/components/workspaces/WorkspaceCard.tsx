import { Link } from '@tanstack/react-router'
import { Calendar, Upload, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { BdiSentence } from '@/components/shared/BdiSentence'
import { interactiveCard, stretchedTarget } from '@/components/ui/CardGrid'
import { Card } from '@/components/ui/card'
import { FileTypeTile } from '@/components/ui/FileIcon'
import { KebabMenu, type KebabItem } from '@/components/ui/KebabMenu'
import { Button } from '@/components/ui/shadcn/button'
import { Progress } from '@/components/ui/shadcn/progress'
import { WorkspaceAccessBadge } from '@/components/workspaces/WorkspaceAccessBadge'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { formatDate, formatPercent } from '@/lib/formatters'
import type { Workspace } from '@/types/api'

export type WorkspaceCardProps = {
  ws: Workspace
  /** This workspace's rounded share (0-100) of the documents across every workspace the user can see. */
  pct: number
  /** The "…" menu; no menu is drawn for an empty list. */
  menu: KebabItem[]
  /** The ghost Upload of an empty workspace. */
  onUpload: () => void
}

/**
 * One workspace of the grid. The whole card is the link: the title's `::after`
 * covers it (`stretchedTarget`), and the controls that must stay clickable on
 * their own (access badge for its tooltip, kebab, Upload) sit above the cover.
 * The backend already filters `/workspaces` to what the caller may see, so a
 * card never needs a locked state.
 */
export function WorkspaceCard({ ws, pct, menu, onUpload }: WorkspaceCardProps) {
  const { t } = useTranslation('common')
  // Proto int64 counts arrive as JSON strings: number-ise before any compare
  // or plural (`"1" === 1` is false, and i18next ignores a string `count`).
  const docs = Number(ws.document_count) || 0
  const members = Number(ws.member_count) || 0
  const description = ws.description?.trim()

  return (
    <Card
      data-testid={`workspace-card-${ws.id}`}
      className={cn('flex min-w-0 flex-col gap-4 p-5', interactiveCard)}
    >
      <div className="flex items-start justify-between gap-2">
        <FileTypeTile kind="workspace" size={40} />
        {/* Clear of the kebab, which is positioned over the card's top corner. */}
        <WorkspaceAccessBadge
          sharedWithCount={ws.shared_with_count}
          memberCount={ws.member_count}
          className={cn('relative z-[1]', menu.length > 0 && 'me-7')}
        />
      </div>

      <div className="min-w-0">
        <h2
          dir="auto"
          className="truncate text-base font-semibold leading-6 tracking-[-0.01em] rtl:tracking-normal"
        >
          {/* A block on the title's 24px line, not an inline run of text: a target of at least 24px (QA #18). */}
          <Link
            to="/workspaces/$workspaceId"
            params={{ workspaceId: ws.id }}
            className={cn('block truncate', stretchedTarget)}
          >
            {ws.name}
          </Link>
        </h2>
        {description ? (
          <p dir="auto" className="mt-0.5 truncate text-sm leading-5 text-muted-foreground">
            {description}
          </p>
        ) : (
          <p className="mt-0.5 truncate text-sm italic leading-5 text-muted-foreground">
            {t('workspaces.no_description')}
          </p>
        )}
      </div>

      {/* After the title link in the DOM, so Tab and reading order are link, then
          menu; the position puts it back at the top corner, over the cover. */}
      {menu.length > 0 && (
        <KebabMenu
          label={t('workspaces.more_for', { name: isolate(ws.name) })}
          heading={ws.name}
          items={menu}
          size="sm"
          className="absolute end-3 top-[15px] z-[1]"
        />
      )}

      {docs > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 text-xs leading-4">
            <span className="font-medium">{t('workspaces.doc_count', { count: docs })}</span>
            <span className="text-muted-foreground">
              <BdiSentence
                i18nKey="workspaces.of_library"
                name="pct"
                value={formatPercent(pct / 100)}
                className="tabular-nums"
              />
            </span>
          </div>
          {/* The numbers beside the bar carry the information, so the bar is decoration. */}
          {/* pointer-events-none: the root is `relative`, so it would paint over the
              title link's cover and leave a dead strip in the card. */}
          <Progress value={pct} aria-hidden="true" className="pointer-events-none h-1.5 [&>div]:bg-chart-1" />
        </div>
      ) : (
        <div className="flex h-[30px] items-center justify-between gap-2 rounded-lg border border-dashed border-border ps-2.5 pe-[3px] text-xs leading-4 text-muted-foreground">
          <span>{t('workspaces.no_docs')}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t('workspaces.upload_to', { name: isolate(ws.name) })}
            onClick={onUpload}
            className="relative z-[1] h-6 gap-1 px-2 text-foreground [&_svg]:size-3"
          >
            <Upload aria-hidden="true" />
            {t('browse.upload')}
          </Button>
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3.5 text-xs leading-4 text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Users aria-hidden="true" className="h-3.5 w-3.5" />
          {t('workspaces.member_count', { count: members })}
        </span>
        <span className="ms-auto inline-flex items-center gap-1.5">
          <Calendar aria-hidden="true" className="h-3.5 w-3.5" />
          <BdiSentence i18nKey="workspaces.created_on" name="date" value={formatDate(ws.created_at)} />
        </span>
      </div>
    </Card>
  )
}
