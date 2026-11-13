// A11y gate (ADR 0120) — axe-core WCAG 2.1 A/AA scans over the core
// flows (login → browse → search → view → tasks). Runs in CI next to
// the smoke spec; ANY violation fails, so regressions can't land.
//
// Pattern: same fully-mocked backend as every other spec (page.route);
// pages are scanned POPULATED (real rows, open dialogs) because empty
// states hide most labelling/contrast bugs.

import { test, expect, type Page } from '@playwright/test'

import { mockAskRich } from './support/ask-mocks'
import { AUTH_PAGES, openAuthPage, openSettingsPage, RESET_TOKEN, SETTINGS_PAGES, settleAuthCard, settlePage } from './support/auth-pages'
import { forceDark, scan, scanArabicContrast } from './support/axe'
import { ARABIC_NAME, INDEMNITY, LONG_NAME, mockClauses, row, seed, uuid } from './support/clauses-mocks'
import { FILE, FOLDER, MSA_TITLE, mockExplorer } from './support/explorer-mocks'
import { mockApp } from './support/list-pages-mocks'
import { settle } from './support/ready'
import { mockReports } from './support/reports-mocks'
import { expectViewerReady, mockViewer, VIEWER, VIEWER_PAGES, viewerPath } from './support/viewerMocks'

const TENANT = 't-1'
const USER = 'u-1'
const WS = '00000000-0000-0000-0000-00000000aaaa'
const DOC = '00000000-0000-0000-0000-00000000bbbb'

function json(body: unknown) {
  return { status: 200, contentType: 'application/json', body: JSON.stringify(body) }
}

// Baseline mocks so authed pages render without network errors.
async function mockCore(page: Page) {
  // LOWEST-priority catch-all (Playwright matches last-registered
  // first): any API call the test forgot to mock is ABORTED instead of
  // reaching the real gateway a dev machine may have running — a live
  // 401 there triggers the app's logout-and-redirect and poisons the
  // test at whatever moment the poll fires (flaky by timing).
  await page.route('**/api/v1/**', (r) => r.abort())
  await page.route('**/api/v1/notifications', (r) => r.fulfill(json({ items: [], total_count: 0 })))
  await page.route('**/api/v1/auth/me', (r) => r.fulfill(json({
    id: USER, email: 'me@example.com', display_name: 'Me',
    role: 'owner', tenant_id: TENANT, tenant_slug: 'demo',
  })))
  await page.route('**/api/v1/notifications/unread-count', (r) => r.fulfill(json({ count: 2 })))
  await page.route('**/api/v1/notifications?**', (r) => r.fulfill(json({ items: [], total_count: 0 })))
  await page.route('**/api/v1/tasks/mine**', (r) => r.fulfill(json([])))
  await page.route('**/api/v1/workflows/tasks**', (r) => r.fulfill(json([])))
  await page.route('**/api/v1/saved-searches**', (r) => r.fulfill(json([])))
  await page.route('**/api/v1/workspaces', (r) => r.fulfill(json({
    workspaces: [{ id: WS, name: 'Contracts', description: 'Legal contracts', member_count: 3, document_count: 12, created_at: new Date().toISOString() }],
  })))
}

// Shared mock bodies so light + dark variants (and future specs) don't
// drift apart.
async function mockSearch(page: Page) {
  await page.route('**/api/v1/search', (r) => r.fulfill(json({
    results: [{
      document_id: DOC, title: 'Master Services Agreement', workspace_id: WS,
      lifecycle_state: 'active', tags: ['contract'], created_by_name: 'Alice',
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      size_bytes: 12345, mime_type: 'application/pdf', version_count: 3, score: 1,
    }],
    total_count: 1, facets: {}, latency_ms: 5, search_mode: 'keyword',
  })))
  await page.route('**/api/v1/search/**', (r) => r.fulfill(json({ documents: [], tags: [], people: [], recent: [] })))
}

// A page of tasks that exercises every tone the Tasks page draws: an overdue
// urgent task with two assignees and a linked document, an in-progress one, a
// finished one and a cancelled one. Shared by the list-free scans (board,
// approvals) and their dark twin so they cannot drift apart.
async function mockTasksPage(page: Page) {
  await mockCore(page)
  const at = new Date().toISOString()
  const base = { description: '', source: 'user', created_by: USER, created_at: at, updated_at: at }
  const assignee = (id: string) => ({ user_id: id, added_by: USER, added_at: at })
  await page.route('**/api/v1/tasks?**', (r) => r.fulfill(json({
    items: [
      { ...base, id: 't-1', title: 'Review the NDA', description: 'Second pass', status: 'open',
        priority: 'urgent', due_at: '2026-01-05T09:00:00Z', assignees: [assignee(USER), assignee('u-2')],
        documents: [{ document_id: DOC, workspace_id: WS, title: 'Master Services Agreement', linked_by: USER, linked_at: at }] },
      { ...base, id: 't-2', title: 'Countersign the renewal', status: 'in_progress', priority: 'high',
        due_at: null, assignees: [assignee(USER)], documents: [] },
      { ...base, id: 't-3', title: 'File the signed copy', status: 'done', priority: 'low',
        completed_at: at, due_at: null, assignees: [], documents: [] },
      { ...base, id: 't-4', title: 'Chase the vendor', status: 'cancelled', priority: 'normal',
        due_at: null, assignees: [assignee(USER)], documents: [] },
    ],
    total: 4, limit: 50, offset: 0,
  })))
}

// The administrator's Trash with every row kind it draws: documents (one the deleter
// has cleared from their own trash, one under legal hold, one the viewer deleted), and a
// private folder cohort the viewer deleted. mockCore signs in an owner, so the admin view
// renders.
//
// ORDER MATTERS: Playwright tries the last-registered route first, and the documents glob
// (`/admin/trash**`) also matches `/admin/trash/folders`. The folders route is registered
// AFTER it, or the folder request is answered with the document rows and the scan never
// sees a folder. `/trash` (the viewer's own list, read by the admin view too) does not
// match either admin glob.
async function mockTrashPage(page: Page) {
  await mockCore(page)
  await page.route('**/api/v1/trash**', (r) => r.fulfill(json({ items: [
    { id: 'tr-3', title: 'Signed renewal — Contoso', workspace_id: WS, mime_type: 'application/pdf',
      total_size_bytes: 52310, lifecycle_state: 'LIFECYCLE_STATE_ACTIVE', deleted_by_name: 'Me',
      deleted_at: '2026-09-23T10:00:00Z' },
  ] })))
  await page.route('**/api/v1/admin/trash**', (r) => r.fulfill(json({ items: [
    { id: 'tr-1', title: 'Master Services Agreement (executed)', workspace_id: WS, mime_type: 'application/pdf',
      total_size_bytes: 128934, lifecycle_state: 'LIFECYCLE_STATE_ACTIVE', deleted_by_name: 'Alice Administrator',
      deleted_at: '2026-09-20T09:00:00Z', user_cleared: true },
    { id: 'tr-2', title: 'Q3 board pack (draft)', workspace_id: WS, mime_type: 'application/pdf',
      total_size_bytes: 884120, lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD', deleted_by_name: 'Bob Reviewer',
      deleted_at: '2026-09-18T14:30:00Z' },
    { id: 'tr-3', title: 'Signed renewal — Contoso', workspace_id: WS, mime_type: 'application/pdf',
      total_size_bytes: 52310, lifecycle_state: 'LIFECYCLE_STATE_ACTIVE', deleted_by_name: 'Me',
      deleted_at: '2026-09-23T10:00:00Z' },
  ] })))
  await page.route('**/api/v1/admin/trash/folders**', (r) => r.fulfill(json({ items: [
    { id: 'tf-1', name: 'Non-disclosure agreements', workspace_id: WS, workspace_name: 'Contracts',
      visibility: 'private', deleted_by: USER, deleted_at: '2026-09-24T09:00:00Z', cohort_docs: 4,
      restorable: true },
  ] })))
}

