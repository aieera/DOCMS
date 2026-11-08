import { useCallback, useInsertionEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { createNote, deleteDocument, moveDocument } from '@/api/documents'
import { readErrorMessage } from '@/api/client'
import { deleteFolder, updateFolder } from '@/api/workspaces'
import { BulkTagDialog } from '@/components/documents/BulkTagDialog'
import { MoveDocumentDialog } from '@/components/documents/MoveDocumentDialog'
import { RenameDocumentDialog } from '@/components/documents/RenameDocumentDialog'
import { ShareDialog } from '@/components/documents/ShareDialog'
import { commandState, type ExplorerCommand } from '@/components/explorer/commandMatrix'
import type { ExplorerItem, ExplorerSearch, FileItem, FolderItem } from '@/components/explorer/explorerItem'
import { ManageFolderAccessDialog } from '@/components/folders/ManageFolderAccessDialog'
import { NewFolderDialog } from '@/components/folders/NewFolderDialog'
import { RenameFolderDialog } from '@/components/folders/RenameFolderDialog'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { invalidateDocuments, invalidateTrash } from '@/hooks/queryInvalidation'
import { invalidateFolderCaches, useCreateFolder } from '@/hooks/useFolders'
import { isolate } from '@/lib/bidi'
import { downloadLatest, downloadNdjson } from '@/lib/download'
import { firstReason } from '@/lib/firstReason'
import { formatNumber } from '@/lib/formatters'
import { notify, type NotifyOpts } from '@/lib/notify'
import { runBatched } from '@/lib/runBatched'

import type { ExplorerData } from './useExplorerData'
import type { ExplorerSelection } from './useExplorerSelection'

// The explorer's commands. `run(cmd, items?)` is the one entry point the command bar, the keyboard
// and the menus share: it asks the command matrix first (a command that is off does nothing, one
// with a rule block says why), then opens the dialog the command needs or does the work. The work
// itself (download, move, remove, export, new note) is also exposed, for the callers that have the
// items in hand (drag and drop, the details pane).
//
// Batches (moves, deletes, downloads) run their calls silently (`suppressErrorToast`) and end in
// ONE summary toast whose description is the first reason the server gave: the client's own toast
// per failed call would be N messages for one batch. A move hides its items at once (`movingKeys`)
// and offers Undo; the selection is kept unless every item succeeded.

export type ExplorerActions = {
  /** Does `cmd` for `items` (default: the selection). A disabled command does nothing; a rule block answers with an info toast. */
  run(cmd: ExplorerCommand, items?: ExplorerItem[]): void
  /** Downloads the files among `items`: the latest version of one, or several one after another. */
  download(items: ExplorerItem[]): Promise<void>
  /** Moves `items` into the folder `targetFolderId`: hidden at once, batched, with Undo. Never rejects: it reports. */
  move(items: ExplorerItem[], targetFolderId: string): Promise<void>
  /** Moves `items` to the Trash (documents and folders), batched. Never rejects: it reports. */
  remove(items: ExplorerItem[]): Promise<void>
  /** Saves the metadata of the files among `items` as NDJSON. */
  exportMetadata(items: ExplorerItem[]): void
  /** Creates a note in the open folder and opens it. */
  newNote(): Promise<void>
  /** The keys of the items a move is on its way with: the lists hide them until it ends (a failed one reappears). */
  movingKeys: ReadonlySet<string>
  /** The dialogs the commands open. Render it once, anywhere under the providers. */
  dialogs: ReactNode
}

export type ExplorerActionsDeps = {
  workspaceId: string
  search: ExplorerSearch
  data: ExplorerData
  selection: ExplorerSelection
  /** The user is an owner or admin of the workspace. */
  manage: boolean
  /** Opens the file picker of the upload (the provider's hidden file input). */
  openPicker(): void
  /** Opens the Quick look overlay on a document. */
  quickLook(docId: string): void
  /**
   * After a confirmed delete has removed items, where keyboard focus goes once the confirmation
   * has closed: the key of the next remaining item (else the previous), or `null` when nothing is
   * left to focus (the list region, else the search field). The opener of the dialog is one of
   * the removed rows, so without this focus would drop to the page. Left out: focus returns to the
   * opener as the dialog's default.
   */
  focusAfterRemoval?(key: string | null): void
}

// A batch runs this many calls at a time.
const CONCURRENCY = 5
// The gap between two downloads of a batch: the browser drops navigations that come too close.
const DOWNLOAD_GAP_MS = 400
// Every call of a batch leaves its failure to the one summary toast.
const SILENT = { suppressErrorToast: true }
const NO_KEYS: ReadonlySet<string> = new Set()

/**
 * Where focus goes when `removed` leave `items`: the first remaining item after the last removed
 * one, else the last remaining one before it, else `null`. `items` is the list as it was before
 * the removal; the keys are the ones that did go.
 */
export function focusTargetAfterRemoval(items: readonly ExplorerItem[], removed: ReadonlySet<string> | readonly string[]): string | null {
  const gone = removed instanceof Set ? removed : new Set(removed)
  let last = -1
  items.forEach((item, i) => {
    if (gone.has(item.key)) last = i
  })
  if (last === -1) return null
  for (let i = last + 1; i < items.length; i++) if (!gone.has(items[i].key)) return items[i].key
  for (let i = last - 1; i >= 0; i--) if (!gone.has(items[i].key)) return items[i].key
  return null
}

type DialogSpec =
  | { kind: 'newFolder' }
  | { kind: 'renameDocument'; item: FileItem }
  | { kind: 'renameFolder'; item: FolderItem }
  | { kind: 'shareDocument'; item: FileItem }
  | { kind: 'manageFolder'; item: FolderItem }
  | { kind: 'move'; items: ExplorerItem[] }
  | { kind: 'tag'; files: FileItem[] }
  | { kind: 'delete'; items: ExplorerItem[] }

/** An item with where it came from: what an Undo moves it back to. */
type Placed = { item: ExplorerItem; source: string }

const isFile = (i: ExplorerItem): i is FileItem => i.kind === 'file'
const isFolder = (i: ExplorerItem): i is FolderItem => i.kind === 'folder'
/**
 * The folder an item sits in, from the item itself: a file's folder, a folder's parent. It is null
 * for a folder with no parent (the root view lists those), which has nowhere to be moved back to.
 * Read from the item, not from the open folder: the open folder can change while a picker is open.
 */
const sourceOf = (item: ExplorerItem): string | null =>
  isFolder(item) ? item.folder.parent_folder_id || item.folder.parent_id || null : item.doc.folder_id || null
/** `keys` are exactly the keys of `selected`: the batch was the selection, nothing more and nothing less. */
const isTheSelection = (selected: ReadonlySet<string>, keys: readonly string[]) =>
  selected.size === keys.length && keys.every((k) => selected.has(k))
/** `opts` with the server's reason as the description, when it gave one. */
const withNote = (opts: NotifyOpts | undefined, description: string | null): NotifyOpts | undefined =>
  description ? { ...opts, description } : opts
/** A summary toast; the options go along only when there are some, so a plain one is a plain call. */
const say = (kind: 'success' | 'error', message: string, opts?: NotifyOpts) => (opts ? notify[kind](message, opts) : notify[kind](message))

export function useExplorerActions(deps: ExplorerActionsDeps): ExplorerActions {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const createFolderMutation = useCreateFolder()

  // Everything the callbacks read, at the moment they are called: they never change identity, so a
  // list, a menu or a keyboard handler that holds one is not re-rendered by every refetch. It is
  // written in an insertion effect, which runs before any layout effect of the same commit.
  const live = useRef({ ...deps, t, navigate, qc })
  useInsertionEffect(() => {
    live.current = { ...deps, t, navigate, qc }
  })

  const [moving, setMoving] = useState<ReadonlySet<string>>(NO_KEYS)
  // The same set, readable at once: two calls in one tick must not both take the same item.
  const movingRef = useRef<ReadonlySet<string>>(NO_KEYS)
  const changeMoving = useCallback((change: (keys: Set<string>) => void) => {
    const next = new Set(movingRef.current)
    change(next)
    movingRef.current = next
    setMoving(next)
  }, [])

  const [shown, setShown] = useState<{ spec: DialogSpec; open: boolean } | null>(null)
  const [removing, setRemoving] = useState(false)
  const focusTarget = useRef<{ key: string | null } | null>(null)
  // The picker's own: set when a pick hid items, read once when the picker has finished closing.
  // `key` is the neighbour focus moves to if the rows are gone by then; `hiddenKeys` are the rows
  // the pick hid, to tell a move that went through from one that failed and brought them back.
  const pickedHidden = useRef<{ key: string | null; hiddenKeys: string[] } | null>(null)

  const openDialog = useCallback((spec: DialogSpec) => {
    pickedHidden.current = null
    setShown({ spec, open: true })
  }, [])
  // The spec stays while the dialog closes, so it can play its exit; the next opening replaces it.
  const closeDialog = useCallback(() => setShown((s) => (s && s.open ? { ...s, open: false } : s)), [])

  /** The lists a write goes stale in: documents, the folder counts and details, the workspace summary, and (folders) the folder tree and crumbs. */
  const refresh = useCallback((items: readonly ExplorerItem[]) => {
    const { qc, workspaceId, data } = live.current
    return Promise.all([
      invalidateDocuments(qc, { workspaceId, folderId: data.cwdId ?? undefined }),
      items.some(isFolder) ? invalidateFolderCaches(qc) : undefined,
    ])
  }, [])

  // ── move ──

  const undoMove = useCallback(
    async (placed: Placed[]) => {
      const { t } = live.current
      const reason = firstReason()
      const results = await runBatched(
        placed,
        async ({ item, source }) => {
          try {
            if (isFolder(item)) await updateFolder(item.id, { new_parent_folder_id: source }, SILENT)
            else await moveDocument(item.id, source, SILENT)
          } catch (e) {
            reason.note(e)
            throw e
          }
        },
        { concurrency: CONCURRENCY },
      )
      const failed = results.filter((r) => !r.ok).length
      if (failed === 0) say('success', t('explorer.toast.undo_done'))
      else say('error', t('explorer.toast.undo_partial', { count: failed }), withNote(undefined, reason.value))
      await refresh(placed.map((p) => p.item))
    },
    [refresh],
  )

  const move = useCallback(
    async (items: ExplorerItem[], targetFolderId: string) => {
      const { t } = live.current
      // An item that is already on its way is not taken twice.
      const fresh = items.filter((item) => !movingRef.current.has(item.key))
      if (fresh.length === 0) return

      // Where each item is NOW, before anything moves, read from the item: an Undo moves it back
      // there whatever folder is open by then (or was open when the picker was opened).
      const subjects = fresh.map((item) => ({ item, source: sourceOf(item) }))

      changeMoving((keys) => subjects.forEach((s) => keys.add(s.item.key)))
      let progress: string | number | undefined
      // Set once the summary toast is up: whatever breaks after it must not add a second, false verdict.
      let summarised = false
      // From here to the end nothing may leave the keys in `movingKeys` (the items would stay hidden
      // for good) or the progress toast up, whatever throws: the `finally` below is the guarantee.
      try {
        const reason = firstReason()
        progress = toast.loading(t('explorer.toast.moving', { count: subjects.length }))
        const results = await runBatched(
          subjects,
          async ({ item }) => {
            try {
              if (isFolder(item)) await updateFolder(item.id, { new_parent_folder_id: targetFolderId }, SILENT)
              else await moveDocument(item.id, targetFolderId, SILENT)
            } catch (e) {
              reason.note(e)
              throw e
            }
          },
          { concurrency: CONCURRENCY },
        )
        toast.dismiss(progress)
        progress = undefined
        const moved = subjects.filter((_, i) => results[i].ok)
        const stayed = subjects.filter((_, i) => !results[i].ok)
        const failed = subjects.length - moved.length
        // Undo only when every item that moved has somewhere to go back to (a folder moved out of the
        // root view has none), and moves back exactly the items that moved.
        const placed = moved.filter((s): s is Placed => s.source !== null)
        const undo = moved.length > 0 && placed.length === moved.length ? { undo: { onUndo: () => undoMove(placed) } } : undefined

        if (failed === 0) {
          say('success', t('explorer.toast.moved', { count: moved.length }), undo)
        } else {
          const note = reason.value ?? null
          say(
            'error',
            t('explorer.toast.move_partial', { ok: formatNumber(moved.length), total: formatNumber(subjects.length), failed: formatNumber(failed) }),
            withNote(undo, note),
          )
        }
        summarised = true

        // What did not move is where it was: it reappears at once. What moved stays hidden until the
        // lists have been read again (the `finally`), or it would flash back into the folder it left.
        changeMoving((keys) => stayed.forEach((s) => keys.delete(s.item.key)))
        await refresh(subjects.map((s) => s.item))
        // Cleared only on full success (on failure the items are still selected, and reappear that way),
        // and only when the batch was the selection: a drag of one unselected row leaves it alone.
        if (failed === 0 && isTheSelection(live.current.selection.selected, subjects.map((s) => s.item.key))) {
          live.current.selection.clear()
        }
      } catch (e) {
        // Not a failed call (those are counted above): something around them broke. Say so, unless the
        // summary already has (the user was told what happened, and this is only the aftermath), and
        // let the lists tell the truth.
        if (!summarised) notify.error(readErrorMessage(e) ?? t('explorer.move.failed'))
        refresh(subjects.map((s) => s.item)).catch(() => undefined)
      } finally {
        if (progress !== undefined) toast.dismiss(progress)
        changeMoving((keys) => subjects.forEach((s) => keys.delete(s.item.key)))
      }
    },
    [changeMoving, refresh, undoMove],
  )

  // ── remove ──

  /** Deletes `items`, batched; says how many went, and where focus should land if they were listed. */
  const removeBatch = useCallback(
    async (items: ExplorerItem[]): Promise<{ removed: number; focusKey: string | null }> => {
      if (items.length === 0) return { removed: 0, focusKey: null }
      const { t, data } = live.current
      const listBefore = data.items
      const total = items.length
      const deleting = (done: number) => t('explorer.toast.deleting', { done: formatNumber(done), total: formatNumber(total) })
      const progress = toast.loading(deleting(0))
      const reason = firstReason()
      let gone: ExplorerItem[]
      try {
        const results = await runBatched(
          items,
          async (item) => {
            try {
              if (isFolder(item)) await deleteFolder(item.id, SILENT)
              else await deleteDocument(item.id, SILENT)
            } catch (e) {
              reason.note(e)
              throw e
            }
          },
          {
            concurrency: CONCURRENCY,
            onProgress: (done) => toast.loading(deleting(done), { id: progress }),
          },
        )
        gone = items.filter((_, i) => results[i].ok)
      } finally {
        toast.dismiss(progress)
      }

      const failed = total - gone.length
      if (failed === 0) {
        notify.success(t('explorer.toast.deleted', { count: gone.length }))
      } else {
        say(
          'error',
          t('explorer.toast.delete_partial', { ok: formatNumber(gone.length), total: formatNumber(total), failed: formatNumber(failed) }),
          withNote(undefined, reason.value),
        )
      }

      // Deleted items are in the Trash now, whichever lists show them.
      Promise.all([refresh(items), invalidateTrash(live.current.qc)]).catch(() => undefined)
      // Cleared only on full success, and only when the batch was the selection (a delete from the
      // context menu of an unselected row leaves it alone).
      if (failed === 0 && isTheSelection(live.current.selection.selected, items.map((i) => i.key))) live.current.selection.clear()
      return { removed: gone.length, focusKey: gone.length > 0 ? focusTargetAfterRemoval(listBefore, new Set(gone.map((i) => i.key))) : null }
    },
    [refresh],
  )

  const remove = useCallback(
    async (items: ExplorerItem[]) => {
      await removeBatch(items)
    },
    [removeBatch],
  )

  // ── download and export ──

  const download = useCallback(async (items: ExplorerItem[]) => {
    const { t } = live.current
    const files = items.filter(isFile)
    if (files.length === 0) return

    if (files.length === 1) {
      try {
        if (!(await downloadLatest(files[0].id, { silent: true }))) notify.error(t('explorer.toast.download_empty'))
      } catch (e) {
        notify.error(readErrorMessage(e) ?? t('explorer.toast.download_failed'))
      }
      return
    }

    // Several files: one after another (there is no zip endpoint yet), a gap between them so the
    // browser does not drop the navigations, and one progress toast.
    const total = files.length
    const preparing = (done: number) => t('explorer.toast.downloading', { done: formatNumber(done), total: formatNumber(total) })
    const progress = toast.loading(preparing(0))
    const reason = firstReason()
    let started = 0
    let empty = 0
    for (const [i, file] of files.entries()) {
      try {
        if (await downloadLatest(file.id, { silent: true })) started++
        else empty++
      } catch (e) {
        reason.note(e)
      }
      toast.loading(preparing(i + 1), { id: progress })
      if (i < total - 1) await new Promise((resolve) => setTimeout(resolve, DOWNLOAD_GAP_MS))
    }
    toast.dismiss(progress)
    const failed = total - started
    if (failed === 0) {
      notify.success(t('explorer.toast.downloads_started', { count: started }))
    } else {
      const note = reason.value ?? (empty > 0 ? t('explorer.toast.download_empty') : null)
      say(
        'error',
        t('explorer.toast.download_partial', { ok: formatNumber(started), total: formatNumber(total), failed: formatNumber(failed) }),
        withNote(undefined, note),
      )
    }
  }, [])

  const exportMetadata = useCallback((items: ExplorerItem[]) => {
    const files = items.filter(isFile)
    if (files.length === 0) return
    downloadNdjson(files.map((f) => f.doc), `export-${files.length}-documents.ndjson`)
    notify.success(live.current.t('explorer.toast.exported', { count: files.length }))
  }, [])

  // ── new note ──

  const newNote = useCallback(async () => {
    const { t, data, workspaceId, navigate } = live.current
    // The note belongs in the open folder, or the root folder at the root, like an upload there.
    if (!data.cwdId) return
    let note: Awaited<ReturnType<typeof createNote>>
    try {
      note = await createNote({ workspace_id: workspaceId, folder_id: data.cwdId, doc_type: 'note' }, SILENT)
    } catch (e) {
      notify.error(readErrorMessage(e) ?? t('explorer.toast.note_failed'))
      return
    }
    void refresh([])
    // The ?doctype hint mounts the collaborative editor before the first markdown version exists.
    void navigate({
      to: '/workspaces/$workspaceId/documents/$documentId',
      params: { workspaceId, documentId: note.id },
      search: { doctype: 'note' },
    })
  }, [refresh])

  // ── run ──

  const run = useCallback(
    (cmd: ExplorerCommand, given?: ExplorerItem[]) => {
      const { t, selection, data, manage, openPicker, quickLook } = live.current
      const items = given ?? selection.selectedItems
      const state = commandState(cmd, items, { manage, hasRoot: data.cwdId !== null })
      if (!state.enabled) return
      if (state.block) {
        notify.info(t(state.block.key, { count: state.block.count, date: state.block.date }))
        return
      }
      const files = items.filter(isFile)
      const only = items[0]
      switch (cmd) {
        case 'newFolder':
          openDialog({ kind: 'newFolder' })
          break
        case 'upload':
          openPicker()
          break
        case 'newNote':
          void newNote()
          break
        case 'download':
          void download(items)
          break
        case 'quickLook':
          quickLook(only.id)
          break
        case 'export':
          exportMetadata(files)
          break
        case 'share':
          openDialog(isFile(only) ? { kind: 'shareDocument', item: only } : { kind: 'manageFolder', item: only as FolderItem })
          break
        case 'rename':
          openDialog(isFile(only) ? { kind: 'renameDocument', item: only } : { kind: 'renameFolder', item: only as FolderItem })
          break
        case 'move':
          openDialog({ kind: 'move', items })
          break
        case 'tag':
          openDialog({ kind: 'tag', files })
          break
        case 'delete':
          openDialog({ kind: 'delete', items })
          break
      }
    },
    [download, exportMetadata, newNote, openDialog],
  )

  // ── dialogs ──

  const { workspaceId, search, data, focusAfterRemoval } = deps
  const folderName = data.folder?.name
  const rootFolderId = data.rootFolder?.id
  const cwdId = data.cwdId
  const openFolderId = search.folder
  const createFolderPending = createFolderMutation.isPending
  const createFolderAsync = createFolderMutation.mutateAsync
  const hasFocusHook = focusAfterRemoval !== undefined

  const dialogs = useMemo<ReactNode>(() => {
    if (!shown) return null
    const { spec, open } = shown
    const onOpenChange = (o: boolean) => {
      if (!o) closeDialog()
    }
    switch (spec.kind) {
      case 'newFolder':
        return (
          <NewFolderDialog
            open={open}
            onOpenChange={onOpenChange}
            // The name sits inside a sentence of the dialog, so it is isolated from the sentence's direction.
            parentName={folderName ? isolate(folderName) : null}
            canPickVisibility
            isCreating={createFolderPending}
            onCreate={async (name, visibility) => {
              // A failure toasts through the mutation, rejects here, and leaves the dialog open on what was typed.
              // At the top level, into the root folder: where a move or a bulk upload puts a folder,
              // so the level's names stay unique. A workspace with no root folder gets a parentless
              // one, which then is its root folder.
              await createFolderAsync({ workspaceId, name, parentId: openFolderId ?? rootFolderId, visibility })
              notify.success(live.current.t('browse.folder_created'))
              closeDialog()
            }}
          />
        )
      case 'renameDocument':
        return <RenameDocumentDialog open={open} onOpenChange={onOpenChange} documentId={spec.item.id} initialTitle={spec.item.name} />
      case 'renameFolder':
        return <RenameFolderDialog open={open} onOpenChange={onOpenChange} folder={spec.item.folder} />
      case 'shareDocument':
        return <ShareDialog open={open} onOpenChange={onOpenChange} documentId={spec.item.id} documentTitle={spec.item.name} />
      case 'manageFolder':
        return <ManageFolderAccessDialog open={open} onOpenChange={onOpenChange} folder={spec.item.folder} />
      case 'move':
        return (
          <MoveDocumentDialog
            open={open}
            onOpenChange={onOpenChange}
            workspaceId={workspaceId}
            currentFolderId={cwdId ?? undefined}
            documentIds={spec.items.filter(isFile).map((i) => i.id)}
            folderIds={spec.items.filter(isFolder).map((i) => i.id)}
            // The dialog only picks. The move (hidden at once, batched, with Undo) is ours and runs
            // on its own: the picker closes now, so the progress, the hidden rows and the Undo toast
            // are what the user sees, not a dialog waiting on a batch.
            onMove={(target) => {
              // The list as it is before the move: the neighbour is found in it.
              const before = live.current.data.items
              void move(spec.items, target)
              // The move has started, so the items it took are hidden now. Decided here and not when
              // the picker has closed: Radix fires `onCloseAutoFocus` after the exit animation, by
              // which time a quick move and refetch has emptied `movingRef` and removed the rows
              // from the list, and focus would fall to the page. The neighbour is found now too.
              const hiddenKeys = spec.items.filter((item) => movingRef.current.has(item.key)).map((item) => item.key)
              pickedHidden.current = hiddenKeys.length > 0 ? { key: focusTargetAfterRemoval(before, new Set(hiddenKeys)), hiddenKeys } : null
            }}
            // The moved rows are hidden by the time the picker has closed, and one of them may be
            // where the picker was opened from: focus goes to the row next to them instead.
            onCloseAutoFocus={
              hasFocusHook
                ? (event) => {
                    const picked = pickedHidden.current
                    pickedHidden.current = null
                    // A picker that was cancelled hid nothing: the opener is still there, and gets focus back.
                    if (!picked) return
                    // A move that failed has brought its rows back: the opener is there again too, and
                    // Radix's own return to it stands. (A move that went through has taken them out of
                    // the list; one still under way still has them in `movingRef`: neither matches.)
                    const listed = new Set<string>(live.current.data.items.map((i) => i.key))
                    if (picked.hiddenKeys.every((k) => !movingRef.current.has(k) && listed.has(k))) return
                    event.preventDefault()
                    live.current.focusAfterRemoval?.(picked.key)
                  }
                : undefined
            }
          />
        )
      case 'tag':
        return (
          <BulkTagDialog
            open={open}
            onOpenChange={onOpenChange}
            workspaceId={workspaceId}
            documents={spec.files.map((f) => ({ id: f.id, tags: f.doc.tags }))}
          />
        )
      case 'delete':
        return (
          <ConfirmDialog
            open={open}
            // Not while the delete is in flight: the dialog would close on a batch it can no longer report.
            onOpenChange={(o) => {
              if (!o && !removing) closeDialog()
            }}
            title={t('explorer.delete.title', { count: spec.items.length })}
            description={
              <>
                <p>{t('browse.delete_desc')}</p>
                {spec.items.some(isFolder) && <p className="mt-2">{t('explorer.delete.folders_note')}</p>}
              </>
            }
            confirmLabel={t('browse.delete_confirm')}
            destructive
            loading={removing}
            onConfirm={async () => {
              setRemoving(true)
              focusTarget.current = null
              try {
                // The focus target is this confirmation's own: a delete that did not come through
                // here (the `remove` action called directly) must not leave one for the next to find.
                const { removed, focusKey } = await removeBatch(spec.items)
                focusTarget.current = removed > 0 ? { key: focusKey } : null
              } finally {
                setRemoving(false)
              }
              closeDialog()
            }}
            onCloseAutoFocus={
              hasFocusHook
                ? (event) => {
                    const target = focusTarget.current
                    focusTarget.current = null
                    // Nothing was removed (every call failed): the opener is still there, and gets focus back.
                    if (!target) return
                    event.preventDefault()
                    live.current.focusAfterRemoval?.(target.key)
                  }
                : undefined
            }
          />
        )
    }
  }, [
    shown, removing, t, closeDialog, move, removeBatch, workspaceId, openFolderId, cwdId, folderName, rootFolderId,
    createFolderPending, createFolderAsync, hasFocusHook,
  ])

  return useMemo(
    () => ({ run, download, move, remove, exportMetadata, newNote, movingKeys: moving, dialogs }),
    [run, download, move, remove, exportMetadata, newNote, moving, dialogs],
  )
}
