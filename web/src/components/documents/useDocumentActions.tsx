import { useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  Download, Pencil, FolderInput, Share2, Trash2, Copy, ListTodo, ShieldCheck, Eye, Lock,
} from 'lucide-react'

import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import type { KebabItem } from '@/components/ui/KebabMenu'

import { useDeleteDocument } from '@/hooks/useDocuments'
import { readErrorMessage } from '@/api/client'
import { afterMenuClose } from '@/lib/afterMenuClose'
import { isolate } from '@/lib/bidi'
import { downloadLatest } from '@/lib/download'
import { isLegalHold } from '@/lib/lifecycle'
import { wormDay, wormLockedUntil } from '@/lib/worm'
import { pruneSeparators } from '@/lib/menuItems'

import { RenameDocumentDialog } from './RenameDocumentDialog'
import { MoveDocumentDialog } from './MoveDocumentDialog'
import { ShareDialog } from './ShareDialog'
import { ProtectShareDialog } from './ProtectShareDialog'
import { TaskCreateDialog } from '@/components/tasks/TaskCreateDialog'
import { ManageAccessDialog } from './ManageAccessDialog'

import type { Document } from '@/types/api'

/**
 * The menu items that are commands of a host with a command layer of its own (the files explorer):
 * what `onCommand` is called with.
 */
export type DocumentMenuCommand = 'rename' | 'move' | 'download' | 'share' | 'delete'

/**
 * One action of a document, in the shape `KebabMenu` renders (`id`, `label`, `icon`, `onSelect`,
 * `destructive`, `disabled`, `description`, `separatorBefore`) plus two fields of this hook's own:
 * - `iconNode`: an icon that is not a `LucideIcon` (a surface's extra action brings its own).
 *   A renderer draws `icon` when there is one and `iconNode` otherwise.
 * - `opensDialog`: the action opens a dialog or an overlay. The hook has already wrapped such an
 *   item's `onSelect` in `afterMenuClose`, so a renderer calls `onSelect` as it is and must not
 *   wrap it a second time. On an extra passed in, it defaults to true; pass `false` for an action
 *   that opens neither (a navigation, a toggle), which then runs at once.
 */
export type DocumentActionItem = KebabItem & {
  iconNode?: ReactNode
  opensDialog?: boolean
}

export interface UseDocumentActionsOptions {
  /**
   * Opens the document viewer. When provided, an "Open" item is added to the top of the list so
   * users have a discoverable single-action way to open a file (the card itself only opens on
   * double-click).
   */
  onOpen?: () => void
  /**
   * Hands the items that stand for a host command (`DocumentMenuCommand`: rename, move, download,
   * share, delete) to the host instead of opening this hook's own dialog or running its own call.
   * The host decides what runs, on which items, and whether a rule blocks it, so a legal-hold hint
   * is the host's to give (these items carry none of their own). Left out, every item runs on its
   * own, as it does on a card and on the document page. The other items (copy, protect, task,
   * manage access, and the extras) keep their dialogs either way.
   */
  onCommand?: (cmd: DocumentMenuCommand) => void
  /** Items to add after the core actions, before the delete group. */
  extraActions?: DocumentActionItem[]
  /**
   * Item ids to leave out. Used by surfaces that already offer the action as a dedicated control
   * (the viewer's header has a labelled Download button, so it hides the menu's duplicate).
   */
  hideActions?: readonly string[]
  /**
   * Called once this hook's own delete has landed (the document is in the Trash), for a surface that
   * shows the document itself and must leave it: the viewer goes to the folder, Quick look closes.
   * Not called when the delete fails, nor for a host that answers delete itself (`onCommand`).
   */
  onDeleted?: () => void
  /**
   * The date a WORM lock runs to, for a surface that reads the lock itself and knows better than
   * the document it was handed (the viewer, right after a lock); null is "not locked". Left out,
   * the document's own `worm_retain_until` decides.
   */
  wormUntil?: string | null
}

type Entry =
  | { kind: 'action'; item: DocumentActionItem }
  | { kind: 'separator'; id: string }

/**
 * The actions of one document and the dialogs they open: the one source of what a document's
 * kebab, its secondary-click menu and the viewer's More menu offer, so the surfaces cannot drift.
 *
 * `items` come back in menu order, ready to render: separators are `separatorBefore` flags
 * (computed after `hideActions`, so none leads, trails or doubles), dialog items already wait for
 * the menu to finish closing, and an item that the document's state forbids is `disabled` with the
 * reason in `description`. `dialogs` holds every dialog the items can open, and the caller must
 * render it beside the menu.
 */