// Waits until the page has drawn what the scans are about: the folder cohort, the
// cleared-by-user badge, the legal-hold badge and the resolved workspace name in a meta line.
async function expectTrashPopulated(page: Page) {
  await expect(page.getByTestId('trash-folder-row-tf-1')).toBeVisible()
  await expect(page.getByTestId('trash-row-tr-1').getByTestId('trash-cleared-badge')).toBeVisible()
  await expect(page.getByTestId('trash-row-tr-2').getByTestId('lifecycle-badge')).toBeVisible()
  await expect(page.getByTestId('trash-row-tr-3').getByTestId('trash-menu-tr-3')).toBeVisible()
  await expect(page.getByTestId('trash-row-tr-1')).toContainText('Contracts')
}

// A selection and the typed confirm the bar's Delete forever opens (a portalled dialog:
// axe scans the whole page, so it is included).
async function openBulkPurge(page: Page) {
  await page.getByRole('checkbox', { name: /Q3 board pack/ }).check()
  await page.getByRole('button', { name: 'Delete forever' }).click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await expect(page.getByTestId('typed-confirm-input')).toBeFocused()
}

// Shared with me with both sources and every row kind it draws: a document the viewer can
// edit, a group-shared document named by a sharer the directory knows, a folder shared
// through a group and a plain one. mockCore signs in `u-1` and lists the Contracts workspace,
// so the documents' "in Contracts" resolves.
//
// Route order: mockCore registers the abort-everything catch-all first, so every route
// below outranks it (Playwright tries the last-registered route first). None of these globs
// matches another's request (`/folders/shared-with-me`, `/permissions/mine`, one route per
// document id, the directory), so their order among themselves does not matter; the
// folder source's failure is a branch inside its one handler.
const SHARED_DOC_A = '00000000-0000-0000-0000-00000000c001'
const SHARED_DOC_B = '00000000-0000-0000-0000-00000000c002'

async function mockSharedPage(page: Page, { failFolders = false }: { failFolders?: boolean } = {}) {
  await mockCore(page)
  const grant = (id: string, resource: string, over: Record<string, unknown>) => ({
    id, resource_type: 'document', resource_id: resource, principal_type: 'user', principal_id: USER,
    capability: 'view', granted_by: 'u-2', granted_at: '2026-10-24T09:00:00Z', ...over,
  })
  await page.route('**/api/v1/permissions/mine', (r) => r.fulfill(json([
    grant('g-1', SHARED_DOC_A, { capability: 'edit', granted_by: 'u-2', granted_at: '2026-10-24T09:00:00Z' }),
    grant('g-2', SHARED_DOC_B, { principal_type: 'group', granted_by: 'u-3', granted_at: '2026-10-19T09:00:00Z' }),
  ])))
  const document = (id: string, title: string, over: Record<string, unknown>) => ({
    id, workspace_id: WS, folder_id: 'f-1', title, lifecycle_state: 'active', mime_type: 'application/pdf',
    total_size_bytes: '128934', tags: [], version_count: 1, created_by: 'u-2',
    created_at: '2026-09-01T09:00:00Z', ...over,
  })
  await page.route(`**/api/v1/documents/${SHARED_DOC_A}`, (r) => r.fulfill(json(
    document(SHARED_DOC_A, 'Vendor onboarding checklist.pdf', {}),
  )))
  await page.route(`**/api/v1/documents/${SHARED_DOC_B}`, (r) => r.fulfill(json(
    document(SHARED_DOC_B, 'Budget forecast Q4.xlsx', {
      mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', total_size_bytes: '52310',
    }),
  )))
  await page.route('**/api/v1/auth/users/directory**', (r) => r.fulfill(json({ users: [
    { id: 'u-2', display_name: 'Priya Nair', email: 'priya@example.com' },
    { id: 'u-3', display_name: 'Omar Haddad', email: 'omar@example.com' },
  ] })))
  await page.route('**/api/v1/folders/shared-with-me', (r) => failFolders
    ? r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'down' }) })
    : r.fulfill(json({ items: [
      { folder: { id: 'f-1', name: 'Non-disclosure agreements', workspace_id: WS, visibility: 'shared', depth: 1 },
        workspace: { id: WS, name: 'Contracts' }, granted_via: 'group', granted_at: '2026-10-20T09:00:00Z' },
      { folder: { id: 'f-2', name: 'Board minutes', workspace_id: WS, visibility: 'shared', depth: 1 },
        workspace: { id: WS, name: 'Contracts' }, granted_via: 'user', granted_at: '2026-10-15T09:00:00Z' },
    ] })))
}

// Waits until the page has drawn what the scans are about, in either language: both document
// rows with their sharers (the names come from the document service and the directory) and,
// when the folder source answers, a folder row.
async function expectSharedPopulated(page: Page, { folders = true }: { folders?: boolean } = {}) {
  await expect(page.getByTestId(`shared-doc-${SHARED_DOC_A}`)).toContainText('Priya Nair')
  await expect(page.getByTestId(`shared-doc-${SHARED_DOC_B}`)).toContainText('Omar Haddad')
  if (folders) await expect(page.getByTestId('shared-folder-f-1')).toBeVisible()
}

// The workspace explorer, populated: the shared explorer mock (support/explorer-mocks.ts) for this
// file's workspace. The root view lists the folders Drafts and NDAs (the designated root folder is
// hidden) above the root's two files, the header reads the workspace's three members, and the pane
// reads a pending tag suggestion on the Master Services Agreement. Call after mockCore: that is
// where the catch-all that aborts anything unmocked is registered.
async function mockBrowse(page: Page) {
  await mockExplorer(page, { workspaceId: WS, workspaceName: 'Contracts' })
}

// A row or a tile, by the item it stands for (`doc:<id>` / `folder:<id>`): the same in Details and
// Tiles, and in either language.
const explorerItem = (page: Page, key: string) => page.locator(`[data-explorer-key="${key}"]`)

// The explorer at rest: the header's members, the rows and the pane settled. Menus, selects and the
// folders Sheet are scanned CLOSED (real Chromium flags an open Radix menu with aria-hidden-focus
// shell-wide; that is the primitive's, not this page's).
async function expectExplorerSettled(page: Page) {
  await expect(explorerItem(page, `doc:${FILE.msa}`)).toBeVisible()
  await expect(page.getByTestId('workspace-members')).toBeVisible()
  await expect(page.getByTestId('explorer-pane-loading')).toHaveCount(0)
  await page.evaluate(() => document.fonts.ready)
}

// The document viewer (/workspaces/:ws/documents/:doc, SP4) on a real three-page PDF drawn by
// pdf.js, with every call it makes mocked (support/viewerMocks.ts; its shell comes from mockApp, so
// these scans do NOT call mockCore: a second catch-all would outrank the viewer's routes). Scanned
// in each view mode a manager has: Preview (thumbnails, the drawn page, the inspector's Overview),
// Text (the extracted text) and Redaction (the band and the Compliance tab's review queue).
// Menus and selects stay closed (open Radix layers fail aria-hidden-focus in Chromium, SP1-owner).
type ViewerScanMode = 'preview' | 'text' | 'redact'

async function scanViewer(page: Page, mode: ViewerScanMode, dark: boolean) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockViewer(page, { role: 'owner' })
  await page.goto(viewerPath(mode === 'preview' ? '' : `?mode=${mode}`))
  await expect(page.getByRole('heading', { level: 1, name: VIEWER.title })).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Document information' })).toBeVisible()
  if (mode === 'text') {
    await expect(page.getByText(VIEWER_PAGES[2].split('\n')[0])).toBeVisible()
  } else {
    await expectViewerReady(page)
  }
  if (mode === 'preview') {
    await expect(page.getByRole('navigation', { name: 'Pages' }).locator('canvas')).toHaveCount(3)
  }
  if (mode === 'redact') {
    await expect(page.getByText('Redaction mode.')).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Compliance' })).toHaveAttribute('aria-selected', 'true')
  }
  await settle(page)
  if (dark) await forceDark(page)
  await scan(page, `${dark ? 'dark ' : ''}/workspaces/:id/documents/:id (${mode})`)
}

