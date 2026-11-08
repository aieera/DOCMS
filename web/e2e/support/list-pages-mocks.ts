// Mocked backend for the four rebuilt list pages (Workspaces, Tasks, Trash,
// Shared with me): journey 59 drives them, and the screenshot script of the
// SP2 hand-back reuses the same fixtures so the pictures show what the tests
// exercised.
//
// Same shape as `mockCore` in 70-a11y.spec.ts: a LOWEST-priority catch-all
// that ABORTS any API call the test forgot to mock (so nothing escapes to a
// gateway a dev machine may have running; a live 401 there logs the app out
// at a random moment), then the shell's own calls, then one `mockX` per page.
//
// Route order. Playwright tries the LAST-registered route first, so:
//   - the catch-all is registered first and every other route outranks it;
//   - a broad glob is registered BEFORE a narrower one it also matches
//     (`/admin/trash**` before `/admin/trash/folders**`, or the folder
//     request is answered with the document rows);
//   - a handler that must step aside for a sibling calls `route.fallback()`.
//
// The page mocks are stateful where the journey needs it: a rename shows in
// the refetched list, a completed task leaves the open list, a restored
// document leaves the trash, as the real services behave. State lives in the
// closure of one `mockX` call, so every test (every page) starts afresh.
//
// Proto int64 counts are sent as JSON STRINGS (`document_count: '12'`), as the
// gateway's protojson does; the pages must number-ise them.

import type { Page, Route } from '@playwright/test'

export const TENANT = 't-1'
export const ME = 'u-1'
export const ADA = 'u-2'
export const OMAR = 'u-3'

/** Workspace ids, by the name they carry in the fixtures. */
export const WS = { contracts: 'ws-1', finance: 'ws-2', board: 'ws-3', hr: 'ws-4' } as const

export type Role = 'owner' | 'member'

export function json(body: unknown, status = 200) {
  return { status, contentType: 'application/json', body: JSON.stringify(body) }
}

const noContent = { status: 204 }

// ---- The app: shell calls --------------------------------------------------

const primed = new WeakSet<Page>()

/**
 * Signs `role` in and answers the shell's own calls (notifications, the task
 * badge, the saved searches, the user directory with `u-1` Me and `u-2` Ada
 * Lovelace, the workspace list the trash and shared pages name locations
 * from).
 *
 * Callable again on the same page to switch role mid-test: the catch-all and
 * the shell mocks are registered only the first time (a second catch-all
 * would outrank every page mock registered since), later calls only
 * re-register `/auth/me`, which outranks the earlier one.
 */
export async function mockApp(page: Page, role: Role): Promise<void> {
  if (!primed.has(page)) {
    primed.add(page)
    await page.route('**/api/v1/**', (r) => r.abort())
    await page.route('**/api/v1/notifications', (r) => r.fulfill(json({ items: [], total_count: 0 })))
    await page.route('**/api/v1/notifications/unread-count', (r) => r.fulfill(json({ count: 2 })))
    await page.route('**/api/v1/notifications?**', (r) => r.fulfill(json({ items: [], total_count: 0 })))
    await page.route('**/api/v1/tasks/mine**', (r) => r.fulfill(json([])))
    await page.route('**/api/v1/workflows/tasks**', (r) => r.fulfill(json([])))
    await page.route('**/api/v1/saved-searches**', (r) => r.fulfill(json([])))
    await page.route('**/api/v1/auth/users/directory**', (r) =>
      r.fulfill(json({
        users: [
          { id: ME, display_name: 'Me', email: 'me@example.com' },
          { id: ADA, display_name: 'Ada Lovelace', email: 'ada@example.com' },
        ],
      })),
    )
    await page.route('**/api/v1/workspaces', (r) => r.fulfill(json({ workspaces: workspaceFixtures() })))
  }
  await page.route('**/api/v1/auth/me', (r) =>
    r.fulfill(json({
      id: ME, email: 'me@example.com', display_name: 'Me',
      role, tenant_id: TENANT, tenant_slug: 'demo',
    })),
  )
}

// ---- Workspaces ------------------------------------------------------------

type WorkspaceFixture = {
  id: string
  name: string
  description: string
  document_count: string
  member_count: string
  shared_with_count: string
  created_at: string
  created_by: string
}

