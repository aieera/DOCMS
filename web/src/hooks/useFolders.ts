import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  getFolders,
  createFolder,
  updateFolder,
  deleteFolder,
  setFolderVisibility,
  listFolderGrants,
  addFolderGrant,
  removeFolderGrant,
  getSharedWithMe,
} from '@/api/workspaces'
import i18n from '@/i18n'
import { findRootFolder, topLevelFolders } from '@/lib/rootFolder'
import { useAppMutation } from './useAppMutation'
import { invalidateTrash } from './queryInvalidation'

// Wave 5 pattern 1: every mutation here previously had NO onError.
// Migrated to useAppMutation — onSuccess invalidations preserved
// verbatim on every hook; the wrapper supplies the default toast.

// The mutations below whose failure is reported by the hook (or the caller's `onError`) send this, so
// the client's own toast for the same request is off.
const QUIET = { suppressErrorToast: true }

// `opts.enabled` lets a caller hold the request back (the explorer waits for the open folder's
// answer before listing its children); the key and the request are the same either way.
// `opts.suppressErrorToast` is for a caller that reports a list that failed to load itself (the
// explorer's card and tree): the client's own toast is off, nothing else changes.
export function useFolders(workspaceId: string, parentId?: string, opts?: { enabled?: boolean; suppressErrorToast?: boolean }) {
  return useQuery({
    queryKey: ['folders', workspaceId, parentId || 'root'],
    queryFn: () => (opts?.suppressErrorToast ? getFolders(workspaceId, parentId, { suppressErrorToast: true }) : getFolders(workspaceId, parentId)),
    enabled: !!workspaceId && (opts?.enabled ?? true),
  })
}

/**
 * A workspace's one top level, for everything that shows it (the explorer's list, its tree, the
 * move picker): the root folder, and the folders on the level (`topLevelFolders`). Those take two
 * lists: the parentless folders, under `useFolders`' own key, and the root folder's children, under
 * a key of their own, since nothing else shows the root folder as a folder (`['folders', workspace]`
 * invalidates both). `folders` is undefined until both have answered: a level with half its folders
 * must not read as the whole of it. Without a root folder there is no second list. `refetch` asks
 * again for what failed.
 */
export function useTopLevelFolders(workspaceId: string, opts?: { enabled?: boolean; suppressErrorToast?: boolean }) {
  const list = useFolders(workspaceId, undefined, opts)
  const rootFolder = useMemo(() => findRootFolder(list.data ?? []), [list.data])
  const rootId = rootFolder?.id
  const inRoot = useQuery({
    queryKey: ['folders', workspaceId, 'in-root', rootId],
    queryFn: () => (opts?.suppressErrorToast ? getFolders(workspaceId, rootId, { suppressErrorToast: true }) : getFolders(workspaceId, rootId)),
    enabled: (opts?.enabled ?? true) && rootId !== undefined,
  })

  const folders = useMemo(
    () => (list.data === undefined || (rootId && inRoot.data === undefined) ? undefined : topLevelFolders(list.data, inRoot.data, rootId)),
    [list.data, rootId, inRoot.data],
  )

  const listFailed = list.isError
  const inRootFailed = inRoot.isError
  const { refetch: refetchList } = list
  const { refetch: refetchInRoot } = inRoot
  const refetch = useCallback(() => {
    if (listFailed) void refetchList()
    if (inRootFailed) void refetchInRoot()
  }, [listFailed, inRootFailed, refetchList, refetchInRoot])

  return {
    /** The parentless list: it alone says which folder is the root folder. */
    list,
    rootFolder,
    folders,
    isPending: list.isPending || (!!rootId && inRoot.isPending),
    isLoading: list.isLoading || inRoot.isLoading,
    isError: listFailed || inRootFailed,
    error: list.error ?? inRoot.error,
    refetch,
  }
}

// The failure is the mutation's: its default toast (the server's reason) is the one message, for
// every status, so the client's own toast for the same request is switched off.
export function useCreateFolder() {
  const qc = useQueryClient()
  return useAppMutation({
    mutationFn: ({
      workspaceId,
      name,
      parentId,
      visibility,
    }: {
      workspaceId: string
      name: string
      parentId?: string
      visibility?: 'shared' | 'private'
    }) => createFolder(workspaceId, name, parentId, visibility, { suppressErrorToast: true }),
    onSuccess: (_, { workspaceId }) => qc.invalidateQueries({ queryKey: ['folders', workspaceId] }),
    defaultErrorMessage: i18n.t('explorer.menu.folder_create_failed', { ns: 'common' }),
  })
}

// A rename, move or delete changes what a folder's detail (['folder', id]) says, and who and
// what the explorer's ancestors chain (['folder-ancestors', id, parentId]) holds, as well as the folder
// lists, so all three go stale together. Exported for the callers that move or delete folders
// outside these hooks (a batch in the move dialog, the explorer's commands).
export function invalidateFolderCaches(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: ['folders'] }),
    qc.invalidateQueries({ queryKey: ['folder'] }),
    qc.invalidateQueries({ queryKey: ['folder-ancestors'] }),
  ])
}