async function mockUsers(page: Page) {
  await page.route('**/api/v1/admin/users**', (r) => r.fulfill(json({
    users: [
      { id: 'u-1', email: 'alice@example.com', display_name: 'Alice Admin', role: 'admin', status: 'active', mfa_enabled: true, created_at: new Date().toISOString(), last_login_at: new Date().toISOString() },
      { id: 'u-2', email: 'bob@example.com', display_name: 'Bob Member', role: 'member', status: 'suspended', mfa_enabled: false, created_at: new Date().toISOString(), last_login_at: null },
    ],
    next_cursor: '',
  })))
}

// ---- Header search dropdown (the field in the header, its list under it) ----
// Scanned OPEN and populated: the default view is three lists - recent
// searches (browser storage), saved searches (the server) and Go to (the
// sidebar's nav) - and each draws its own row shape (a recent search is a
// three-option grid row with Save and Remove icons), so an empty dropdown
// would leave most of that unscanned.
async function mockPalette(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('sedoc-recent-searches', JSON.stringify(['supplier NDA', 'title:"annual report"']))
    } catch { /* storage blocked: the scan then just misses the recents */ }
  })
  // Registered after mockCore's empty saved-searches mock, so it wins.
  await page.route('**/api/v1/saved-searches**', (r) => r.fulfill(json([{
    id: 's-1', name: 'Recent contracts', query: 'contract', filters: {},
    notify: false, notify_interval_minutes: 15, alert_frequency_cron: '',
    created_at: new Date().toISOString(), subscribers: [],
  }])))
}

// Ctrl+K once the shell (which holds the search field and its key handler) is on
// screen; then wait until the field holds focus and all three lists are drawn,
// so the scan never samples the dropdown mid-open or before its data arrives.
async function openPalette(page: Page) {
  await expect(page.getByTestId('header-search-bar')).toBeVisible()
  await page.keyboard.press('Control+k')
  await expect(page.getByTestId('search-dropdown')).toBeVisible()
  await expect(page.getByTestId('header-search-input')).toBeFocused()
  await expect(page.getByTestId('palette-group-recent')).toBeVisible()
  await expect(page.getByTestId('palette-group-saved')).toBeVisible()
  await expect(page.getByTestId('suggest-group-nav')).toBeVisible()
}

// ---- Dashboard (/) ---------------------------------------------------------
// Scanned POPULATED. The shared mockSearch answers `facets: {}`, which leaves
// both facet-fed cards EMPTY (Documents added, and Library breakdown with its
// lifecycle ring, file types and top contributors) — the lifecycle ring, where
// c76599b1's violations lived, would never mount and the scan would guard
// nothing.
const DAY = 86_400_000

// created_at buckets are computed from the clock: the activity chart only
// plots the last 12 calendar months, so hard-coded dates would slide out
// of the window and silently turn the chart into its empty state.
function monthStart(monthsBack: number): string {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, 1)).toISOString()
}

async function mockDashboard(page: Page, { search = 'ok' }: { search?: 'ok' | 'down' } = {}) {
  const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString()
  const task = (over: Record<string, unknown>) => ({
    description: '', status: 'open', priority: 'normal', source: 'user', due_at: null,
    created_by: USER, created_at: at(-5 * DAY), updated_at: at(-DAY), assignees: [], documents: [],
    ...over,
  })

  // The real wire type: Workspace.document_count is a proto3 int64, which
  // the gateway's protojson emits as a STRING.
  await page.unroute('**/api/v1/workspaces')
  await page.route('**/api/v1/workspaces', (r) => r.fulfill(json({
    workspaces: [{ id: WS, name: 'Contracts', description: 'Legal contracts', member_count: 3, document_count: '12', created_at: at(0) }],
  })))
  // Needs your attention: an overdue urgent task (the Clock row, "Overdue"
  // detail) and a workflow task (the Stamp row, "Approval step") so both
  // task rows are sampled; the workflow task also feeds the Awaiting
  // approval KPI.
  await page.unroute('**/api/v1/tasks/mine**')
  await page.route('**/api/v1/tasks/mine**', (r) => r.fulfill(json([
    task({ id: 't-1', title: 'Renew the supplier NDA', priority: 'urgent', due_at: at(-2 * DAY) }),
    task({ id: 't-2', title: 'Approve the Q3 invoice batch', source: 'workflow' }),
  ])))
  // The ['notifications-inbox'] query: one unread mention, which Needs your
  // attention summarises as its unread-notifications row (Bell, Open).
  await page.unroute('**/api/v1/notifications')
  await page.route('**/api/v1/notifications', (r) => r.fulfill(json({
    items: [{
      id: 'n-1', type: 'comment.mention', title: 'Alice mentioned you',
      body: 'Can you check clause 4.2 before Friday?', read: false,
      created_at: at(-3_600_000), resource_type: 'comment', resource_id: 'c-1',
    }],
    total_count: 1,
  })))
  // Pending AI tag suggestions (owner role): Needs your attention's first
  // row (Sparkles, Review) — scan it populated too.
  await page.route('**/api/v1/admin/tag-suggestions**', (r) => r.fulfill(json({
    suggestions: [], total: 2, limit: 1, offset: 0,
  })))
  await page.route('**/api/v1/search', (r) => (search === 'down'
    ? r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'search unavailable' }) })
    : r.fulfill(json({
      results: [], total_count: 57, latency_ms: 5, search_mode: 'lexical',
      facets: {
        created_at: [
          { value: monthStart(3), count: 9 },
          { value: monthStart(1), count: 14 },
          { value: monthStart(0), count: 6 },
        ],
        lifecycle_state: [
          { value: 'active', count: 30 }, { value: 'draft', count: 15 },
          { value: 'in_review', count: 8 }, { value: 'archived', count: 4 },
        ],
        doc_type: [
          { value: 'application/pdf', count: 32 },
          { value: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', count: 14 },
          { value: 'text/plain', count: 6 },
        ],
        author: [{ value: 'Alice Admin', count: 25 }, { value: 'Bob Member', count: 17 }, { value: 'Carol Chen', count: 9 }],
      },
    }))))
}

// The dashboard's entrance motion fades cards in from opacity 0; axe would
// sample contrast mid-fade. Wait until no dash-* animation is running.
async function settleDashboard(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => {
    const name = (a as Animation & { animationName?: string }).animationName ?? ''
    return !name.startsWith('dash-') || a.playState !== 'running'
  }))
}