// Four workspaces, two of them shared (`shared_with_count > 0`). Newest first
// they run Board materials, Contracts, Finance, HR archive; by documents
// Finance (30), Contracts (12), HR archive (5), Board materials (0, which
// draws the empty-workspace row with its Upload).
function workspaceFixtures(): WorkspaceFixture[] {
  return [
    { id: WS.contracts, name: 'Contracts', description: 'Executed agreements, indexed by counterparty',
      document_count: '12', member_count: '3', shared_with_count: '2',
      created_at: '2026-10-01T09:00:00Z', created_by: ME },
    { id: WS.finance, name: 'Finance', description: 'Invoices, budgets and audit evidence',
      document_count: '30', member_count: '1', shared_with_count: '0',
      created_at: '2026-09-15T09:00:00Z', created_by: ME },
    { id: WS.board, name: 'Board materials', description: '',
      document_count: '0', member_count: '4', shared_with_count: '3',
      created_at: '2026-10-20T09:00:00Z', created_by: ADA },
    { id: WS.hr, name: 'HR archive', description: 'Closed personnel files',
      document_count: '5', member_count: '1', shared_with_count: '0',
      created_at: '2026-08-01T09:00:00Z', created_by: ME },
  ]
}

/** `/workspaces` with the four fixtures; a PATCH changes the name and description in the next list. */
export async function mockWorkspaces(page: Page): Promise<void> {
  const list = workspaceFixtures()
  await page.route('**/api/v1/workspaces', (r) => r.fulfill(json({ workspaces: list })))
  // One path segment after /workspaces: the workspace itself, not its folders.
  await page.route('**/api/v1/workspaces/*', async (r) => {
    const id = new URL(r.request().url()).pathname.split('/').pop()
    const ws = list.find((w) => w.id === id)
    if (!ws) return r.fallback()
    switch (r.request().method()) {
      case 'GET':
        return r.fulfill(json(ws))
      case 'PATCH': {
        const body = r.request().postDataJSON() as { name?: string; description?: string }
        if (body.name !== undefined) ws.name = body.name
        if (body.description !== undefined) ws.description = body.description
        return r.fulfill(json(ws))
      }
      default:
        return r.fallback()
    }
  })
}

// ---- Tasks -----------------------------------------------------------------

type TaskFixture = {
  id: string
  title: string
  description: string
  status: 'open' | 'in_progress' | 'done' | 'cancelled'
  priority: 'low' | 'normal' | 'high' | 'urgent'
  source: 'user' | 'workflow'
  due_at: string | null
  created_by: string
  completed_at?: string | null
  created_at: string
  updated_at: string
  assignees: { user_id: string; added_by: string; added_at: string }[]
  documents: { document_id: string; workspace_id: string; title: string; linked_by: string; linked_at: string }[]
}

/**
 * Three tasks for `u-1`: an overdue urgent one Ada asked of two people with a
 * linked document (`t-1`), one in progress (`t-2`) and a finished one (`t-3`).
 * `GET /tasks` honours `filter`, `status`, `priority`, `include_completed`,
 * `limit` and `offset` as the service does (a finished task is listed only on
 * request), so the stats, the segment counts and the list all agree. POST
 * creates, and complete / reopen / start / cancel change the status.
 */
export async function mockTasks(page: Page): Promise<void> {
  const at = '2026-10-20T09:00:00Z'
  const assignee = (id: string) => ({ user_id: id, added_by: ADA, added_at: at })
  const base = { source: 'user' as const, created_at: at, updated_at: at }
  const tasks: TaskFixture[] = [
    { ...base, id: 't-1', title: 'Review the NDA', description: 'Second pass', status: 'open',
      priority: 'urgent', due_at: '2026-01-05T09:00:00Z', created_by: ADA,
      assignees: [assignee(ME), assignee(ADA)],
      documents: [{ document_id: 'd-1', workspace_id: WS.contracts, title: 'Master Services Agreement',
        linked_by: ADA, linked_at: at }] },
    { ...base, id: 't-2', title: 'Countersign the renewal', description: '', status: 'in_progress',
      priority: 'high', due_at: null, created_by: ME, assignees: [assignee(ME)], documents: [] },
    { ...base, id: 't-3', title: 'File the signed copy', description: '', status: 'done',
      priority: 'low', due_at: null, created_by: ME, completed_at: at,
      assignees: [assignee(ME)], documents: [] },
  ]

  await page.route('**/api/v1/tasks?**', (r) => {
    const q = new URL(r.request().url()).searchParams
    const filter = q.get('filter') ?? 'mine'
    let items = tasks.filter((t) =>
      filter === 'created' ? t.created_by === ME : filter === 'all' ? true : t.assignees.some((a) => a.user_id === ME),
    )
    const status = q.get('status')
    if (status) items = items.filter((t) => t.status === status)
    else if (q.get('include_completed') !== 'true') {
      items = items.filter((t) => t.status === 'open' || t.status === 'in_progress')
    }
    const priority = q.get('priority')
    if (priority) items = items.filter((t) => t.priority === priority)
    const limit = Number(q.get('limit') ?? 50)
    const offset = Number(q.get('offset') ?? 0)
    return r.fulfill(json({ items: items.slice(offset, offset + limit), total: items.length, limit, offset }))
  })

  // POST /tasks (no query string, so the list route above does not match).
  await page.route('**/api/v1/tasks', async (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    const body = r.request().postDataJSON() as { title: string; assignee_ids?: string[] }
    const created: TaskFixture = {
      ...base, id: `t-new-${tasks.length + 1}`, title: body.title, description: '', status: 'open',
      priority: 'normal', due_at: null, created_by: ME,
      assignees: (body.assignee_ids ?? []).map(assignee), documents: [],
    }
    tasks.unshift(created)
    return r.fulfill(json(created, 201))
  })

  const TRANSITION: Record<string, TaskFixture['status']> = {
    complete: 'done', reopen: 'open', start: 'in_progress', cancel: 'cancelled',
  }
  await page.route('**/api/v1/tasks/*/*', async (r) => {
    const [, , , , id, action] = new URL(r.request().url()).pathname.split('/')
    const task = tasks.find((t) => t.id === id)
    const next = TRANSITION[action]
    if (r.request().method() !== 'POST' || !task || !next) return r.fallback()
    task.status = next
    task.completed_at = next === 'done' ? at : null
    return r.fulfill(json(task))
  })
}

