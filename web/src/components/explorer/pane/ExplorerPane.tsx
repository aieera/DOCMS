import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { FilePane, type FileTab } from '@/components/explorer/pane/FilePane'
import { FolderPane } from '@/components/explorer/pane/FolderPane'
import { MultiPane } from '@/components/explorer/pane/MultiPane'
import { InspectorPane } from '@/components/ui/InspectorPane'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/shadcn/sheet'
import { Skeleton } from '@/components/ui/Skeleton'

// The explorer's details pane (spec §4.4): it picks what to say about the selection. Nothing
// selected: the open folder (or the workspace). One folder: that folder. One file: its preview,
// details, activity and versions. Several: how many, how big, and what can be done with them.
//
// The file pane's active tab is held here, not in `FilePane` (deviation 16): the pane is a
// different component in every other mode, so a tab kept in `FilePane` would be lost whenever
// the selection passed through a folder or nothing, where the spec has it survive moves of the
// selection between files and reset only when another folder is opened.
//
// Every mode is the `Details` landmark: `FilePane` brings its own `InspectorPane`, and the folder
// pane, the multi-selection pane, the skeleton and the empty pane of a folder that cannot be
// opened are wrapped in one here.

export function ExplorerPane() {
  const { t } = useTranslation('common')
  const { data, selection, paneRef } = useExplorer()

  // The tab goes back to Details when another folder is opened (`cwdId` changes): state adjusted
  // while rendering, so no frame draws the old folder's tab.
  const [tab, setTab] = useState<FileTab>('details')
  const [tabFolder, setTabFolder] = useState(data.cwdId)
  if (tabFolder !== data.cwdId) {
    setTabFolder(data.cwdId)
    setTab('details')
  }

  // The selection in full (`selectedItems` is not narrowed to the items a move is hiding), the list
  // `actions.run` acts on: the pane's count and size are those of what its buttons do.
  const items = selection.selectedItems
  const only = items.length === 1 ? items[0] : null

  const details = (children?: ReactNode) => (
    <InspectorPane aria-label={t('explorer.details')} width={340}>
      {children}
    </InspectorPane>
  )

  // The pane waits for the open FOLDER, not for its list: the folder's own facts (its name, the folder
  // lists, no failure to find out about) decide what it can say, whereas the file list loading, or
  // reloading for a new sort or search, changes none of them and must not take the selection's pane
  // away (a file pane would lose its state with it).
  //
  // Some folders and workspaces never get a name to wait for: the folder that cannot be opened, the
  // workspace that is forbidden or missing, and a read that failed with something unclassified (a
  // server error once its retries are spent: `data.error`). They are settled, and say nothing; a
  // skeleton there would be permanent.
  const unreadable = data.workspaceFailure !== null || data.folderFailure !== null || (data.cwdName === '' && data.error != null)
  const folderReady = data.workspaceFailure !== null || (data.folderSettled && !data.isFoldersLoading && (unreadable || data.cwdName !== ''))

  let pane: ReactNode
  if (!folderReady) {
    // A folder is opening: no stale contents, a preview block and three lines.
    pane = details(
      <div aria-busy="true" data-testid="explorer-pane-loading" className="flex flex-col gap-4 p-4">
        <Skeleton className="h-44 rounded-[10px]" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-5 w-3/5" />
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="h-4 w-4/5" />
        </div>
      </div>,
    )
  } else if (only?.kind === 'file') {
    pane = <FilePane doc={only.doc} tab={tab} onTabChange={setTab} />
  } else if (only?.kind === 'folder') {
    pane = details(<FolderPane folder={only.folder} isCwd={false} />)
  } else if (items.length > 1) {
    pane = details(<MultiPane items={items} />)
  } else if (unreadable) {
    // The open folder could not be opened (the list says why), or the workspace could not be read:
    // there is nothing to describe, and the workspace's own details would be the wrong ones.
    pane = details()
  } else {
    pane = details(<FolderPane folder={data.folder ?? null} isCwd />)
  }

  // `display: contents`: the wrapper only gives Alt+Enter a node to look into for the pane's first control.
  return (
    <div ref={paneRef} className="contents">
      {pane}
    </div>
  )
}

/**
 * The pane on a phone (≤640px, QA #10): the same pane in a sheet that comes up from the bottom,
 * named "Details", at most 85% of the screen high. The pane fills what is left under the title band
 * (`min-h-0 flex-1`), so its own scroller scrolls, the file pane's tab band sticky as beside the
 * list. Its top border is dropped: the title band already draws one.
 */
export function ExplorerPaneSheet({ open, onOpenChange }: { open: boolean; onOpenChange(open: boolean): void }) {
  const { t } = useTranslation('common')
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" padded={false} aria-describedby={undefined} className="flex max-h-[85dvh] flex-col gap-0 rounded-t-[14px]">
        <div className="flex h-14 shrink-0 items-center border-b ps-4 pe-14">
          <SheetTitle className="text-base">{t('explorer.details')}</SheetTitle>
        </div>
        <div className="flex min-h-0 flex-1 flex-col [&_aside]:min-h-0 [&_aside]:flex-1 [&_aside]:border-t-0">
          <ExplorerPane />
        </div>
      </SheetContent>
    </Sheet>
  )
}
