import { api } from './client'
import { unwrapList } from '@/lib/unwrapList'
import type { Workspace, Folder } from '@/types/api'

// M-2 + Wave 5 pattern 3: dashboard cast was removed when this
// helper started returning Workspace[]; routing through unwrapList
// now gives the additional throw-on-unknown-shape guarantee shared
// with getVersions / listSessions / getFolders. Contract for
// existing callers (Workspace[]) is unchanged for the two supported
// shapes; malformed responses now reach react-query's isError
// branch instead of pretending zero workspaces.
//
// `suppressErrorToast` (client-side only): the Reports Overview reports a failed list in its own
// cards. Most callers pass this function to react-query by reference, and react-query calls it with
// its query context, so the bare signature comes first (it is what `queryFn: getWorkspaces`
// type-checks against) and only the flag is read from the argument: the context never reaches axios.
export async function getWorkspaces(): Promise<Workspace[]>
export async function getWorkspaces(opts: { suppressErrorToast: boolean }): Promise<Workspace[]>
export async function getWorkspaces(opts?: { suppressErrorToast?: boolean }): Promise<Workspace[]> {
  const config = opts?.suppressErrorToast ? { suppressErrorToast: true } : undefined
  const { data } = await api.get<unknown>('/workspaces', config as Parameters<typeof api.get>[1])
  return unwrapList<Workspace>(data, 'workspaces')
}

// `suppressErrorToast` (client-side only): the explorer shows a workspace it cannot open (403, 404)
// as a page of its own, so the client's generic toast would be a second message for it. The
// request is unchanged.
export async function getWorkspace(id: string, opts?: { suppressErrorToast?: boolean }) {
  const { data } = await api.get<Workspace>(`/workspaces/${id}`, opts as Parameters<typeof api.get>[1])
  return data
}

export async function createWorkspace(name: string, description?: string) {
  const { data } = await api.post<Workspace>('/workspaces', { name, description })
  return data
}

// `suppressErrorToast` (client-side only): the explorer's folder tree and list report a folder list
// that failed to load themselves, so the client's generic toast would be a second message for it.
export async function getFolders(workspaceId: string, parentId?: string, opts?: { suppressErrorToast?: boolean }): Promise<Folder[]> {
  // Wave 5 pattern 3 consolidation: same dual-shape + bonus
  // throw-on-unknown that getWorkspaces just adopted. Not named in
  // the audit but identical bug class — folding it in here keeps
  // the workspace caller graph internally consistent.
  const { data } = await api.get<unknown>(
    `/workspaces/${workspaceId}/folders`,
    { params: parentId ? { parent_folder_id: parentId } : {}, ...opts },
  )
  return unwrapList<Folder>(data, 'folders')
}

// `suppressErrorToast` (client-side only): a caller that reports the failure itself (the explorer's
// New folder, through useCreateFolder) must not also get the client's generic toast for it.
export async function createFolder(
  workspaceId: string,
  name: string,
  parentId?: string,
  visibility?: 'shared' | 'private',
  opts?: { suppressErrorToast?: boolean },
) {
  const { data } = await api.post<Folder>(
    `/workspaces/${workspaceId}/folders`,
    { name, parent_folder_id: parentId, visibility },
    opts as Parameters<typeof api.post>[2],
  )
  return data
}

// `suppressErrorToast` (client-side only): the caller reports the failure itself (the hook's toast
// carries the server's reason), so the client does not also raise its generic one. The request is
// unchanged.
export async function setFolderVisibility(
  folderId: string,
  visibility: 'shared' | 'private',
  opts?: { suppressErrorToast?: boolean },
): Promise<Folder> {
  const { data } = await api.post<Folder>(
    `/folders/${folderId}/visibility`,
    { visibility },
    opts as Parameters<typeof api.post>[2],
  )
  return data
}

export interface FolderGrant {
  id: string
  folder_id: string
  grantee_type: 'user' | 'group'
  grantee_id: string
  granted_by?: string
  created_at: string
}

export async function listFolderGrants(folderId: string): Promise<FolderGrant[]> {
  const { data } = await api.get<{ grants?: FolderGrant[] }>(`/folders/${folderId}/grants`)
  return data?.grants ?? []
}

// `suppressErrorToast` (here and on removeFolderGrant): see setFolderVisibility. Client-side only.
export async function addFolderGrant(
  folderId: string,
  granteeType: 'user' | 'group',
  granteeId: string,
  opts?: { suppressErrorToast?: boolean },
): Promise<FolderGrant> {
  const { data } = await api.post<FolderGrant>(
    `/folders/${folderId}/grants`,
    { grantee_type: granteeType, grantee_id: granteeId },
    opts as Parameters<typeof api.post>[2],
  )
  return data
}

export async function removeFolderGrant(
  folderId: string,
  granteeType: 'user' | 'group',
  granteeId: string,
  opts?: { suppressErrorToast?: boolean },
): Promise<void> {
  await api.delete(`/folders/${folderId}/grants/${granteeType}/${granteeId}`, opts as Parameters<typeof api.delete>[1])
}

