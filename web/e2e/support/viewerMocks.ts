// Mocked backend for the document viewer (`/workspaces/$ws/documents/$doc`, SP4).
//
// Two entry points:
//
//   - `mockViewerHotPath(page)` is the viewer's hot path for journeys that bring their own sign-in
//     and document mocks (08, 36, 47, 48, 49, 54-pades, 55): the catch-all abort, the watermark
//     status (none) and the signed URL of the file (404, so the PDF canvas says it cannot be
//     displayed; those journeys need no drawn page). Call it FIRST: it registers the catch-all,
//     which every route registered after it outranks.
//
//   - `mockViewer(page, opts)` is a whole viewer for journeys 61, 70, 71, 72 and the screenshots:
//     the shell from `mockApp` (PF-34), then the document, its workspace, the signed URL pointing at
//     the decrypt-stream route that serves a real PDF (`makePdf`), the watermark status and page
//     rasters, OCR, versions and the lifecycle POST. Every other `/api/v1` call is aborted by
//     `mockApp`'s catch-all, so nothing reaches a gateway.
//
// Route order: Playwright tries the LAST-registered route first. The catch-all comes first; within
// a document, the broad `documents/${DOC}/**` mute is registered before the narrow routes it also
// matches.

import { expect, type Page, type Route } from '@playwright/test'

import { json, mockApp, WS, type Role } from './list-pages-mocks'
import { makePdf, makeWatermarkedPng } from './pdfFixture'

/** The viewer journeys' ids: the document lives in the Contracts workspace of `mockApp`. */
export const VIEWER = {
  workspace: WS.contracts,
  workspaceName: 'Contracts',
  document: 'doc-msa',
  version: 'ver-3',
  folder: 'f-1',
  title: 'Master Services Agreement',
} as const

/** Three pages; "Bravo" is on page 2 only, so a find for it has one match. */
export const VIEWER_PAGES = [
  'Alpha: terms of service\nThis agreement sets the terms under which the supplier provides services.\nIt starts on the effective date and runs for an initial term of three years.',
  'Bravo: fees and payment\nThe customer pays the fees in the order form within thirty days of invoice.\nLate amounts carry interest at one percent per month.',
  'Charlie: termination\nEither party may end the agreement for a material breach left uncured.\nSections on confidentiality and liability survive the end of the agreement.',
]

/** The viewer's path, with an optional search string (`?page=2`). */
export function viewerPath(search = ''): string {
  return `/workspaces/${VIEWER.workspace}/documents/${VIEWER.document}${search}`
}

export interface ViewerMockOptions {
  /** The file's MIME type; the PDF bytes are served whatever it says. Default `application/pdf`. */
  mime?: string
  /** The document's lifecycle state on the wire (`draft`, `active`, …). Default `active`. */
  lifecycle?: string
  /** A watermarked copy with a page raster per page (`ready`), or none. Default `none`. */
  wm?: 'ready' | 'none'
  /** Who signs in: an owner is a manager (Redaction mode, the review queue). Default `owner`. */
  role?: Role
  /** The PDF's page texts (see `makePdf`). Default `VIEWER_PAGES`. */
  pages?: string[]
}

export interface ViewerMock {
  /** Every lifecycle POST body, in order. */
  lifecycleBodies: unknown[]
  /** Every signed-URL request (`/storage/downloads/{doc}/{vid}`), in order: the page load mints one, each Download another. */
  signedUrlRequests: string[]
}

const NOW = '2026-10-28T09:30:00Z'

/** The hot path alone, for journeys that mock their own document (see the file comment). */
export async function mockViewerHotPath(page: Page): Promise<void> {
  // Everything not mocked fails at once (registered first: later routes win).
  await page.route('**/api/v1/**', (route) => route.abort())
  await page.route('**/api/v1/documents/*/versions/*/wm/status', (route) =>
    route.fulfill(json({ status: 'none', page_count: 0 })),
  )
  // No file URL: the PDF canvas says the file cannot be displayed (no journey here needs a page).
  await page.route('**/api/v1/storage/downloads/**', (route) => route.fulfill(json({}, 404)))
}

