import { useMemo } from 'react'

import { useTrashLocations, type TrashLocation } from '@/hooks/useTrash'
import type { TrashRow } from '@/lib/trashRows'

/**
 * "Where does Restore put this back?" for a Trash row, resolved once per render
 * and shared by the table and the restore toast.
 *
 * The rows are mapped to their two ids once (`useTrashLocations` looks folders
 * up by id, at most 25 a render) and the answer comes from the workspaces and
 * folders caches. A folder cohort the workspaces cache cannot name falls back
 * to the workspace name its own listing carries; it never gets a parent folder,
 * because a cohort root is itself the folder. The returned function is new on
 * every render, like the one it wraps.
 */
export function useTrashRowLocations(rows: readonly TrashRow[]): (row: TrashRow) => TrashLocation {
  const places = useMemo(
    () => rows.map((r) => ({ workspace_id: r.workspaceId, folder_id: r.folderId })),
    [rows],
  )
  const resolve = useTrashLocations(places)

  return (row) => {
    const location = resolve({ workspace_id: row.workspaceId, folder_id: row.folderId })
    if (!location.workspaceName && row.kind === 'folder' && row.workspaceName) {
      return { ...location, workspaceName: row.workspaceName }
    }
    return location
  }
}
