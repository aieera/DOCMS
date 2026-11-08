import { api } from './client'

// Folder picker data for the scan screen. Tolerant of the gateway returning
// either a bare array or an envelope ({workspaces}/{folders}/{items}).

export interface Workspace {
  id: string
  name: string
}

export interface Folder {
  id: string
  name: string
  parent_folder_id?: string | null
  created_at?: string
}

export async function listWorkspaces(): Promise<Workspace[]> {
  const { data } = await api.get('/workspaces', { params: { limit: 50 } })
  return data?.workspaces ?? data?.items ?? (Array.isArray(data) ? data : [])
}

async function listFolderLevel(workspaceId: string, parentId?: string): Promise<Folder[]> {
  // Canonical nested route (the flat /folders?workspace_id= form doesn't
  // exist on the backend — same bug class the Outlook add-in had), fully
  // paginated so big workspaces aren't silently cut at the 50-row default.
  const out: Folder[] = []
  let token = ''
  do {
    const { data } = await api.get(`/workspaces/${encodeURIComponent(workspaceId)}/folders`, {
      params: {
        page_size: 200,
        ...(parentId ? { parent_folder_id: parentId } : {}),
        ...(token ? { page_token: token } : {}),
      },
    })
    if (Array.isArray(data)) return out.concat(data)
    out.push(...(data?.folders ?? data?.items ?? []))
    token = data?.next_page_token ?? ''
  } while (token)
  return out
}

// Mirrors web/src/lib/rootFolder.ts: the auto-created "Root", then the seeded
// "Shared Documents", then the oldest parentless folder.
function pickRootFolder(folders: Folder[]): Folder | undefined {
  const top = folders.filter((f) => !f.parent_folder_id)
  return (
    top.find((f) => f.name === 'Root') ??
    top.find((f) => f.name === 'Shared Documents') ??
    [...top].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))[0]
  )
}

/**
 * The picker's folders: the parentless ones and those inside the root folder,
 * where a folder made at the top level sits. The root folder stays a choice.
 */
export async function listFolders(workspaceId: string): Promise<Folder[]> {
  const top = await listFolderLevel(workspaceId)
  const root = pickRootFolder(top)
  if (!root) return top
  const known = new Set(top.map((f) => f.id))
  return [...top, ...(await listFolderLevel(workspaceId, root.id)).filter((f) => !known.has(f.id))]
}
