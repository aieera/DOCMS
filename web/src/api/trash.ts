import { api } from './client'

/** Client-side only; the request is unchanged. A caller that reports its own result
 *  (a batched restore or purge) sets `suppressErrorToast` so the client does not also
 *  raise one toast per failed request. */
export interface TrashCallOpts {
  suppressErrorToast?: boolean
}

// The axios config type carries no custom keys; the interceptor reads this one off it.
const asConfig = (opts?: TrashCallOpts) => opts as Parameters<typeof api.post>[2]

export interface TrashEntry {
  id: string
  title: string
  workspace_id: string
  folder_id?: string
  mime_type?: string
  total_size_bytes: number
  lifecycle_state: string
  created_by?: string
  created_by_name?: string
  deleted_by?: string
  deleted_by_name?: string
  deleted_at?: string
  /** Admin listing only: the deleter has already cleared this from their
   *  own Trash and believes it gone. It is still here and still restorable
   *  — only an admin purge destroys anything. */
  user_cleared?: boolean
}

export interface TrashListResponse {
  items: TrashEntry[]
  next_page_token?: string
}

export async function listTrash(pageToken?: string, pageSize = 50): Promise<TrashListResponse> {
  const params: Record<string, string> = {}
  if (pageToken) params.page_token = pageToken
  if (pageSize) params.page_size = String(pageSize)
  const { data } = await api.get<TrashListResponse>('/admin/trash', { params })
  return data
}

export async function restoreFromTrash(documentId: string, opts?: TrashCallOpts): Promise<void> {
  await api.post(`/admin/trash/${documentId}/restore`, undefined, asConfig(opts))
}

export async function purgeFromTrash(documentId: string, opts?: TrashCallOpts): Promise<void> {
  await api.delete(`/admin/trash/${documentId}`, asConfig(opts))
}

// ── Per-user Trash ─────────────────────────────────────────────────────
// Every route below is scoped server-side to documents the CALLER deleted,
// so no role check is needed here.

/** The caller's own deleted items — not the tenant-wide admin listing. */
export async function listMyTrash(pageToken?: string, pageSize = 50): Promise<TrashListResponse> {
  const params: Record<string, string> = {}
  if (pageToken) params.page_token = pageToken
  if (pageSize) params.page_size = String(pageSize)
  const { data } = await api.get<TrashListResponse>('/trash', { params })
  return data
}

/** Put one of the caller's own deleted documents back. */
export async function restoreMyTrash(documentId: string, opts?: TrashCallOpts): Promise<void> {
  await api.post(`/trash/${documentId}/restore`, undefined, asConfig(opts))
}

/** Remove an item from the caller's own Trash.
 *
 *  This does NOT destroy anything: the document and its bytes remain and an
 *  administrator can still restore it from the admin Trash. Word the UI so
 *  the user isn't told the file is unrecoverable when it isn't. */
export async function clearFromMyTrash(documentId: string, opts?: TrashCallOpts): Promise<void> {
  await api.delete(`/trash/${documentId}`, asConfig(opts))
}

// TrashedFolder — soft-deleted folder row for the Trash page. The
// backend returns only cohort-root folders (descendants share the
// cohort id and come back automatically when the root is restored),
// so each row represents a single restorable cascade.
//
// `restorable` is false for legacy soft-deletes that have no cohort
// id (pre-FIX-5) and for a folder whose workspace is deleted too. Those
// rows render with the Restore button hidden.
export interface TrashedFolder {
  id: string
  name: string
  workspace_id: string
  workspace_name: string
  visibility: 'shared' | 'private'
  deleted_by?: string
  deleted_at?: string
  cohort_docs: number
  restorable: boolean
}

export async function listTrashedFolders(): Promise<TrashedFolder[]> {
  const { data } = await api.get<{ items?: TrashedFolder[] }>('/admin/trash/folders')
  return data?.items ?? []
}

// restoreFolderFromTrash hits the cohort-scoped restore endpoint
// added by FIX-5. Returns 204 on success; 404 means the folder is
// no longer deleted (someone else restored it) or never had a
// cohort id.
export async function restoreFolderFromTrash(folderId: string, opts?: TrashCallOpts): Promise<void> {
  await api.post(`/folders/${folderId}/restore`, undefined, asConfig(opts))
}

// purgeFolderFromTrash permanently deletes a trashed folder cohort:
// every folder + document soft-deleted in the same cascade, their
// blobs in object storage included. Fails 409 if any cohort document
// is under legal hold or active retention (fail-closed: nothing is
// deleted). Works for legacy no-cohort rows too (purges the deleted
// subtree — the only way to remove those).
export interface FolderPurgeResult {
  folders_deleted: number
  documents_deleted: number
}

export async function purgeFolderFromTrash(folderId: string, opts?: TrashCallOpts): Promise<FolderPurgeResult> {
  const { data } = await api.delete<FolderPurgeResult>(`/admin/trash/folders/${folderId}`, asConfig(opts))
  return data
}

// emptyTrash purges everything purgeable in the tenant's trash in one
// call. Items blocked by legal hold / retention are skipped and
// reported, never fatal.
export interface EmptyTrashSkipped {
  id: string
  type: 'folder' | 'document'
  name?: string
  reason: string
}

export interface EmptyTrashResult {
  purged_folders: number
  purged_documents: number
  skipped: EmptyTrashSkipped[]
}

export async function emptyTrash(opts?: TrashCallOpts): Promise<EmptyTrashResult> {
  const { data } = await api.delete<EmptyTrashResult>('/admin/trash', asConfig(opts))
  return data
}

// ---- Empty-folder cleanup (admin maintenance) -----------------------
// Removes the orphaned empty folders that accumulate from aborted
// ingests / integration runs. Deletions are soft (land in Trash above,
// restorable) and audited.

export interface EmptyFolder {
  id: string
  name: string
  workspace_id: string
  path: string
  depth: number
  created_at: string
}

export interface EmptyFolderScan {
  items: EmptyFolder[]
  count: number
  truncated: boolean
}

/**
 * The scan's and the cleanup's options: the request config, plus `olderThanDays`, which leaves alone
 * folders created more recently (the service's `older_than_days`; 0 or absent = any age). A caller
 * passes the same value to both, so the count it states is the set the cleanup removes.
 */
export type EmptyFolderOpts = TrashCallOpts & { olderThanDays?: number }

// listEmptyFolders is the dry-run: what WOULD be removed.
// `opts.suppressErrorToast`: the Workspaces page scans on load without being asked, so a failed scan
// must stay silent there (no banner is the whole outcome).
export async function listEmptyFolders(limit = 200, opts?: EmptyFolderOpts): Promise<EmptyFolderScan> {
  const { olderThanDays, ...config } = opts ?? {}
  const { data } = await api.get<EmptyFolderScan>('/admin/folders/empty', {
    params: { limit: String(limit), ...(olderThanDays ? { older_than_days: String(olderThanDays) } : {}) },
    ...config,
  })
  return data
}

export interface EmptyFolderCleanupResult {
  deleted: number
  more_remaining: boolean
  items: EmptyFolder[]
}

export async function cleanupEmptyFolders(max = 2000, opts?: EmptyFolderOpts): Promise<EmptyFolderCleanupResult> {
  const { olderThanDays, ...config } = opts ?? {}
  const { data } = await api.post<EmptyFolderCleanupResult>(
    '/admin/folders/cleanup',
    { max, ...(olderThanDays ? { older_than_days: olderThanDays } : {}) },
    opts ? asConfig(config) : undefined,
  )
  return data
}
