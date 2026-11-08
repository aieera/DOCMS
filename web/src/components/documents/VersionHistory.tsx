import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAppMutation } from '@/hooks/useAppMutation'
import { AlertTriangle, Lock, Upload } from 'lucide-react'

import { getVersions, restoreVersion } from '@/api/documents'
import { Skeleton } from '@/components/ui/Skeleton'
import { isManagerRole } from '@/components/viewer/document/ViewerContext'
import { useUpload } from '@/hooks/useUpload'
import { formatNumber } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import { newestRedactedNumber } from '@/lib/redactedCopy'
import { wormDay } from '@/lib/worm'
import { Button } from '@/components/ui/shadcn/button'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { useAuthStore } from '@/store/authStore'
import type { Version } from '@/types/api'

import { VersionRow } from './VersionRow'

type VersionHistoryProps = {
  documentId: string
  /** A held document refuses new versions and restores: both buttons answer with the hold's reason. */
  legalHold?: boolean
  /** The date a WORM lock runs to, while it binds: the server refuses both the same way. */
  wormUntil?: string | null
}

// Restoring a version older than the newest redacted copy makes its unredacted content current for
// everyone, and the server does not stop it yet (DEF-14). Until it does, Restore there is offered
// only to an owner, admin or compliance officer, after a confirm that says so (B-C1).
export function VersionHistory({ documentId, legalHold = false, wormUntil = null }: VersionHistoryProps) {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const { uploadVersion } = useUpload()
  const fileInput = useRef<HTMLInputElement>(null)
  const manager = isManagerRole(useAuthStore((s) => s.user?.role))
  // The version a manager asked to restore from before a redaction, waiting for the confirm.
  const [unredacted, setUnredacted] = useState<Version | null>(null)

  // Wave 5 pattern 3: getVersions throws UnknownListShapeError on
  // malformed responses (was silently returning []), so this consumer
  // renders an isError branch — without it the throw routes here as
  // `data === undefined` and the surface looks identical to "doc with
  // no versions", which was the silent-fail bug we fixed at the source.
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['versions', documentId],
    // The list draws its own error card with a retry, so the client's generic toast stays off.
    queryFn: () => getVersions(documentId, { suppressErrorToast: true }),
  })

  // The call reports its own failure (one toast), so the client's generic one stays off.
  const restore = useAppMutation({
    mutationFn: ({ versionId }: { versionId: string; n: number }) =>
      restoreVersion(documentId, versionId, { suppressErrorToast: true }),
    onSuccess: (_, { n }) => {
      notify.success(t('explorer.versions.restored', { n: formatNumber(n) }))
      void qc.invalidateQueries({ queryKey: ['versions', documentId] })
      void qc.invalidateQueries({ queryKey: ['document', documentId] })
      void qc.invalidateQueries({ queryKey: ['documents'] })
    },
    defaultErrorMessage: t('explorer.versions.restore_failed'),
  })

  const lockNote = wormUntil ? t('explorer.versions.worm_blocked', { date: wormDay(wormUntil) }) : null

  /** True when a hold or a lock refuses a new version or a restore, and says so. */
  const refused = () => {
    if (legalHold) notify.info(t('explorer.block.legal_hold', { count: 1 }))
    else if (lockNote) notify.info(lockNote)
    return legalHold || lockNote !== null
  }

  const runRestore = (v: Version) => restore.mutate({ versionId: v.id, n: v.version_number })

  const onUploadClick = () => {
    if (!refused()) fileInput.current?.click()
  }

  if (isLoading) return <div className="space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div>

  if (isError) {
    return (
      <div className="flex items-start gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
        <div className="flex-1">
          <p className="font-medium text-destructive">{t('explorer.versions.load_failed')}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('explorer.versions.load_failed_hint')}</p>
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => void refetch()}
            data-testid="versions-retry"
          >
            {t('actions.retry')}
          </Button>
        </div>
      </div>
    )
  }

  const versions = data ?? []
  const latest = versions.reduce((max, v) => Math.max(max, Number(v.version_number)), 0)
  const redactedAt = newestRedactedNumber(versions)
  const beforeRedaction = (v: Version) => redactedAt !== null && Number(v.version_number) < redactedAt

  const onRestore = (v: Version) => {
    if (refused()) return
    if (beforeRedaction(v)) setUnredacted(v)
    else runRestore(v)
  }

  return (
    <div className="flex flex-col">
      <div>
        {versions.map((v) => (
          <VersionRow
            key={v.id}
            version={v}
            documentId={documentId}
            isCurrent={Number(v.version_number) === latest}
            restorable={manager || !beforeRedaction(v)}
            restoring={restore.isPending && restore.variables?.versionId === v.id}
            restoreBusy={restore.isPending}
            onRestore={() => onRestore(v)}
          />
        ))}
      </div>
      <input
        ref={fileInput}
        type="file"
        className="hidden"
        tabIndex={-1}
        aria-label={t('explorer.versions.upload')}
        data-testid="version-upload-input"
        onChange={(e) => {
          const file = e.target.files?.[0]
          // Cleared so choosing the same file again still fires a change.
          e.target.value = ''
          if (file) void uploadVersion(file, documentId)
        }}
      />
      <Button variant="outline" size="sm" className="mt-3 w-full" onClick={onUploadClick}>
        <Upload aria-hidden />
        {t('explorer.versions.upload')}
      </Button>
      {lockNote && (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground" data-testid="versions-worm-note">
          <Lock aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
          {lockNote}
        </p>
      )}
      <ConfirmDialog
        open={unredacted !== null}
        onOpenChange={(open) => {
          if (!open) setUnredacted(null)
        }}
        title={t('explorer.versions.unredacted_title')}
        description={t('explorer.versions.unredacted_text', { n: formatNumber(unredacted?.version_number ?? 0) })}
        confirmLabel={t('explorer.versions.restore')}
        destructive
        onConfirm={() => {
          if (unredacted) runRestore(unredacted)
          setUnredacted(null)
        }}
      />
    </div>
  )
}
