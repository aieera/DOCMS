import { useId, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Folder, FolderOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/shadcn/button'
import { Skeleton } from '@/components/ui/Skeleton'
import { num } from '@/components/explorer/explorerItem'
import { useSortedFolders } from '@/components/explorer/folderTreeShared'
import { useCopyDocument, useMoveDocument } from '@/hooks/useDocuments'
import { invalidateFolderCaches, useTopLevelFolders } from '@/hooks/useFolders'
import { invalidateDocuments } from '@/hooks/queryInvalidation'
import { getFolders, getWorkspace, updateFolder } from '@/api/workspaces'
import { moveDocument } from '@/api/documents'
import { readErrorMessage } from '@/api/client'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { firstReason } from '@/lib/firstReason'
import { formatNumber } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import { runBatched } from '@/lib/runBatched'
import type { Folder as FolderType } from '@/types/api'

// A batch of moves runs this many calls at a time.
const CONCURRENCY = 5
// Each call of a batch leaves its failure to the one summary toast the dialog raises.
const SILENT = { suppressErrorToast: true }
const NO_IDS: string[] = []

interface Props {
  open: boolean
  onOpenChange: (o: boolean) => void
  // The document of a single move or copy. Optional: a bulk move and a folder-only move pass none
  // (an empty string means none as well).
  documentId?: string
  workspaceId: string
  currentFolderId?: string
  // mode controls the verb + endpoint. 'move' is the legacy default;
  // 'copy' calls /documents/{id}/copy and creates a new row in the
  // target folder. The picker UI is identical for both — only the
  // submit button label, mutation, and the disabledId-vs-no-disable
  // rule differ (a copy back to the current folder is still legal,
  // it just produces a clone). Defaults to 'move' for back-compat.
  mode?: 'move' | 'copy'
  // documentIds and/or folderIds, when set, switch the dialog to a bulk move: every document and
  // every folder is moved to the chosen folder (mode is forced to 'move'). documentId is ignored
  // in that case. onDone fires after the dialog's own bulk move completes.
  documentIds?: string[]
  folderIds?: string[]
  // Picker mode: Submit hands the chosen folder to onMove and closes; the caller does the move
  // (the explorer hides the items, runs the batch and offers Undo). A rejection keeps the dialog
  // open. Nothing is moved by the dialog itself.
  onMove?: (targetFolderId: string) => void | Promise<void>
  onDone?: () => void
  // Runs when the dialog has closed and focus is about to return to its opener; preventDefault takes
  // focus over (the explorer re-homes it when the opener is one of the items it has just hidden).
  onCloseAutoFocus?: (event: Event) => void
}

// Why a folder row cannot be picked. 'moving' also keeps the row closed: the folder is on its way
// elsewhere, so nothing inside it is a place to move it to.
type Refusal = 'current' | 'moving'

// Picker walks the folder tree lazily — each expanded folder fires a
// separate query keyed by parentId, mirroring FolderTree's pattern.
function FolderRow({
  folder,
  workspaceId,
  depth,
  selectedId,
  onSelect,
  refusals,
}: {
  folder: FolderType
  workspaceId: string
  depth: number
  selectedId?: string
  onSelect: (id: string) => void
  refusals: ReadonlyMap<string, Refusal>
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const refusal = refusals.get(folder.id)
  const disabled = refusal !== undefined
  // A folder that is moving stays closed. The current folder is merely refused as a target, and
  // opens: what is inside it is a fine place to move to.
  const canOpen = num(folder.child_folder_count ?? folder.children_count) > 0 && refusal !== 'moving'
  const isOpen = expanded && canOpen
  const children = useQuery({
    queryKey: ['folders', workspaceId, folder.id],
    queryFn: () => getFolders(workspaceId, folder.id),
    enabled: isOpen,
  })

  const selected = selectedId === folder.id
  // Why the row cannot be picked, said to everyone: shown beside the name and announced with it.
  const hintId = useId()
  const hint =
    refusal === 'current' ? t('explorer.move.current')
    : refusal === 'moving' ? t('explorer.move.moving_hint')
    : null
  const name = isolate(folder.name)

  return (
    <div>
      <div
        className={cn(
          'flex items-center gap-1 rounded-md px-2 py-1 text-sm',
          selected && 'bg-[var(--color-accent)] text-[var(--color-primary)] font-medium',
          !disabled && 'cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800',
          // Dimmed, but not under keyboard focus: the wrapper's opacity would also dim the focus ring
          // of the row's button, which must be drawn at full strength. `has-[:focus-visible]`, not
          // `focus-within`: a mouse click on the row's chevron focuses it too, and must not un-dim the row.
          disabled && 'opacity-50 has-[:focus-visible]:opacity-100',
        )}
        style={{ paddingInlineStart: `${depth * 16 + 8}px` }}
        onClick={() => { if (!disabled) onSelect(folder.id) }}
        data-testid={`move-picker-folder-${folder.id}`}
      >
        {canOpen ? (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setExpanded((v) => !v) }}
            className="rounded p-0.5 hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-slate-700"
            aria-expanded={isOpen}
            aria-label={isOpen ? t('explorer.move.collapse', { name }) : t('explorer.move.expand', { name })}
          >
            <ChevronRight aria-hidden="true" className={cn('h-3.5 w-3.5 transition-transform', isOpen ? 'rotate-90' : 'rtl:-scale-x-100')} />
          </button>
        ) : (
          <span className="inline-block w-4" />
        )}
        {/* The row's keyboard target: Enter or Space click it, and the click reaches the row above.
            aria-disabled, not disabled, so a refused row stays reachable and says why. */}
        <button
          type="button"
          className="flex min-w-0 items-center gap-1 rounded-sm text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-pressed={selected}
          aria-disabled={disabled || undefined}
          aria-describedby={hint ? hintId : undefined}
        >
          {isOpen ? <FolderOpen aria-hidden="true" className="h-4 w-4 shrink-0" /> : <Folder aria-hidden="true" className="h-4 w-4 shrink-0" />}
          <span className="truncate" dir="auto">{folder.name}</span>
        </button>
        {hint && <span id={hintId} className="ms-auto ps-2 text-xs text-muted-foreground">{hint}</span>}
      </div>
      {isOpen && (
        children.isLoading ? (
          <div className="ps-8 py-1"><Skeleton className="h-4 w-32" /></div>
        ) : children.data?.length ? (
          children.data.map((c) => (
            <FolderRow
              key={c.id}
              folder={c}
              workspaceId={workspaceId}
              depth={depth + 1}
              selectedId={selectedId}
              onSelect={onSelect}
              refusals={refusals}
            />
          ))
        ) : null
      )}
    </div>
  )
}