// The failure is the mutation's, as for `useCreateFolder`: the request opts out of the client's own
// toast, so one failure raises one toast. `opts.onError` is for a caller that words it itself (the
// rename dialog): it REPLACES the default toast, and it is a hook-level option rather than a
// `mutate` callback because react-query runs both, and a per-call handler would add a second toast
// to the default.
export function useRenameFolder(opts?: { onError?: (e: unknown) => void }) {
  const qc = useQueryClient()
  return useAppMutation({
    mutationFn: ({ folderId, name }: { folderId: string; name: string }) =>
      updateFolder(folderId, { name }, QUIET),
    onSuccess: () => invalidateFolderCaches(qc),
    onError: opts?.onError,
    defaultErrorMessage: 'Could not rename folder',
  })
}

// As `useRenameFolder` for the failure (`opts.onError` replaces the default toast).
export function useMoveFolder(opts?: { onError?: (e: unknown) => void }) {
  const qc = useQueryClient()
  return useAppMutation({
    mutationFn: ({ folderId, newParentId }: { folderId: string; newParentId: string }) =>
      updateFolder(folderId, { new_parent_folder_id: newParentId }, QUIET),
    onSuccess: () => invalidateFolderCaches(qc),
    onError: opts?.onError,
    defaultErrorMessage: 'Could not move folder',
  })
}

// As `useRenameFolder` for the failure (`opts.onError` replaces the default toast). A deleted folder
// goes to the trash, so the trash listings are stale with the folder caches.
export function useDeleteFolder(opts?: { onError?: (e: unknown) => void }) {
  const qc = useQueryClient()
  return useAppMutation({
    // An arrow, not `deleteFolder` itself: react-query hands mutationFn a second argument (its
    // context), which deleteFolder would read as its request options.
    mutationFn: (folderId: string) => deleteFolder(folderId, QUIET),
    onSuccess: () => Promise.all([invalidateFolderCaches(qc), invalidateTrash(qc)]),
    onError: opts?.onError,
    defaultErrorMessage: i18n.t('explorer.menu.folder_delete_failed', { ns: 'common' }),
  })
}

// The failure is the mutation's, as for `useCreateFolder`: its default toast (the server's reason, else
// the translated fallback) is the one message, so the request opts out of the client's own toast (a
// caller that passes `onError` shows its own, and still shows only that). `onChanged` is a hook-level
// option rather than a `mutate` callback so that it still runs when the caller unmounts mid-request
// (a pane switch): per-call callbacks die with the component.
export function useSetFolderVisibility(opts?: { onChanged?: (visibility: 'shared' | 'private') => void }) {
  const qc = useQueryClient()
  const onChanged = opts?.onChanged
  return useAppMutation({
    mutationFn: ({ folderId, visibility }: { folderId: string; visibility: 'shared' | 'private' }) =>
      setFolderVisibility(folderId, visibility, { suppressErrorToast: true }),
    onSuccess: (_, { folderId, visibility }) => {
      qc.invalidateQueries({ queryKey: ['folders'] })
      qc.invalidateQueries({ queryKey: ['folder', folderId] })
      onChanged?.(visibility)
    },
    defaultErrorMessage: i18n.t('explorer.pane.visibility_failed', { ns: 'common' }),
  })
}

export function useFolderGrants(folderId: string | null) {
  return useQuery({
    queryKey: ['folder-grants', folderId],
    queryFn: () => listFolderGrants(folderId!),
    enabled: !!folderId,
  })
}

// As `useRenameFolder` for the failure (`opts.onError` replaces the default toast), here and on
// `useRemoveFolderGrant`.
export function useAddFolderGrant(opts?: { onError?: (e: unknown) => void }) {
  const qc = useQueryClient()
  return useAppMutation({
    mutationFn: ({
      folderId,
      granteeType,
      granteeId,
    }: {
      folderId: string
      granteeType: 'user' | 'group'
      granteeId: string
    }) => addFolderGrant(folderId, granteeType, granteeId, QUIET),
    onSuccess: (_, { folderId }) => {
      qc.invalidateQueries({ queryKey: ['folder-grants', folderId] })
      qc.invalidateQueries({ queryKey: ['shared-with-me'] })
    },
    onError: opts?.onError,
    defaultErrorMessage: 'Could not grant access',
  })
}

export function useRemoveFolderGrant(opts?: { onError?: (e: unknown) => void }) {
  const qc = useQueryClient()
  return useAppMutation({
    mutationFn: ({
      folderId,
      granteeType,
      granteeId,
    }: {
      folderId: string
      granteeType: 'user' | 'group'
      granteeId: string
    }) => removeFolderGrant(folderId, granteeType, granteeId, QUIET),
    onSuccess: (_, { folderId }) => {
      qc.invalidateQueries({ queryKey: ['folder-grants', folderId] })
      // Revoking removes the row from any grantee's Shared-with-me list.
      qc.invalidateQueries({ queryKey: ['shared-with-me'] })
    },
    onError: opts?.onError,
    defaultErrorMessage: 'Could not revoke access',
  })
}

// useSharedWithMe — cross-workspace list of folders the caller has
// been granted access to (directly or via group). Refresh-on-focus
// so revocations elsewhere show through quickly without a manual
// reload. `opts.suppressErrorToast` is for a page that reports the failure itself
// (Shared with me); the query key and the request are the same either way.
export function useSharedWithMe(opts?: { suppressErrorToast?: boolean }) {
  return useQuery({
    queryKey: ['shared-with-me'],
    queryFn: () => getSharedWithMe(opts),
    staleTime: 30_000,
  })
}
