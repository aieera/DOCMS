// Mocked backend for the workspace files explorer (SP3): journey 60 drives it, and the a11y (70),
// keyboard (71) and RTL-geometry (72) journeys put the same workspace on screen, so what they
// measure is what 60 exercises.
//
// `mockExplorer` registers only the explorer's own routes. Its caller has already installed the
// lowest-priority catch-all that ABORTS any API call a test forgot to mock (`mockApp` of
// list-pages-mocks, or the `mockCore` of 70/71/72), and the shell's calls (notifications, the task
// badge, /auth/me). Playwright tries the LAST-registered route first, so the routes below outrank
// those, and a handler that has nothing to say about a request (another workspace, another path)
// calls `route.fallback()` to hand it on.
//
// What the explorer reads, and so what must be served (the wire is proto3 JSON: int64 counts and
// sizes arrive as STRINGS, and the explorer must number-ise them):
//   - GET /workspaces/{id}            the workspace
//   - GET /workspaces/{id}/members    the header's member stack
//   - GET /workspaces/{id}/folders    the folders under `parent_folder_id`, else the PARENTLESS ones.
//                                     The root view lists the parentless folders and hides the
//                                     designated root folder (`findRootFolder`: the one named Root),
//                                     whose documents are the root files.
//   - GET /folders/{id}               one folder. Its ancestors are NOT on the wire: the client
//                                     walks `parent_folder_id` upward through this route, so a mock
//                                     that does not serve it makes the crumbs and Up give up.
//   - GET /workspaces/{id}/documents  one page of the folder `folder_id`, sorted and filtered as the
//                                     service does (`sort_by`, `sort_order`, `query`), paged by
//                                     `pagination.page_size` / `pagination.page_token`.
// plus the writes a journey makes (move, tag, delete, create note, initiate an upload).
//
// The mock is stateful where a journey needs it: a moved document leaves the folder it was in and
// shows in the one it went to, and the folders' document counts follow. State lives in the closure
// of one `mockExplorer` call, so every test starts afresh. Every request the routes answer is
// recorded (`requests`), so a test asserts on what the page ASKED for, not only on what it drew.

import type { Page, Route } from '@playwright/test'

import { ADA, ME, OMAR, TENANT, WS, json } from './list-pages-mocks'

/** The folders of the standard tree, by name. */
export const FOLDER = {
  /** The designated root folder: hidden in the root view, it holds the root files. */
  root: 'f-root',
  nda: 'f-nda',
  drafts: 'f-drafts',
  /** A child of NDAs, so the ancestors walk and Up have a second level. */
  signed: 'f-signed',
  /** `large: true` only: 130 files, one page of 100 and a second of 30. */
  archive: 'f-archive',
  /** `large: true` only: 260 files, past the 200 where Details and Tiles window their rows. */
  scans: 'f-scans',
} as const

/** The documents of the standard tree, by name. */
export const FILE = {
  msa: 'd-msa',
  supplier: 'd-supplier',
  /** In NDAs/Signed. */
  signedNda: 'd-signed',
} as const

export const MSA_TITLE = 'Master Services Agreement.pdf'
export const SUPPLIER_TITLE = 'Supplier NDA.docx'
export const SIGNED_TITLE = 'Signed mutual NDA.pdf'

export type ExplorerOptions = {
  /** The workspace the routes answer for; default `ws-1`, the Contracts of the list-pages fixtures. */
  workspaceId?: string
  workspaceName?: string
  /** Adds the Archive (130 files) and Scans (260 files) folders, for the paging and windowing checks. */
  large?: boolean
  /** Longer names for a geometry sweep that wants text to overflow with: the first file's title and the NDAs folder's name. */
  msaTitle?: string
  ndaFolderName?: string
}

type FolderRow = {
  id: string
  workspace_id: string
  parent_folder_id?: string
  name: string
  path: string
  depth: number
  visibility: 'shared' | 'private'
  created_at: string
  updated_at: string
}

type DocRow = {
  id: string
  tenant_id: string
  workspace_id: string
  folder_id: string
  title: string
  description: string
  lifecycle_state: string
  mime_type: string
  total_size_bytes: string
  version_count: number
  current_version_id: string
  tags: string[]
  created_by: string
  created_by_name: string
  created_at: string
  updated_at: string
  has_thumbnail: boolean
  doc_type?: string
}

export type Recorded = {
  method: string
  /** The URL path without the origin, e.g. `/api/v1/documents/d-msa/move`. */
  path: string
  query: Record<string, string>
  body: unknown
}

