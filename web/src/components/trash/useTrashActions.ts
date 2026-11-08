// Every write the Trash page can raise, as actions over a set of rows.
//
// Each action runs the per-kind client call through runBatched (five at a
// time, so a large selection does not fire hundreds of requests at once),
// reports through `notify`, then refreshes trash, documents and folders so no
// list keeps a row that moved. The functions never reject: a failing call is
// counted and said in a toast.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { isAxiosError } from 'axios'
import { useTranslation } from 'react-i18next'

import { readErrorMessage } from '@/api/client'
import {
  clearFromMyTrash,
  emptyTrash,
  purgeFolderFromTrash,
  purgeFromTrash,
  restoreFolderFromTrash,
  restoreFromTrash,
  restoreMyTrash,
} from '@/api/trash'
import { invalidateDocuments, invalidateTrash } from '@/hooks/queryInvalidation'
import type { TrashLocation } from '@/hooks/useTrash'
import { isolate } from '@/lib/bidi'
import { firstReason } from '@/lib/firstReason'
import { formatNumber } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import { isHeldRefusal } from '@/lib/refusals'
import { runBatched, type BatchItemResult } from '@/lib/runBatched'
import type { TrashRow } from '@/lib/trashRows'
import { useAuthStore } from '@/store/authStore'

export type TrashActions = {
  /** Put rows back. Rows that are not restorable (a legacy folder with no cohort) are left alone. */
  restore(rows: TrashRow[]): Promise<void>
  /** Delete rows for good (admin). A row the server refuses under legal hold or retention is "skipped". */
  purge(rows: TrashRow[]): Promise<void>
  /** Remove documents from the caller's own trash. Destroys nothing; an administrator can still recover them. */
  clear(rows: TrashRow[]): Promise<void>
  /** Purge everything purgeable in the tenant's trash (admin). */
  emptyAll(): Promise<void>
  /** True while any of the above runs, so a control can disable itself (the bar, a button for the whole page). */
  busy: boolean
  /**
   * The `TrashRow.key` of every row an action is running on. A row's own buttons wait
   * only while its key is here, so one slow call does not freeze the rest of the table.
   * Empty Trash names no row.
   */
  inFlight: ReadonlySet<string>
}

const CONCURRENCY = 5

// Documents first, then folders, as two passes. A folder's cascade (restore or purge) acts on
// the documents deleted with it, so a document of that cohort handled after its folder can
// answer 404 mid-batch and be counted as a failure that never happened. Only the counts are
// read from the result, so the passes are simply concatenated.
async function documentsThenFolders(
  rows: TrashRow[],
  worker: (row: TrashRow) => Promise<void>,
): Promise<BatchItemResult[]> {
  const documents = rows.filter((r) => r.kind !== 'folder')
  const folders = rows.filter((r) => r.kind === 'folder')
  const first = await runBatched(documents, worker, { concurrency: CONCURRENCY })
  const second = await runBatched(folders, worker, { concurrency: CONCURRENCY })
  return [...first, ...second]
}

// Every call below raises its own toast (or counts into a summary), so the client's
// generic per-request error toast is switched off: a 50-row failure is one message.
const SILENT = { suppressErrorToast: true }

// What the server answers when it refuses to delete an item for good:
//  - 409 Conflict: an item under active retention, and every folder-cohort refusal.
//  - a document under legal hold, a declared record or a WORM lock: told apart by the body
//    with the viewer's rule (`isHeldRefusal`, lib/refusals: the 423 envelope's `type`). The
//    licence write gate also answers 423, with { error: { code, message } }: that is a real
//    failure and is not read as held.
function isRefusedForHoldOrRetention(e: unknown): boolean {
  if (!isAxiosError(e)) return false
  if (e.response?.status === 409) return true
  return isHeldRefusal(e)
}

/**
 * `locationOf` answers "where did this row come from?" for the one-row restore
 * toast ("Restored “X” to Workspace › Folder"); without it, or when it cannot
 * resolve the row, the toast just names the item.
 *
 * The returned functions keep their identity across renders (a table can memoise
 * its columns on them), and so does the object while `busy` is unchanged. The
 * newest `locationOf` is read when an action runs, however often it changes.
 */
