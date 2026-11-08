import { useCallback, useEffect, useMemo } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { getFolder, getWorkspace, type FolderDetail } from '@/api/workspaces'
import {
  SORT_API,
  defaultDir,
  isExplorerSort,
  isSortDir,
  num,
  sortFolders,
  toFileItem,
  toFolderItem,
  type ExplorerItem,
  type ExplorerSearch,
  type FileItem,
  type ExplorerSort,
  type SortDir,
} from '@/components/explorer/explorerItem'
import { documentsFromPages, useDocumentsInfinite } from '@/hooks/useDocuments'
import { useFolders, useTopLevelFolders } from '@/hooks/useFolders'
import { can } from '@/lib/capabilities'
import { intlLocale } from '@/lib/formatters'
import { isMissingWorkspace, workspaceFailureKind, type WorkspaceFailureKind } from '@/lib/workspaceFailure'
import { useUIStore } from '@/store/uiStore'
import type { Document, Folder, Workspace } from '@/types/api'

// The workspace files page loads through this one hook: the workspace, the folder being
// viewed, its child folders, the paged document list, the root folder and the ancestors,
// and it classifies each failure. The provider hands the result to the rest of the explorer.

/** Why the open folder cannot be shown: 403 is `forbidden`; 400, 404 and a folder of another workspace are `not-found`. */
export type FolderFailure = 'forbidden' | 'not-found' | null

export type ExplorerData = {
  workspace?: Workspace
  workspaceFailure: WorkspaceFailureKind | null
  /** The open folder; undefined at the root, while it loads, and when it failed (see `folderFailure`). */
  folder?: FolderDetail
  folderFailure: FolderFailure
  /**
   * The open folder's ancestors, outermost first, with the workspace's root folder dropped. The
   * server does not send them today, so they are walked up the parent chain (and a chain the
   * server sends, once it does, wins). Empty until `isAncestorsLoading` is false.
   */
  ancestors: Folder[]
  /** The ancestors are still being found: the crumbs show the open folder alone until this is false. */
  isAncestorsLoading: boolean
  /**
   * The Up target: the open folder's own `parent_folder_id`, or null for the workspace root (no
   * parent, the parent is the root folder, or it is one the caller cannot open and the top level
   * lists the open folder itself). Null also while the open folder or the top-level
   * list loads: Up waits for `folderSettled` and `!isFoldersLoading`, and for `parentKnown`.
   */
  parentId: string | null
  /**
   * `parentId` can be trusted: the open folder has no parent of its own, or the top-level list that
   * finds the root folder has loaded. False when that list failed: the parent could be the root
   * folder or a real folder, and a null `parentId` would send Up to the root over a real parent.
   */
  parentKnown: boolean
  /** The workspace's designated root folder, found in every view (the list the tree uses), not only at the root. */
  rootFolder?: Folder
  /** The open folder, else the root folder, else null: where the list reads, uploads land and notes are created. */
  cwdId: string | null
  /** The open folder's name, or the workspace name at the root ('' while the open folder loads). */
  cwdName: string
  /** The folders shown, unfiltered and unsorted: the open folder's children, or the top level's (see `topLevelFolders`). */
  folders: Folder[]
  /** Folders (filtered by `q`, sorted) first, then the files in the server's order. */
  items: ExplorerItem[]
  /** The open folder's (or, at the root, the root folder's) document count plus the folders shown. */
  totalCount: number
  /** The effective sort and direction: the URL's, else the persisted preference. `type` reads as `name` while the server cannot sort by it. */
  sort: ExplorerSort
  dir: SortDir
  /** The list has nothing to show yet and nothing has failed: show skeletons. */
  isLoading: boolean
  /**
   * A new sort or search of the open folder is on its way and the list still shows the previous
   * one's rows (never another folder's). The rows are the old order or the old matches, so what
   * is summed from them (the status bar's size) is not the folder's.
   */
  isReloading: boolean
  /** The folder lists (the root list and the open folder's children) are loading. */
  isFoldersLoading: boolean
  /** No folder is open, or its request has finished (opened, failed with a known reason, or failed after its retries). */
  folderSettled: boolean
  /** The first error the list can show (the workspace's own server error included); a classified workspace or folder failure is not one. */
  error: unknown
  hasNextPage: boolean
  fetchNextPage(): void
  isFetchingNextPage: boolean
  /** Retries whatever failed, and reloads the list. */
  refetch(): void
}

