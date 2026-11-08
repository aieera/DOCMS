import { EyeOff, FolderOpen, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { KebabMenu, type KebabItem } from '@/components/ui/KebabMenu'
import { Button } from '@/components/ui/shadcn/button'
import { afterMenuClose } from '@/lib/afterMenuClose'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import type { TrashRow } from '@/lib/trashRows'

/**
 * What a row's controls ask of the page. `restore` acts at once; the other two only
 * ASK (`requestDelete` opens the typed confirm, `requestRemove` the plain one): the
 * page owns the dialogs, so one dialog serves a row and the selection bar alike.
 */
export type TrashRowHandlers = {
  restore(row: TrashRow): void
  requestDelete(row: TrashRow): void
  requestRemove(row: TrashRow): void
}

interface TrashRowActionsProps {
  row: TrashRow
  /** Owners and admins. They delete for good; everyone else can only remove from their own trash. */
  canManage: boolean
  /**
   * An action is running on this row: the controls wait for it. They are `aria-disabled`
   * and ignore activation, never natively `disabled`, so the one that has keyboard focus
   * keeps it until the row leaves (see `useTrashFocus`), as the Tasks controls do.
   */
  busy: boolean
  handlers: TrashRowHandlers
}

/**
 * The end cell of a Trash row, in the order the reader meets it: Restore (text),
 * the trash icon button, and (admins) a kebab: Remove from my trash on their own uncleared
 * documents, Open workspace on a folder cohort.
 *
 * The icon button is the viewer's authority in a sentence: an admin deletes for
 * good, a member only removes the item from their own trash (which erases nothing,
 * so it never says "forever"). A folder cohort that has no restore scope (a legacy
 * folder) has no Restore; deleting stays available.
 */
export function TrashRowActions({ row, canManage, busy, handlers }: TrashRowActionsProps) {
  const { t } = useTranslation('common')
  const name = isolate(row.name)
  const folder = row.kind === 'folder'

  // The dimmed look the disabled attribute used to give. Opacity and cursor only: the
  // halo of a focused button must stay visible while it waits (WCAG 2.4.7).
  const dim = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50'

  const trashLabel = canManage ? t('trash.delete_named', { name }) : t('trash.remove_named', { name })
  const trashTestId = canManage
    ? folder
      ? `trash-folder-purge-${row.id}`
      : `trash-purge-${row.id}`
    : `trash-remove-${row.id}`

  // An admin's own deletions that they have not cleared sit in the per-user trash too,
  // so "Remove from my trash" applies to them (it hides the row from that list only).
  const canRemove = canManage && !folder && row.mine && !row.userCleared
  // A folder cohort has no per-user trash to clear itself from, so the menu it shares with the
  // document rows holds the one thing that does apply: the workspace it came from (QA #20).
  const canOpenWorkspace = canManage && folder && row.workspaceId !== ''
  const showKebab = canRemove || canOpenWorkspace
  const kebabItems: KebabItem[] = [
    ...(canOpenWorkspace
      ? [
          {
            id: 'workspace',
            label: t('trash.open_workspace'),
            icon: FolderOpen,
            to: '/workspaces/$workspaceId',
            params: { workspaceId: row.workspaceId },
          },
        ]
      : []),
    ...(canRemove
      ? [
          {
            id: 'remove',
            label: t('my_trash.clear'),
            icon: EyeOff,
            disabled: busy,
            // The confirm records what has focus as its opener: wait until the menu has
            // handed focus back to the kebab, so closing the dialog returns there.
            onSelect: () => afterMenuClose(() => handlers.requestRemove(row)),
          },
        ]
      : []),
  ]

  return (
    <div className="flex items-center justify-end gap-1">
      {row.restorable && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={dim}
          aria-disabled={busy || undefined}
          aria-label={t('trash.restore_named', { name })}
          data-testid={folder ? `trash-folder-restore-${row.id}` : `trash-restore-${row.id}`}
          onClick={() => {
            if (busy) return
            handlers.restore(row)
          }}
        >
          {t('trash.restore')}
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn('text-destructive hover:bg-destructive/10 hover:text-destructive', dim)}
        aria-disabled={busy || undefined}
        aria-label={trashLabel}
        title={trashLabel}
        data-testid={trashTestId}
        onClick={() => {
          if (busy) return
          if (canManage) handlers.requestDelete(row)
          else handlers.requestRemove(row)
        }}
      >
        <Trash2 aria-hidden="true" />
      </Button>
      {showKebab && (
        <KebabMenu
          label={t('trash.row_more', { name })}
          items={kebabItems}
          size="sm"
          data-testid={`trash-menu-${row.id}`}
        />
      )}
      {/* An administrator's rows share one column: without a kebab the row keeps its width,
          so Restore and the trash button do not sit further along than on the rows that have one. */}
      {canManage && !showKebab && (
        <span aria-hidden="true" className="inline-block h-8 w-8 shrink-0" data-testid={`trash-menu-spacer-${row.id}`} />
      )}
    </div>
  )
}