export function useDocumentActions(
  doc: Document,
  { onOpen, onCommand, extraActions, hideActions, onDeleted, wormUntil }: UseDocumentActionsOptions = {},
): { items: DocumentActionItem[]; dialogs: ReactNode } {
  const [renameOpen, setRenameOpen] = useState(false)
  const [moveOpen, setMoveOpen] = useState(false)
  const [copyOpen, setCopyOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [protectOpen, setProtectOpen] = useState(false)
  const [taskOpen, setTaskOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [manageAccessOpen, setManageAccessOpen] = useState(false)
  const del = useDeleteDocument({ workspaceId: doc.workspace_id, folderId: doc.folder_id })
  const qc = useQueryClient()
  const { t } = useTranslation('common')

  // `silent`: this reports the no-content answer and a failure itself, once, so the client's own
  // toasts (the 403, 423 and 5xx ones) are kept out.
  const onDownload = async () => {
    try {
      if (!(await downloadLatest(doc.id, { silent: true }))) toast.error(t('explorer.menu.no_content'))
    } catch (err) { toast.error(readErrorMessage(err) ?? t('explorer.menu.download_failed')) }
  }

  // Backend enforces legal-hold restrictions via IsLegalHoldBlocked in
  // services/document/internal/model/lifecycle.go. Delete and move are
  // blocked; update_title (rename) is explicitly allowed. The state arrives
  // as the proto enum (LIFECYCLE_STATE_LEGAL_HOLD) as often as the short form.
  const isOnHold = isLegalHold(doc.lifecycle_state)

  // A host command (`onCommand`) is the host's to answer, hold included; its own dialog or call otherwise.
  const hostOr = (cmd: DocumentMenuCommand, own: () => void) => (onCommand ? () => onCommand(cmd) : own)
  // A held item is disabled and says why. It has no `onSelect`: nothing can run it by accident.
  const held = (hint: string): Pick<DocumentActionItem, 'disabled' | 'description'> | null =>
    isOnHold ? { disabled: true, description: hint } : null

  // A WORM lock refuses Delete and nothing else in this list (blockedByWORM). A legal hold says more.
  const lockedUntil = wormUntil === undefined ? wormLockedUntil(doc.worm_retain_until) : wormUntil
  const lockedDelete = lockedUntil
    ? { disabled: true, description: t('explorer.menu.worm_delete', { date: wormDay(lockedUntil) }) }
    : null

  const core: Entry[] = [
    ...(onOpen
      ? ([
          { kind: 'action', item: { id: 'open', label: t('explorer.menu.open'), icon: Eye, onSelect: onOpen } },
          { kind: 'separator', id: 'sep-open' },
        ] as Entry[])
      : []),
    { kind: 'action', item: { id: 'rename', label: t('explorer.menu.rename'), icon: Pencil, onSelect: hostOr('rename', () => setRenameOpen(true)), opensDialog: true } },
    holdable({ id: 'move', label: t('explorer.menu.move'), icon: FolderInput, run: hostOr('move', () => setMoveOpen(true)), hold: onCommand ? null : held(t('explorer.menu.hold_move')) }),
    // Copy is the one holdable item a host never answers, so its hold is always its own.
    holdable({ id: 'copy', label: t('explorer.menu.copy'), icon: Copy, run: () => setCopyOpen(true), hold: held(t('explorer.menu.hold_copy')) }),
    { kind: 'action', item: { id: 'download', label: t('explorer.menu.download'), icon: Download, onSelect: hostOr('download', () => { void onDownload() }) } },
    { kind: 'action', item: { id: 'share', label: t('explorer.menu.share'), icon: Share2, onSelect: hostOr('share', () => setShareOpen(true)), opensDialog: true } },
    { kind: 'action', item: { id: 'protect-share', label: t('explorer.menu.protect_share'), icon: Lock, onSelect: () => setProtectOpen(true), opensDialog: true } },
    { kind: 'action', item: { id: 'add-to-task', label: t('explorer.menu.add_to_task'), icon: ListTodo, onSelect: () => setTaskOpen(true), opensDialog: true } },
    { kind: 'action', item: { id: 'manage-access', label: t('explorer.menu.manage_access'), icon: ShieldCheck, onSelect: () => setManageAccessOpen(true), opensDialog: true } },
    ...(extraActions ?? []).map((item): Entry => ({ kind: 'action', item: { ...item, opensDialog: item.opensDialog ?? true } })),
    { kind: 'separator', id: 'sep' },
    holdable({
      id: 'delete', label: t('actions.delete'), icon: Trash2, run: hostOr('delete', () => setConfirmDelete(true)),
      hold: onCommand ? null : (held(t('explorer.menu.hold_delete')) ?? lockedDelete), destructive: true,
    }),
  ]

  const hidden = new Set(hideActions ?? [])
  const kept = pruneSeparators(
    hidden.size === 0
      ? core
      : core.filter((e) => e.kind === 'separator' || !hidden.has(e.item.id)),
  )

  // A separator becomes the next item's `separatorBefore`. pruneSeparators has already dropped the
  // ones that would lead, trail or double, so none of them is left without an item after it.
  const items: DocumentActionItem[] = []
  let ruleBefore = false
  for (const e of kept) {
    if (e.kind === 'separator') { ruleBefore = true; continue }
    // A dialog waits for the menu to hand focus back, so closing the dialog gives it back there
    // (to the kebab, or to the row a context menu was opened on) instead of dropping it on <body>.
    const { onSelect } = e.item
    items.push({
      ...e.item,
      ...(ruleBefore ? { separatorBefore: true } : {}),
      ...(e.item.opensDialog && onSelect ? { onSelect: () => afterMenuClose(onSelect) } : {}),
    })
    ruleBefore = false
  }

  // Every dialog the items open. Rendered by the caller beside its menu, whatever the surface.
  const dialogs = (
    <>
      <RenameDocumentDialog
        open={renameOpen}
        onOpenChange={setRenameOpen}
        documentId={doc.id}
        initialTitle={doc.title}
      />
      <MoveDocumentDialog
        open={moveOpen}
        onOpenChange={setMoveOpen}
        documentId={doc.id}
        workspaceId={doc.workspace_id}
        currentFolderId={doc.folder_id}
        mode="move"
      />
      <MoveDocumentDialog
        open={copyOpen}
        onOpenChange={setCopyOpen}
        documentId={doc.id}
        workspaceId={doc.workspace_id}
        currentFolderId={doc.folder_id}
        mode="copy"
      />
      <ShareDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        documentId={doc.id}
        documentTitle={doc.title}
      />
      <ProtectShareDialog
        open={protectOpen}
        onOpenChange={setProtectOpen}
        documentId={doc.id}
        documentTitle={doc.title}
      />
      <TaskCreateDialog
        open={taskOpen}
        onOpenChange={setTaskOpen}
        defaultDocument={{ document_id: doc.id, title: doc.title }}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('explorer.menu.doc_delete_title')}
        // QA SD-09: the old copy warned "moved to the disposed state.
        // This cannot be undone from the UI" — but the document lands in
        // Trash and restores cleanly from there. Say what actually
        // happens; the genuinely irreversible action (Remove from your
        // trash) carries its own honest warning.
        description={t('explorer.menu.doc_delete_desc', { title: isolate(doc.title) })}
        confirmLabel={t('explorer.menu.doc_delete_confirm')}
        destructive
        loading={del.isPending}
        onConfirm={() =>
          del.mutate(doc.id, {
            onSuccess: () => {
              setConfirmDelete(false)
              onDeleted?.()
              // The document's own query (the viewer's, a pane's) still says it is live.
              void qc.invalidateQueries({ queryKey: ['document', doc.id] })
            },
          })
        }
      />
      <ManageAccessDialog
        open={manageAccessOpen}
        onOpenChange={setManageAccessOpen}
        resourceType="document"
        resourceId={doc.id}
        resourceTitle={doc.title}
        workspaceId={doc.workspace_id}
        folderId={doc.folder_id}
      />
    </>
  )

  return { items, dialogs }
}

// An item that opens a dialog and that a legal hold can block: with a `hold` it is disabled, says
// why and has no `onSelect`; without one it runs (its own dialog, or the host's answer).
function holdable({ id, label, icon, run, hold, destructive }: {
  id: string
  label: string
  icon: DocumentActionItem['icon']
  run: () => void
  hold: Pick<DocumentActionItem, 'disabled' | 'description'> | null
  destructive?: boolean
}): Entry {
  const item: DocumentActionItem = { id, label, icon, opensDialog: true, ...(destructive ? { destructive } : {}) }
  return { kind: 'action', item: hold ? { ...item, ...hold } : { ...item, onSelect: run } }
}