/**
 * The Approvals segment: two pending approval steps (`wt-1`, `wt-2`) and a
 * finished one. `GET /workflows/tasks?status=` filters like the service.
 */
export async function mockApprovals(page: Page): Promise<void> {
  const step = (id: string, over: Record<string, unknown>) => ({
    id, tenant_id: TENANT, instance_id: `inst-${id}`, document_id: `d-${id}`,
    assignee_id: ME, status: 'pending', created_at: '2026-10-25T09:00:00Z', ...over,
  })
  const all = [
    step('wt-1', { step_name: 'Legal review', document_title: 'NDA.pdf' }),
    step('wt-2', { step_name: 'Finance review', document_title: 'MSA.pdf', due_at: '2026-11-04T09:00:00Z' }),
    step('wt-3', { step_name: 'Compliance sign-off', document_title: 'Policy.docx', status: 'completed',
      completed_at: '2026-10-22T09:00:00Z' }),
  ]
  await page.route('**/api/v1/workflows/tasks**', (r) => {
    const status = new URL(r.request().url()).searchParams.get('status')
    return r.fulfill(json(status ? all.filter((t) => t.status === status) : all))
  })
}

// ---- Trash -----------------------------------------------------------------

type TrashDoc = {
  id: string
  title: string
  workspace_id: string
  mime_type: string
  total_size_bytes: number
  lifecycle_state: string
  deleted_by_name: string
  deleted_at: string
  user_cleared?: boolean
  /** In the signed-in user's own trash (`GET /trash`). */
  mine: boolean
}

const stripOwnFlag = ({ mine: _mine, ...doc }: TrashDoc) => doc

// The routes only the owner's trash registers. One list, so `mockTrash` and `dropAdminTrash`
// cannot drift apart.
const ADMIN_TRASH_ROUTES = {
  documents: '**/api/v1/admin/trash**',
  folders: '**/api/v1/admin/trash/folders**',
  folderRestore: '**/api/v1/folders/*/restore',
  emptyScan: '**/api/v1/admin/folders/empty**',
} as const

/**
 * Take the owner's admin trash routes away (see `mockTrash`): from here on a call to them falls
 * through to the catch-all abort that `mockApp` installs. Call it when a test switches from the
 * owner to a member.
 */
export async function dropAdminTrash(page: Page): Promise<void> {
  for (const glob of Object.values(ADMIN_TRASH_ROUTES)) await page.unroute(glob)
}

/**
 * The trash for `role`. Both audiences share one set of deleted items, so a
 * test can sign in as the owner, work the list, then `mockApp(page, 'member')`
 * and look at the same trash as a member:
 *   - six documents: `tr-1` cleared by its deleter, `tr-2` under legal hold,
 *     `tr-3`, `tr-4` and `tr-6` deleted by the signed-in user (`mine`), `tr-5`;
 *   - one folder cohort, `tf-1`, and two empty folders for the clean-up banner.
 * Restoring or purging an item removes it from every list; "Remove from my
 * trash" (DELETE /trash/<id>) leaves the tenant list and flags the item
 * `user_cleared`.
 *
 * The member routes (`/trash`) are registered for both roles: an owner's page
 * reads its own list too. The admin routes are registered for the owner only
 * (a member's page never calls them, and a stray call would then be aborted
 * and visible). A test that signs in as the owner first and then switches to
 * a member calls `dropAdminTrash(page)` at the switch, so the owner's admin
 * routes do not outlive the owner and a member page's stray admin call is
 * aborted all the same.
 */
