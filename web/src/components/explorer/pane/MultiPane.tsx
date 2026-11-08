import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { commandState } from '@/components/explorer/commandMatrix'
import { filesSize, num, type ExplorerItem, type FileItem } from '@/components/explorer/explorerItem'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { fileKindColor, fileKindOf, type FileKind } from '@/components/ui/FileIcon'
import { Button } from '@/components/ui/shadcn/button'
import { isolate, isolateLtr } from '@/lib/bidi'
import { can } from '@/lib/capabilities'
import { cn } from '@/lib/cn'
import { formatFileSize, formatNumber } from '@/lib/formatters'

// The details pane for a selection of several items (spec §4.4): how many, how big, the first few
// by name, and the commands that take the whole selection. It is the content of the pane only:
// `ExplorerPane` wraps it in the `InspectorPane` (the `Details` landmark).

/** How many names the pane lists before it says "+N more". */
const LISTED = 5

const isFile = (item: ExplorerItem): item is FileItem => item.kind === 'file'

/** Every button of the pane: 32px, the canvas's padding; the radius (8px) and the 14px/500 text are the Button's own. */
const BUTTON = 'h-8 px-3'

const kindOf = (item: ExplorerItem): FileKind => (item.kind === 'folder' ? 'folder' : fileKindOf(item.doc.mime_type, item.doc.doc_type))

export function MultiPane({ items }: { items: ExplorerItem[] }) {
  const { t } = useTranslation('common')
  const { actions, selection, manage, data } = useExplorer()

  const files = items.filter(isFile)
  const hasFolders = files.length < items.length
  const folderSizes = can('files.folderSize')

  // The size line. A folder has no size until BB-303: with one in the selection the sum is the
  // files' alone, and says so ("in 3 files"); with none it is the whole story ("in total").
  let size: string | null = null
  if (!hasFolders || folderSizes) {
    // (Without BB-303 this branch holds no folder, so the folders' part is 0.)
    const folderBytes = items.reduce((sum, item) => sum + (item.kind === 'folder' ? num(item.folder.total_size_bytes) : 0), 0)
    size = t('explorer.multi.size_total', { size: formatFileSize(filesSize(items) + folderBytes) })
  } else if (files.length > 0) {
    size = t('explorer.multi.size_files', { size: formatFileSize(filesSize(items)), count: files.length })
  }

  // Tags and metadata export act on files, and the command matrix says whether they can here.
  const ctx = { manage, hasRoot: data.cwdId !== null }
  const canTag = commandState('tag', items, ctx).enabled
  const canExport = commandState('export', items, ctx).enabled

  const listed = items.slice(0, LISTED)
  const more = items.length - listed.length

  return (
    <div className="flex flex-col gap-4 p-4" data-testid="multi-pane">
      <div aria-hidden="true" className="flex h-[140px] items-center justify-center rounded-[10px] bg-muted">
        <div className="relative h-24 w-24">
          <span className="absolute start-3.5 top-1.5 h-[82px] w-16 -rotate-[8deg] rounded border bg-background rtl:rotate-[8deg]" />
          <span className="absolute start-5 top-2 flex h-[82px] w-16 items-center justify-center rounded border bg-background text-xl font-semibold shadow-sm">
            {formatNumber(items.length)}
          </span>
        </div>
      </div>

      <div>
        <h2 className="text-base font-semibold leading-[22px]">{t('explorer.multi.title', { count: items.length })}</h2>
        {size !== null && <p className="mt-1 text-xs text-muted-foreground">{size}</p>}
      </div>

      <ul className="flex flex-col gap-1.5">
        {listed.map((item) => (
          <li key={item.key} className="flex min-w-0 items-center gap-2 text-sm">
            <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-[2px]" style={{ backgroundColor: fileKindColor(kindOf(item)) }} />
            <span dir="auto" title={isolate(item.name)} className="min-w-0 truncate">
              {item.name}
            </span>
          </li>
        ))}
      </ul>
      {more > 0 && (
        // An LTR-isolated "+N": a neutral "+" would take the sentence's direction and trail its digits in Arabic.
        <p className="-mt-2 text-xs text-muted-foreground">
          {t('explorer.multi.more', { count: more, figure: isolateLtr(`+${formatNumber(more)}`) })}
        </p>
      )}

      <div className="flex flex-col gap-2">
        {/* The files of the selection, one download after another (a folder is left out, with no refusal): Download as .zip comes with BB-301. */}
        {files.length > 0 && (
          <Button className={cn(BUTTON, 'gap-1.5')} onClick={() => actions.run('download', files)}>
            <Download aria-hidden="true" />
            {t('explorer.multi.download', { count: files.length })}
          </Button>
        )}
        <Button variant="outline" className={BUTTON} onClick={() => actions.run('move')}>
          {t('explorer.multi.move')}
        </Button>
        {canTag && (
          <Button variant="outline" className={BUTTON} onClick={() => actions.run('tag')}>
            {t('explorer.cmd.tag')}
          </Button>
        )}
        {canExport && (
          <Button variant="outline" className={BUTTON} onClick={() => actions.run('export')}>
            {t('explorer.cmd.export')}
          </Button>
        )}
        <Button variant="ghost" className={cn(BUTTON, 'text-muted-foreground')} onClick={() => selection.clear()}>
          {t('explorer.multi.clear')}
        </Button>
      </div>
    </div>
  )
}
