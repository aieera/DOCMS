import type { TrashedFolder, TrashEntry } from '@/api/trash'
import { normalizeLifecycleState } from '@/lib/lifecycle'

// One row of the Trash table, whichever kind it is and whichever list it came
// from. Rows are keyed `doc:<id>` / `folder:<id>` so a document and a folder
// can never collide in a selection set.
export type TrashRow = {
  key: string
  kind: 'document' | 'folder'
  id: string
  name: string
  mime?: string
  workspaceId: string
  /** Folders only: the workspace name the folder listing carries. It stands in for the
   *  workspaces cache when that cannot name the id (a workspace the viewer cannot list). */
  workspaceName?: string
  /** The immediate parent folder a document was deleted from. A folder row has none. */
  folderId?: string
  sizeBytes?: number
  /** Documents that come back with a folder cohort. */
  cohortDocs?: number
  /** Documents: who deleted it (deleter, else creator). Folders carry no name (BB-209). */
  deletedBy?: string
  /** Folders only: the deleter's id, which the table matches against the viewer. */
  deletedById?: string
  deletedAt?: string
  legalHold: boolean
  /** The deleter cleared it from their own trash. Still listed, still recoverable. */
  userCleared: boolean
  /** False for a legacy folder with no cohort id: Restore is hidden, delete stays. */
  restorable: boolean
  isPrivate: boolean
  /** A document in the viewer's own trash, so "Remove from my trash" applies. Never true for a folder. */
  mine: boolean
}

export type TrashView = 'anyone' | 'me'

export type BuildTrashRowsParams = {
  view: TrashView
  canManage: boolean
  meId: string
  /** The tenant-wide listing (admin routes). */
  adminDocs: TrashEntry[]
  /** The caller's own listing (per-user routes). */
  myDocs: TrashEntry[]
  folders: TrashedFolder[]
  /** `?workspace=<id>`: keep this workspace's rows only. */
  workspaceScope?: string
}

const nonEmpty = (s: string | undefined) => (s ? s : undefined)

function toNumber(value: unknown): number | undefined {
  // The trash handlers send JSON numbers; a gateway-fronted field would be a
  // string. Number() reads both, and anything that is not a number is absent.
  if (value == null || value === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function documentRow(e: TrashEntry, mine: boolean): TrashRow {
  return {
    key: `doc:${e.id}`,
    kind: 'document',
    id: e.id,
    name: e.title,
    mime: e.mime_type,
    workspaceId: e.workspace_id,
    folderId: e.folder_id,
    sizeBytes: toNumber(e.total_size_bytes),
    deletedBy: nonEmpty(e.deleted_by_name) ?? nonEmpty(e.created_by_name),
    deletedAt: e.deleted_at,
    legalHold: normalizeLifecycleState(e.lifecycle_state) === 'legal_hold',
    userCleared: e.user_cleared === true,
    restorable: true,
    isPrivate: false,
    mine,
  }
}

function folderRow(f: TrashedFolder): TrashRow {
  return {
    key: `folder:${f.id}`,
    kind: 'folder',
    id: f.id,
    name: f.name,
    workspaceId: f.workspace_id,
    workspaceName: nonEmpty(f.workspace_name),
    cohortDocs: toNumber(f.cohort_docs) ?? 0,
    deletedById: f.deleted_by,
    deletedAt: f.deleted_at,
    legalHold: false,
    userCleared: false,
    restorable: f.restorable,
    isPrivate: f.visibility === 'private',
    mine: false,
  }
}

// Epoch ms of a deletion time, or null when the row has none (or an unreadable one).
function deletedTime(r: TrashRow): number | null {
  if (!r.deletedAt) return null
  const ms = Date.parse(r.deletedAt)
  return Number.isNaN(ms) ? null : ms
}

/**
 * The rows the Trash table renders for one viewer and one view.
 *
 * - A member sees `myDocs` and nothing else (no folders: BB-202).
 * - An admin's "anyone" view is `adminDocs` plus the folder cohorts; a document
 *   is `mine` when its id is in `myDocs` (the admin listing already contains
 *   the admin's own deletions, so nothing is subtracted and nothing repeats).
 *   A row the deleter cleared from their trash is in `adminDocs` only, so it
 *   stays here with `userCleared` set and `mine` false.
 * - An admin's "me" view is `myDocs` plus the folders the admin deleted.
 *
 * Newest deletion first; rows without a (readable) date last, in input order.
 */
export function buildTrashRows(p: BuildTrashRowsParams): TrashRow[] {
  const mineIds = new Set(p.myDocs.map((d) => d.id))
  let rows: TrashRow[]

  if (!p.canManage) {
    rows = p.myDocs.map((d) => documentRow(d, true))
  } else if (p.view === 'me') {
    rows = [
      ...p.myDocs.map((d) => documentRow(d, true)),
      ...p.folders.filter((f) => f.deleted_by === p.meId).map(folderRow),
    ]
  } else {
    rows = [...p.adminDocs.map((d) => documentRow(d, mineIds.has(d.id))), ...p.folders.map(folderRow)]
  }

  if (p.workspaceScope) rows = rows.filter((r) => r.workspaceId === p.workspaceScope)

  // Load more appends pages to a list that can shift under the reader, so one
  // item can arrive twice. A repeated key would break row identity (selection,
  // React keys), so keep the first.
  const seen = new Set<string>()
  rows = rows.filter((r) => {
    if (seen.has(r.key)) return false
    seen.add(r.key)
    return true
  })

  // Array.prototype.sort is stable: ties keep the input order.
  return rows.sort((a, b) => {
    const ta = deletedTime(a)
    const tb = deletedTime(b)
    if (ta === null && tb === null) return 0
    if (ta === null) return 1
    if (tb === null) return -1
    return tb - ta
  })
}