export function useTrashActions(locationOf?: (row: TrashRow) => TrashLocation): TrashActions {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const role = useAuthStore((s) => s.user?.role)
  // Same rule as the page: owners and admins use the tenant-wide routes,
  // everyone else only the per-user ones.
  const canManage = role === 'owner' || role === 'admin'
  // How many actions are running, and how many of them hold each row.
  const [flight, setFlight] = useState<Flight>(IDLE)

  // useTrashLocations hands out a new resolver on every render; keeping the latest
  // in a ref lets the actions stay stable and still use it.
  const locationRef = useRef(locationOf)
  useEffect(() => {
    locationRef.current = locationOf
  })

  const refresh = useCallback(async () => {
    await Promise.all([
      invalidateTrash(qc),
      invalidateDocuments(qc),
      qc.invalidateQueries({ queryKey: ['folders'] }),
    ])
  }, [qc])

  // Counts the action as in flight until it has refetched the lists, so a
  // control does not re-enable against rows that are already gone. `keys` are the
  // rows the action will touch (none for Empty Trash).
  const track = useCallback(async (keys: readonly string[], work: () => Promise<void>) => {
    setFlight((f) => hold(f, keys, 1))
    try {
      await work()
    } finally {
      setFlight((f) => hold(f, keys, -1))
    }
  }, [])

  const open = useCallback(
    (row: TrashRow) => {
      if (row.kind === 'folder') {
        void navigate({
          to: '/workspaces/$workspaceId',
          params: { workspaceId: row.workspaceId },
          search: { folder: row.id },
        })
      } else {
        void navigate({
          to: '/workspaces/$workspaceId/documents/$documentId',
          params: { workspaceId: row.workspaceId, documentId: row.id },
        })
      }
    },
    [navigate],
  )

  const restore = useCallback(
    (rows: TrashRow[]) => {
      const todo = rows.filter((r) => r.restorable)
      return track(keysOf(todo), async () => {
        if (todo.length === 0) return
        const where = todo.length === 1 ? placeText(locationRef.current?.(todo[0])) : ''

        const reason = firstReason()
        const restoreCall = async (row: TrashRow) => {
          try {
            if (row.kind === 'folder') await restoreFolderFromTrash(row.id, SILENT)
            else if (canManage) await restoreFromTrash(row.id, SILENT)
            else await restoreMyTrash(row.id, SILENT)
          } catch (e) {
            reason.note(e)
            throw e
          }
        }
        const results = await documentsThenFolders(todo, restoreCall)
        const done = results.filter((r) => r.ok).length
        const failed = todo.length - done

        if (failed > 0) {
          const message = t('trash.restore_partial', {
            done: formatNumber(done),
            total: formatNumber(todo.length),
            failed: formatNumber(failed),
          })
          if (reason.value) notify.warning(message, { description: reason.value })
          else notify.warning(message)
        } else if (todo.length === 1) {
          const row = todo[0]
          const name = isolate(row.name)
          // "Open", not "Undo": undoing a restore would be a second delete,
          // audited against whoever pressed Undo, and refused under legal hold.
          notify.success(
            where ? t('trash.restored_to', { name, location: where }) : t('trash.restored_one', { name }),
            { action: { label: t('trash.open_restored'), onClick: () => open(row) } },
          )
        } else {
          notify.success(t('trash.restored_many', { count: done }))
        }
        await refresh()
      })
    },
    [track, canManage, t, open, refresh],
  )

  const purge = useCallback(
    (rows: TrashRow[]) =>
      track(canManage ? keysOf(rows) : [], async () => {
        // Members have no route that destroys content (BB-203).
        if (!canManage || rows.length === 0) return

        let skipped = 0
        const reason = firstReason()
        const results = await documentsThenFolders(rows, async (row) => {
          try {
            if (row.kind === 'folder') await purgeFolderFromTrash(row.id, SILENT)
            else await purgeFromTrash(row.id, SILENT)
          } catch (e) {
            // runBatched keeps only an error's message, so the status is read
            // here. A refusal for legal hold or retention deleted nothing and is
            // not a failure.
            if (isRefusedForHoldOrRetention(e)) {
              skipped++
              return
            }
            reason.note(e)
            throw e
          }
        })
        const done = results.filter((r) => r.ok).length - skipped
        const failed = rows.length - done - skipped
        const message = t('trash.purged_many', {
          done: formatNumber(done),
          total: formatNumber(rows.length),
        })
        if (done === rows.length) {
          notify.success(message)
        } else {
          // One line under the summary: what was skipped, how many failed (said when both
          // happened, since the summary alone cannot tell the two apart) and why, if the
          // server said.
          const parts: string[] = []
          if (skipped > 0) parts.push(t('trash.purged_skipped', { count: skipped }))
          if (skipped > 0 && failed > 0) parts.push(t('trash.purged_failed', { count: failed }))
          if (failed > 0 && reason.value) parts.push(reason.value)
          if (parts.length > 0) notify.warning(message, { description: parts.join(' · ') })
          else notify.warning(message)
        }
        await refresh()
      }),
    [track, canManage, t, refresh],
  )

  const clear = useCallback(
    (rows: TrashRow[]) => {
      // The per-user route takes the id of a document in the caller's own trash;
      // a folder cohort, or a document only the tenant listing shows, is not one.
      const own = rows.filter((r) => r.kind === 'document' && r.mine)
      return track(keysOf(own), async () => {
        if (own.length === 0) return

        const reason = firstReason()
        const results = await runBatched(
          own,
          async (row) => {
            try {
              await clearFromMyTrash(row.id, SILENT)
            } catch (e) {
              reason.note(e)
              throw e
            }
          },
          { concurrency: CONCURRENCY },
        )
        const done = results.filter((r) => r.ok).length
        // Honest copy: nothing is erased, and an administrator can still recover it.
        if (done > 0) {
          notify.success(t('my_trash.toast_cleared'), { description: t('my_trash.toast_cleared_desc') })
        }
        if (done < own.length) {
          if (reason.value) notify.error(t('my_trash.toast_clear_error'), { description: reason.value })
          else notify.error(t('my_trash.toast_clear_error'))
        }
        await refresh()
      })
    },
    [track, t, refresh],
  )

  const emptyAll = useCallback(
    () =>
      track([], async () => {
        if (!canManage) return
        try {
          const res = await emptyTrash(SILENT)
          const message = t('trash.emptied', {
            folders: formatNumber(res.purged_folders),
            documents: formatNumber(res.purged_documents),
          })
          // The server skips what legal hold or retention protects and reports it.
          const skipped = res.skipped?.length ?? 0
          if (skipped > 0) notify.warning(message, { description: t('trash.purged_skipped', { count: skipped }) })
          else notify.success(message)
        } catch (e) {
          notify.error(readErrorMessage(e) ?? t('trash.empty_failed'))
        }
        await refresh()
      }),
    [track, canManage, t, refresh],
  )

  const busy = flight.actions > 0
  // Same object until a row is taken or released, so a table can memoise on it.
  const inFlight = useMemo<ReadonlySet<string>>(() => new Set(flight.rows.keys()), [flight.rows])
  return useMemo(
    () => ({ restore, purge, clear, emptyAll, busy, inFlight }),
    [restore, purge, clear, emptyAll, busy, inFlight],
  )
}

// What is running: the number of actions, and for each row key the number of
// actions that hold it (two overlapping actions on one row release it only when
// both have finished).
interface Flight {
  actions: number
  rows: ReadonlyMap<string, number>
}
const IDLE: Flight = { actions: 0, rows: new Map() }

function hold(f: Flight, keys: readonly string[], by: 1 | -1): Flight {
  const rows = new Map(f.rows)
  for (const key of keys) {
    const n = (rows.get(key) ?? 0) + by
    if (n > 0) rows.set(key, n)
    else rows.delete(key)
  }
  return { actions: f.actions + by, rows }
}

const keysOf = (rows: readonly TrashRow[]) => rows.map((r) => r.key)

// "Workspace › Folder" for a toast, which is plain text: the names are user
// text, so each is isolated. The arrow is a mirrored character, so it turns
// by itself in an RTL sentence.
function placeText(loc: TrashLocation | undefined): string {
  return [loc?.workspaceName, loc?.folderName]
    .filter((n): n is string => !!n)
    .map(isolate)
    .join(' › ')
}
