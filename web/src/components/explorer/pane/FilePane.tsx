import { Link } from '@tanstack/react-router'
import { Download, Eye, Sparkles, UserPlus } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { VersionHistory } from '@/components/documents/VersionHistory'
import { isOnHold, toFileItem, wormUntilOf } from '@/components/explorer/explorerItem'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { FileActivityTab } from '@/components/explorer/pane/FileActivityTab'
import { FileDetailsTab } from '@/components/explorer/pane/FileDetailsTab'
import { FilePreview } from '@/components/explorer/pane/FilePreview'
import { fileKindLabel, pageInfoOf } from '@/components/explorer/pane/paneFormat'
import { InspectorPane } from '@/components/ui/InspectorPane'
import { Button } from '@/components/ui/shadcn/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/shadcn/tooltip'
import { isolateLtr } from '@/lib/bidi'
import { Capable } from '@/lib/capabilities'
import { formatFileSize, formatNumber } from '@/lib/formatters'
import type { Document } from '@/types/api'

// The details pane for one selected file (spec §4.4): the preview, the name and kind, the four
// actions, then the Details, Activity and Versions tabs. The active tab is the caller's
// (`ExplorerPane` holds it, deviation 16), so it survives a move of the selection to another file.

export type FileTab = 'details' | 'activity' | 'versions'

const FILE_TABS: readonly FileTab[] = ['details', 'activity', 'versions']
const isFileTab = (v: string): v is FileTab => (FILE_TABS as readonly string[]).includes(v)

/** An icon-only outline button with its name in a tooltip (the name is also its accessible name). */
function IconAction({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function FilePane({ doc, tab, onTabChange }: { doc: Document; tab: FileTab; onTabChange(tab: FileTab): void }) {
  const { t } = useTranslation('common')
  const { workspaceId, actions } = useExplorer()
  const item = toFileItem(doc)
  const { pages, width, height } = pageInfoOf(doc)
  const route = { to: '/workspaces/$workspaceId/documents/$documentId', params: { workspaceId, documentId: doc.id } } as const
  // 32px, the Button's own 8px radius and 14px text (the project's `rounded-lg` is 10px): the same as the folder and multi-selection panes.
  const iconButton = 'size-8 shrink-0 p-0'

  const header = (
    <div className="flex flex-col gap-4">
      <FilePreview doc={doc} />
      <div>
        <h2 dir="auto" className="text-base leading-[22px] font-semibold tracking-[-0.01em] [overflow-wrap:anywhere]">
          {doc.title}
        </h2>
        <p className="mt-1 text-xs leading-4 text-muted-foreground">
          {fileKindLabel(doc, t)} · {formatFileSize(item.size)}
          {/* Page count, or an image's pixel size: only where the backend sends it (BB-306). */}
          <Capable cap="files.pageInfo">
            {pages > 0 ? (
              <> · {t('explorer.pane.pages', { count: pages })}</>
            ) : width > 0 && height > 0 ? (
              <> · {isolateLtr(t('explorer.pane.dimensions', { w: formatNumber(width), h: formatNumber(height) }))}</>
            ) : null}
          </Capable>
        </p>
      </div>
      <div className="flex gap-2">
        <Button asChild className="h-8 flex-1 gap-1.5 px-3">
          <Link {...route}>
            <Eye aria-hidden="true" />
            {t('explorer.pane.open')}
          </Link>
        </Button>
        <IconAction label={t('explorer.pane.download')}>
          <Button type="button" variant="outline" className={iconButton} aria-label={t('explorer.pane.download')} onClick={() => void actions.download([item])}>
            <Download aria-hidden="true" />
          </Button>
        </IconAction>
        <IconAction label={t('explorer.pane.share')}>
          <Button type="button" variant="outline" className={iconButton} aria-label={t('explorer.pane.share')} onClick={() => actions.run('share', [item])}>
            <UserPlus aria-hidden="true" />
          </Button>
        </IconAction>
        <IconAction label={t('explorer.pane.ask')}>
          <Button asChild variant="outline" className={iconButton} aria-label={t('explorer.pane.ask')}>
            <Link {...route} search={{ tab: 'analysis' }}>
              <Sparkles aria-hidden="true" />
            </Link>
          </Button>
        </IconAction>
      </div>
    </div>
  )

  return (
    <InspectorPane
      aria-label={t('explorer.details')}
      width={340}
      // The whole pane scrolls, the tab band sticky (QA #3): a short screen still reaches every tab's content.
      scroll="pane"
      header={header}
      value={tab}
      onValueChange={(v) => {
        if (isFileTab(v)) onTabChange(v)
      }}
      tabs={[
        { value: 'details', label: t('explorer.pane.tab_details'), content: <FileDetailsTab doc={doc} /> },
        { value: 'activity', label: t('explorer.pane.tab_activity'), content: <FileActivityTab documentId={doc.id} /> },
        {
          value: 'versions',
          label: t('explorer.pane.tab_versions'),
          content: (
            <div className="p-4">
              <VersionHistory documentId={doc.id} legalHold={isOnHold(item)} wormUntil={wormUntilOf(item)} />
            </div>
          ),
        },
      ]}
    />
  )
}