// Every dashboard card has its data before a scan: the head and the four KPI
// cards, the chart, all four attention rows and the three library panels. A
// card still loading (or failed) would be scanned as a skeleton or an error.
async function expectDashboardPopulated(page: Page) {
  await expect(page.getByRole('heading', { level: 1, name: /, Me$/ })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ask a question' })).toBeVisible()
  await expect(page.getByTestId('header-upload-button')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Documents: 12, across 1 workspace' })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Open tasks: 2, 1 overdue$/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Awaiting approval: 1, / })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Unread: 2, notifications' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Documents added' })
    .getByRole('img', { name: /^29 documents added from / })).toBeVisible()
  const attention = page.getByRole('region', { name: 'Needs your attention' })
  await expect(attention.getByRole('listitem')).toHaveCount(4)
  await expect(attention.getByText('Mentioned in a comment')).toBeVisible()
  await expect(attention.getByText('Approve the Q3 invoice batch')).toBeVisible()
  const library = page.getByRole('region', { name: 'Library breakdown' })
  await expect(library.getByText('Approved', { exact: true }).first()).toBeVisible()
  await expect(library.getByRole('group', { name: 'File types' }).getByRole('listitem')).toHaveCount(4)
  await expect(library.getByRole('group', { name: 'Top contributors' }).getByText('Alice Admin')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Ask a question' }).getByRole('textbox', { name: 'Your question' })).toBeVisible()
}

test.describe('Journey 70 — accessibility (axe AA)', () => {
  test('login page', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to SeDoc' })).toBeVisible()
    await settleAuthCard(page)
    await scan(page, '/login')
  })

  test('workspaces home', async ({ page }) => {
    await mockCore(page)
    await page.goto('/workspaces')
    await expect(page.getByText('Contracts').first()).toBeVisible()
    await scan(page, '/workspaces')
  })

  test('search with results', async ({ page }) => {
    await mockCore(page)
    await mockSearch(page)
    await page.goto('/search?q=agreement')
    await expect(page.getByText('Master Services Agreement')).toBeVisible()
    await scan(page, '/search')
  })

  test('tasks inbox', async ({ page }) => {
    await mockCore(page)
    // The "My tasks" list itself reads GET /tasks?filter=mine&… (the
    // paginated TaskPage envelope) — /tasks/mine is a separate,
    // array-shaped back-compat endpoint kept for the topbar badge and
    // the mobile app. Mocking only /tasks/mine here left the visible
    // list backed by the aborted-request catch-all, so the page
    // silently rendered its EMPTY state and the a11y scan never
    // exercised the populated row.
    await page.unroute('**/api/v1/tasks/mine**')
    await page.route('**/api/v1/tasks/mine**', (r) => r.fulfill(json([{
      id: 't-1', title: 'Review the NDA', description: 'Second pass',
      status: 'open', priority: 'high', due_at: null, source: 'user',
      created_by: USER, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }])))
    await page.route('**/api/v1/tasks?**', (r) => r.fulfill(json({
      items: [{
        id: 't-1', title: 'Review the NDA', description: 'Second pass',
        status: 'open', priority: 'high', due_at: null, source: 'user',
        created_by: USER, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        assignees: [], documents: [],
      }],
      total: 1, limit: 50, offset: 0,
    })))
    await page.goto('/tasks')
    await expect(page.getByText('Review the NDA')).toBeVisible()
    await scan(page, '/tasks')
  })

  test('tasks board', async ({ page }) => {
    await mockTasksPage(page)
    await page.goto('/tasks')
    await page.getByTestId('view-kanban').click()
    await expect(page.getByTestId('kanban-card-t-1')).toBeVisible()
    await expect(page.getByTestId('kanban-card-t-4')).toBeVisible()
    await scan(page, '/tasks (board)')
  })

  test('tasks approvals', async ({ page }) => {
    await mockTasksPage(page)
    const at = new Date().toISOString()
    await page.route('**/api/v1/workflows/tasks**', (r) => r.fulfill(json([
      { id: 'wt-1', tenant_id: TENANT, instance_id: 'inst-1', document_id: DOC, document_title: 'NDA.pdf',
        step_name: 'Legal review', assignee_id: USER, status: 'pending', created_at: at },
      { id: 'wt-2', tenant_id: TENANT, instance_id: 'inst-2', document_id: DOC, document_title: 'MSA.pdf',
        step_name: 'Finance review', assignee_id: USER, status: 'rejected', created_at: at },
    ])))
    await page.goto('/tasks')
    await page.getByTestId('tab-approvals').click()
    await expect(page.getByTestId('approve-wt-1')).toBeVisible()
    await scan(page, '/tasks (approvals)')
  })

  test('trash (admin)', async ({ page }) => {
    await mockTrashPage(page)
    await page.goto('/trash')
    await expectTrashPopulated(page)
    await scan(page, '/trash (admin: documents, a folder, a cleared-by-user row)')
  })

  test('trash (admin) with a selection and the typed confirm open', async ({ page }) => {
    await mockTrashPage(page)
    await page.goto('/trash')
    await expectTrashPopulated(page)
    await openBulkPurge(page)
    await scan(page, '/trash (admin, selection and typed confirm open)')
  })

  // The People card is drawn from 1320px; the scan runs at 1440 so it is on the page.
  test('shared with me', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockSharedPage(page)
    await page.goto('/shared-with-me')
    await expectSharedPopulated(page)
    await expect(page.getByTestId(`shared-doc-${SHARED_DOC_A}`)).toContainText('in Contracts')
    await expect(page.getByTestId('shared-folder-f-1')).toContainText('Via group')
    await expect(page.getByRole('region', { name: 'People' })).toBeVisible()
    await scan(page, '/shared-with-me (documents, folders, the People card)')
  })

  // Below 1320px the "Shared by" select does the People card's job. It is scanned closed: an
  // open Radix Select hides the rest of the page with aria-hidden but leaves it focusable
  // (aria-hidden-focus on the whole shell, on the Workspaces sort select as well), a trait of
  // the primitive and not of this page.
  test('shared with me at a narrow width (the Shared by select in place of the card)', async ({ page }) => {
    await mockSharedPage(page)
    await page.goto('/shared-with-me')
    await expectSharedPopulated(page)
    await expect(page.getByRole('combobox', { name: 'Shared by' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'People' })).toBeHidden()
    await scan(page, '/shared-with-me (1280px: Shared by select, no People card)')
  })

  // One source down: the alert banner above the page, the other source's rows still drawn.
  // The app retries a failed query once (about a second), so the banner is waited for.
  test('shared with me with a failed source', async ({ page }) => {
    await mockSharedPage(page, { failFolders: true })
    await page.goto('/shared-with-me')
    await expectSharedPopulated(page, { folders: false })
    await expect(page.getByRole('alert').filter({ hasText: 'Some shared folders could not be loaded.' })).toBeVisible({
      timeout: 15_000,
    })
    await scan(page, '/shared-with-me (folders failed, partial banner)')
  })

  test('saved searches', async ({ page }) => {
    await mockCore(page)
    await page.unroute('**/api/v1/saved-searches**')
    await page.route('**/api/v1/saved-searches**', (r) => r.fulfill(json([{
      id: 's-1', name: 'Recent contracts', query: 'contract', filters: {},
      notify: true, notify_interval_minutes: 15, alert_frequency_cron: '',
      created_at: new Date().toISOString(), subscribers: [],
    }])))
    await page.goto('/saved-searches')
    await expect(page.getByText('Recent contracts').first()).toBeVisible()
    await scan(page, '/saved-searches')
  })

  // The explorer at rest: Details, the folders above the files, the folder tree, and the pane open
  // on the workspace's root folder.
  test('workspace explorer (Details, the pane open)', async ({ page }) => {
    await mockCore(page)
    await mockBrowse(page)
    await page.goto(`/workspaces/${WS}`)
    await expectExplorerSettled(page)
    await expect(page.getByTestId('folder-pane')).toBeVisible()
    await scan(page, '/workspaces/:id explorer (Details, pane open)')
  })

  test('templates gallery + editor dialog', async ({ page }) => {
    await mockCore(page)
    await page.route('**/api/v1/templates', (r) => r.fulfill(json({
      templates: [{
        id: 'tpl-1', name: 'Project kit', description: 'Standard project tree',
        definition: { nodes: [{ name: 'Project {{project_name}}', docs: [{ title: 'Charter' }], children: [{ name: 'Contracts' }] }] },
        created_by: USER, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }],
    })))
    await page.goto('/templates')
    await expect(page.getByText('Project kit')).toBeVisible()
    await scan(page, '/templates')
    // The tree editor dialog is part of the core authoring flow.
    await page.getByRole('button', { name: /edit/i }).first().click()
    await expect(page.getByTestId('template-name')).toBeVisible()
    await scan(page, '/templates editor dialog')
  })

  test('reports builder with results', async ({ page }) => {
    await mockCore(page)
    await page.route('**/api/v1/analytics/datasets', (r) => r.fulfill(json({
      datasets: [{ name: 'documents', dimensions: ['document_class', 'lifecycle_state'], measures: ['count'] }],
    })))
    await page.route('**/api/v1/analytics/reports', (r) => r.fulfill(json({ reports: [] })))
    await page.route('**/api/v1/analytics/query', (r) => r.fulfill(json({
      columns: ['document_class', 'count'],
      rows: [['contract', 42], ['invoice', 17]],
    })))
    await page.goto('/reports?tab=custom')
    await expect(page.getByTestId('run-query')).toBeVisible()
    await page.getByTestId('run-query').click()
    await expect(page.getByTestId('result-table')).toBeVisible()
    await scan(page, '/reports with results')
    // The donut is aria-hidden, its table carries the figures: scan what that leaves.
    await page.getByTestId('chart-pie').click()
    await expect(page.locator('.recharts-pie-sector').first()).toBeVisible()
    await scan(page, '/reports with the donut')
  })

  test('reports overview', async ({ page }) => {
    await mockCore(page)
    await mockDashboard(page)
    await page.goto('/reports')
    await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
    await expect(page.getByTestId('kpi-hint')).toHaveCount(4)
    await expect(page.getByRole('region', { name: 'Documents added' })
      .getByRole('img', { name: /^29 documents added from / })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Highlights' }).getByRole('listitem').first()).toBeVisible()
    await expect(page.getByRole('region', { name: 'Breakdown' }).getByText('Contracts')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Workspace summary' }).getByRole('link', { name: /Contracts/ })).toBeVisible()
    await settleDashboard(page)
    await scan(page, '/reports overview')
  })

  // ---- Document detail (ADR 0120 named this route as unscanned) ----------
  test('document detail', async ({ page }) => {
    await scanViewer(page, 'preview', false)
  })

  test('document detail, Text mode', async ({ page }) => {
    await scanViewer(page, 'text', false)
  })

  test('document detail, Redaction mode (manager)', async ({ page }) => {
    await scanViewer(page, 'redact', false)
  })

  // ---- Admin (ADR 0120 named admin pages as unscanned) -------------------
  test('admin landing', async ({ page }) => {
    await mockCore(page)
    await page.goto('/admin')
    await expect(page.getByRole('heading', { name: /admin/i }).first()).toBeVisible()
    await scan(page, '/admin')
  })

  test('admin users table', async ({ page }) => {
    await mockCore(page)
    await mockUsers(page)
    await page.goto('/admin/users')
    await expect(page.getByText('alice@example.com')).toBeVisible()
    await scan(page, '/admin/users')
  })
  // ---- Dashboard (R19, R20) ---------------------------------------------
  // Light here; the dark and Arabic (RTL) scans of the same populated page
  // are in their own describe blocks below.
  test('dashboard (populated)', async ({ page }) => {
    await mockCore(page)
    await mockDashboard(page)
    await page.goto('/')
    await expectDashboardPopulated(page)
    await settleDashboard(page)
    await scan(page, '/ dashboard')
  })

  // The search service down (OpenSearch stopped): the two facet-fed cards
  // (Documents added, Library breakdown) each fail on their own with one
  // Retry while every other figure keeps working.
  test('dashboard with search down (503)', async ({ page }) => {
    await mockCore(page)
    await mockDashboard(page, { search: 'down' })
    await page.goto('/')
    for (const name of ['Documents added', 'Library breakdown']) {
      await expect(page.getByRole('region', { name }).getByRole('button', { name: 'Retry' })).toBeVisible()
    }
    await expect(page.getByRole('link', { name: 'Documents: 12, across 1 workspace' })).toBeVisible()
    await expect(page.getByRole('link', { name: /^Open tasks: 2, 1 overdue$/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /^Awaiting approval: 1, / })).toBeVisible()
    // Unread is a button: it opens the header's notifications menu.
    await expect(page.getByRole('button', { name: 'Unread: 2, notifications' })).toBeVisible()
    await expect(page.getByText('Mentioned in a comment')).toBeVisible()
    await settleDashboard(page)
    await scan(page, '/ dashboard, search down')
  })

  // The header's search dropdown, open under its field (Ctrl+K). Dark and Arabic
  // scans of the same view are in their own describe blocks below.
  test('shell with the search dropdown open', async ({ page }) => {
    await mockCore(page)
    await mockPalette(page)
    await page.goto('/')
    await openPalette(page)
    await scan(page, '/ with the search dropdown open')
  })

  // Below the wide breakpoint the header's search is an icon button; pressing it lays the
  // field over the header row (with a close button) and the dropdown spans the viewport
  // under it. Scanned open at the phone width, where that layout is drawn.
  test('phone: the search field over the header row, dropdown open', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockCore(page)
    await mockPalette(page)
    await page.goto('/')
    await page.getByTestId('header-search-open').click()
    await expect(page.getByTestId('search-dropdown')).toBeVisible()
    await expect(page.getByTestId('header-search-input')).toBeFocused()
    await expect(page.getByTestId('header-search-close')).toBeVisible()
    await expect(page.getByTestId('palette-group-saved')).toBeVisible()
    await expect(page.getByTestId('suggest-group-nav')).toBeVisible()
    await scan(page, '/ phone, search field open')
  })

  // ---- Unauthenticated routes ------------------------------------------
  // Sign-in, forgot-password, reset-password and accept-invite share AuthShell:
  // the form column (brand row, a step card with no border or animation, a
  // footer) beside the product panel from 961px. At this viewport (1280x720)
  // the panel's sample card is display:none (it hides under 760px tall), so the
  // scans below never lay it out: the matrix at the end of this file scans every
  // sign-in step and every My settings state at 1440x900, 1180x820 and 390x844 in
  // light, dark and Arabic, where the card is drawn. These stay as the quick
  // gate, and so a token change that breaks one auth page is caught here too.

  // DEF-09: there is no self-service sign-up page any more. /register only
  // forwards to sign-in (keeping a ?tenant= hint), so there is nothing of
  // its own to scan; assert the redirect and that sign-in offers no
  // "Create an account" link.
  test('register redirects to login', async ({ page }) => {
    await page.goto('/register?tenant=acme')
    await expect(page).toHaveURL(/\/login\?tenant=acme$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to SeDoc' })).toBeVisible()
    await expect(page.getByTestId('tenant-chip')).toContainText('acme')
    await expect(page.getByRole('link', { name: /create an account/i })).toHaveCount(0)
  })
  test('forgot password', async ({ page }) => {
    await page.goto('/forgot-password')
    await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible()
    await settleAuthCard(page)
    await scan(page, '/forgot-password')
  })
  test('accept invite', async ({ page }) => {
    await page.goto('/accept-invite?tenant=acme&token=inv-token')
    await expect(page.getByRole('button', { name: 'Activate account' })).toBeVisible()
    await settleAuthCard(page)
    await scan(page, '/accept-invite')
  })
})

// Dark mode (ADR 0120 scanned light only; the `.dark` palette shipped
// unscanned). Same populated surfaces, forced into the dark token set.
test.describe('Journey 70 — accessibility (axe AA, dark palette)', () => {
  test('dark: dashboard (populated)', async ({ page }) => {
    await mockCore(page)
    await mockDashboard(page)
    await page.goto('/')
    await expectDashboardPopulated(page)
    await settleDashboard(page)
    await forceDark(page)
    await scan(page, 'dark / dashboard')
  })

  test('dark: tasks board', async ({ page }) => {
    await mockTasksPage(page)
    await page.goto('/tasks')
    await page.getByTestId('view-kanban').click()
    await expect(page.getByTestId('kanban-card-t-1')).toBeVisible()
    await forceDark(page)
    await scan(page, 'dark / tasks (board)')
  })

  test('dark: trash (admin)', async ({ page }) => {
    await mockTrashPage(page)
    await page.goto('/trash')
    await expectTrashPopulated(page)
    await forceDark(page)
    await scan(page, 'dark / trash (admin: documents, a folder, a cleared-by-user row)')
  })

  test('dark: trash (admin) with a selection and the typed confirm open', async ({ page }) => {
    await mockTrashPage(page)
    await page.goto('/trash')
    await expectTrashPopulated(page)
    await openBulkPurge(page)
    await forceDark(page)
    await scan(page, 'dark / trash (admin, selection and typed confirm open)')
  })

  test('dark: shared with me', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockSharedPage(page)
    await page.goto('/shared-with-me')
    await expectSharedPopulated(page)
    await expect(page.getByTestId('shared-folder-f-1')).toContainText('Via group')
    await expect(page.getByRole('region', { name: 'People' })).toBeVisible()
    await forceDark(page)
    await scan(page, 'dark / shared with me (documents, folders, the People card)')
  })

  test('dark: workspaces home', async ({ page }) => {
    await mockCore(page)
    await page.goto('/workspaces')
    await expect(page.getByText('Contracts').first()).toBeVisible()
    await forceDark(page)
    await scan(page, 'dark /workspaces')
  })

  test('dark: search results (badges + tags)', async ({ page }) => {
    await mockCore(page)
    await mockSearch(page)
    await page.goto('/search?q=agreement')
    await expect(page.getByText('Master Services Agreement')).toBeVisible()
    await forceDark(page)
    await scan(page, 'dark /search')
  })

  test('dark: workspace explorer (Details, the pane open)', async ({ page }) => {
    await mockCore(page)
    await mockBrowse(page)
    await page.goto(`/workspaces/${WS}`)
    await expectExplorerSettled(page)
    await expect(page.getByTestId('folder-pane')).toBeVisible()
    await forceDark(page)
    await scan(page, 'dark /workspaces/:id explorer (Details, pane open)')
  })

  test('dark: document detail', async ({ page }) => {
    await scanViewer(page, 'preview', true)
  })

  test('dark: document detail, Text mode', async ({ page }) => {
    await scanViewer(page, 'text', true)
  })

  test('dark: document detail, Redaction mode (manager)', async ({ page }) => {
    await scanViewer(page, 'redact', true)
  })

  test('dark: admin users table', async ({ page }) => {
    await mockCore(page)
    await mockUsers(page)
    await page.goto('/admin/users')
    await expect(page.getByText('alice@example.com')).toBeVisible()
    await forceDark(page)
    await scan(page, 'dark /admin/users')
  })

  test('dark: shell with the search dropdown open', async ({ page }) => {
    await mockCore(page)
    await mockPalette(page)
    await page.goto('/')
    await openPalette(page)
    await forceDark(page)
    await scan(page, 'dark / with the search dropdown open')
  })

  test('dark: login', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to SeDoc' })).toBeVisible()
    await settleAuthCard(page)
    await forceDark(page)
    await scan(page, 'dark /login')
  })
  test('dark: register redirects to login', async ({ page }) => {
    await page.goto('/register')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to SeDoc' })).toBeVisible()
  })
  test('dark: forgot password', async ({ page }) => {
    await page.goto('/forgot-password')
    await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible()
    await settleAuthCard(page)
    await forceDark(page)
    await scan(page, 'dark /forgot-password')
  })

  // Needs both search params, or the route renders its invalid-link state
  // instead of the password form we want to audit.
  test('dark: accept invite', async ({ page }) => {
    await page.goto('/accept-invite?tenant=acme&token=inv-token')
    await expect(page.getByRole('button', { name: 'Activate account' })).toBeVisible()
    await settleAuthCard(page)
    await forceDark(page)
    await scan(page, 'dark /accept-invite')
  })
})

