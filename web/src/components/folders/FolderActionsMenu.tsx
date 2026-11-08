import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { MoreHorizontal, FolderOpen, Pencil, ShieldCheck, Lock, Unlock, Trash2 } from 'lucide-react'

import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
} from '@/components/ui/shadcn/dropdown-menu'
import {
  ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem, ContextMenuSeparator,
} from '@/components/ui/shadcn/context-menu'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { Button } from '@/components/ui/shadcn/button'

import { useDeleteFolder, useSetFolderVisibility } from '@/hooks/useFolders'
import { ManageFolderAccessDialog } from '@/components/folders/ManageFolderAccessDialog'
import { RenameFolderDialog } from '@/components/folders/RenameFolderDialog'
import { readErrorMessage } from '@/api/client'
import { afterMenuClose } from '@/lib/afterMenuClose'
import { isolate } from '@/lib/bidi'
import { pruneSeparators } from '@/lib/menuItems'
import type { Folder } from '@/types/api'

/**
 * The menu items that are commands of a host with a command layer of its own (the files explorer):
 * what `onCommand` is called with. Manage access is the explorer's "share" of a folder.
 */
export type FolderMenuCommand = 'rename' | 'share' | 'delete'

interface BaseProps {
  folder: Folder
  canManage: boolean
  /** Opens the folder. Without it the menu has no Open item. */
  onOpen?: () => void
  /**
   * Hands the items that stand for a host command (`FolderMenuCommand`: rename, manage access as
   * share, delete) to the host instead of opening this menu's own dialog. The host decides what runs,
   * on which items, and whether a rule blocks it. Left out, every item runs on its own. Make
   * private / shared has no host command and keeps its own call either way.
   */
  onCommand?: (cmd: FolderMenuCommand) => void
  /**
   * Item keys to omit: `open | rename | access | visibility | delete`. Used by surfaces that
   * already offer an action as a control of their own (the command bar has Rename and Delete).
   */
  hideActions?: string[]
}

/**
 * Where the menu shows up:
 * - 'inline' renders the trigger on its own, in flow — for the command bar and rows. It renders
 *   nothing when no item is left.
 * - 'context' renders only the secondary-click menu around `children`, which must be one element that
 *   forwards its props and ref (a `<tr>`, a tile): no trigger, no wrapper element of its own, so it
 *   can sit inside a table body.
 */
type Props = BaseProps & (
  | { variant: 'context'; children: ReactNode }
  | { variant: 'inline'; children?: undefined }
)

type Item =
  | {
      kind: 'action'
      key: string
      label: string
      icon: ReactNode
      onSelect: () => void
      destructive?: boolean
      /**
       * The item opens a dialog. It runs through `afterMenuClose`, so the dialog opens once the
       * menu has handed focus back and gives it there when it closes.
       */
      opensDialog?: boolean
    }
  | { kind: 'separator'; key: string }

/**
 * Right-click context menu + ⋯ dropdown for a folder tile — the folder
 * analogue of DocumentActionsMenu. Self-contained: owns its rename /
 * manage-access / delete dialogs and the folder mutation hooks.
 */
