// DashboardUploadDialog — the dashboard's real upload entry point.
//
// The dashboard has no workspace context, so this dialog asks for one:
// pick file(s) → workspace (required) → folder (optional, workspace root
// by default). AI filing suggestions ride the existing
// FilingSuggestionPanel (predicted folder + tags with toggles); the
// resulting FilingDecision goes to useUpload, which applies folder/tags
// to CreateDocument AND records the training feedback — this dialog
// never calls sendFilingFeedback itself (double-send).
//
// Multi-file batches: prediction runs for the FIRST file only (spec:
// one destination per batch); remaining files get their tags later from
// the async auto-tag pipeline.
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Loader2, Upload as UploadIcon, X } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Trans, useTranslation } from 'react-i18next'

import { getWorkspaces } from '@/api/workspaces'
import { getFolderChoices } from '@/lib/folderChoices'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/shadcn/button'
import { LabeledSelect } from '@/components/ui/shadcn/select'
import { useUpload } from '@/hooks/useUpload'
import { isolate } from '@/lib/bidi'
import { useUploadStore } from '@/store/uploadStore'
import { FilingSuggestionPanel, type FilingDecision } from './FilingSuggestionPanel'

// The folder picker's value for "the workspace root" (an item value cannot be empty).
const ROOT_FOLDER = '__workspace_root__'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  // Files dropped onto the dashboard Upload card before the dialog
  // opened — pre-loads the picker so the drop gesture "just works".
  initialFiles?: File[]
  // Preselects the Workspace picker while the dialog is open (the Workspaces
  // page's empty-workspace "Upload"). Applied only if it names a workspace in
  // the loaded list; an unknown id leaves the placeholder selected, and the
  // user's own pick always wins over it.
  initialWorkspaceId?: string
}