// The page reports a list that failed to load itself (the card's error state, or one toast, and the
// tree's error row), so the client's own toast for the same request stays off.
const QUIET = { suppressErrorToast: true }

const PAGE_SIZE = '100'
const DEFAULT_SORT: { sort: ExplorerSort; dir: SortDir } = { sort: 'name', dir: 'asc' }

/** The list request: the folder, the server's sort, a page of 100, and the trimmed query when there is one. */
export function documentListParams(cwdId: string, sort: ExplorerSort, dir: SortDir, q?: string): Record<string, string> {
  const params: Record<string, string> = {
    folder_id: cwdId,
    sort_by: SORT_API[sort],
    sort_order: dir === 'desc' ? 'SORT_ORDER_DESC' : 'SORT_ORDER_ASC',
    'pagination.page_size': PAGE_SIZE,
  }
  const query = q?.trim()
  if (query) params.query = query
  return params
}

/** The previous list and the next one are of the same folder (only the sort, direction or query differ). */
const sameFolder = (previous: Record<string, string>, next: Record<string, string>) => previous.folder_id === next.folder_id

const MAX_ANCESTORS = 32

const parentOf = (f: Pick<Folder, 'parent_folder_id' | 'parent_id'>): string | null => f.parent_folder_id || f.parent_id || null

/**
 * The folders above `folder`, outermost first, found by following `parent_folder_id` upward
 * through the per-folder cache (`['folder', id]`, so what is already cached costs no request and
 * what is fetched is cached for the next folder). It stops at the end of the chain, at the
 * workspace's root folder (not included), at a folder of another workspace, and after 32.
 * A crumb is never worth an error: a step that fails ends the walk with what was gathered.
 */
async function walkAncestors(qc: QueryClient, workspaceId: string, folder: Folder, rootId: string | undefined): Promise<Folder[]> {
  const chain: Folder[] = []
  const seen = new Set([folder.id])
  let next = parentOf(folder)
  while (next && next !== rootId && !seen.has(next) && chain.length < MAX_ANCESTORS) {
    const id = next
    let parent: FolderDetail
    try {
      parent = await qc.fetchQuery({
        queryKey: ['folder', id],
        queryFn: () => getFolder(id, { suppressErrorToast: true }),
        staleTime: 60_000,
      })
    } catch {
      break
    }
    if (parent.workspace_id !== workspaceId) break
    chain.push(parent)
    seen.add(id)
    next = parentOf(parent)
  }
  return chain.reverse()
}

// A workspace or folder that does not exist (or is not ours) will not start existing on a retry:
// retrying only multiplies the requests.
const retryUnlessMissing = (failureCount: number, err: unknown) => !isMissingWorkspace(err) && failureCount < 2

