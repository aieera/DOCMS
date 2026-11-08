import { getCollator } from '@/lib/collator'
import type { Workspace } from '@/types/api'

export type WorkspaceSortKey = 'newest' | 'oldest' | 'name' | 'docs'

const created = (w: Workspace) => Date.parse(w.created_at) || 0

/**
 * A sorted copy of `list`. `name` collates with the UI language (accented
 * Latin names sit with their base letters, Arabic follows its alphabet) and
 * `docs` compares `document_count` as a number (it arrives as a string).
 * Equal keys fall back to the newer `created_at` first, so the order is stable
 * across renders.
 */
export function sortWorkspaces(list: Workspace[], key: WorkspaceSortKey): Workspace[] {
  const newestFirst = (a: Workspace, b: Workspace) => created(b) - created(a)
  const out = [...list]
  switch (key) {
    case 'newest':
      return out.sort(newestFirst)
    case 'oldest':
      return out.sort((a, b) => created(a) - created(b))
    case 'name': {
      const collator = getCollator()
      return out.sort((a, b) => collator.compare(a.name, b.name) || newestFirst(a, b))
    }
    case 'docs': {
      const docs = (w: Workspace) => Number(w.document_count) || 0
      return out.sort((a, b) => docs(b) - docs(a) || newestFirst(a, b))
    }
  }
}