// `suppressErrorToast` (here and on deleteFolder): see deleteDocument. Client-side only.
export async function updateFolder(
  folderId: string,
  input: { name?: string; new_parent_folder_id?: string },
  opts?: { suppressErrorToast?: boolean },
) {
  const { data } = await api.patch<Folder>(`/folders/${folderId}`, input, opts as Parameters<typeof api.patch>[2])
  return data
}

export async function deleteFolder(folderId: string, opts?: { suppressErrorToast?: boolean }) {
  await api.delete(`/folders/${folderId}`, opts as Parameters<typeof api.delete>[1])
}

// FolderDetail extends Folder with the ancestor chain the backend
// pre-loads on a single GetFolder call. Used by the workspace view's
// breadcrumb so we don't N+1 walk parents one at a time.
export interface FolderDetail extends Folder {
  ancestors?: Folder[]
}

// `suppressErrorToast` is for a caller that reports the failure itself (the explorer renders a
// folder it cannot open as an in-list state, so the client's generic "Access denied" toast
// would be a second message for it). Client-side only; the request is unchanged.
export async function getFolder(folderId: string, opts?: { suppressErrorToast?: boolean }): Promise<FolderDetail> {
  const { data } = await api.get<FolderDetail>(`/folders/${folderId}`, opts as Parameters<typeof api.get>[1])
  return data
}

// Both fields are required on purpose: UpdateWorkspaceRequest.description is a plain proto3
// string, so a body without it reaches the repo as "" and wipes the stored description
// (BB-211). A caller that only renames sends the current description back.
export async function updateWorkspace(id: string, input: { name: string; description: string }) {
  const { data } = await api.patch<Workspace>(`/workspaces/${id}`, input)
  return data
}

export async function deleteWorkspace(id: string) {
  await api.delete(`/workspaces/${id}`)
}

// Phase 3 — transfer the workspace's created_by (the canonical single-
// owner field). Backend gates on tenant role=owner OR current creator
// and requires the new owner be an active member.
// Returns the resolved (workspace_id, created_by) pair so callers can
// invalidate the workspace query without a follow-up GET.
export interface TransferWorkspaceOwnershipResponse {
  workspace_id: string
  created_by: string
}

export async function transferWorkspaceOwnership(
  workspaceId: string,
  newOwnerId: string,
): Promise<TransferWorkspaceOwnershipResponse> {
  const { data } = await api.post<TransferWorkspaceOwnershipResponse>(
    `/workspaces/${workspaceId}/transfer-ownership`,
    { new_owner_id: newOwnerId },
  )
  return data
}

// SharedFolder — one row of the cross-workspace "shared with me"
// surface (backed by GET /api/v1/folders/shared-with-me). Owner
// exclusion is enforced server-side; folders the caller owns never
// appear here.
export interface SharedFolder {
  folder: {
    id: string
    name: string
    workspace_id: string
    visibility: 'shared' | 'private'
    owner_id?: string
    parent_folder_id?: string
    depth: number
  }
  workspace: {
    id: string
    name: string
  }
  granted_via: 'user' | 'group'
  group_id?: string
  granted_at: string
}

// `suppressErrorToast`: see getMyGrants. Client-side only; the request is unchanged.
export async function getSharedWithMe(opts?: { suppressErrorToast?: boolean }): Promise<SharedFolder[]> {
  const { data } = await api.get<{ items?: SharedFolder[] }>(
    '/folders/shared-with-me',
    opts as Parameters<typeof api.get>[1],
  )
  return data?.items ?? []
}

// WorkspaceMember — one row of the per-workspace ACL. Backend joins
// users so the FE can render name/email without a follow-up call.
export interface WorkspaceMember {
  user_id: string
  email: string
  display_name?: string
  role: 'admin' | 'member' | 'viewer'
  added_by?: string
  added_at: string
}

// `suppressErrorToast` (client-side only) is for a caller that reports the failure itself: the
// workspace header hides its member stack when the list cannot be read. ListWorkspaceMembers
// answers 403 to a user who reaches the workspace through a folder grant (or the default
// workspace) while GetWorkspace lets them in, so without it every such load raises "Access denied".
export async function listWorkspaceMembers(
  workspaceId: string,
  opts?: { suppressErrorToast?: boolean },
): Promise<WorkspaceMember[]> {
  const { data } = await api.get<{ items?: WorkspaceMember[] }>(
    `/workspaces/${workspaceId}/members`,
    opts as Parameters<typeof api.get>[1],
  )
  return data?.items ?? []
}

export async function addWorkspaceMember(
  workspaceId: string,
  userId: string,
  role: 'admin' | 'member' | 'viewer' = 'member',
): Promise<void> {
  await api.post(`/workspaces/${workspaceId}/members`, { user_id: userId, role })
}

export async function updateWorkspaceMemberRole(
  workspaceId: string,
  userId: string,
  role: 'admin' | 'member' | 'viewer',
): Promise<void> {
  await api.patch(`/workspaces/${workspaceId}/members/${userId}`, { role })
}

export async function removeWorkspaceMember(
  workspaceId: string,
  userId: string,
): Promise<void> {
  await api.delete(`/workspaces/${workspaceId}/members/${userId}`)
}
