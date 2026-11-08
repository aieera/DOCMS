import { useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { readErrorMessage } from '@/api/client'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { useUpdateWorkspace } from '@/hooks/useWorkspaces'
import { isolate } from '@/lib/bidi'
import { notify } from '@/lib/notify'

// The description is carried only to be sent back with the new name (see RenameForm).
type RenameTarget = { id: string; name: string; description?: string }

export type RenameWorkspaceDialogProps = {
  /** The workspace being renamed; `null` keeps the dialog closed. */
  workspace: RenameTarget | null
  onOpenChange: (open: boolean) => void
}

/**
 * Renames a workspace: the dialog edits the name only (description, members and
 * the rest are in the settings dialog) and sends it with the workspace's current
 * description, since a body without one would clear it (BB-211). The list refreshes
 * through `useUpdateWorkspace`'s own invalidation. A server refusal is toasted
 * here, with the server's reason when it gave one, and the dialog stays open on
 * the typed name so it can be fixed.
 */
export function RenameWorkspaceDialog({ workspace, onOpenChange }: RenameWorkspaceDialogProps) {
  const { t } = useTranslation('common')
  // Closing sets `workspace` to null while the dialog is still fading out; keep
  // the last one so the form does not empty under the animation. (Adjusting state
  // while rendering, compared by value because a caller may pass a fresh literal.)
  const [shown, setShown] = useState<RenameTarget | null>(workspace)
  if (
    workspace &&
    (workspace.id !== shown?.id || workspace.name !== shown.name || workspace.description !== shown.description)
  ) {
    setShown(workspace)
  }
  // Which workspace the dialog targets right now, for a rename that answers late.
  const targetId = useRef<string | null>(workspace?.id ?? null)
  useEffect(() => {
    targetId.current = workspace?.id ?? null
  }, [workspace?.id])

  return (
    <Dialog open={workspace !== null} onOpenChange={onOpenChange} title={t('workspaces.rename_title')}>
      {/* Radix unmounts the content once closed, so each opening starts a fresh form. */}
      {shown && (
        <RenameForm key={shown.id} workspace={shown} targetId={targetId} onOpenChange={onOpenChange} />
      )}
    </Dialog>
  )
}

function RenameForm({
  workspace,
  targetId,
  onOpenChange,
}: {
  workspace: RenameTarget
  targetId: RefObject<string | null>
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation('common')
  const [name, setName] = useState(workspace.name)
  // Hook-level, so it also speaks for a rename whose dialog was closed before the answer came.
  const update = useUpdateWorkspace({
    onError: (e) => notify.error(readErrorMessage(e) ?? t('workspaces.update_error')),
  })
  const trimmed = name.trim()
  // Empty or unchanged is nothing to save.
  const canSave = trimmed !== '' && trimmed !== workspace.name && !update.isPending

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!canSave) return
        // mutateAsync, not mutate's per-call callbacks: those are dropped when
        // the dialog is closed (Esc) before the answer arrives, and the toast
        // belongs to the rename whatever happened to the dialog. The dialog is
        // closed only if it still targets this workspace: by then it may be open
        // for another one, which a late answer must not close.
        //
        // The description goes back with the name. UpdateWorkspaceRequest.description
        // is a plain proto3 string, so a body without it reaches the repo as "" and
        // wipes the stored description (BB-211).
        update.mutateAsync({ id: workspace.id, input: { name: trimmed, description: workspace.description ?? '' } }).then(
          () => {
            notify.success(t('workspaces.renamed', { name: isolate(trimmed) }))
            if (targetId.current === workspace.id) onOpenChange(false)
          },
          () => {
            // The hook's onError has already toasted the reason.
          },
        )
      }}
      className="space-y-4"
    >
      <Input
        label={t('workspaces.name_label')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        dir="auto"
        autoComplete="off"
        autoFocus
        maxLength={120}
      />
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={update.isPending}>
          {t('actions.cancel')}
        </Button>
        <Button type="submit" loading={update.isPending} disabled={!canSave}>
          {t('actions.save')}
        </Button>
      </div>
    </form>
  )
}
