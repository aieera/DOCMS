import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { filesSize, num, type ExplorerSort } from '@/components/explorer/explorerItem'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { isolate } from '@/lib/bidi'
import { Capable } from '@/lib/capabilities'
import { formatFileSize, formatNumber } from '@/lib/formatters'

// The explorer card's last band (spec §3.2): the open folder's item count and size, the
// selection, the sort, and the workspace's totals. Two polite live regions, apart so that a click
// that changes the selection does not re-announce the folder: a screen-reader-only one with the
// folder sentence, and the visible items and selection segment.

const SORTED: Record<ExplorerSort, string> = {
  name: 'explorer.status.sorted_name',
  modified: 'explorer.status.sorted_modified',
  size: 'explorer.status.sorted_size',
  type: 'explorer.status.sorted_type',
}

export function StatusBar() {
  const { t } = useTranslation('common')
  const { data, search, visibleItems, selection, view } = useExplorer()

  // What the list shows: items a move is hiding are neither counted nor summed, nor selected.
  const hiddenCount = data.items.length - visibleItems.length
  const total = Math.max(0, data.totalCount - hiddenCount)
  const loadedSize = useMemo(() => filesSize(visibleItems), [visibleItems])
  const selected = useMemo(() => {
    const keys = new Set(visibleItems.map((item) => item.key))
    return selection.selectedItems.filter((item) => keys.has(item.key))
  }, [visibleItems, selection.selectedItems])
  const selectedSize = useMemo(() => filesSize(selected), [selected])
  // A folder has no size until BB-303: a selection of folders alone states none, rather than "0 B".
  const selectionHasFile = selected.some((item) => item.kind === 'file')

  const itemsText = t('explorer.status.items', { count: total })
  // The folder's size is the sum of its loaded files: only a complete, unfiltered, healthy list has
  // one. Not while the list reloads (a sort or a search), while a query filters it to its matches,
  // or when it failed, nor while the previous sort's or search's rows are still on show.
  const sizeKnown = !data.isLoading && !data.isReloading && !data.error && (search.q ?? '').trim() === ''
  const visibleItemsText =
    selected.length === 0 && !data.hasNextPage && sizeKnown ? `${itemsText} · ${formatFileSize(loadedSize)}` : itemsText
  const selectedCount =
    data.hasNextPage
      ? t('explorer.status.selected_of', { count: selected.length, total: formatNumber(total) })
      : t('explorer.status.selected', { count: selected.length })
  const selectedText = selected.length === 0 ? null : selectionHasFile ? `${selectedCount} · ${formatFileSize(selectedSize)}` : selectedCount

  // The folder sentence and the count belong to the folder, not to its list: they wait for the
  // folder's own facts (its name, the folder lists, no failure) and then stay through a sort or a
  // search reloading the list, so a reload neither blanks nor repeats them. Only the size follows
  // the list.
  // The root view has no folder to name: its sentence names the files (as the address bar does),
  // so only an open folder waits for its name.
  const nameKnown = data.cwdName !== '' || search.folder === undefined
  const folderReady =
    data.folderSettled && !data.isFoldersLoading && data.folderFailure === null && data.workspaceFailure === null && nameKnown
  const workspace = data.workspace

  return (
    <div className="flex h-8 items-center gap-2 overflow-hidden whitespace-nowrap border-t bg-table-head px-3 text-xs text-muted-foreground">
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {folderReady ? t('explorer.status.opened', { folder: isolate(data.cwdName || t('explorer.files')), items: itemsText }) : null}
      </div>
      <div aria-live="polite" aria-atomic="true" className="flex min-w-0 items-center gap-2">
        {folderReady && (
          <>
            <span>{visibleItemsText}</span>
            {selectedText !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-foreground">{selectedText}</span>
              </>
            )}
          </>
        )}
      </div>
      <span className="flex-1" />
      <span className="max-[800px]:hidden">{t(SORTED[view.sort])}</span>
      {workspace && (
        <>
          <span aria-hidden="true" className="max-[800px]:hidden">
            ·
          </span>
          <span>
            {t('explorer.status.workspace_files', { count: num(workspace.document_count) })}
            <Capable cap="files.workspaceSize">
              {workspace.total_size_bytes != null && t('explorer.status.workspace_size', { size: formatFileSize(num(workspace.total_size_bytes)) })}
            </Capable>
          </span>
        </>
      )}
    </div>
  )
}
