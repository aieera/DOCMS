import { getDocuments } from '@/api/documents'
import { baseStem, isSameName, nextFreeName } from '@/lib/uploadNames'
import type { NameConflictExisting } from '@/store/uploadStore'

// Looking for a document that already has the uploaded file's name in the target folder (QA
// 2026-11-04 #13). It is a check against the folder listing - the service filters on
// `folder_id` and a title-contains `query`, and the exact name is matched here.

/** A name that exists twice in one folder needs this many pages to be missed; past it, no conflict is claimed. */
const MAX_PAGES = 4
const PAGE_SIZE = '50'

export interface NameConflict {
  /** The document that holds the name. */
  existing: NameConflictExisting
  /** What "Keep both" would call the new document. */
  suggestedName: string
}

interface ListedDocument {
  id: string
  title: string
  created_at?: string
  updated_at?: string
  worm_retain_until?: string | null
}

/** The documents in `folderId` whose title contains `query`, a few pages deep. */
async function listTitles(workspaceId: string, folderId: string, query: string): Promise<ListedDocument[]> {
  const found: ListedDocument[] = []
  let token = ''
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params: Record<string, string> = { folder_id: folderId, query, 'pagination.page_size': PAGE_SIZE }
    if (token) params['pagination.page_token'] = token
    // Quiet: the upload reports its own outcome, and a failed check only means no prompt.
    const res = (await getDocuments(workspaceId, params, { suppressErrorToast: true })) as unknown as {
      documents?: ListedDocument[]
      items?: ListedDocument[]
      pagination?: { next_page_token?: string }
      next_page_token?: string
      page_token?: string
    }
    found.push(...(res.documents ?? res.items ?? []))
    // The REST shape nests the token; older callers saw it at the top. A token that did not
    // advance would loop, so it ends the walk.
    const next = res.pagination?.next_page_token ?? res.next_page_token ?? res.page_token ?? ''
    if (!next || next === token) break
    token = next
  }
  return found
}

/**
 * The document that already has `fileName` in `folderId`, with the name "Keep both" would give the
 * new one; null when the name is free. Rejects when the folder cannot be listed: the caller treats
 * that as "no check", never as a reason to block the upload.
 */
export async function findNameConflict(
  workspaceId: string,
  folderId: string,
  fileName: string,
): Promise<NameConflict | null> {
  const sameTitle = await listTitles(workspaceId, folderId, fileName)
  const hit = sameTitle.find((d) => isSameName(d.title, fileName))
  if (!hit) return null

  // The copies already made ("report (2).pdf") contain the stem, so one more search names them.
  // If it fails the copy still gets a name, just not one that looks past the first.
  let neighbours: ListedDocument[] = sameTitle
  try {
    neighbours = [...sameTitle, ...(await listTitles(workspaceId, folderId, baseStem(fileName)))]
  } catch {
    /* fall through with what the first search found */
  }

  return {
    existing: {
      document_id: hit.id,
      title: hit.title,
      created_at: hit.created_at,
      updated_at: hit.updated_at,
      worm_retain_until: hit.worm_retain_until,
    },
    suggestedName: nextFreeName(fileName, neighbours.map((d) => d.title)),
  }
}