// Arabic (RTL). The same populated dashboard with every card mirrored: the
// translated copy is longer and set in IBM Plex Sans Arabic, and the chart
// axes and progress fills run from the inline start. The header search dropdown is
// scanned open as well. Light palette.
test.describe('Journey 70 — accessibility (axe AA, Arabic RTL)', () => {
  test('rtl: dashboard (populated)', async ({ page }) => {
    // The i18n detector reads the dms_locale cookie first (src/i18n), as
    // i18n-rtl-shell.spec.ts sets it; /auth/me carries no locale, so the
    // auth store leaves the language alone.
    await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
    await mockCore(page)
    await mockDashboard(page)
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
    // Structural waits only (no Arabic copy pinned here): the greeting is in
    // Arabic script, and every card has its data, as expectDashboardPopulated
    // checks in English.
    await expect(page.locator('main h1')).toHaveText(/[\u0600-\u06FF]/)
    await expect(page.getByTestId('header-upload-button')).toBeVisible()
    const regions = page.getByRole('main').getByRole('region')
    await expect(regions).toHaveCount(4)
    await expect(regions.nth(0).getByRole('img')).not.toHaveCount(0)
    await expect(regions.nth(1).getByRole('listitem')).toHaveCount(4)
    await expect(page.getByTestId('legend-dot')).toHaveCount(4)
    await expect(regions.nth(3).getByRole('textbox')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await settleDashboard(page)
    await scan(page, 'rtl / dashboard')
  })

  // The administrator's Trash in Arabic: the segments, the select and name columns at the
  // inline start, the actions at the inline end, the mirrored "›" in the meta line and the
  // Latin DELETE/EMPTY words kept dir=ltr.
  test('rtl: trash (admin)', async ({ page }) => {
    await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
    await mockTrashPage(page)
    await page.goto('/trash')
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
    await expect(page.getByTestId('trash-folder-row-tf-1')).toBeVisible()
    await expect(page.getByTestId('trash-row-tr-1').getByTestId('trash-cleared-badge')).toBeVisible()
    await expect(page.getByTestId('trash-row-tr-1')).toContainText('Contracts')
    await page.evaluate(() => document.fonts.ready)
    await scan(page, 'rtl / trash (admin: documents, a folder, a cleared-by-user row)')
  })

  // Shared with me in Arabic: the People card at the inline end (the left), the name, avatar and
  // badge columns following dir, names kept under dir=auto and the sizes and dates in <bdi>.
  test('rtl: shared with me', async ({ page }) => {
    await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockSharedPage(page)
    await page.goto('/shared-with-me')
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
    await expectSharedPopulated(page)
    await expect(page.getByTestId('shared-folder-f-1')).toContainText('عبر مجموعة')
    await expect(page.getByTestId(`shared-doc-${SHARED_DOC_A}`)).toContainText('في Contracts')
    await expect(page.getByTestId('people-card')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await scan(page, 'rtl / shared with me (documents, folders, the People card)')
  })

  // The dropdown open in Arabic: the translated placeholder and headings,
  // the Save / Remove icons at the row's inline end.
  test('rtl: shell with the search dropdown open', async ({ page }) => {
    await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
    await mockCore(page)
    await mockPalette(page)
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
    await openPalette(page)
    await page.evaluate(() => document.fonts.ready)
    await scan(page, 'rtl / with the search dropdown open')
  })
})

// The workspace explorer across the widths the design draws (1440, the 1180 where the tree becomes a
// Sheet, the 390 phone canvas) in the light and dark palettes and in Arabic (RTL), each scanned in
// the four states that draw different parts of the card: Details with a file's pane, Tiles, a
// multi-selection (its pane) and a folder's pane. The states build on each other in one session,
// so every scan sees what a user would. Items are found by their `data-explorer-key`, which is the
// same in both views and both languages. Menus, selects and the folders Sheet are scanned closed; on
// the phone the details pane IS a sheet (QA #10), and each pane is scanned open in it.
type ExplorerMode = 'light' | 'dark' | 'rtl'
const EXPLORER_WIDTHS = [1440, 1180, 390] as const
const EXPLORER_MODES: ExplorerMode[] = ['light', 'dark', 'rtl']

test.describe('Journey 70 — accessibility: workspace explorer matrix', () => {
  for (const width of EXPLORER_WIDTHS) {
    for (const mode of EXPLORER_MODES) {
      test(`${width}px, ${mode}`, async ({ page }) => {
        test.slow()
        await page.setViewportSize({ width, height: width < 600 ? 844 : 900 })
        if (mode === 'rtl') {
          await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
        }
        await mockCore(page)
        await mockBrowse(page)
        await page.goto(`/workspaces/${WS}`)
        if (mode === 'rtl') {
          await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
          await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
        }
        await expectExplorerSettled(page)
        if (mode === 'dark') await forceDark(page)
        const at = `/workspaces/:id explorer at ${width}px (${mode})`
        // On a phone (≤640px, QA #10) the pane is a bottom sheet the bar's pane toggle opens: each pane
        // is scanned in its open sheet, which is closed again before the next state is set up.
        const phone = width <= 640
        const showPane = async () => {
          if (phone) await page.getByTestId('explorer-pane-toggle').click()
        }
        // Escape until the sheet is gone: the first one may only close the tooltip of the button the
        // sheet focused on opening (Radix dismisses the top layer first).
        const hidePane = async () => {
          if (!phone) return
          await expect(async () => {
            await page.keyboard.press('Escape')
            await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 1000 })
          }).toPass()
        }

        // 1. Details, a file selected: the file pane with its suggestion callout.
        const suggestions = page.waitForResponse('**/tag-suggestions')
        await explorerItem(page, `doc:${FILE.msa}`).click()
        await showPane()
        await suggestions
        await expect(page.getByRole('complementary').getByRole('heading', { name: MSA_TITLE })).toBeVisible()
        await expect(page.getByTestId('tag-suggestion-callout')).toBeVisible()
        await settle(page)
        await scan(page, `${at}: Details with the file pane`)
        await hidePane()

        // 2. Tiles (the view toggle's second button; its labels are translated).
        await page.getByTestId('view-mode-toggle').getByRole('button').nth(1).click()
        await expect(page.getByRole('listbox')).toBeVisible()
        await expect(explorerItem(page, `doc:${FILE.msa}`)).toHaveAttribute('aria-selected', 'true')
        await settle(page)
        await scan(page, `${at}: Tiles`)

        // 3. Two files selected: the multi-selection pane.
        await explorerItem(page, `doc:${FILE.supplier}`).click({ modifiers: ['Control'] })
        await showPane()
        await expect(page.getByTestId('multi-pane')).toBeVisible()
        await settle(page)
        await scan(page, `${at}: a multi-selection`)
        await hidePane()

        // 4. A folder selected: the folder pane with its recent activity.
        await explorerItem(page, `folder:${FOLDER.drafts}`).click()
        await showPane()
        await expect(page.getByTestId('folder-pane').getByRole('heading', { name: 'Drafts' })).toBeVisible()
        await expect(page.getByTestId('folder-activity').getByRole('listitem')).toHaveCount(2)
        await settle(page)
        await scan(page, `${at}: the folder pane`)
        await hidePane()
      })
    }
  }
})

