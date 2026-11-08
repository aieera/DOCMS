import { ScanEye } from 'lucide-react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'

import { DocumentActionsMenu, type ExtraAction } from '@/components/documents/DocumentActionsMenu'
import { commandState, type ExplorerCommand } from '@/components/explorer/commandMatrix'
import type { ExplorerItem } from '@/components/explorer/explorerItem'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { FolderActionsMenu } from '@/components/folders/FolderActionsMenu'

/** The explorer command behind each menu item that has one, by the item's key. Folder "access" is the explorer's "share". */
const DOCUMENT_COMMANDS: Record<string, ExplorerCommand> = { rename: 'rename', move: 'move', download: 'download', share: 'share', delete: 'delete' }
const FOLDER_COMMANDS: Record<string, ExplorerCommand> = { rename: 'rename', access: 'share', delete: 'delete' }

/** The menu items whose command is off for `items`: the command bar disables them, the menu leaves them out. */
function offItems(commands: Record<string, ExplorerCommand>, items: ExplorerItem[], ctx: { manage: boolean; hasRoot: boolean }): string[] {
  return Object.keys(commands).filter((key) => !commandState(commands[key], items, ctx).enabled)
}

/**
 * The secondary-click menu of a row or a tile: the document menu for a file (with Quick look beside
 * the usual actions), the folder menu for a folder (Open for everyone; the rest for managers).
 * `children` is the element itself and must forward its props and ref to a DOM element (a `<tr>`, a
 * tile): the menus wrap it in no element of their own, so a row can sit directly in a table body.
 * It should be focusable, so that when the menu closes, or a dialog opened from it does, focus
 * returns to it.
 *
 * Rename, Move, Share (a folder's Manage access), Download and Delete are the explorer's commands:
 * they go through `actions.run` on what the menu is for (the whole selection when the row is part of
 * it, else the row alone), so the command matrix, batching, Undo, the one summary toast and the
 * focus after a removal all apply exactly as they do from the command bar. An item whose command is
 * off for those items (Rename on two files) is not offered, as the bar disables it.
 */
export function ItemContextMenu({ item, children }: { item: ExplorerItem; children: ReactElement }) {
  const { t } = useTranslation('common')
  const { manage, data, selection, actions, openItem, quickLook } = useExplorer()
  const onOpen = () => openItem(item)

  // The secondary click selects an unselected row alone before the menu opens, so this is what the menu acts on.
  const targets = selection.selected.has(item.key) ? selection.selectedItems : [item]
  const onCommand = (cmd: ExplorerCommand) => actions.run(cmd, targets)
  const ctx = { manage, hasRoot: data.cwdId !== null }

  if (item.kind === 'folder') {
    return (
      <FolderActionsMenu
        folder={item.folder}
        variant="context"
        canManage={manage}
        onOpen={onOpen}
        onCommand={onCommand}
        hideActions={offItems(FOLDER_COMMANDS, targets, ctx)}
      >
        {children}
      </FolderActionsMenu>
    )
  }

  const quickLookAction: ExtraAction = {
    key: 'quick-look',
    label: t('explorer.cmd.quick_look'),
    icon: <ScanEye className="h-4 w-4" />,
    onSelect: () => quickLook(item.id),
  }
  return (
    <DocumentActionsMenu
      doc={item.doc}
      variant="context"
      onOpen={onOpen}
      onCommand={onCommand}
      hideActions={offItems(DOCUMENT_COMMANDS, targets, ctx)}
      extraActions={[quickLookAction]}
    >
      {children}
    </DocumentActionsMenu>
  )
}