/** A whole viewer for one document (see the file comment). */
export async function mockViewer(page: Page, opts: ViewerMockOptions = {}): Promise<ViewerMock> {
  const role = opts.role ?? 'owner'
  const texts = opts.pages ?? VIEWER_PAGES
  const wmReady = opts.wm === 'ready'
  const { document: DOC, version: VID } = VIEWER
  const pdf = makePdf(texts)
  const png = wmReady ? makeWatermarkedPng() : null
  const mock: ViewerMock = { lifecycleBodies: [], signedUrlRequests: [] }

  await mockApp(page, role)

  let lifecycle = opts.lifecycle ?? 'active'
  const doc = () => ({
    id: DOC,
    tenant_id: 't-1',
    workspace_id: VIEWER.workspace,
    folder_id: VIEWER.folder,
    title: VIEWER.title,
    description: 'The master agreement governing every statement of work with the supplier.',
    document_class: 'contract',
    lifecycle_state: lifecycle,
    mime_type: opts.mime ?? 'application/pdf',
    total_size_bytes: String(pdf.length),
    version_count: 3,
    tags: ['contract', 'legal'],
    created_by: 'u-2',
    created_by_name: 'Ada Lovelace',
    created_at: '2026-10-20T09:00:00Z',
    updated_at: NOW,
    has_thumbnail: false,
    sha256_hash: 'a3f1'.repeat(16),
    current_version_id: VID,
    permissions: { can_view: true, can_edit: true, can_delete: true, can_share: true, can_admin: role === 'owner' },
  })

  // Anything else about this document (the intelligence panels, comments, entities, …) answers
  // empty rather than aborting, so a panel draws its empty state instead of an error.
  await page.route(`**/api/v1/documents/${DOC}/**`, (r) => mute(r))
  await page.route(`**/api/v1/workspaces/${VIEWER.workspace}`, (r) =>
    r.fulfill(json({
      id: VIEWER.workspace, name: VIEWER.workspaceName, description: 'Executed agreements, indexed by counterparty',
      document_count: '12', member_count: '3', shared_with_count: '2', created_at: '2026-10-01T09:00:00Z', created_by: 'u-1',
    })),
  )
  await page.route(`**/api/v1/documents/${DOC}`, (r) => (r.request().method() === 'GET' ? r.fulfill(json(doc())) : r.fallback()))
  await page.route(`**/api/v1/documents/${DOC}/lifecycle`, (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    const body = r.request().postDataJSON() as { action?: string }
    mock.lifecycleBodies.push(body)
    if (body.action === 'LIFECYCLE_ACTION_SUBMIT_FOR_REVIEW') lifecycle = 'in_review'
    return r.fulfill(json(doc()))
  })
  await page.route(`**/api/v1/documents/${DOC}/versions`, (r) =>
    r.fulfill(json({
      versions: [3, 2, 1].map((n) => ({
        id: n === 3 ? VID : `ver-${n}`, document_id: DOC, version_number: n,
        change_summary: n === 1 ? 'Initial upload' : `Revision ${n}`, label: n === 3 ? 'Executed' : '',
        size_bytes: pdf.length, created_by: 'u-2', created_by_name: 'Ada Lovelace',
        created_at: `2026-10-${String(18 + n).padStart(2, '0')}T09:00:00Z`,
      })),
    })),
  )
  await page.route(`**/api/v1/storage/downloads/${DOC}/${VID}`, (r) => {
    mock.signedUrlRequests.push(r.request().url())
    return r.fulfill(json({
      url: `/api/v1/documents/${DOC}/versions/${VID}/decrypt-stream`,
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    }))
  })
  await page.route(`**/api/v1/documents/${DOC}/versions/${VID}/decrypt-stream`, (r) =>
    r.fulfill({ status: 200, contentType: 'application/pdf', body: pdf }),
  )
  await page.route(`**/api/v1/documents/${DOC}/versions/${VID}/wm/status`, (r) =>
    r.fulfill(json(wmReady ? { status: 'ready', page_count: texts.length } : { status: 'none', page_count: 0 })),
  )
  await page.route(`**/api/v1/documents/${DOC}/versions/${VID}/wm/pages/*`, (r) =>
    png ? r.fulfill({ status: 200, contentType: 'image/png', body: png }) : r.fulfill(json({}, 404)),
  )
  await page.route(`**/api/v1/documents/${DOC}/versions/${VID}/ocr`, (r) =>
    r.fulfill(json({
      status: 'completed',
      total_pages: texts.length,
      avg_confidence: 0.98,
      pages: texts.map((text, i) => ({
        id: `ocr-${i + 1}`, version_id: VID, page_number: i + 1, text_content: text, confidence: 0.98,
        language: 'en', bounding_boxes: [], word_boxes: [], engine: 'pymupdf', created_at: NOW,
      })),
    })),
  )
  // What Redaction mode's lock reads before an Apply (it fails closed): no declared record, no WORM
  // lock, no active compliance-API hold.
  await page.route(`**/api/v1/documents/${DOC}/record`, (r) => r.fulfill(json({ record: null })))
  await page.route(`**/api/v1/documents/${DOC}/worm`, (r) => r.fulfill(json({ worm_retain_until: null, locked: false })))
  await page.route('**/api/v1/compliance/holds**', (r) => r.fulfill(json([])))
  // The Submit dialog's workflow picker, the Overview's tasks and its custom-fields schema.
  await page.route('**/api/v1/workflows/definitions**', (r) =>
    r.fulfill(json([{
      id: 'wf-1', tenant_id: 't-1', name: 'Contract review', created_by: 'u-1', created_at: NOW, updated_at: NOW,
      steps: [{ id: 's1', name: 'Approval', type: 'approval', assignee_id: 'u-2' }],
    }])),
  )
  await page.route('**/api/v1/workflows/instances', (r) => r.fulfill(json({ id: 'wi-1', status: 'running' })))
  await page.route('**/api/v1/tasks?**', (r) => r.fulfill(json({ items: [], total: 0, limit: 20, offset: 0 })))
  await page.route('**/api/v1/tenants/metadata-schema', (r) => r.fulfill(json({ properties: [] })))
  return mock
}