export function useExplorerData(workspaceId: string, search: ExplorerSearch): ExplorerData {
  const qc = useQueryClient()
  const stored = useUIStore((s) => s.explorerSort)
  useTranslation('common') // a language switch re-renders, and the folder names re-sort

  const workspaceQuery = useQuery({
    queryKey: ['workspace', workspaceId],
    // The page tells a workspace it cannot open (forbidden, not found) from one that failed, and
    // keeps a Retry for the latter, so the client's own toast would be a second message for it.
    queryFn: () => getWorkspace(workspaceId, QUIET),
    staleTime: 60_000,
    retry: retryUnlessMissing,
  })
  const workspaceFailure = workspaceFailureKind(workspaceQuery.isError ? workspaceQuery.error : null)

  // The top level is the tree's cache keys. It is read in every view: the root folder is what a
  // drop on the root crumb or the tree root lands in, from a subfolder too. At the root the child
  // list below is the parentless list again.
  const top = useTopLevelFolders(workspaceId, QUIET)
  const rootList = top.list
  const rootFolder = top.rootFolder
  const rootId = rootFolder?.id
  // The workspace has one root level, and it is not a folder: a link to the root folder (the
  // viewer's Back, for a file at the top level) is a link to that level.
  const folderId = search.folder === rootId ? undefined : search.folder
  const cwdId = folderId ?? rootId ?? null

  const folderQuery = useQuery({
    queryKey: ['folder', folderId],
    // The failure renders as the list's folder state, so the client's own toast would be a second message.
    queryFn: () => getFolder(folderId!, { suppressErrorToast: true }),
    enabled: !!folderId,
    retry: retryUnlessMissing,
  })
  const wrongWorkspace = !!folderId && !!folderQuery.data && folderQuery.data.workspace_id !== workspaceId
  const folderFailure: FolderFailure = !folderId
    ? null
    : wrongWorkspace
      ? 'not-found'
      : workspaceFailureKind(folderQuery.isError ? folderQuery.error : null)
  // A parentless folder may yet turn out to be the root folder, which has no name to show: until
  // the list that says has answered, it is not shown as the open folder.
  const undecided = rootList.isPending && !!folderQuery.data && parentOf(folderQuery.data) === null
  // A folder that failed, or belongs to another workspace, shows nothing of itself.
  const folder = folderId && !folderFailure && !undecided ? folderQuery.data : undefined

  // The persisted preference is validated: anything the guards reject reads as the default.
  const persisted = isExplorerSort(stored?.sort) && isSortDir(stored?.dir) ? stored : DEFAULT_SORT
  const requested = search.sort ?? persisted.sort
  const dir = search.dir ?? (search.sort ? defaultDir(search.sort) : persisted.dir)
  const sort: ExplorerSort = requested === 'type' && !can('files.sortByType') ? 'name' : requested

  // What is read waits for the facts that decide where it reads: no known failure, the open
  // folder answered, and (for the document list) a folder to read: the root folder, once the
  // top-level list has loaded. So a folder the user cannot open, or one of another workspace,
  // is never listed and raises no second error. A folder change shows skeletons, never another
  // folder's rows; a new sort or search of the SAME folder keeps its previous rows (placeholder
  // data) until the new ones arrive, so the selection and the details pane are not dropped by a
  // click on a column header.
  const blocked = workspaceFailure !== null || folderFailure !== null
  const folderAnswered = !folderId || !folderQuery.isPending
  const folderSettled = folderAnswered
  const childList = useFolders(workspaceId, folderId, { enabled: !folderId || (!blocked && folderAnswered), ...QUIET })
  const rootAnswered = !!folderId || !rootList.isLoading
  const docsEnabled = !blocked && cwdId !== null && folderAnswered && rootAnswered
  const params = useMemo(
    () => (cwdId ? documentListParams(cwdId, sort, dir, search.q) : {}),
    [cwdId, sort, dir, search.q],
  )
  const docs = useDocumentsInfinite(workspaceId, params, docsEnabled, sameFolder, QUIET)

  // Nothing is shown once the workspace or the open folder is known to be unavailable, whatever
  // the cache still holds (the files are gated the same way below).
  const shownFolders = useMemo(() => {
    if (folderFailure || workspaceFailure) return []
    return (folderId ? childList.data : top.folders) ?? []
  }, [folderFailure, workspaceFailure, folderId, childList.data, top.folders])

  const q = (search.q ?? '').trim().toLowerCase()
  const locale = intlLocale() // folder names sort in the UI language
  const folderItems = useMemo(() => {
    const matching = q ? shownFolders.filter((f) => f.name.toLowerCase().includes(q)) : shownFolders
    return sortFolders(matching, sort, dir, locale).map(toFolderItem)
  }, [shownFolders, q, sort, dir, locale])
  // The server filtered and sorted the files; they stay in its order. A row that moves between
  // two page loads can come twice: the first one stays. Nothing is shown once the workspace or
  // the open folder is known to be unavailable: a refetch that fails leaves the old rows cached.
  const fileItems = useMemo(() => {
    if (blocked) return []
    const seen = new Set<string>()
    const out: FileItem[] = []
    for (const d of documentsFromPages(docs.data?.pages) as Document[]) {
      if (seen.has(d.id)) continue
      seen.add(d.id)
      out.push(toFileItem(d))
    }
    return out
  }, [blocked, docs.data])
  const items = useMemo(() => [...folderItems, ...fileItems], [folderItems, fileItems])

  // The Up target is the open folder's own parent: it is on the wire, the ancestors are not.
  // Until the top-level list has answered the root folder cannot be identified (it is loading,
  // or it failed), and the parent cannot be told apart from it, so there is no Up target and no
  // ancestors rather than a root crumb.
  const rootKnown = rootList.data !== undefined
  const rawParent = folder ? parentOf(folder) : null
  // The top level lists a folder without its parent only for a caller here by a grant: the parent
  // is not theirs to open, and the level that showed them the folder is what is above it.
  const parentHidden =
    !!top.folders?.some((f) => f.id === folderId) && !top.folders.some((f) => f.id === rawParent)
  const parentId = rawParent && rootKnown && rawParent !== rootId && !parentHidden ? rawParent : null
  const parentKnown = !rawParent || rootKnown

  // The ancestors: a chain the server sends wins; otherwise walk the parent chain (one query,
  // outermost first). Its key is its own, not under ['folder', id]: a document write refreshes
  // ['folder'] (the open folder's count) and must not re-walk the chain; a rename, move or
  // delete of a folder refreshes ['folder-ancestors'] as well. The parent is part of the key, so
  // an open folder that was moved walks its new parent whatever refreshed it.
  const serverAncestors = folder?.ancestors
  const hasServerAncestors = Array.isArray(serverAncestors) && serverAncestors.length > 0
  const needsWalk = !!folder && !hasServerAncestors && parentId !== null
  const ancestorsQuery = useQuery({
    queryKey: ['folder-ancestors', folderId, parentId],
    queryFn: () => walkAncestors(qc, workspaceId, folder!, rootId),
    enabled: needsWalk,
  })
  const ancestors = useMemo(() => {
    if (!folder || !rootKnown) return []
    const chain = hasServerAncestors ? serverAncestors : needsWalk ? (ancestorsQuery.data ?? []) : []
    return chain.filter((a) => a.id !== rootId)
  }, [folder, rootKnown, hasServerAncestors, serverAncestors, needsWalk, ancestorsQuery.data, rootId])
  const isAncestorsLoading =
    !!folderId && !folderFailure && (folderQuery.isPending || rootList.isLoading || (needsWalk && ancestorsQuery.isPending))

  // `folder`, not the root folder, once a folder is open: the root's count must not show while it loads.
  // Nothing at all once the workspace is unavailable.
  const counted = workspaceFailure ? undefined : folderId ? folder : rootFolder
  const totalCount = num(counted?.document_count) + shownFolders.length

  // ListDocuments filters rows by permission after it pages, so a page can come back empty with
  // a next token. Nothing is shown in that case, so keep reading until a page has rows or the
  // pages end, and stay in the loading state meanwhile (no empty-state flash). A failed read
  // stops it (`isError`); the retry is the caller's.
  const foldersPending = folderId ? childList.isPending : top.isPending
  const awaitingRows =
    docsEnabled &&
    docs.hasNextPage &&
    !docs.isError &&
    fileItems.length === 0 &&
    folderItems.length === 0 &&
    !foldersPending
  const { fetchNextPage: fetchDocsNextPage, isFetchingNextPage } = docs
  // `pageCount` re-arms the effect when a page lands: a fast response can arrive between two
  // renders, and `isFetchingNextPage` would then never be seen changing.
  const pageCount = docs.data?.pages.length ?? 0
  useEffect(() => {
    if (awaitingRows && !isFetchingNextPage) void fetchDocsNextPage()
  }, [awaitingRows, isFetchingNextPage, pageCount, fetchDocsNextPage])

  // The previous rows of this folder are on show while the new sort or search arrives.
  const isReloading = !blocked && docs.isPlaceholderData
  // ...unless there are none: nothing to show yet is the skeleton, not an empty state for the new query.
  const isLoading =
    !blocked &&
    (foldersPending ||
      (!!folderId && folderQuery.isPending) ||
      (cwdId !== null && docs.isPending) ||
      awaitingRows ||
      (isReloading && items.length === 0))
  // The workspace's own server error counts once the retries are spent and there is no workspace to
  // show (a refresh that fails behind a name already on screen is not worth replacing the list for):
  // without it the page has no name, no pane and no Retry for it.
  const workspaceError = workspaceQuery.data === undefined ? workspaceQuery.error : null
  const error = blocked
    ? null
    : (docs.error ?? (folderId ? childList.error : top.error) ?? folderQuery.error ?? (folderId ? rootList.error : null) ?? workspaceError ?? null)

  const { refetch: refetchWorkspace } = workspaceQuery
  const { refetch: refetchTop } = top
  const { refetch: refetchChildren } = childList
  const { refetch: refetchFolder } = folderQuery
  const { refetch: refetchDocs } = docs
  const failed = {
    workspace: workspaceQuery.isError,
    children: childList.isError,
    folder: folderQuery.isError,
  }
  const refetch = useCallback(() => {
    if (failed.workspace) void refetchWorkspace()
    refetchTop()
    if (failed.children) void refetchChildren()
    if (failed.folder) void refetchFolder()
    if (docsEnabled) void refetchDocs()
  }, [
    failed.workspace,
    failed.children,
    failed.folder,
    docsEnabled,
    refetchWorkspace,
    refetchTop,
    refetchChildren,
    refetchFolder,
    refetchDocs,
  ])
  // Once blocked there is no list to extend, whatever the cache still holds.
  const hasNextPage = !blocked && docs.hasNextPage
  const fetchNextPage = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchDocsNextPage()
  }, [hasNextPage, isFetchingNextPage, fetchDocsNextPage])

  const workspace = workspaceQuery.data
  const cwdName = folderId ? (folder?.name ?? '') : (workspace?.name ?? '')
  const isFoldersLoading = top.isLoading || childList.isLoading
  const isFetchingMore = !blocked && isFetchingNextPage

  // One object for as long as nothing in it changes: the provider builds its context value from
  // this, and a result rebuilt on every render would rebuild the value, and re-render everything
  // that reads it, with every unrelated render of the page (an upload progress tick, say). Every
  // field is itself stable (query data, memoised lists, callbacks) or a plain value.
  return useMemo(
    () => ({
      workspace,
      workspaceFailure,
      folder,
      folderFailure,
      ancestors,
      isAncestorsLoading,
      parentId,
      parentKnown,
      rootFolder,
      cwdId,
      cwdName,
      folders: shownFolders,
      items,
      totalCount,
      sort,
      dir,
      isLoading,
      isReloading,
      isFoldersLoading,
      folderSettled,
      error,
      hasNextPage,
      fetchNextPage,
      isFetchingNextPage: isFetchingMore,
      refetch,
    }),
    [
      workspace, workspaceFailure, folder, folderFailure, ancestors, isAncestorsLoading, parentId, parentKnown, rootFolder, cwdId, cwdName,
      shownFolders, items, totalCount, sort, dir, isLoading, isReloading, isFoldersLoading, folderSettled, error, hasNextPage, fetchNextPage,
      isFetchingMore, refetch,
    ],
  )
}