export async function mockTrash(page: Page, role: Role): Promise<void> {
  const doc = (id: string, title: string, over: Partial<TrashDoc>): TrashDoc => ({
    id, title, workspace_id: WS.contracts, mime_type: 'application/pdf', total_size_bytes: 128934,
    lifecycle_state: 'LIFECYCLE_STATE_ACTIVE', deleted_by_name: 'Me', deleted_at: '2026-09-20T09:00:00Z',
    mine: false, ...over,
  })
  const docs: TrashDoc[] = [
    doc('tr-1', 'Master Services Agreement (executed)', { deleted_by_name: 'Alice Administrator',
      deleted_at: '2026-09-20T09:00:00Z', user_cleared: true }),
    doc('tr-2', 'Q3 board pack (draft)', { deleted_by_name: 'Bob Reviewer', total_size_bytes: 884120,
      lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD', deleted_at: '2026-09-18T14:30:00Z' }),
    doc('tr-3', 'Signed renewal — Contoso', { total_size_bytes: 52310, deleted_at: '2026-09-23T10:00:00Z', mine: true }),
    doc('tr-4', 'Vendor onboarding checklist', { total_size_bytes: 20480, workspace_id: WS.finance,
      deleted_at: '2026-09-22T10:00:00Z', mine: true }),
    doc('tr-5', 'Archived vendor contracts', { deleted_by_name: 'Bob Reviewer', total_size_bytes: 4_200_000,
      deleted_at: '2026-09-17T08:00:00Z' }),
    doc('tr-6', 'Supplier NDA — Fabrikam', { total_size_bytes: 31744, workspace_id: WS.finance,
      deleted_at: '2026-09-21T10:00:00Z', mine: true }),
  ]
  const folders = [
    { id: 'tf-1', name: 'Non-disclosure agreements', workspace_id: WS.contracts, workspace_name: 'Contracts',
      visibility: 'private', deleted_by: ME, deleted_at: '2026-09-24T09:00:00Z', cohort_docs: 4, restorable: true },
  ]
  const remove = <T extends { id: string }>(list: T[], id: string | undefined) => {
    const i = list.findIndex((x) => x.id === id)
    if (i >= 0) list.splice(i, 1)
  }
  const idOf = (r: Route, after: string) => {
    const parts = new URL(r.request().url()).pathname.split('/')
    return parts[parts.indexOf(after) + 1]
  }

  // The viewer's own trash, and its restore / remove calls.
  await page.route('**/api/v1/trash**', (r) => {
    const method = r.request().method()
    const path = new URL(r.request().url()).pathname
    if (method === 'GET' && path.endsWith('/trash')) {
      return r.fulfill(json({ items: docs.filter((d) => d.mine).map(stripOwnFlag) }))
    }
    const id = idOf(r, 'trash')
    if (method === 'POST' && path.endsWith('/restore')) {
      remove(docs, id)
      return r.fulfill(noContent)
    }
    if (method === 'DELETE') {
      const d = docs.find((x) => x.id === id)
      if (d) {
        d.mine = false
        d.user_cleared = true
      }
      return r.fulfill(noContent)
    }
    return r.fallback()
  })
  if (role !== 'owner') return

  // Tenant-wide documents. Registered BEFORE the folders route below: this
  // glob also matches `/admin/trash/folders`.
  await page.route(ADMIN_TRASH_ROUTES.documents, (r) => {
    const method = r.request().method()
    const path = new URL(r.request().url()).pathname
    if (method === 'GET' && path.endsWith('/admin/trash')) {
      return r.fulfill(json({ items: docs.map(stripOwnFlag) }))
    }
    const id = idOf(r, 'trash')
    if (method === 'POST' && path.endsWith('/restore')) {
      remove(docs, id)
      return r.fulfill(noContent)
    }
    if (method === 'DELETE' && path.endsWith('/admin/trash')) {
      docs.length = 0
      folders.length = 0
      return r.fulfill(json({ purged_folders: 1, purged_documents: 6, skipped: [] }))
    }
    if (method === 'DELETE') {
      remove(docs, id)
      return r.fulfill(noContent)
    }
    return r.fallback()
  })
  await page.route(ADMIN_TRASH_ROUTES.folders, (r) => {
    const method = r.request().method()
    if (method === 'GET') return r.fulfill(json({ items: folders }))
    if (method === 'DELETE') {
      remove(folders, idOf(r, 'folders'))
      return r.fulfill(json({ folders_deleted: 1, documents_deleted: 4 }))
    }
    return r.fallback()
  })
  await page.route(ADMIN_TRASH_ROUTES.folderRestore, (r) => {
    remove(folders, idOf(r, 'folders'))
    return r.fulfill(noContent)
  })
  // The maintenance scan behind the clean-up banner.
  await page.route(ADMIN_TRASH_ROUTES.emptyScan, (r) =>
    r.fulfill(json({
      items: [
        { id: 'ef-1', name: 'Scans (aborted ingest)', workspace_id: WS.contracts, path: '/Scans', depth: 1,
          created_at: '2026-08-01T09:00:00Z' },
        { id: 'ef-2', name: 'Temp', workspace_id: WS.finance, path: '/Temp', depth: 1,
          created_at: '2026-08-02T09:00:00Z' },
      ],
      count: 2,
      truncated: false,
    })),
  )
}

// ---- Shared with me --------------------------------------------------------

export const SHARED_DOC_A = 'sd-0001'
export const SHARED_DOC_B = 'sd-0002'
export const SHARED_DOC_C = 'sd-0003'

/**
 * Three documents from two sharers and one folder shared through a group:
 *   A  Vendor onboarding checklist.pdf   Ada Lovelace  can edit    Contracts
 *   B  Budget forecast Q4.xlsx           Omar Haddad   via group   Finance
 *   C  Board minutes September.docx      Ada Lovelace  can view    Contracts
 *   F  Non-disclosure agreements         (folder)      via group   Contracts
 * A query for "contracts" therefore matches A, C and the folder (their
 * workspace), and the person filter on Ada keeps A and C only.
 */
export async function mockShared(page: Page): Promise<void> {
  const grant = (id: string, resource: string, over: Record<string, unknown>) => ({
    id, resource_type: 'document', resource_id: resource, principal_type: 'user', principal_id: ME,
    capability: 'view', granted_by: ADA, granted_at: '2026-10-24T09:00:00Z', ...over,
  })
  await page.route('**/api/v1/permissions/mine', (r) =>
    r.fulfill(json([
      grant('g-1', SHARED_DOC_A, { capability: 'edit', granted_by: ADA, granted_at: '2026-10-24T09:00:00Z' }),
      grant('g-2', SHARED_DOC_B, { principal_type: 'group', granted_by: OMAR, granted_at: '2026-10-19T09:00:00Z' }),
      grant('g-3', SHARED_DOC_C, { capability: 'view', granted_by: ADA, granted_at: '2026-10-12T09:00:00Z' }),
    ])),
  )
  const document = (id: string, workspace: string, title: string, mime: string, size: string) => ({
    id, workspace_id: workspace, folder_id: 'f-1', title, lifecycle_state: 'active', mime_type: mime,
    total_size_bytes: size, tags: [], version_count: 1, created_by: ADA, created_at: '2026-09-01T09:00:00Z',
  })
  const documents: Record<string, ReturnType<typeof document>> = {
    [SHARED_DOC_A]: document(SHARED_DOC_A, WS.contracts, 'Vendor onboarding checklist.pdf', 'application/pdf', '128934'),
    [SHARED_DOC_B]: document(SHARED_DOC_B, WS.finance, 'Budget forecast Q4.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '52310'),
    [SHARED_DOC_C]: document(SHARED_DOC_C, WS.contracts, 'Board minutes September.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '20480'),
  }
  await page.route('**/api/v1/documents/*', (r) => {
    const found = documents[new URL(r.request().url()).pathname.split('/').pop() ?? '']
    return found ? r.fulfill(json(found)) : r.fallback()
  })
  // The directory names the sharers: Ada from the shell's own mock, Omar added.
  await page.route('**/api/v1/auth/users/directory**', (r) =>
    r.fulfill(json({
      users: [
        { id: ME, display_name: 'Me', email: 'me@example.com' },
        { id: ADA, display_name: 'Ada Lovelace', email: 'ada@example.com' },
        { id: OMAR, display_name: 'Omar Haddad', email: 'omar@example.com' },
      ],
    })),
  )
  await page.route('**/api/v1/folders/shared-with-me', (r) =>
    r.fulfill(json({
      items: [{
        folder: { id: 'f-1', name: 'Non-disclosure agreements', workspace_id: WS.contracts, visibility: 'shared', depth: 1 },
        workspace: { id: WS.contracts, name: 'Contracts' },
        granted_via: 'group',
        granted_at: '2026-10-20T09:00:00Z',
      }],
    })),
  )
}