export function MoveDocumentDialog({
  open, onOpenChange, documentId, workspaceId, currentFolderId, mode = 'move',
  documentIds, folderIds, onMove, onDone, onCloseAutoFocus,
}: Props) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<string | undefined>(undefined)
  // True while the dialog's own batch runs, or while it waits for onMove.
  const [busy, setBusy] = useState(false)
  const move = useMoveDocument()
  const copy = useCopyDocument()
  const qc = useQueryClient()
  const documents = documentIds ?? NO_IDS
  const folders = folderIds ?? NO_IDS
  const isBulk = documents.length > 0 || folders.length > 0
  const isCopy = mode === 'copy' && !isBulk // bulk is move-only
  const pending = busy || (isCopy ? copy.isPending : move.isPending)

  // One top level, as the explorer shows it: a row for the level itself, which is the root folder
  // under the workspace's name, and every folder on it beneath. The row has nothing to open.
  const top = useTopLevelFolders(workspaceId, { enabled: open && !!workspaceId })
  const topFolders = useSortedFolders(top.folders)
  const workspace = useQuery({
    queryKey: ['workspace', workspaceId],
    queryFn: () => getWorkspace(workspaceId, { suppressErrorToast: true }),
    enabled: open && !!workspaceId,
    staleTime: 60_000,
  })
  const levelRow = top.rootFolder && {
    ...top.rootFolder,
    name: workspace.data?.name || t('explorer.files'),
    child_folder_count: 0,
    children_count: 0,
  }

  // The targets that cannot work. Move can't target the current folder (would be a no-op); Copy
  // CAN (it produces a same-folder duplicate). Each folder that is moving is refused too, and also
  // cannot be opened. Later entries win.
  const refusals = new Map<string, Refusal>()
  if (!isCopy && currentFolderId) refusals.set(currentFolderId, 'current')
  for (const id of folders) refusals.set(id, 'moving')

  const hasSubject = isBulk || !!documentId || !!onMove
  const canSubmit = !pending && hasSubject && !!selected && !refusals.has(selected)

  // A new opening starts with nothing picked.
  const finalize = () => {
    onOpenChange(false)
    setSelected(undefined)
  }
  // Escape, the overlay and the X ask through here: not while a move is in flight, or the dialog
  // would close on a batch it can no longer report. (`finalize` is the dialog's own way out.)
  const handleOpenChange = (o: boolean) => {
    if (!o && pending) return
    if (o) onOpenChange(true)
    else finalize()
  }

  // Picker mode: the caller moves; the dialog waits for it so it can say when it could not.
  const submitPicked = async (target: string) => {
    setBusy(true)
    try {
      await onMove?.(target)
    } catch (e) {
      notify.error(readErrorMessage(e) ?? t('explorer.move.failed'))
      return
    } finally {
      setBusy(false)
    }
    finalize()
  }

  // Documents and folders in one batch, five at a time, one summary toast whatever happens.
  const submitBatch = async (target: string) => {
    setBusy(true)
    const reason = firstReason()
    const subjects = [
      ...documents.map((id) => ({ id, isFolder: false })),
      ...folders.map((id) => ({ id, isFolder: true })),
    ]
    const results = await runBatched(
      subjects,
      async ({ id, isFolder }) => {
        try {
          if (isFolder) await updateFolder(id, { new_parent_folder_id: target }, SILENT)
          else await moveDocument(id, target, SILENT)
        } catch (e) {
          reason.note(e)
          throw e
        }
      },
      { concurrency: CONCURRENCY },
    )
    setBusy(false)
    const ok = results.filter((r) => r.ok).length
    const failed = subjects.length - ok
    if (failed === 0) {
      notify.success(t('explorer.toast.moved', { count: ok }))
    } else {
      const message = t('explorer.toast.move_partial', {
        ok: formatNumber(ok),
        total: formatNumber(subjects.length),
        failed: formatNumber(failed),
      })
      if (reason.value) notify.error(message, { description: reason.value })
      else notify.error(message)
    }
    // What moved changes the document lists and both folders' counts; a moved folder also changes
    // the folder details and the explorer's crumbs. Refreshed whatever the outcome: a partial
    // failure still moved something.
    void invalidateDocuments(qc, { workspaceId, folderId: currentFolderId })
    // Each document's own record too: the viewer reads its folder from it (C-M-7).
    for (const id of documents) void qc.invalidateQueries({ queryKey: ['document', id] })
    if (folders.length > 0) void invalidateFolderCaches(qc)
    onDone?.()
    finalize()
  }

  const submit = () => {
    if (!canSubmit || !selected) return
    if (onMove) {
      void submitPicked(selected)
      return
    }
    if (isBulk) {
      void submitBatch(selected)
      return
    }
    if (!documentId) return
    if (isCopy) {
      copy.mutate(
        { id: documentId, folderId: selected },
        {
          onSuccess: () => {
            toast.success(t('explorer.move.copied'))
            finalize()
          },
        },
      )
    } else {
      move.mutate(
        { id: documentId, folderId: selected },
        {
          onSuccess: () => {
            // The document's own record: the viewer's Close and Back link to its folder, and the
            // next Move starts from it (C-M-7). The hook refreshes the lists.
            void qc.invalidateQueries({ queryKey: ['document', documentId] })
            toast.success(t('explorer.move.moved_one_doc'))
            finalize()
          },
        },
      )
    }
  }

  const title = isBulk
    ? t('explorer.move.title', { count: documents.length + folders.length })
    : isCopy ? t('explorer.move.copy_title') : t('explorer.move.move_title')
  const submitLabel = isCopy ? t('explorer.move.copy') : t('selection.move')

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} title={title} size="md" onCloseAutoFocus={onCloseAutoFocus}>
      <div className="space-y-4">
        <div
          className="max-h-80 overflow-y-auto rounded-md border border-border bg-background p-2"
          data-testid="move-picker-tree"
        >
          {top.isLoading ? (
            <div className="space-y-1 px-2 py-1">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-32" />
            </div>
          ) : top.isError ? (
            <p className="px-2 py-2 text-sm text-destructive">{t('explorer.move.load_failed')}</p>
          ) : levelRow ? (
            [levelRow, ...topFolders].map((f, i) => (
              <FolderRow
                key={f.id}
                folder={f}
                workspaceId={workspaceId}
                depth={i === 0 ? 0 : 1}
                selectedId={selected}
                onSelect={setSelected}
                refusals={refusals}
              />
            ))
          ) : (
            <p className="px-2 py-2 text-xs text-muted-foreground">{t('explorer.move.no_folders')}</p>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => handleOpenChange(false)}
            disabled={pending}
          >
            {t('actions.cancel')}
          </Button>
          <Button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            loading={pending}
            data-testid={`${isCopy ? 'copy' : 'move'}-document-submit`}
          >
            {submitLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
