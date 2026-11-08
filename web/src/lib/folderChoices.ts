import { getFolders } from '@/api/workspaces'
import { findRootFolder, topLevelFolders } from '@/lib/rootFolder'
import type { Folder } from '@/types/api'

/**
 * What a folder picker offers for a workspace: the root folder, then the other parentless folders
 * and the folders inside the root folder, by name. A folder made at the top level, a moved one and
 * a bulk upload's all sit inside the root folder, so the parentless list alone misses them. The
 * root folder stays here, unlike in `topLevelFolders`: a picker chooses a real folder, the top
 * level's files are in this one, and a saved rule or setting may name it.
 */
export async function getFolderChoices(workspaceId: string): Promise<Folder[]> {
  const parentless = await getFolders(workspaceId)
  const root = findRootFolder(parentless)
  const inRoot = root ? await getFolders(workspaceId, root.id) : []
  const others = topLevelFolders(parentless, inRoot, root?.id).sort((a, b) => a.name.localeCompare(b.name))
  return root ? [root, ...others] : others
}