/** The canvas region, whichever page it shows ("Page 2 of 3"). */
export function pageRegion(page: Page) {
  return page.getByRole('region', { name: /^Page \d+ of \d+$/ })
}

/**
 * The viewer is up and its page is drawn: the title, then pdf.js's canvas in a page frame that is
 * no longer busy (react-pdf has finished rendering the page). A watermarked page is an image, so
 * `copy: 'watermarked'` waits for that instead.
 */
export async function expectViewerReady(page: Page, copy: 'original' | 'watermarked' = 'original'): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: VIEWER.title })).toBeVisible()
  if (copy === 'watermarked') {
    await expect(page.getByTestId('wm-page').locator('img')).toBeVisible()
    await expect.poll(() => page.getByTestId('wm-page').locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
    return
  }
  // By test id, so it holds in any language (the region's name is translated).
  const frame = page.getByTestId('page-frame')
  await expect(frame.locator('canvas')).toBeVisible()
  await expect(frame).not.toHaveAttribute('aria-busy', 'true')
}

// The empty answer for a document call no journey asserts on: lists come back empty, objects bare.
function mute(route: Route) {
  if (route.request().method() !== 'GET') return route.fulfill(json({}))
  return route.fulfill(json({ items: [], total: 0, entities: [], candidates: [], comments: [], relationships: [], translations: [] }))
}