// The knowledge pages (SP5): Ask, Clauses and the Reports Overview, at the widths the design draws,
// in the light and dark palettes and in Arabic (RTL). Each page is scanned populated, in the state
// that draws the most: Ask in a reloaded conversation with source chips, then a refused question
// (the error row); Clauses with a clause open beside a long and an Arabic name; Reports with a
// month past 1,000 (Arabic compact axis labels). On a phone the Ask history is a sheet, scanned
// open (a Dialog scans clean; menus and selects are scanned closed, as everywhere in this gate).
type KnowledgeMode = 'light' | 'dark' | 'rtl'
const KNOWLEDGE_WIDTHS = [1440, 1180, 390] as const
const KNOWLEDGE_MODES: KnowledgeMode[] = ['light', 'dark', 'rtl']

/** Opens `path` in `mode`: the Arabic cookie before the first load, the dark class after the page is up. */
async function visitKnowledge(page: Page, mode: KnowledgeMode, path: string, ready: () => Promise<void>) {
  if (mode === 'rtl') {
    await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
  }
  await page.goto(path)
  if (mode === 'rtl') {
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
  }
  await ready()
  if (mode === 'dark') await forceDark(page)
  await settle(page)
}

test.describe('Journey 70 — accessibility: knowledge pages', () => {
  for (const width of KNOWLEDGE_WIDTHS) {
    for (const mode of KNOWLEDGE_MODES) {
      test.describe(`${width}px, ${mode}`, () => {
        test.use({ viewport: { width, height: width < 600 ? 844 : 900 } })
        const at = (page: string) => `${page} at ${width}px (${mode})`
        const phone = width <= 1100

        test('/ask: a reloaded conversation with sources, then a refused question', async ({ page }) => {
          await mockAskRich(page)
          await page.route('**/api/v1/intelligence/qa', (r) =>
            r.fulfill({ status: 429, headers: { 'Retry-After': '7' }, contentType: 'application/json', body: '{}' }))
          await visitKnowledge(page, mode, '/ask', async () => {
            await expect(page.getByTestId('ask-composer')).toBeVisible()
            await expect(page.getByRole('list', { name: /Suggested questions|أسئلة مقترحة/ }).getByRole('button')).toHaveCount(4)
          })
          // The list sits beside the chat from 1101px up and behind a button below it.
          if (phone) await page.getByTestId('ask-history-open').click()
          await page.getByTestId('ask-conv-c-rich').click()
          await expect(page.getByTestId('ask-msg-assistant')).toHaveCount(2)
          await expect(page.getByTestId('ask-msg-assistant').first().getByRole('list').last().getByRole('listitem')).toHaveCount(2)
          await settle(page)
          await scan(page, at('/ask in a reloaded conversation'))

          await page.getByTestId('ask-input').fill('When does it renew?')
          await page.getByTestId('ask-input').press('Enter')
          await expect(page.getByRole('alert').filter({ hasText: /7/ })).toBeVisible()
          await settle(page)
          await scan(page, at('/ask with the error row'))
        })

        test('/clauses: the list with a clause open', async ({ page }) => {
          await mockApp(page, 'owner')
          await mockClauses(page, [...seed(), row(uuid(5), LONG_NAME, { tags: ['liability'] }), row(uuid(6), ARABIC_NAME, { tags: ['سرية'] })])
          await visitKnowledge(page, mode, `/clauses?clause=${INDEMNITY}`, async () => {
            await expect(page.getByTestId('clause-detail').getByRole('heading', { level: 2 })).toBeVisible()
            await expect(page.locator('[data-clause-id]')).toHaveCount(6)
          })
          await scan(page, at('/clauses with a clause open'))
        })

        test('/reports: the Overview', async ({ page }) => {
          await mockReports(page, 'owner', 1234)
          await visitKnowledge(page, mode, '/reports', async () => {
            await expect(page.getByTestId('kpi-hint')).toHaveCount(4)
            await expect(page.getByRole('region', { name: /Highlights|أبرز/ }).getByRole('listitem').first()).toBeVisible()
            await expect(page.getByRole('button', { name: /Export CSV|تصدير/ })).toBeEnabled()
          })
          await scan(page, at('/reports Overview'))
        })

        if (width === 390) {
          test('/ask: the history sheet open', async ({ page }) => {
            await mockAskRich(page)
            await visitKnowledge(page, mode, '/ask', async () => {
              await expect(page.getByTestId('ask-history-open')).toBeVisible()
            })
            await page.getByTestId('ask-history-open').click()
            const sheet = page.getByRole('dialog')
            await expect(sheet.getByTestId('ask-conv-c-rich')).toBeVisible()
            await expect(sheet.getByTestId('ask-conv-c-ar')).toBeVisible()
            await settle(page)
            await scan(page, at('/ask with the history sheet open'))
          })
        }
      })
    }
  }
})

