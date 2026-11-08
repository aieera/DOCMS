/**
 * The Shared-with-me model. A `SharedItem` is one row of the page: a document or a
 * folder somebody shared with the signed-in user. Today it is assembled from two
 * sources (grants plus a document fetch, and the folder list); when the unified feed
 * (BB-204) ships only `hooks/useSharedItems.ts` changes, behind this same type.
 */
import type { Permission } from '@/api/permissions'
import type { SharedFolder } from '@/api/workspaces'
import { getCollator } from '@/lib/collator'
import type { Document } from '@/types/api'

/** The five capabilities a share can carry, weakest first. */
export const ACCESS_RANK = ['view', 'share', 'edit', 'delete', 'admin'] as const
export type SharedAccess = (typeof ACCESS_RANK)[number]

/** How many documents the page loads (one `getDocument` each), newest grants first. */
export const SHARED_DOC_CAP = 50

export type SharedItem = {
  /** `doc:<id>` or `folder:<id>`: unique across both kinds. */
  key: string
  kind: 'document' | 'folder'
  id: string
  name: string
  mime?: string
  workspaceId: string
  /** Absent when the viewer is not a member of the workspace (documents only). */
  workspaceName?: string
  folderId?: string
  sharedById?: string
  /** Absent when the directory cannot name the sharer. Folders never have one. */
  sharedByName?: string
  /** Folder shares carry no level, and neither does a capability outside the five. */
  access?: SharedAccess
  via: 'user' | 'group'
  sharedAt: string
  /** Documents only; already a number (the gateway sends int64 as a string). */
  sizeBytes?: number
}

/** Milliseconds since the epoch; an unparseable stamp sorts as the oldest. */
function stamp(iso: string | undefined): number {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isNaN(t) ? 0 : t
}

/** Position in `ACCESS_RANK`; a capability outside the five ranks below all of them. */
function rank(capability: string): number {
  return ACCESS_RANK.indexOf(capability as SharedAccess)
}

function accessOf(capability: string): SharedAccess | undefined {
  return rank(capability) >= 0 ? (capability as SharedAccess) : undefined
}

function beats(candidate: Permission, held: Permission): boolean {
  const byRank = rank(candidate.capability) - rank(held.capability)
  if (byRank !== 0) return byRank > 0
  return stamp(candidate.granted_at) > stamp(held.granted_at)
}

/**
 * One grant per document: where a document has several (a direct share plus a group
 * share, say) the highest capability wins, the newest `granted_at` breaking a tie,
 * and that grant's `granted_by`, `granted_at` and `principal_type` stand for the
 * document. Document grants only, newest first, so a cap can slice the head.
 */
export function pickHighestGrants(grants: Permission[]): Permission[] {
  const best = new Map<string, Permission>()
  for (const g of grants) {
    if (g.resource_type !== 'document') continue
    const held = best.get(g.resource_id)
    if (!held || beats(g, held)) best.set(g.resource_id, g)
  }
  return [...best.values()].sort((a, b) => stamp(b.granted_at) - stamp(a.granted_at))
}

function sizeOf(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined
  const n = Number(raw)
  return Number.isFinite(n) ? n : undefined
}

/** Documents (each with the grant that stands for it) and folders as one list, newest first. */
export function toSharedItems(p: {
  docs: { doc: Document; grant: Permission }[]
  folders: SharedFolder[]
  workspaceNames: ReadonlyMap<string, string>
  sharerName: (id: string | undefined) => string | undefined
}): SharedItem[] {
  const docItems = p.docs.map(({ doc, grant }): SharedItem => ({
    key: `doc:${doc.id}`,
    kind: 'document',
    id: doc.id,
    name: doc.title,
    mime: doc.mime_type,
    workspaceId: doc.workspace_id,
    workspaceName: p.workspaceNames.get(doc.workspace_id),
    folderId: doc.folder_id,
    sharedById: grant.granted_by || undefined,
    sharedByName: p.sharerName(grant.granted_by || undefined),
    access: accessOf(grant.capability),
    via: grant.principal_type === 'group' ? 'group' : 'user',
    sharedAt: grant.granted_at,
    sizeBytes: sizeOf(doc.total_size_bytes),
  }))

  const folderItems = p.folders.map((f): SharedItem => {
    const workspaceId = f.folder.workspace_id || f.workspace.id
    return {
      key: `folder:${f.folder.id}`,
      kind: 'folder',
      id: f.folder.id,
      name: f.folder.name,
      workspaceId,
      workspaceName: f.workspace.name || p.workspaceNames.get(workspaceId),
      folderId: f.folder.parent_folder_id,
      via: f.granted_via === 'group' ? 'group' : 'user',
      sharedAt: f.granted_at,
    }
  })

  // Array#sort is stable, so equal stamps keep documents ahead of folders.
  return [...docItems, ...folderItems].sort((a, b) => stamp(b.sharedAt) - stamp(a.sharedAt))
}

/** The "person" filter's value for nobody in particular; any other value is a user id. */
export const ALL_PEOPLE = 'all'

/** The page's type segment. */
export type SharedTab = 'all' | 'documents' | 'folders'

/** A person who shared at least one document, and how many items of the list are theirs. */
export type SharedPerson = { id: string; name: string; count: number }

/**
 * The people the list can be narrowed to: the distinct sharers of documents whose name
 * the directory could resolve (a folder share carries no sharer, an unnamed one is
 * nobody to pick), most items first, ties by name in the UI language.
 */
export function listSharers(items: SharedItem[]): SharedPerson[] {
  const byId = new Map<string, SharedPerson>()
  for (const i of items) {
    if (i.kind !== 'document' || !i.sharedById || !i.sharedByName) continue
    const held = byId.get(i.sharedById)
    if (held) held.count += 1
    else byId.set(i.sharedById, { id: i.sharedById, name: i.sharedByName, count: 1 })
  }
  const collator = getCollator()
  return [...byId.values()].sort((a, b) => b.count - a.count || collator.compare(a.name, b.name))
}

/**
 * The rows for the page's three filters, which combine: the type segment, a query
 * (trimmed, case-insensitive, against the name or the workspace name) and a person
 * (`ALL_PEOPLE`, or a user id: only that person's documents, so every folder is hidden).
 * With nothing set the same array comes back.
 */
export function filterSharedItems(
  items: SharedItem[],
  f: { tab: SharedTab; query: string; person: string },
): SharedItem[] {
  const needle = f.query.trim().toLowerCase()
  if (f.tab === 'all' && needle === '' && f.person === ALL_PEOPLE) return items
  return items.filter((i) => {
    if (f.tab === 'documents' && i.kind !== 'document') return false
    if (f.tab === 'folders' && i.kind !== 'folder') return false
    if (f.person !== ALL_PEOPLE && !(i.kind === 'document' && i.sharedById === f.person)) return false
    if (needle === '') return true
    return i.name.toLowerCase().includes(needle) || (i.workspaceName ?? '').toLowerCase().includes(needle)
  })
}
