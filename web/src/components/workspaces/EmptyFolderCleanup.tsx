import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { readErrorMessage } from '@/api/client'
import { cleanupEmptyFolders, listEmptyFolders } from '@/api/trash'
import { CleanupBanner } from '@/components/workspaces/CleanupBanner'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { invalidateTrash } from '@/hooks/queryInvalidation'
import { isolateCount } from '@/lib/bidi'
import { can } from '@/lib/capabilities'
import { formatNumber } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import { useAuthStore } from '@/store/authStore'

// EmptyFolderCleanup — "N empty folders in your workspaces. Clean up", for owners and
// administrators. It was a line above the Trash table (QA 2026-11-04 #20: it is about the
// workspaces' folders, not about deleted things), and it is self-contained so a page can drop
// it in: it runs its own dry-run scan, shows the banner when the scan finds something, owns the
// confirm and the cleanup, and renders nothing for anyone else.
//
// The cleanup soft-deletes the folders into the folder trash (restorable, audited). The scan
// is quiet: nobody asked for it, so a failure is "no banner", never a toast. The cleanup is quiet
// too: its failure is reported once, here, not also by the client's generic toast.
//
// Behind `workspaces.emptyFolderCleanup` (BB-214, on since fix/qa-b4): before that fix the service
// listed a workspace's empty Root folder among the empty ones, and the line invited trashing every
// new workspace's Root. Off, it renders nothing and never scans.
export function EmptyFolderCleanup() {
  return can('workspaces.emptyFolderCleanup') ? <EmptyFolderCleanupLine /> : null
}

// Folders created in the last week are left alone: structure someone has just set up is not
// clutter yet. The scan and the cleanup take the same floor, so the count the banner and the
// confirm state is the set the cleanup removes.
const OPTS = { suppressErrorToast: true, olderThanDays: 7 }

function EmptyFolderCleanupLine() {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const role = useAuthStore((s) => s.user?.role)
  // The scan and the cleanup are administrator routes: anyone else would only get a 403.
  const canManage = role === 'owner' || role === 'admin'

  const scan = useQuery({
    queryKey: ['empty-folders-scan'],
    queryFn: () => listEmptyFolders(200, OPTS),
    enabled: canManage,
    staleTime: 60_000,
    retry: false,
  })

  const [open, setOpen] = useState(false)
  // The figure the confirm states, taken when it opens: the scan refetches as soon as the
  // cleanup runs (and when anybody else changes the folders), and reading it live would turn
  // "3 folders" into "0" under the reader's eyes.
  const [counts, setCounts] = useState({ count: 0, truncated: false })
  const confirmed = useRef(false)

  const cleanup = useMutation({
    mutationFn: () => cleanupEmptyFolders(2000, OPTS),
    onSuccess: async (res) => {
      notify.success(
        t('trash.cleaned_up', { count: res.deleted }),
        res.more_remaining ? { description: t('trash.cleanup_more') } : undefined,
      )
      // Close only once the lists have refetched: the banner that opened the dialog leaves
      // with the scan, and a dialog that closed first would hand focus back to a control
      // that is about to disappear (it would end on <body>).
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['empty-folders-scan'] }),
        invalidateTrash(qc),
        qc.invalidateQueries({ queryKey: ['folders'] }),
      ])
      setOpen(false)
    },
    onError: (e: unknown) => notify.error(readErrorMessage(e) ?? t('trash.toast_cleanup_error')),
  })

  if (!canManage) return null

  const count = scan.data?.count ?? 0
  const truncated = scan.data?.truncated ?? false

  // After a confirmed cleanup the banner (the dialog's opener) is gone. Radix would hand focus
  // back to it and drop it on <body>, so land on the page heading instead (made focusable for
  // the purpose, the usual place after a route-level change). An opener that is still here (a
  // failed cleanup) gets its focus back as usual.
  const onCloseAutoFocus = (event: Event) => {
    if (!confirmed.current) return
    confirmed.current = false
    const opener = document.querySelector<HTMLElement>('[data-testid="cleanup-empty-folders"]')
    if (opener?.isConnected) return
    event.preventDefault()
    requestAnimationFrame(() => {
      const heading = document.querySelector<HTMLElement>('main h1, h1')
      if (!heading) return
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1')
      heading.focus({ preventScroll: true })
    })
  }

  return (
    <>
      {count > 0 && (
        <CleanupBanner
          count={count}
          truncated={truncated}
          busy={cleanup.isPending}
          onClean={() => {
            setCounts({ count, truncated })
            setOpen(true)
          }}
        />
      )}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('trash.cleanup_title')}
        description={t('trash.cleanup_desc', {
          count: counts.count,
          figure: isolateCount(formatNumber(counts.count), counts.truncated),
          plus: counts.truncated ? '+' : '',
        })}
        confirmLabel={t('trash.clean_up')}
        loading={cleanup.isPending}
        onConfirm={() => {
          confirmed.current = true
          cleanup.mutate()
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      />
    </>
  )
}