// Sign-in and My settings (SP6). Every sign-in step (start, password, SSO, the MFA picker, the code and
// the recovery code, and "Choose a new password" after a password an administrator set), the three link pages (accept invite, forgot, reset: forgot is the "ask your
// administrator" state while `auth.passwordReset` is off, BB-604; reset is its form) and the four
// settings sections, with Notifications once more with its unsaved-changes bar open, at the widths the spec
// names (1440, 1180, 390), in light, dark and Arabic. The heights keep the product panel's sample card
// laid out at the two wide widths (it hides under 760px tall: at 1280x720 the quick scans above never
// draw it, so its contrast was never measured). Each state is opened by support/auth-pages.ts, which
// finds controls by test id and field name, so the same driver runs in Arabic. In Arabic each page is
// scanned twice: axe never measures colour contrast on Arabic-only text, so a second pass swaps the Arabic
// letters for Latin ones (the colours stay) and measures that (support/axe.ts, scanArabicContrast).
const IDENTITY_VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1180, height: 820 },
  { width: 390, height: 844 },
] as const
const IDENTITY_MODES = ['light', 'dark', 'rtl'] as const

for (const { width, height } of IDENTITY_VIEWPORTS) {
  for (const mode of IDENTITY_MODES) {
    test.describe(`Journey 70 — accessibility: sign-in and My settings, ${width}px, ${mode}`, () => {
      test.use({ viewport: { width, height } })
      test.beforeEach(async ({ page }) => {
        if (mode === 'rtl') await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
      })

      for (const which of AUTH_PAGES) {
        test(`sign-in: ${which}`, async ({ page }) => {
          await openAuthPage(page, which)
          await settlePage(page, mode === 'rtl')
          if (mode === 'dark') await forceDark(page)
          await scan(page, `${mode} ${width}px sign-in ${which}`)
          if (mode === 'rtl') await scanArabicContrast(page, `${mode} ${width}px sign-in ${which}`)
        })
      }

      for (const which of SETTINGS_PAGES) {
        test(`settings: ${which}`, async ({ page }) => {
          await openSettingsPage(page, which)
          await settlePage(page, mode === 'rtl')
          if (mode === 'dark') await forceDark(page)
          await scan(page, `${mode} ${width}px settings ${which}`)
          if (mode === 'rtl') await scanArabicContrast(page, `${mode} ${width}px settings ${which}`)
        })
      }
    })
  }
}

