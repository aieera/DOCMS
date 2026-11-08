import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { readErrorMessage } from '@/api/client'
import { createWorkspace } from '@/api/workspaces'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { useAppMutation } from '@/hooks/useAppMutation'
import { isolate } from '@/lib/bidi'
import { notify } from '@/lib/notify'

export type CreateWorkspaceDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function CreateWorkspaceDialog({ open, onOpenChange }: CreateWorkspaceDialogProps) {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [touched, setTouched] = useState(false)
  const trimmed = name.trim()

  const mut = useAppMutation({
    mutationFn: () => createWorkspace(trimmed, description.trim() || undefined),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['workspaces'] })
      notify.success(t('workspaces.created', { name: isolate(trimmed) }))
      setName('')
      setDescription('')
      setTouched(false)
      onOpenChange(false)
    },
    onError: (e: unknown) => {
      notify.error(readErrorMessage(e) ?? t('workspaces.create_error'))
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('workspaces.new')}
      description={t('workspaces.new_desc')}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          setTouched(true)
          if (!trimmed) return
          mut.mutate()
        }}
        className="space-y-4"
      >
        <Input
          label={t('workspaces.name_label')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('workspaces.name_placeholder')}
          // Validated inline rather than by a toast fired from the far
          // corner of the screen, and the submit stays disabled while the
          // name is empty, matching the New-folder dialog.
          onBlur={() => setTouched(true)}
          error={touched && !trimmed ? t('workspaces.name_required') : undefined}
          autoFocus
          // Follows what is typed. While empty it must not: an empty `dir=auto` field resolves to
          // LTR, which puts an Arabic placeholder on the wrong side (SearchInput's rule).
          dir={name ? 'auto' : undefined}
          maxLength={120}
        />
        <Input
          label={t('workspaces.desc_label')}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t('workspaces.desc_placeholder')}
          dir={description ? 'auto' : undefined}
          maxLength={280}
        />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={mut.isPending}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={mut.isPending} disabled={mut.isPending || !trimmed}>
            {t('workspaces.create_submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