export type ExplorerMock = {
  workspaceId: string
  /** Every request the explorer routes answered, oldest first. */
  requests: Recorded[]
  /** The GET document-list requests, oldest first. */
  lists(): Recorded[]
  /** The requests of `method` whose path matches `pattern`. */
  calls(method: string, pattern: RegExp): Recorded[]
  /** The id of the document list's folder for a request. */
  folderOf(list: Recorded): string | undefined
  /** The live documents (a move changes `folder_id`). */
  docs: DocRow[]
}

const PDF = 'application/pdf'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

/** Parses a JSON request body, `null` when there is none. */
function bodyOf(route: Route): unknown {
  try {
    return route.request().postDataJSON()
  } catch {
    return null
  }
}

export async function mockExplorer(page: Page, options: ExplorerOptions = {}): Promise<ExplorerMock> {
  const ws = options.workspaceId ?? WS.contracts
  const wsName = options.workspaceName ?? 'Contracts'
  const requests: Recorded[] = []
  const at = '2026-10-01T09:00:00Z'

  // Set E2E_LOG_ABORTS=1 to print every API call nobody mocked (the catch-all aborts it), which
  // is how a new fixture finds out what a page asks for.
  if (process.env.E2E_LOG_ABORTS) {
    page.on('requestfailed', (r) => {
      if (r.url().includes('/api/v1/')) console.log('[unmocked]', r.method(), r.url().replace(/^https?:\/\/[^/]+/, ''))
    })
  }

  const byId = new Map<string, FolderRow>()
  const folder = (id: string, name: string, parent?: string, over: Partial<FolderRow> = {}): FolderRow => {
    // The path and depth follow the parent, which is defined first.
    const above = parent ? byId.get(parent) : undefined
    const row: FolderRow = {
      id,
      workspace_id: ws,
      ...(parent ? { parent_folder_id: parent } : {}),
      name,
      path: `${above?.path ?? ''}/${name}`,
      depth: above ? above.depth + 1 : 0,
      visibility: 'shared',
      created_at: at,
      updated_at: at,
      ...over,
    }
    byId.set(id, row)
    return row
  }
  const file = (id: string, title: string, folderId: string, over: Partial<DocRow> = {}): DocRow => ({
    id,
    tenant_id: TENANT,
    workspace_id: ws,
    folder_id: folderId,
    title,
    description: '',
    lifecycle_state: 'LIFECYCLE_STATE_ACTIVE',
    mime_type: PDF,
    total_size_bytes: '128934',
    version_count: 1,
    current_version_id: `v-${id}`,
    tags: [],
    created_by: ME,
    created_by_name: 'Me',
    created_at: '2026-09-01T09:00:00Z',
    updated_at: '2026-10-10T09:00:00Z',
    has_thumbnail: false,
    ...over,
  })

  // Root, NDAs and Drafts are parentless (the root view lists them; Root is the designated root
  // folder and is hidden). Signed lives under NDAs.
  const folders: FolderRow[] = [
    folder(FOLDER.root, 'Root', undefined, { created_at: '2026-01-01T09:00:00Z' }),
    folder(FOLDER.nda, options.ndaFolderName ?? 'NDAs'),
    folder(FOLDER.drafts, 'Drafts'),
    folder(FOLDER.signed, 'Signed', FOLDER.nda),
  ]
  const docs: DocRow[] = [
    file(FILE.msa, options.msaTitle ?? MSA_TITLE, FOLDER.root, {
      tags: ['contract', 'legal'],
      version_count: 3,
      total_size_bytes: '128934',
      updated_at: '2026-10-20T09:00:00Z',
      description: 'The master agreement governing all statements of work.',
    }),
    file(FILE.supplier, SUPPLIER_TITLE, FOLDER.root, {
      mime_type: DOCX,
      total_size_bytes: '52310',
      updated_at: '2026-10-25T09:00:00Z',
    }),
    file(FILE.signedNda, SIGNED_TITLE, FOLDER.signed, { total_size_bytes: '20480', updated_at: '2026-10-05T09:00:00Z' }),
  ]
  if (options.large) {
    folders.push(folder(FOLDER.archive, 'Archive'), folder(FOLDER.scans, 'Scans'))
    for (let i = 1; i <= 130; i++) {
      const n = String(i).padStart(3, '0')
      docs.push(file(`d-arc-${n}`, `Archive ${n}.pdf`, FOLDER.archive, { total_size_bytes: String(1000 + i) }))
    }
    for (let i = 1; i <= 260; i++) {
      const n = String(i).padStart(3, '0')
      docs.push(file(`d-scan-${n}`, `Scan ${n}.pdf`, FOLDER.scans, { total_size_bytes: String(2000 + i) }))
    }
  }

  const docsIn = (folderId: string) => docs.filter((d) => d.folder_id === folderId)
  const childrenOf = (folderId: string | undefined) =>
    folders.filter((f) => (folderId ? f.parent_folder_id === folderId : !f.parent_folder_id))
  // The counts follow the data: a move changes both folders'.
  const wire = (f: FolderRow) => ({
    ...f,
    document_count: String(docsIn(f.id).length),
    child_folder_count: String(childrenOf(f.id).length),
  })

  const record = (route: Route): Recorded => {
    const url = new URL(route.request().url())
    const entry: Recorded = {
      method: route.request().method(),
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      body: bodyOf(route),
    }
    requests.push(entry)
    return entry
  }
  const segments = (path: string) => path.split('/').filter(Boolean)

  // ---- The workspace: itself, its members, its folders, its documents ----------------------

  await page.route(`**/api/v1/workspaces/${ws}**`, async (route) => {
    const url = new URL(route.request().url())
    const [, , , id, sub] = segments(url.pathname)
    if (id !== ws) return route.fallback()
    const method = route.request().method()

    if (!sub) {
      if (method !== 'GET') return route.fallback()
      record(route)
      return route.fulfill(json({
        id: ws,
        name: wsName,
        description: 'Executed agreements, indexed by counterparty',
        document_count: String(docs.length),
        member_count: '3',
        shared_with_count: '0',
        created_at: at,
        created_by: ME,
      }))
    }
    if (sub === 'members' && method === 'GET') {
      record(route)
      const member = (user_id: string, display_name: string, email: string, role: string) => ({
        user_id, email, display_name, role, added_at: at,
      })
      return route.fulfill(json({
        items: [
          member(ME, 'Me', 'me@example.com', 'admin'),
          member(ADA, 'Ada Lovelace', 'ada@example.com', 'member'),
          member(OMAR, 'Omar Haddad', 'omar@example.com', 'viewer'),
        ],
      }))
    }
    if (sub === 'folders') {
      const entry = record(route)
      if (method === 'GET') {
        return route.fulfill(json({ folders: childrenOf(entry.query.parent_folder_id).map(wire) }))
      }
      if (method === 'POST') {
        const body = entry.body as { name: string; parent_folder_id?: string; visibility?: 'shared' | 'private' }
        const created = folder(`f-new-${folders.length + 1}`, body.name, body.parent_folder_id, { visibility: body.visibility ?? 'shared' })
        folders.push(created)
        return route.fulfill(json(wire(created), 201))
      }
      return route.fallback()
    }
    if (sub === 'documents' && method === 'GET') {
      const entry = record(route)
      const q = entry.query
      const query = (q.query ?? '').trim().toLowerCase()
      let rows = docs.filter((d) => d.folder_id === q.folder_id && (!query || d.title.toLowerCase().includes(query)))
      const dir = q.sort_order === 'SORT_ORDER_DESC' ? -1 : 1
      const key = q.sort_by ?? 'title'
      rows = [...rows].sort((a, b) => {
        const by =
          key === 'size_bytes'
            ? Number(a.total_size_bytes) - Number(b.total_size_bytes)
            : key === 'updated_at'
              ? a.updated_at.localeCompare(b.updated_at)
              : key === 'mime_type'
                ? a.mime_type.localeCompare(b.mime_type)
                : a.title.localeCompare(b.title, 'en', { numeric: true, sensitivity: 'base' })
        return dir * by || a.title.localeCompare(b.title)
      })
      const size = Number(q['pagination.page_size'] ?? 50)
      const offset = Number(q['pagination.page_token'] || 0)
      const next = offset + size < rows.length ? String(offset + size) : ''
      return route.fulfill(json({ documents: rows.slice(offset, offset + size), next_page_token: next, total_count: String(rows.length) }))
    }
    return route.fallback()
  })

  // ---- Folders and documents by id ---------------------------------------------------------

  await page.route('**/api/v1/folders/*', async (route) => {
    const id = segments(new URL(route.request().url()).pathname)[3]
    const found = folders.find((f) => f.id === id)
    if (!found) return route.fallback()
    const method = route.request().method()
    if (method === 'GET') {
      record(route)
      return route.fulfill(json(wire(found)))
    }
    if (method === 'PATCH') {
      const entry = record(route)
      const body = entry.body as { name?: string; new_parent_folder_id?: string }
      if (body.name !== undefined) found.name = body.name
      if (body.new_parent_folder_id) found.parent_folder_id = body.new_parent_folder_id
      return route.fulfill(json(wire(found)))
    }
    if (method === 'DELETE') {
      record(route)
      folders.splice(folders.indexOf(found), 1)
      return route.fulfill({ status: 204 })
    }
    return route.fallback()
  })

  await page.route('**/api/v1/documents/**', async (route) => {
    const [, , , id, action] = segments(new URL(route.request().url()).pathname)
    const method = route.request().method()
    if (id === 'duplicates') {
      record(route)
      return route.fulfill(json({ matches: [], count: 0 }))
    }
    const found = docs.find((d) => d.id === id)
    if (!found) return route.fallback()

    if (!action) {
      if (method === 'GET') {
        record(route)
        return route.fulfill(json(found))
      }
      if (method === 'PATCH') {
        const entry = record(route)
        Object.assign(found, entry.body as Partial<DocRow>)
        return route.fulfill(json(found))
      }
      if (method === 'DELETE') {
        record(route)
        docs.splice(docs.indexOf(found), 1)
        return route.fulfill({ status: 204 })
      }
      return route.fallback()
    }
    if (action === 'move' && method === 'POST') {
      const entry = record(route)
      found.folder_id = (entry.body as { target_folder_id: string }).target_folder_id
      return route.fulfill(json(found))
    }
    if (action === 'tag-suggestions' && method === 'GET') {
      record(route)
      // One pending suggestion on the Master Services Agreement: the pane draws its callout.
      return route.fulfill(json({
        suggestions: found.id === FILE.msa
          ? [{
              id: 'ts-1', document_id: found.id, version_id: found.current_version_id, tag_name: 'master-agreement',
              source: 'classification', source_detail: {}, confidence: 0.92, status: 'pending', created_at: at,
            }]
          : [],
        config: {
          enabled: true, auto_apply_threshold: 0.95, suggest_threshold: 0.6, max_tags_per_document: 8,
          blocked_tags: [], source_weights: {},
        },
      }))
    }
    if (action === 'versions' && method === 'GET') {
      record(route)
      return route.fulfill(json({
        versions: Array.from({ length: found.version_count }, (_, i) => ({
          id: `${found.current_version_id}-${found.version_count - i}`,
          document_id: found.id,
          version_number: found.version_count - i,
          size_bytes: found.total_size_bytes,
          created_by: ME,
          created_at: found.updated_at,
          is_current: i === 0,
        })),
      }))
    }
    return route.fallback()
  })

  // New note: the page navigates to the new document's route.
  await page.route('**/api/v1/notes', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const entry = record(route)
    const body = entry.body as { folder_id: string; title?: string }
    const created = file('d-note-1', body.title ?? 'Untitled note', body.folder_id, {
      doc_type: 'note',
      mime_type: 'text/markdown',
      total_size_bytes: '0',
    })
    docs.push(created)
    return route.fulfill(json(created, 201))
  })

  // An upload: initiate is answered with a refusal, so the flow stops there with nothing created
  // and the journey asserts on the request alone (what was uploaded, and where it was to land).
  await page.route('**/api/v1/storage/uploads/initiate', (route) => {
    record(route)
    return route.fulfill(json({ error: 'e2e: the journey stops at the first request' }, 400))
  })

  // A folder's recent activity (the folder pane reads it for owners and admins).
  await page.route('**/api/v1/audit/events**', (route) => {
    // Only the folder pane's read: another page's audit log is its own mock's (or the catch-all's).
    if (new URL(route.request().url()).searchParams.get('resource_type') !== 'folder') return route.fallback()
    record(route)
    return route.fulfill(json({
      events: [
        { id: 'ev-1', action: 'dms.folder.created.v1', actor_name: 'Ada Lovelace', created_at: '2026-10-20T09:00:00Z' },
        { id: 'ev-2', action: 'dms.folder.renamed.v1', actor_name: 'Me', created_at: '2026-10-22T09:00:00Z' },
      ],
    }))
  })

  // The viewer behind Quick look builds on the document route, which asks for the tenant's schema.
  await page.route('**/api/v1/tenants/metadata-schema', (route) => route.fulfill(json({ properties: [] })))

  return {
    workspaceId: ws,
    requests,
    lists: () => requests.filter((r) => r.method === 'GET' && /\/workspaces\/[^/]+\/documents$/.test(r.path)),
    calls: (method, pattern) => requests.filter((r) => r.method === method && pattern.test(r.path)),
    folderOf: (list) => list.query.folder_id,
    docs,
  }
}