// Admin password management (2026-11-08): the tenant's password policy page, the users table's Reset
// password dialog, the create-user dialog with its "must choose a new password" box, and the sign-in's
// "Choose a new password" step, in light and in Arabic (RTL). The step's quiet state is scanned with
// the other sign-in steps in the matrix above (it is one of AUTH_PAGES, so in dark and at the three
// widths too); what is added here are the states that draw something more: a field refused, a dialog
// open, a link that is gone. Everything is mocked, so no live gateway is reached. In Arabic each page
// is scanned twice, as in the matrix: axe never measures contrast on Arabic-only text, so a last pass
// swaps the letters for Latin ones (scanArabicContrast), which is why every state is its own test.
const PASSWORD_MODES = ['light', 'rtl'] as const

// A policy that is not the default in each of its kinds: a longer minimum, a class switched off
// (digit), one on (special) and the forced-change default on.
const ADMIN_POLICY = {
  min_length: 14,
  require_upper: true,
  require_lower: true,
  require_digit: false,
  require_special: true,
  require_change_on_admin_set: true,
}

async function mockAdminPolicy(page: Page) {
  await page.route('**/api/v1/admin/password-policy', (r) => r.fulfill(json(ADMIN_POLICY)))
}

// The users table with an owner signed in (mockCore) and an ordinary active member to reset. The
// reset-link route is registered AFTER the users glob, which would otherwise answer it too
// (`**` spans the slashes), and Playwright tries the last-registered route first.
async function mockPasswordUsers(page: Page) {
  await mockCore(page)
  const at = new Date().toISOString()
  await page.route('**/api/v1/admin/users**', (r) => r.fulfill(json({
    users: [
      { id: 'u-1', email: 'me@example.com', display_name: 'Me', role: 'owner', status: 'active', mfa_enabled: true, created_at: at, last_login_at: at },
      { id: 'u-2', email: 'bob@example.com', display_name: 'Bob Member', role: 'member', status: 'active', mfa_enabled: false, created_at: at, last_login_at: null },
    ],
    next_cursor: '',
  })))
  await page.route('**/api/v1/admin/users/u-2/reset-link', (r) => r.fulfill(json({
    reset_token: RESET_TOKEN,
    expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
  })))
  await mockAdminPolicy(page)
}

// Both scans of a state: axe over everything, then, in Arabic, over the Arabic text it skips.
async function scanPasswordState(page: Page, mode: 'light' | 'rtl', context: string) {
  await scan(page, `${mode} ${context}`)
  if (mode === 'rtl') await scanArabicContrast(page, `${mode} ${context}`)
}

for (const mode of PASSWORD_MODES) {
  test.describe(`Journey 70 — accessibility: admin password management, ${mode}`, () => {
    test('/admin/password-policy: the policy card', async ({ page }) => {
      await mockCore(page)
      await mockAdminPolicy(page)
      await visitKnowledge(page, mode, '/admin/password-policy', async () => {
        await expect(page.locator('input[type="number"]')).toHaveValue('14')
        await expect(page.getByRole('switch')).toHaveCount(5)
      })
      await scanPasswordState(page, mode, '/admin/password-policy')
    })

    // A length outside 8..72 is refused where it is typed: the destructive message under the field and
    // the Save button off.
    test('/admin/password-policy: the length refused', async ({ page }) => {
      await mockCore(page)
      await mockAdminPolicy(page)
      await visitKnowledge(page, mode, '/admin/password-policy', async () => {
        await expect(page.locator('input[type="number"]')).toHaveValue('14')
      })
      await page.locator('input[type="number"]').fill('3')
      await expect(page.locator('input[type="number"]')).toHaveAttribute('aria-invalid', 'true')
      await settle(page)
      await scanPasswordState(page, mode, '/admin/password-policy with the length refused')
    })

    // Reset password, from a member's row: the dialog holds the minted link, a copy button, the expiry
    // and the note that using it signs the user out. The row menu is closed again once the item is chosen.
    test('/admin/users: the Reset password dialog', async ({ page }) => {
      await mockPasswordUsers(page)
      await visitKnowledge(page, mode, '/admin/users', async () => {
        await expect(page.getByTestId('user-actions-u-2')).toBeVisible()
      })
      await page.getByTestId('user-actions-u-2').click()
      await page.getByTestId('reset-password-u-2').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.locator('input[readonly]')).toHaveValue(new RegExp(`/reset-password\\?token=${RESET_TOKEN}$`))
      await settle(page)
      await scanPasswordState(page, mode, '/admin/users Reset password dialog')
    })

    // Create with password: the "must choose a new password" box, ticked from the tenant's default.
    test('/admin/users: the create-user dialog with the new box', async ({ page }) => {
      await mockPasswordUsers(page)
      await visitKnowledge(page, mode, '/admin/users', async () => {
        await expect(page.getByTestId('add-user')).toBeVisible()
      })
      await page.getByTestId('add-user').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('tab').nth(1).click()
      await expect(dialog.getByRole('checkbox')).toBeChecked()
      await settle(page)
      await scanPasswordState(page, mode, '/admin/users create-user dialog (password mode)')
    })

    // The same dialog with a password under the tenant's minimum: the refusal draws under the field.
    test('/admin/users: the create-user dialog with the password refused', async ({ page }) => {
      await mockPasswordUsers(page)
      await visitKnowledge(page, mode, '/admin/users', async () => {
        await expect(page.getByTestId('add-user')).toBeVisible()
      })
      await page.getByTestId('add-user').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('tab').nth(1).click()
      await expect(dialog.getByRole('checkbox')).toBeChecked()
      await dialog.locator('input[autocomplete="new-password"]').fill('short')
      await expect(dialog.locator('input[autocomplete="new-password"]')).toHaveAttribute('aria-invalid', 'true')
      await settle(page)
      await scanPasswordState(page, mode, '/admin/users create-user dialog (password refused)')
    })

    // Choose a new password: a password under the tenant's rules is refused by the page, with its alert
    // above the fields and the first field marked.
    test('/login: Choose a new password, a password refused', async ({ page }) => {
      if (mode === 'rtl') await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
      await openAuthPage(page, 'change-password')
      await settlePage(page, mode === 'rtl')
      await page.locator('input[name="new-password"]').fill('short')
      await page.locator('input[name="confirm-password"]').fill('short')
      await page.getByTestId('auth-card').locator('button[type="submit"]').click()
      await expect(page.getByTestId('auth-alert')).toBeVisible()
      await expect(page.locator('input[name="new-password"]')).toHaveAttribute('aria-invalid', 'true')
      await settle(page)
      await scanPasswordState(page, mode, '/login Choose a new password (refused)')
    })

    // The token is gone (expired, used or burned): the fields give way to "Sign in again".
    test('/login: Choose a new password, the token gone', async ({ page }) => {
      if (mode === 'rtl') await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
      await openAuthPage(page, 'change-password')
      await page.route('**/api/v1/auth/password/change-required', (r) =>
        r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'unauthorized' }) }))
      await settlePage(page, mode === 'rtl')
      await page.locator('input[name="new-password"]').fill('Correct-Horse-Battery-9!')
      await page.locator('input[name="confirm-password"]').fill('Correct-Horse-Battery-9!')
      await page.getByTestId('auth-card').locator('button[type="submit"]').click()
      await expect(page.getByTestId('change-sign-in-again')).toBeVisible()
      await expect(page.getByTestId('auth-alert')).toBeVisible()
      await settle(page)
      await scanPasswordState(page, mode, '/login Choose a new password (token gone)')
    })
  })
}
