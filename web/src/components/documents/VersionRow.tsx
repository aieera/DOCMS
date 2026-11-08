import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Check, History, Pencil, RotateCcw, X } from 'lucide-react'

import { setVersionLabel } from '@/api/documents'
import { readErrorMessage } from '@/api/client'
import { useAppMutation } from '@/hooks/useAppMutation'
import { formatDate, formatFileSize, formatNumber } from '@/lib/formatters'
import { Button } from '@/components/ui/shadcn/button'
import { Badge } from '@/components/ui/shadcn/badge'
import type { Version } from '@/types/api'

// One row of VersionHistory — split out so the inline-edit state for the label is per-row
// instead of one giant Map keyed by version id (and so each file stays under 300 lines).
// Restore is offered when `restorable` (an older version the user may restore: VersionHistory
// decides, B-C1); the current version never offers it.
export function VersionRow({
  version,
  documentId,
  isCurrent,
  restorable,
  restoring,
  restoreBusy,
  onRestore,
}: {
  version: Version
  documentId: string
  isCurrent: boolean
  /** An older version this user may restore. */
  restorable: boolean
  /** This row's own restore is running. */
  restoring: boolean
  /** Some row's restore is running: every Restore waits, so two restores never race. */
  restoreBusy: boolean
  onRestore: () => void
}) {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(version.label ?? '')
  const n = formatNumber(version.version_number)

  // The handler below reports the failure (one toast), so the client's generic one stays off.
  const rename = useAppMutation({
    mutationFn: (label: string) => setVersionLabel(documentId, version.id, label, { suppressErrorToast: true }),
    onSuccess: () => {
      toast.success(draft.trim() ? t('explorer.versions.renamed') : t('explorer.versions.label_cleared'))
      qc.invalidateQueries({ queryKey: ['versions', documentId] })
      setEditing(false)
    },
    onError: (e: unknown) => {
      toast.error(readErrorMessage(e) ?? t('explorer.versions.rename_failed'))
    },
  })

  const startEdit = () => {
    setDraft(version.label ?? '')
    setEditing(true)
  }
  const cancelEdit = () => {
    setDraft(version.label ?? '')
    setEditing(false)
  }
  const submit = () => {
    const trimmed = draft.trim()
    // 200-char ceiling mirrors backend (service.SetVersionLabel).
    if (trimmed.length > 200) {
      toast.error(t('explorer.versions.label_too_long'))
      return
    }
    rename.mutate(trimmed)
  }

  return (
    <div className="flex gap-2.5 border-b border-border py-2.5" data-testid={`version-row-${version.id}`}>
      <div aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted">
        <History className="size-3.5 text-muted-foreground" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm leading-5 font-medium">{t('explorer.versions.version', { n })}</span>
          {isCurrent && <Badge size="sm">{t('explorer.versions.current')}</Badge>}
          {editing ? (
            <>
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submit()
                  if (e.key === 'Escape') cancelEdit()
                }}
                placeholder={t('explorer.versions.label_placeholder')}
                aria-label={t('explorer.versions.label_aria')}
                maxLength={200}
                autoFocus
                dir={draft ? 'auto' : undefined}
                className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs"
                data-testid={`version-label-input-${version.id}`}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7"
                onClick={submit}
                loading={rename.isPending}
                disabled={rename.isPending}
                aria-label={t('explorer.versions.label_save')}
                data-testid={`version-label-save-${version.id}`}
              >
                <Check />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7"
                onClick={cancelEdit}
                disabled={rename.isPending}
                aria-label={t('explorer.versions.label_cancel')}
                data-testid={`version-label-cancel-${version.id}`}
              >
                <X />
              </Button>
            </>
          ) : version.label ? (
            <>
              <Badge variant="secondary" size="sm" dir="auto" className="max-w-full" data-testid={`version-label-${version.id}`}>
                <span className="truncate">{version.label}</span>
              </Badge>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-6"
                onClick={startEdit}
                aria-label={t('explorer.versions.label_edit')}
                data-testid={`version-label-edit-${version.id}`}
              >
                <Pencil className="size-3" />
              </Button>
            </>
          ) : (
            <button
              type="button"
              onClick={startEdit}
              className="text-xs text-muted-foreground hover:text-foreground hover:underline"
              data-testid={`version-name-cta-${version.id}`}
            >
              {t('explorer.versions.name_cta')}
            </button>
          )}
        </div>
        <div className="mt-0.5 text-xs leading-4 text-muted-foreground">
          {formatDate(version.created_at)} · {formatFileSize(version.size_bytes)}
          {version.created_by_name && (
            <>
              {' · '}
              <bdi>{version.created_by_name}</bdi>
            </>
          )}
        </div>
        {version.change_summary && (
          <p dir="auto" className="mt-0.5 text-xs leading-4 text-muted-foreground [overflow-wrap:anywhere]">
            {version.change_summary}
          </p>
        )}
      </div>
      {restorable && !isCurrent && !editing && (
        <Button
          variant="ghost"
          className="h-7 shrink-0 gap-1.5 self-start px-2 text-xs"
          onClick={onRestore}
          disabled={restoreBusy}
          loading={restoring}
          aria-label={t('explorer.versions.restore_aria', { n })}
        >
          {!restoring && <RotateCcw aria-hidden className="size-3.5" />}
          {t('explorer.versions.restore')}
        </Button>
      )}
    </div>
  )
}
