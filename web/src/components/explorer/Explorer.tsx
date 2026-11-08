import { useEffect, useInsertionEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { DndContext, DragOverlay, pointerWithin, type Active, type Announcements, type Over } from '@dnd-kit/core'
import { useTranslation } from 'react-i18next'

import { AddressBar } from '@/components/explorer/AddressBar'
import { CommandBar } from '@/components/explorer/CommandBar'
import { DragOverlayContent, type DragData, type DropData } from '@/components/explorer/dnd'
import { DropOverlay } from '@/components/explorer/DropOverlay'
import { useExplorer, type ExplorerContextValue } from '@/components/explorer/ExplorerProvider'
import { FileDetailsList } from '@/components/explorer/FileDetailsList'
import { FileTiles } from '@/components/explorer/FileTiles'
import { FolderTree } from '@/components/explorer/FolderTree'
import { EmptyFolder, FolderUnavailable, NoMatch } from '@/components/explorer/ListStates'
import { ExplorerPane, ExplorerPaneSheet } from '@/components/explorer/pane/ExplorerPane'
import { StatusBar } from '@/components/explorer/StatusBar'
import { ErrorState } from '@/components/ui/ErrorState'
import { useDesktopDrop } from '@/hooks/explorer/useDesktopDrop'
import { dropVerdict, type DropVerdict } from '@/hooks/explorer/useExplorerDnd'
import { useExplorerKeyboard } from '@/hooks/explorer/useExplorerKeyboard'
import { COMPACT_QUERY, useMediaQuery } from '@/hooks/useMediaQuery'
import { isolate } from '@/lib/bidi'
import { notify } from '@/lib/notify'

// The explorer card (spec §3.2): the address bar, the command bar, the body (folder tree, the list
// and the details pane), the status bar, and everything that works across them: the DndContext for
// moves, the desktop-drop zone and its overlay, and the keyboard model on the list region. It takes
// no props: it reads the one `ExplorerProvider` above it, which the route mounts.

/**
 * What a click on the list's bare background is not: an item, a control, an open menu, the table's
 * header, or the footer's chrome (`data-list-chrome`: "Load more files", "Loading more…"). Only a
 * click on none of these clears the selection.
 */
const NOT_BACKGROUND = '[data-explorer-key], button, a, input, [role="menu"], thead, [data-list-chrome], [data-item-control]'

/**
 * dnd-kit's live region, in the app's language and with the NAMES of the items and folders (its
 * default reads the raw ids: "Picked up draggable item doc:7f3…"). Pointer drags only: the sensor
 * has no keyboard path (Move is the keyboard way). The object keeps its identity for as long as the
 * language does; the handlers read the latest drag, selection and folders when an event arrives.
 */
function useDragAnnouncements(): Announcements {
  const { t } = useTranslation('common')
  const { data, selection, dnd, manage } = useExplorer()
  const live = useRef({ data, selection, drag: dnd.activeDrag, manage })
  useInsertionEffect(() => {
    live.current = { data, selection, drag: dnd.activeDrag, manage }
  })

  return useMemo<Announcements>(() => {
    /** What is being dragged: "N items" for a selection, else the item's isolated name. */
    const subject = (active: Active) => {
      const item = active.data.current as DragData | undefined
      const { selection } = live.current
      const count = item && selection.selected.has(item.key) ? selection.selectedItems.length : 1
      return count > 1 ? t('explorer.drag.count', { count }) : isolate(item?.label ?? '')
    }
    /** The folder a target stands for, by name; a folder the page has not listed (deep in the tree) is "this folder". */
    const folderName = (target: DropData) => {
      const { data } = live.current
      const rootId = data.rootFolder?.id
      if (target.root || target.folderId === null || target.folderId === rootId) return isolate(data.workspace?.name || t('explorer.files'))
      const id = target.folderId
      const known = data.folders.find((f) => f.id === id) ?? data.ancestors.find((f) => f.id === id) ?? (data.folder?.id === id ? data.folder : undefined)
      return known ? isolate(known.name) : t('explorer.drag.folder_unknown')
    }
    /** What dropping now would do: the drop's own verdict. A drag the state has not caught up with yet is given the benefit of the doubt. */
    const verdict = (target: DropData): DropVerdict => {
      const { data, drag, manage } = live.current
      return drag ? dropVerdict(drag, target, { rootFolderId: data.rootFolder?.id ?? null, cwdId: data.cwdId, manage }) : 'move'
    }
    const targetOf = (over: Over | null) => (over?.data.current as DropData | undefined) ?? null

    return {
      onDragStart: ({ active }) => t('explorer.drag.announce_start', { name: subject(active) }),
      onDragOver: ({ active, over }) => {
        const target = targetOf(over)
        if (!target) return undefined
        // The wording agrees with nothing: "Over NDAs: 2 items." reads for one item and for many.
        return t(verdict(target) === 'move' ? 'explorer.drag.announce_over' : 'explorer.drag.announce_refused', {
          name: subject(active),
          folder: folderName(target),
        })
      },
      onDragEnd: ({ active, over }) => {
        const target = targetOf(over)
        // A drop that is refused or blocked (legal hold: the drop says why) moved nothing.
        return target && verdict(target) === 'move'
          ? t('explorer.drag.announce_drop', { name: subject(active), folder: folderName(target) })
          : t('explorer.drag.announce_end_none', { name: subject(active) })
      },
      onDragCancel: () => t('explorer.drag.announce_cancel'),
    }
  }, [t])
}

/**
 * The list region's body, in the order of spec §5: a folder that cannot be opened; a list that
 * failed to load; a search with no match; an empty folder; else the list. The two empty states wait
 * for everything that decides "nothing here" (the list is not loading, no later page is waiting, and
 * the folder and its folder lists have answered), so a folder that is still opening, or a page not
 * yet read, never flashes as empty. While that is still being decided the list is drawn in its
 * loading state, so the table's own "No results." is never the answer to a question not yet answered.
 */
function ListBody({ ex }: { ex: ExplorerContextValue }) {
  const { t } = useTranslation('common')
  const { data, search, visibleItems, view, history, writable, openPicker } = ex
  const query = (search.q ?? '').trim()
  const folderName = data.cwdName || ''

  if (data.folderFailure !== null) return <FolderUnavailable kind={data.folderFailure} onRoot={() => history.go(null)} />

  // Only a list with nothing to show is replaced by the error: a refetch or a later page that
  // failed leaves the rows listed (the card toasts it once, and "Load more files" is the retry).
  if (data.error && visibleItems.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col justify-center p-4">
        <ErrorState message={t('explorer.list_error')} onRetry={data.refetch} />
      </div>
    )
  }

  const nothing = visibleItems.length === 0 && !data.isLoading && !data.hasNextPage && data.folderSettled && !data.isFoldersLoading
  if (nothing && query !== '') return <NoMatch query={query} folderName={folderName} onClear={() => view.setQuery('')} />
  if (nothing) return <EmptyFolder folderName={folderName} canUpload={writable} onUpload={openPicker} />

  // No rows, yet not "nothing here": still waiting on the folder. (With a later page to read, the
  // list stays as it is: "Load more files" is the way on.)
  const undecided = visibleItems.length === 0 && !data.hasNextPage
  return view.mode === 'list' ? (
    <FileDetailsList items={visibleItems} loading={undecided} />
  ) : (
    <FileTiles items={visibleItems} loading={undecided} />
  )
}