export function DashboardUploadDialog({ open, onOpenChange, initialFiles, initialWorkspaceId }: Props) {
  const navigate = useNavigate()
  const { t } = useTranslation('common')
  const [files, setFiles] = useState<File[]>(initialFiles ?? [])

  // The dialog stays mounted with open=false; a drop on the dashboard
  // card supplies initialFiles at the moment it opens, so sync then.
  useEffect(() => {
    if (open && initialFiles && initialFiles.length > 0) setFiles(initialFiles)
  }, [open, initialFiles])
  // The user's own pick; null until they choose one.
  const [pickedWorkspaceId, setPickedWorkspaceId] = useState<string | null>(null)
  const [folderId, setFolderId] = useState('')
  const [decision, setDecision] = useState<FilingDecision | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const qc = useQueryClient()

  const workspacesQ = useQuery({
    queryKey: ['workspaces'],
    queryFn: getWorkspaces,
    enabled: open,
    staleTime: 60_000,
  })

  // Derived, not an effect: `initialWorkspaceId` counts only once the loaded
  // list contains it. The select's placeholder option is `disabled`, so a
  // controlled value that matches no option would make React show the first
  // enabled workspace while the state still said '' (and Upload stayed
  // disabled) - an unknown id must leave the placeholder alone. A pick the
  // user made always wins, whenever it was made; closing clears it (reset).
  const preselectedWorkspaceId =
    open && initialWorkspaceId && workspacesQ.data?.some((w) => w.id === initialWorkspaceId)
      ? initialWorkspaceId
      : ''
  const workspaceId = pickedWorkspaceId ?? preselectedWorkspaceId

  const foldersQ = useQuery({
    queryKey: ['folders', workspaceId],
    queryFn: () => getFolderChoices(workspaceId),
    enabled: open && !!workspaceId,
    staleTime: 60_000,
  })

  const { uploadFiles } = useUpload(workspaceId || undefined, folderId || undefined)

  const reset = () => {
    setFiles([])
    setPickedWorkspaceId(null)
    setFolderId('')
    setDecision(null)
  }

  const close = (v: boolean) => {
    if (!v) reset()
    onOpenChange(v)
  }

  // A manual folder pick beats the AI-suggested folder: useUpload lets
  // decision.finalFolderId override its folderId param only while
  // folderAccepted is true, so flip it off when the user chose a
  // different folder themselves.
  const effectiveDecision = useMemo(() => {
    if (!decision) return null
    if (folderId && folderId !== decision.predictedFolderId) {
      return { ...decision, folderAccepted: false }
    }
    return decision
  }, [decision, folderId])

  const canSubmit = files.length > 0 && !!workspaceId && !submitting

  const submit = async () => {
    if (!canSubmit) return
    setSubmitting(true)
    try {
      const decisions = effectiveDecision
        ? files.map((_, i) => (i === 0 ? effectiveDecision : null))
        : undefined
      // Snapshot the tray BEFORE upload so we can tell this batch's
      // items apart from anything already sitting in the global upload
      // store (an earlier batch, a drag-drop upload elsewhere, etc.).
      // Imperative getState() reads — a subscription here would
      // re-render the dialog on every progress tick.
      const before = new Set(useUploadStore.getState().uploads.keys())
      await uploadFiles(files, decisions)
      // The workspace grid the user lands on next should show the new
      // docs without a manual refresh.
      qc.invalidateQueries({ queryKey: ['documents'] })

      // Only claim success when something in THIS batch actually
      // uploaded. uploadFiles already toasts per-file failures, but
      // closing with an unconditional "Upload complete" — even when
      // every file failed — is exactly the dishonest-UI defect this
      // phase removes. useUpload's addUpload/setStatus write into this
      // same store (UploadProgress.tsx reads it the same way), so no
      // new query/mutation is needed to know what happened.
      const after = useUploadStore.getState().uploads
      const batchItems = Array.from(after.entries())
        .filter(([id]) => !before.has(id))
        .map(([, item]) => item)
      const completedCount = batchItems.filter((i) => i.status === 'completed').length
      const failedCount = batchItems.filter((i) => i.status === 'failed').length

      if (completedCount > 0) {
        // Land the user somewhere instead of just closing the dialog —
        // the destination is whatever workspace/folder they picked above.
        const destWorkspaceId = workspaceId
        const destFolderId = folderId || undefined
        const message =
          failedCount > 0
            ? t('upload.partial', '{{done}} of {{total}} uploaded', {
                done: completedCount,
                total: batchItems.length,
              })
            : t('upload.done', 'Upload complete')
        toast.success(message, {
          action: {
            label: t('upload.view', 'View'),
            onClick: () =>
              navigate({
                to: '/workspaces/$workspaceId',
                params: { workspaceId: destWorkspaceId },
                search: { folder: destFolderId },
              }),
          },
        })
      }
      // Per-file failures already surfaced their own toast.error inside
      // uploadFiles — nothing further to say when nothing completed.
      close(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close} title={t('upload.dialog_title')} size="lg">
      <div className="space-y-4">
        {/* File picker */}
        <label
          className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border bg-muted/30 p-8 text-center text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:bg-muted/50"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            const dropped = Array.from(e.dataTransfer.files ?? [])
            if (dropped.length > 0) setFiles(dropped)
          }}
        >
          <UploadIcon className="h-6 w-6" aria-hidden />
          <span>
            <Trans
              i18nKey="upload.dialog_drop"
              ns="common"
              components={{ strong: <span className="font-medium text-foreground" /> }}
            />
          </span>
          <input
            type="file"
            multiple
            className="sr-only"
            data-testid="dashboard-upload-input"
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
          />
        </label>

        {files.length > 0 && (
          <ul className="space-y-1 text-sm" data-testid="dashboard-upload-files">
            {files.map((f) => (
              <li key={f.name} className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-3 py-1.5">
                <span dir="auto" className="min-w-0 truncate">{f.name}</span>
                <button
                  type="button"
                  aria-label={t('upload.dialog_remove_file', { name: isolate(f.name) })}
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => setFiles((cur) => cur.filter((x) => x !== f))}
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* Destination. The shared Select, not a native <select> (QA 2026-11-04 #17). */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="dash-upload-workspace" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t('upload.dialog_workspace')}
            </label>
            <LabeledSelect
              id="dash-upload-workspace"
              value={workspaceId}
              onValueChange={(v) => {
                setPickedWorkspaceId(v)
                setFolderId('')
              }}
              options={(workspacesQ.data ?? []).map((w) => ({ value: w.id, label: w.name }))}
              placeholder={
                workspacesQ.isLoading ? t('upload.dialog_workspace_loading') : t('upload.dialog_workspace_placeholder')
              }
            />
            {workspacesQ.data?.length === 0 && (
              <p className="text-xs text-muted-foreground">{t('upload.dialog_no_workspaces')}</p>
            )}
          </div>
          <div className="space-y-1">
            <label htmlFor="dash-upload-folder" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t('upload.dialog_folder')} <span className="font-normal normal-case">{t('upload.dialog_optional')}</span>
            </label>
            <LabeledSelect
              id="dash-upload-folder"
              // Radix items cannot have an empty value, so the workspace root is a sentinel here.
              value={folderId || ROOT_FOLDER}
              onValueChange={(v) => setFolderId(v === ROOT_FOLDER ? '' : v)}
              options={[
                {
                  value: ROOT_FOLDER,
                  label:
                    decision?.folderAccepted && decision.finalFolderId
                      ? t('upload.dialog_folder_root_ai')
                      : t('upload.dialog_folder_root'),
                },
                ...(foldersQ.data ?? []).map((f) => ({ value: f.id, label: f.name })),
              ]}
              disabled={!workspaceId}
            />
          </div>
        </div>

        {/* AI filing suggestions for the first file of the batch. */}
        {files[0] && workspaceId && (
          <FilingSuggestionPanel
            filename={files[0].name}
            mimeType={files[0].type || 'application/octet-stream'}
            workspaceId={workspaceId}
            onChange={setDecision}
          />
        )}

        <p className="text-xs text-muted-foreground">{t('upload.dialog_ai_note')}</p>

        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={() => close(false)} disabled={submitting}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={submit} disabled={!canSubmit} data-testid="dashboard-upload-submit">
            {submitting ? <Loader2 className="me-1.5 h-4 w-4 animate-spin" aria-hidden /> : null}
            {t('upload.dialog_submit')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
