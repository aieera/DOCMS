import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { useRenameFolder } from '@/hooks/useFolders'
import { readErrorMessage } from '@/api/client'
import { notify } from '@/lib/notify'
import type { Folder } from '@/types/api'

interface Props {
  folder: Folder
  open: boolean
  onOpenChange: (o: boolean) => void
}

/**
 * Renames a folder. One dialog for every way in: the folder's own menus, and the explorer's
 * command bar, context menu and F2.
 */
export function RenameFolderDialog({ folder, open, onOpenChange }: Props) {
  // Mounted only while open, so each opening starts from the folder's current name and a name typed
  // before a Cancel is gone: the initializer is enough, no prop-sync effect needed.
  if (!open) return null
  return <RenameFolderBody folder={folder} onClose={() => onOpenChange(false)} />
}

function RenameFolderBody({ folder, onClose }: { folder: Folder; onClose: () => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState(folder.name)
  // The failure handler is the hook's, not `mutate`'s: react-query runs both, so a per-call one
  // would raise a second toast beside the hook's default.
  const rename = useRenameFolder({ onError: (err) => notify.error(readErrorMessage(err) ?? t('explorer.rename.failed')) })

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const n = name.trim()
    if (!n) { notify.error(t('explorer.rename.required')); return }
    rename.mutate(
      { folderId: folder.id, name: n },
      { onSuccess: () => { notify.success(t('explorer.rename.done')); onClose() } },
    )
  }

  return (
    // Esc, the overlay and the X ask through here: not while the rename is in flight, or the dialog
    // would close on a request it can no longer report. Its own close after success is `onClose`.
    <Dialog open onOpenChange={(o) => { if (!o && !rename.isPending) onClose() }} title={t('explorer.rename.title')} description={t('explorer.rename.description')}>
      <form onSubmit={submit} className="space-y-4">
        {/* `dir="auto"` only once there is text: an empty field follows the page, so the caret and the placeholder sit at the page's edge (SP2 rule). */}
        <Input label={t('explorer.rename.name_label')} value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={120} dir={name ? 'auto' : undefined} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={rename.isPending}>{t('actions.cancel')}</Button>
          <Button type="submit" loading={rename.isPending} disabled={rename.isPending}>{t('explorer.rename.submit')}</Button>
        </div>
      </form>
    </Dialog>
  )
}