export function FolderActionsMenu({
  folder, canManage, onOpen, onCommand, children, variant, hideActions,
}: Props) {
  const [renameOpen, setRenameOpen] = useState(false)
  const [accessOpen, setAccessOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const { t } = useTranslation('common')
  // The failure handler is the hook's, not `mutate`'s: react-query runs both, so a per-call one
  // would raise a second toast beside the hook's default. A folder that still holds something has
  // its own sentence; any other failure says the server's reason.
  const del = useDeleteFolder({
    onError: (e) => {
      const msg = readErrorMessage(e) ?? ''
      toast.error(msg.includes('not empty') ? t('explorer.menu.folder_not_empty') : (msg || t('explorer.menu.folder_delete_failed')))
    },
  })
  const setVis = useSetFolderVisibility()
  const isPrivate = folder.visibility === 'private'

  const toggleVisibility = () => {
    // A failure is the hook's own toast (the server's reason): a second one here would say it twice.
    setVis.mutate(
      { folderId: folder.id, visibility: isPrivate ? 'shared' : 'private' },
      { onSuccess: () => toast.success(isPrivate ? t('explorer.pane.visibility_shared') : t('explorer.pane.visibility_private')) },
    )
  }

  // A host command (`onCommand`) is the host's to answer; its own dialog otherwise.
  const hostOr = (cmd: FolderMenuCommand, own: () => void) => (onCommand ? () => onCommand(cmd) : own)

  const allItems: Item[] = [
    ...(onOpen
      ? ([{ kind: 'action', key: 'open', label: t('explorer.menu.open'), icon: <FolderOpen className="h-4 w-4" />, onSelect: onOpen }] as Item[])
      : []),
    ...(canManage
      ? ([
          { kind: 'action', key: 'rename', label: t('explorer.menu.rename'), icon: <Pencil className="h-4 w-4" />, onSelect: hostOr('rename', () => setRenameOpen(true)), opensDialog: true },
          { kind: 'action', key: 'access', label: t('explorer.menu.manage_access'), icon: <ShieldCheck className="h-4 w-4" />, onSelect: hostOr('share', () => setAccessOpen(true)), opensDialog: true },
          {
            kind: 'action', key: 'visibility',
            label: isPrivate ? t('explorer.menu.make_shared') : t('explorer.menu.make_private'),
            icon: isPrivate ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />,
            onSelect: toggleVisibility,
          },
          { kind: 'separator', key: 'sep' },
          { kind: 'action', key: 'delete', label: t('actions.delete'), icon: <Trash2 className="h-4 w-4" />, onSelect: hostOr('delete', () => setConfirmDelete(true)), destructive: true, opensDialog: true },
        ] as Item[])
      : []),
  ]
  const hidden = new Set(hideActions ?? [])
  const items = pruneSeparators(
    hidden.size === 0 ? allItems : allItems.filter((it) => it.kind === 'separator' || !hidden.has(it.key)),
  )

  // A dialog waits for the menu to hand focus back, so closing the dialog gives it back there (to
  // the kebab, or to the row a context menu was opened on) instead of dropping it on <body>.
  const handleSelect = (it: Extract<Item, { kind: 'action' }>) => {
    if (it.opensDialog) afterMenuClose(it.onSelect)
    else it.onSelect()
  }

  const renderItems = (Cmp: typeof ContextMenuItem | typeof DropdownMenuItem, Sep: typeof ContextMenuSeparator | typeof DropdownMenuSeparator) =>
    items.map((it) => it.kind === 'separator'
      ? <Sep key={it.key} />
      : (
        <Cmp
          key={it.key}
          onSelect={() => handleSelect(it)}
          className={it.destructive ? 'text-destructive focus:text-destructive' : ''}
          data-testid={`folder-action-${it.key}`}
        >
          {it.icon}<span>{it.label}</span>
        </Cmp>
      ))

  const dropdown = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          // The KebabMenu look: 32px, muted horizontal ellipsis.
          size="icon-sm"
          className="text-muted-foreground"
          onClick={(e) => { e.preventDefault(); e.stopPropagation() }}
          aria-label={t('explorer.menu.folder_actions')}
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {renderItems(DropdownMenuItem, DropdownMenuSeparator)}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const dialogs = (
    <>
      <RenameFolderDialog folder={folder} open={renameOpen} onOpenChange={setRenameOpen} />

      <ManageFolderAccessDialog open={accessOpen} onOpenChange={setAccessOpen} folder={folder} />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('explorer.menu.folder_delete_title')}
        description={t('explorer.menu.folder_delete_desc', { name: isolate(folder.name) })}
        confirmLabel={t('actions.delete')}
        destructive
        loading={del.isPending}
        onConfirm={() =>
          del.mutate(folder.id, {
            onSuccess: () => { toast.success(t('explorer.menu.folder_deleted')); setConfirmDelete(false) },
          })
        }
      />
    </>
  )

  // Nothing to offer: nothing to open, so nothing to draw.
  if (items.length === 0) return variant === 'inline' ? null : <>{children}</>

  if (variant === 'inline') {
    return (
      <>
        {dropdown}
        {dialogs}
      </>
    )
  }

  // The explorer's rows and tiles: the context menu around the element it was given, and the
  // dialogs beside it. No wrapper element, so a <tr> can sit directly in a <tbody>.
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent data-testid="folder-context-menu">
          {renderItems(ContextMenuItem, ContextMenuSeparator)}
        </ContextMenuContent>
      </ContextMenu>
      {dialogs}
    </>
  )
}