/**
 * A list that cannot be refreshed or extended, with rows still listed, keeps them; the failure is
 * said once, as a toast. (The data hook's requests have the client's own toast off, so this and
 * the `ErrorState` of an empty list are the only messages: one failure, one message.)
 */
function useListErrorToast(): void {
  const { t } = useTranslation('common')
  const { data, visibleItems } = useExplorer()
  const listed = visibleItems.length > 0
  const reported = useRef<unknown>(null)
  useEffect(() => {
    const error = data.error
    if (!error) {
      reported.current = null
      return
    }
    // Once per failure: a render, or rows coming and going, does not say it again.
    if (!listed || reported.current === error) return
    reported.current = error
    notify.error(t('explorer.list_error'))
  }, [data.error, listed, t])
}

export function Explorer() {
  const { t } = useTranslation('common')
  const ex = useExplorer()
  const { data, selection, view, dnd, listRef, uploadFiles, writable } = ex

  const announcements = useDragAnnouncements()
  useListErrorToast()
  const keyboard = useExplorerKeyboard({ columns: view.mode === 'grid' ? view.columns : 1 })

  // On a phone (≤640px) the pane is a bottom sheet the toggle opens (QA #10), closed on arrival: the
  // stored preference is the wide screen's column, and would otherwise cover the list on every visit.
  const compact = useMediaQuery(COMPACT_QUERY)
  const [paneSheet, setPaneSheet] = useState(false)

  // Files from the desktop go through the provider's one uploader. With nowhere to put them (a
  // workspace or folder that failed, no folder known) the zone shows nothing and uploads nothing.
  const { dragOver, handlers: desktopDrop } = useDesktopDrop(
    (files) => void uploadFiles(files),
    writable && data.cwdId !== null,
    () => notify.info(t('explorer.drop.folders_unsupported')),
  )

  // A click on the list's bare background clears the selection. A dialog or menu opened from a row
  // is a React child of this region (a portal), so its clicks bubble here through the React tree
  // while their DOM nodes are elsewhere: only a click on a node of the region itself counts.
  const clearOnBackground = (e: MouseEvent<HTMLElement>) => {
    const target = e.target
    if (!(target instanceof Element) || !e.currentTarget.contains(target)) return
    if (target.closest(NOT_BACKGROUND)) return
    selection.clear()
  }

  return (
    <DndContext
      sensors={dnd.sensors}
      collisionDetection={pointerWithin}
      onDragStart={dnd.onDragStart}
      onDragEnd={dnd.onDragEnd}
      onDragCancel={dnd.onDragCancel}
      // The sensor is pointer-only: nothing refers to the instructions, so the English default stays out of the page.
      accessibility={{ announcements, screenReaderInstructions: { draggable: '' } }}
    >
      <section
        aria-label={t('explorer.region')}
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] border bg-card shadow-sm max-[900px]:flex-none"
        {...desktopDrop}
      >
        <AddressBar />
        <CommandBar pane={compact ? { open: paneSheet, toggle: () => setPaneSheet((open) => !open) } : undefined} />
        <div className="flex min-h-0 flex-1 max-[900px]:flex-col">
          {/* Up to 1280px the address bar's "Show folders" button opens the same tree in a sheet. */}
          <FolderTree className="hidden min-[1281px]:flex" />
          {/* The keyboard model's home and the target of `focusAfterRemoval(null)`: it takes focus (`-1`) but is no tab stop. */}
          <div
            ref={listRef}
            data-testid="explorer-list"
            tabIndex={-1}
            // A sort or a search reloading in the same folder keeps the previous rows on screen: the region says it is busy.
            aria-busy={data.isReloading || undefined}
            className="flex min-h-0 min-w-0 flex-1 flex-col outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-[900px]:min-h-[420px]"
            onKeyDown={keyboard.onKeyDown}
            onClick={clearOnBackground}
          >
            <ListBody ex={ex} />
          </div>
          {!compact && view.paneOpen && <ExplorerPane />}
        </div>
        <StatusBar />
        {dragOver && <DropOverlay folderName={data.cwdName || t('explorer.files')} />}
      </section>
      {compact && <ExplorerPaneSheet open={paneSheet} onOpenChange={setPaneSheet} />}
      <DragOverlay>{dnd.activeDrag && <DragOverlayContent label={dnd.activeDrag.label} count={dnd.activeDrag.count} />}</DragOverlay>
    </DndContext>
  )
}
