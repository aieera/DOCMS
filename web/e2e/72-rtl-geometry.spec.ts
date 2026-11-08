// RTL geometry gate — does the layout still hold when the UI mirrors?
//
// The existing RTL specs check that the shell flips (html[dir], sidebar
// on the right, modal copy text-start). None of them check that the
// flipped layout does not collide with itself, and that is where the
// real regression lived: the topbar's ⌘K chip climbed out of the search
// box and sat on the notification badges in Arabic, because the input
// was `flex-1` with no `min-w-0` and the leftover space lands on the
// other side under RTL.
//
// Method: render each page twice with IDENTICAL mock data, once LTR and
// once RTL, and report only what RTL broke. Measuring RTL alone lists
// every quirk English already has. See e2e/support/rtl-geometry.ts for
// why elements are keyed by DOM path and rects are clipped first.

import { readFileSync } from 'node:fs'

import { test, expect, type Locator, type Page } from '@playwright/test'

import { openAuthPage, settleAuthCard } from './support/auth-pages'
import { FILE, mockExplorer } from './support/explorer-mocks'
import { monthStart } from './support/reports-mocks'
import { detectLayout, rtlOnly, type RtlFindings } from './support/rtl-geometry'
import { mockSettingsReads } from './support/sign-in-mocks'
import { expectViewerReady, mockViewer, VIEWER, viewerPath } from './support/viewerMocks'

const TENANT = 't-1'
const USER = 'u-1'
const WS = '00000000-0000-0000-0000-00000000aaaa'
const DOC = '00000000-0000-0000-0000-00000000bbbb'

function json(body: unknown) {
  return { status: 200, contentType: 'application/json', body: JSON.stringify(body) }
}

// Which locale the mocked /auth/me reports. Mutable so a single page can
// be flipped between passes without re-registering routes.
let locale: 'en' | 'ar' = 'en'

async function mockApi(page: Page) {
  // Lowest priority (Playwright matches last-registered first): anything
  // unmocked is aborted rather than escaping to a real gateway.
  await page.route('**/api/v1/**', (r) => r.abort())
  await page.route('**/api/v1/auth/me', (r) => r.fulfill(json({
    id: USER, email: 'me@example.com', display_name: 'Me',
    role: 'owner', tenant_id: TENANT, tenant_slug: 'demo', locale,
  })))
  await page.route('**/api/v1/notifications/unread-count', (r) => r.fulfill(json({ count: 6 })))
  // Real rows, not an empty list: the notification row is the densest
  // thing in this gate (unread dot, icon, truncating title+body, relative
  // timestamp, hover actions) and an empty state exercises none of it.
  await page.route('**/api/v1/notifications**', (r) => r.fulfill(json({
    items: [
      { id: 'n-1', type: 'document.shared', read: false, created_at: '2026-09-25T08:30:00Z',
        title: 'Alice Administrator shared a document with you',
        body: 'Master Services Agreement — Northwind Traders (executed)' },
      { id: 'n-2', type: 'task.assigned', read: false, created_at: '2026-09-24T11:05:00Z',
        title: 'You were assigned a task', body: 'Countersign the renewal' },
      { id: 'n-3', type: 'workflow.completed', read: true, created_at: '2026-09-21T16:45:00Z',
        title: 'Approval workflow completed', body: 'Q3 board pack cleared all three reviewers' },
    ],
    total_count: 3,
  })))
  // Open tasks so the topbar's count badge actually renders. An empty
  // list leaves a gap next to the search box, and the regression this
  // gate exists for is the ⌘K chip landing ON that badge — with no
  // badge there is nothing to collide with and the sweep sees a clean
  // page. The mocked shell has to be as crowded as the real one.
  await page.route('**/api/v1/tasks/mine**', (r) => r.fulfill(json([
    { id: 'tk-1', title: 'Review the Northwind MSA', status: 'open', assignee_id: USER, created_at: new Date().toISOString() },
    { id: 'tk-2', title: 'Countersign the renewal', status: 'in_progress', assignee_id: USER, created_at: new Date().toISOString() },
  ])))
  await page.route('**/api/v1/workflows/tasks**', (r) => r.fulfill(json([])))
  // Devices & Sync — one live device and one revoked, so both badge
  // variants and a real timestamp are on the page to mirror.
  await page.route('**/api/v1/sync/devices**', (r) => r.fulfill(json({ devices: [
    { id: 'd-1', name: 'ops-laptop-01', platform: 'linux', last_seen_at: '2026-09-25T08:30:00Z',
      revoked: false, selective_folders: ['f-1', 'f-2'], cursor: 'eyJvZmZzZXQiOjQyfQ' },
    { id: 'd-2', name: 'finance-desktop-dublin', platform: 'windows', last_seen_at: null,
      revoked: true, selective_folders: [], cursor: '' },
  ] })))
  // Records & retention — a two-level file plan, because the tree indent
  // is the thing that has to mirror.
  await page.route('**/api/v1/records/schedules**', (r) => r.fulfill(json({ schedules: [
    { id: 's-1', name: 'Contracts — 7 year', trigger_event: 'declaration',
      retention_period_days: 2555, disposition_action: 'review' },
  ] })))
  await page.route('**/api/v1/records/categories**', (r) => r.fulfill(json({ categories: [
    { id: 'c-1', parent_id: null, name: 'Corporate', code: 'CORP', node_type: 'category' },
    { id: 'c-2', parent_id: 'c-1', name: 'Board minutes', code: 'CORP-BM', node_type: 'series',
      retention_schedule_id: 's-1' },
  ] })))
  await page.route('**/api/v1/records/disposition-queue**', (r) => r.fulfill(json({ records: [] })))
  await page.route('**/api/v1/admin/retention-policies**', (r) => r.fulfill(json([
    { id: 'p-1', name: 'Invoices — 7 years', description: 'Finance retention baseline',
      retain_days: 2555, then_action: 'archive', archive_days: 90, is_active: true,
      updated_at: '2026-09-20T09:00:00Z', document_class_filter: 'invoice', tag_filter: ['finance'] },
  ])))
  // Legal holds — the default tab of /admin/legal.
  await page.route('**/api/v1/compliance/holds**', (r) => r.fulfill(json([
    { id: 'h-1', name: 'Northwind v. Acme', matter_reference: '2026-CV-1183', is_active: true,
      description: 'All contract and correspondence records touching the Northwind matter.',
      applied_at: '2026-08-14T09:00:00Z', document_ids: ['d1', 'd2'] },
  ])))
  await page.route('**/api/v1/admin/ediscovery/jobs**', (r) => r.fulfill(json({ jobs: [] })))
  // --- Integrations: the eSign tab is the default one. getOrNull
  // surfaces treat null as "not configured", which is a valid state.
  await page.route('**/api/v1/connectors/google', (r) => r.fulfill(json(null)))
  await page.route('**/api/v1/admin/notifications/twilio', (r) => r.fulfill(json(null)))
  await page.route('**/api/v1/admin/notifications/smtp', (r) => r.fulfill(json({
    host: 'smtp.acme.example', port: 587, username: 'dms@acme.example', has_password: true,
    from_addr: 'dms@acme.example', starttls: true, updated_at: '2026-08-01T09:00:00Z' })))
  await page.route('**/api/v1/signatures/esign/connections', (r) => r.fulfill(json({ connections: [
    { id: 'c-1', provider: 'docusign', account_id: 'acme-legal', status: 'connected',
      expires_at: '2026-12-01T09:00:00Z' },
  ] })))
  await page.route('**/api/v1/signatures/esign/envelopes', (r) => r.fulfill(json({ envelopes: [] })))
  // --- AI & models ---
  await page.route('**/api/v1/admin/tenant/llm-config', (r) => r.fulfill(json({
    provider: 'anthropic', model: 'claude-opus-5-5', fallback_model: 'claude-haiku-4-5-20251001',
    base_url: null, rate_limit_rpm: 600, daily_budget_usd: 250, air_gapped: false,
    key_set: true, key_set_at: '2026-07-11T09:00:00Z', updated_at: '2026-09-01T09:00:00Z' })))
  await page.route('**/api/v1/admin/llm-usage**', (r) => r.fulfill(json({
    tenant_id: TENANT,
    by_model: [{ model: 'claude-opus-5-5', calls: 12840, input_tokens: 9120334,
                 output_tokens: 1204221, cost_usd: 184.22 }],
    totals: { calls: 12840, input_tokens: 9120334, output_tokens: 1204221, cost_usd: 184.22 } })))
  // --- Tagging (catalog is the default tab) ---
  await page.route('**/api/v1/tags**', (r) => r.fulfill(json({ tags: [
    { id: 'tg-1', name: 'contract', document_count: 412 },
    { id: 'tg-2', name: 'invoice', document_count: 1880 },
  ], total: 2 })))
  await page.route('**/api/v1/admin/auto-tag-config', (r) => r.fulfill(json({
    enabled: true, auto_apply_threshold: 0.85, suggest_threshold: 0.6,
    max_tags_per_document: 8, blocked_tags: ['misc'],
    source_weights: { ner: 1, classification: 0.8, llm: 0.9, pattern: 0.6 } })))
  // --- OCR ---
  await page.route('**/api/v1/admin/ocr-quality/config', (r) => r.fulfill(json({
    enabled: true, review_threshold: 0.7, excellent_threshold: 0.95, good_threshold: 0.85,
    fair_threshold: 0.7, auto_retry_below: 0.5, notify_on_poor: true })))
  await page.route('**/api/v1/admin/ocr-quality/stats', (r) => r.fulfill(json({
    total_documents: 18422, documents_by_grade: { excellent: 12044, good: 4120, fair: 1802, poor: 456 },
    open_review_pages: 318, auto_retried_documents: 212 })))
  await page.route('**/api/v1/intelligence/ocr/engine-config', (r) => r.fulfill(json({
    engine: 'auto', doc_type_overrides: { invoice: 'tesseract' } })))
  // --- Ingestion ---
  await page.route('**/api/v1/review-queue**', (r) => r.fulfill(json({ items: [
    { id: 'rq-1', ingestion_item_id: 'ii-1', workspace_id: WS, target_customer_ref: 'ACME-00182',
      document_class: 'invoice', extracted_external_key: 'INV-2026-4471', confidence: 0.62,
      reason: 'low_confidence', status: 'pending' },
  ] })))
  await page.route('**/api/v1/ingest/items**', (r) => r.fulfill(json({ items: [] })))
  // --- PII / PHI (findings is the default tab) ---
  await page.route('**/api/v1/admin/compliance/dashboard**', (r) => r.fulfill(json({
    total_documents_scanned: 18422, documents_with_findings: 1204, open_findings: 318,
    auto_held_documents: 12,
    risk_distribution: { critical: 12, high: 96, medium: 410, low: 686 },
    top_entity_types: [{ entity_type: 'EMAIL', count: 820 }, { entity_type: 'SSN', count: 96 }] })))
  // --- Anomaly reports ---
  await page.route('**/api/v1/admin/anomalies**', (r) => r.fulfill(json({
    reports: [
      { id: 'rep-00000001', analysis_type: 'combined', status: 'completed',
        total_documents: 18422, anomalies_found: 12, summary: {},
        triggered_by: 'scheduled', created_at: '2026-09-25T08:30:00Z' },
      { id: 'rep-00000002', analysis_type: 'metadata', status: 'processing',
        total_documents: 0, anomalies_found: 0, summary: {},
        triggered_by: 'manual', created_at: '2026-09-24T08:30:00Z' },
    ], total: 42, limit: 30, offset: 0 })))
  await page.route('**/api/v1/admin/anomaly-config**', (r) => r.fulfill(json({
    enabled: true, schedule_cron: '0 2 * * *', z_score_threshold: 3,
    content_distance_threshold: 0.35, min_documents_for_analysis: 50,
    analyze_metadata: true, analyze_content: true, analyze_behavioral: false })))
  // --- Routing rules. A negative priority is deliberate: digits AND the
  // minus sign are both bidi-weak, so "-5" is exactly the value that
  // reorders to "5-" if the cell inherits the RTL paragraph direction.
  await page.route('**/api/v1/admin/routing-rules**', (r) => r.fulfill(json({ rules: [
    { id: 'rr-1', name: 'Invoices → Finance', description: '', category_key: 'invoice',
      target_folder_id: 'f-1', target_workspace_id: WS, priority: 10, enabled: true,
      created_by: USER, created_at: '2026-05-02T09:00:00Z', updated_at: '2026-09-01T09:00:00Z' },
    { id: 'rr-2', name: 'Signed contracts → Legal/Executed', description: '',
      category_key: 'contract', target_folder_id: 'f-2', target_workspace_id: WS,
      priority: -5, enabled: false, created_by: USER,
      created_at: '2026-05-02T09:00:00Z', updated_at: '2026-09-01T09:00:00Z' },
  ] })))
  await page.route('**/api/v1/admin/smart-routing-config**', (r) => r.fulfill(json({
    enabled: true, auto_move_threshold: 0.9, suggest_threshold: 0.6,
    max_suggestions: 3, learn_from_history: true, use_similarity: true })))
  await page.route('**/api/v1/admin/compliance/config**', (r) => r.fulfill(json({
    enabled: true, auto_hold_on_critical: true, notify_on_high: true,
    notify_roles: ['admin'], pii_entity_risk_overrides: { EMAIL: 'low' },
    phi_enabled: false, custom_patterns: [] })))
  // /trash was in this gate measuring an EMPTY state -- roughly 120
  // characters of "nothing here" copy, which mirrors trivially and told
  // us nothing. Give it real rows so the route earns its place: two
  // documents (one the deleter has cleared from their own trash), a
  // folder cohort the viewer deleted, and the viewer's own list.
  // /tasks reads the ENVELOPE endpoint (/tasks), not /tasks/mine which
  // the topbar badge uses -- so the page itself was measuring an empty
  // state while the badge above it had data.
  await page.route('**/api/v1/tasks?**', (r) => r.fulfill(json({
    items: [
      { id: 'tk-1', title: 'Review the Northwind MSA', status: 'open', priority: 'high',
        source: 'user', created_by: USER, created_at: '2026-09-22T09:00:00Z', updated_at: '2026-09-22T09:00:00Z',
        due_at: '2026-10-01T09:00:00Z',
        assignees: [{ user_id: USER, added_by: USER, added_at: '2026-09-22T09:00:00Z' }],
        documents: [] },
      { id: 'tk-2', title: 'Countersign the renewal', status: 'in_progress', priority: 'normal',
        source: 'user', created_by: USER, created_at: '2026-09-19T09:00:00Z', updated_at: '2026-09-19T09:00:00Z',
        due_at: null,
        assignees: [{ user_id: USER, added_by: USER, added_at: '2026-09-19T09:00:00Z' }],
        documents: [] },
    ],
    total: 2, limit: 50, offset: 0,
  })))
  // Playwright tries the LAST-registered route first, and the documents glob
  // below also matches /admin/trash/folders, so the folders route is
  // registered AFTER it; the other way round the folder request is answered
  // with the document rows and the folder never reaches the page.
  await page.route('**/api/v1/admin/trash**', (r) => r.fulfill(json({ items: [
    { id: 'tr-1', title: 'Master Services Agreement — Northwind Traders (executed)',
      workspace_id: WS, mime_type: 'application/pdf', total_size_bytes: 128934,
      lifecycle_state: 'LIFECYCLE_STATE_ACTIVE', deleted_by_name: 'Alice Administrator',
      deleted_at: '2026-09-20T09:00:00Z', user_cleared: true },
    { id: 'tr-2', title: 'Q3 board pack (draft)', workspace_id: WS,
      mime_type: 'application/pdf', total_size_bytes: 884120,
      lifecycle_state: 'LIFECYCLE_STATE_DRAFT', deleted_by_name: 'Bob Reviewer',
      deleted_at: '2026-09-18T14:30:00Z' },
    // The viewer's own deletion: in the tenant list too, so its row carries the kebab.
    { id: 'tr-3', title: 'Signed renewal — Contoso', workspace_id: WS,
      mime_type: 'application/pdf', total_size_bytes: 52310,
      lifecycle_state: 'LIFECYCLE_STATE_ACTIVE', deleted_by_name: 'Me',
      deleted_at: '2026-09-23T10:00:00Z' },
  ] })))
  await page.route('**/api/v1/admin/trash/folders**', (r) => r.fulfill(json({ items: [
    { id: 'tf-1', name: 'Non-disclosure agreements (superseded templates)', workspace_id: WS,
      workspace_name: 'Contracts & Commercial Agreements', visibility: 'private',
      deleted_by: USER, deleted_at: '2026-09-24T09:00:00Z', cohort_docs: 4, restorable: true },
  ] })))
  // The viewer's own list (the admin view reads it too): GET /trash does not
  // match the /admin/trash globs above.
  await page.route('**/api/v1/trash**', (r) => r.fulfill(json({ items: [
    { id: 'tr-3', title: 'Signed renewal — Contoso', workspace_id: WS,
      mime_type: 'application/pdf', total_size_bytes: 52310,
      lifecycle_state: 'LIFECYCLE_STATE_ACTIVE', deleted_by_name: 'Me',
      deleted_at: '2026-09-23T10:00:00Z' },
  ] })))
  // Three KEK versions so the rotation history has rows to mirror, and a
  // key ARN long enough to be the thing that overflows if anything does.
  await page.route('**/api/v1/admin/encryption/status', (r) => r.fulfill(json({
    versions: [
      { version: 3, alias: 'kek-demo-v3', provider: 'aws_kms',
        external_key_ref: 'arn:aws:kms:eu-west-1:123456789012:key/8f2a1c34-9b7e-4d51-a0c8-1e6f5b3d9a27',
        created_at: '2026-09-01T09:00:00Z', active: true },
      { version: 2, alias: 'kek-demo-v2', provider: 'vault',
        external_key_ref: 'transit/keys/tenant-demo',
        created_at: '2026-05-14T09:00:00Z', retired_at: '2026-09-01T09:00:00Z', active: false },
      { version: 1, alias: 'kek-demo-v1', provider: 'local',
        created_at: '2025-01-04T09:00:00Z', revoked_at: '2026-05-14T09:00:00Z', active: false },
    ],
  })))
  await page.route('**/api/v1/saved-searches**', (r) => r.fulfill(json([])))
  await page.route('**/api/v1/workspaces', (r) => r.fulfill(json({
    workspaces: [{
      id: WS, name: 'Contracts & Commercial Agreements',
      description: 'Every executed agreement, indexed by counterparty.',
      member_count: 3, document_count: 12, created_at: new Date().toISOString(),
    }],
  })))
  // The workspace explorer: the shared mock (support/explorer-mocks.ts) with its three levels of
  // folders, the root folder's two files, the three members the header stacks, a tag suggestion and
  // a folder's activity, so the sweep measures the page a user sees in both directions. It answers
  // the workspace itself, its members, folders and documents; the list above still answers /workspaces.
  await mockExplorer(page, {
    workspaceId: WS,
    workspaceName: 'Contracts & Commercial Agreements',
    // Long names: the sweep is about what overflows once the layout mirrors.
    msaTitle: 'Master Services Agreement — Northwind Traders (executed).pdf',
    ndaFolderName: 'Non-disclosure agreements (superseded templates)',
  })
  // The facets are what the dashboard's cards, the Ask page's suggestions and the Reports Overview read.
  await page.route('**/api/v1/search', (r) => r.fulfill(json({
    results: [{
      document_id: DOC, title: 'Master Services Agreement — Northwind Traders (executed)',
      workspace_id: WS, lifecycle_state: 'active', tags: ['contract'],
      created_by_name: 'Alice Administrator', created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(), size_bytes: 128934,
      mime_type: 'application/pdf', version_count: 3, score: 1,
    }],
    total_count: 1, latency_ms: 5, search_mode: 'keyword',
    facets: {
      classification: [{ value: 'contract', count: 3 }, { value: 'invoice', count: 2 }],
      doc_type: [{ value: 'application/pdf', count: 4 }, { value: 'text/plain', count: 1 }],
      lifecycle_state: [{ value: 'active', count: 3 }, { value: 'draft', count: 2 }],
      author: [{ value: 'Alice Administrator', count: 3 }, { value: 'Bob Reviewer', count: 2 }],
      // Follow the clock: past the 12-month window the sweep would silently stop drawing the chart.
      created_at: [{ value: monthStart(3), count: 2 }, { value: monthStart(1), count: 1234 }],
    },
  })))
  // Ask: three past questions (an English title, an Arabic one, a workspace one) so a mixed-script
  // row is on the page in both directions.
  const asked = (id: string, title: string, scope: string, hours: number) => ({
    id, title, scope, workspace_id: scope === 'workspace' ? WS : null,
    created_at: new Date(Date.now() - hours * 3_600_000).toISOString(),
    updated_at: new Date(Date.now() - hours * 3_600_000).toISOString(),
  })
  await page.route('**/api/v1/intelligence/qa/history**', (r) => r.fulfill(json({ conversations: [
    asked('qa-1', 'Which agreements renew this quarter?', 'global', 1),
    asked('qa-2', 'مدة الإشعار في اتفاقية المورد', 'global', 30),
    asked('qa-3', 'Notice periods in the Northwind contracts', 'workspace', 80),
  ] })))
  // Clauses: an English name, a long one and an Arabic one, approved and not.
  const clause = (id: string, name: string, jurisdiction: string, tags: string[], approved = false) => ({
    id, name, body_text: `${name}: the standard wording of this clause.`, jurisdiction, tags, version: 2,
    ...(approved ? { approved_at: '2026-09-02T09:00:00Z' } : {}),
    created_by: USER, created_at: '2026-08-01T09:00:00Z', updated_at: '2026-09-01T09:00:00Z',
  })
  await page.route('**/api/v1/clauses**', (r) => r.fulfill(json({ clauses: [
    clause('cl-1', 'Indemnification', 'US-CA', ['liability'], true),
    clause('cl-2', 'Mutual indemnification for third-party intellectual property claims arising under this agreement', 'EU', ['liability']),
    clause('cl-3', 'بند السرية المتبادلة', 'EU', ['سرية'], true),
  ], total: 3 })))
  await page.route('**/api/v1/analytics/datasets', (r) => r.fulfill(json({
    datasets: [{ name: 'documents', dimensions: ['document_class', 'doc_type'], measures: ['count'] }],
  })))
  await page.route('**/api/v1/analytics/reports', (r) => r.fulfill(json({ reports: [] })))
  await page.route('**/api/v1/search/**', (r) => r.fulfill(json({ documents: [], tags: [], people: [], recent: [] })))
  // My settings: passkeys, sessions, enrolled methods, a snooze and a quiet-hours window, so every card
  // of the four sections has rows to mirror (an aborted read would leave a "couldn't load" line instead).
  await mockSettingsReads(page, {
    passkeys: [
      { credential_id: 'cred-1', name: 'Work laptop', transports: ['internal'], backup_eligible: true, backup_state: true,
        created_at: '2026-05-01T00:00:00Z', last_used_at: '2026-09-20T12:00:00Z' },
    ],
    methods: [
      { method: 'passkey', strength: 5 },
      { method: 'totp', strength: 4 },
      { method: 'email', strength: 2, destination: 'a***@example.com' },
    ],
    snoozes: [{ id: 'sn-1', event_type: 'comment.mention', until_at: '2099-01-01T00:00:00Z', created_at: '2026-09-25T08:00:00Z' }],
    dnd: { dnd_start: '22:00', dnd_end: '07:00', timezone: 'UTC' },
  })
}

async function setDirection(page: Page, next: 'en' | 'ar') {
  locale = next
  await page.context().clearCookies({ name: 'dms_locale' })
  await page.context().addCookies([
    { name: 'dms_locale', value: next, url: page.url().startsWith('http') ? page.url() : 'http://localhost:4173' },
  ])
  // Cookie only, deliberately: i18next's detection order is cookie >
  // localStorage > navigator, and addInitScript cannot be removed once
  // added, so seeding storage too would leave both passes' values armed.
}

// Layout under RTL is a TEXT-WIDTH effect, so nothing can be measured
// until the webfont that decides those widths has actually loaded. With
// the fallback font in place the topbar search box still fits and the
// regression this gate exists for reads as fixed.
async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(250)
}

async function measure(
  page: Page, route: string, dir: 'ltr' | 'rtl', prepare?: (page: Page) => Promise<void>,
): Promise<RtlFindings> {
  await page.goto(route)
  // Never measure a page that has not actually flipped — a silent
  // failure here would turn the whole gate green for the wrong reason.
  await page.waitForFunction((want) => document.documentElement.dir === want, dir, { timeout: 15_000 })
  await expect(page.locator('header[role="banner"]')).toBeVisible()
  // A state the URL alone doesn't reach (a switch toggled, so the unsaved-changes bar is open).
  await prepare?.(page)
  // Arabic bundles arrive over HTTP; measuring mid-load compares Arabic
  // geometry against half-English text.
  await page.waitForLoadState('networkidle').catch(() => { /* best effort */ })
  await settle(page)
  // Nothing to measure passes the differential for the wrong reason --
  // that is exactly how this gate went vacuously green before. So prove
  // the page is really on screen before trusting a clean result from it.
  // The two ways it silently is not: the route error-boundaried, or the
  // session lapsed and we measured the login page 13 times. The
  // character floor is only a backstop for anything else; it is set
  // below the sparsest legitimate page here rather than at the density
  // we would like, so it never fails an honestly-empty state.
  const probe = await page.evaluate(() => {
    const main = document.querySelector('main') ?? document.body
    const text = main.innerText.trim()
    return { chars: text.length, boundary: /couldn.t be displayed/i.test(text) }
  })
  expect(probe.boundary, `${route} rendered an error boundary in ${dir}`).toBe(false)
  expect(page.url(), `${route} bounced to login in ${dir}`).not.toContain('/login')
  expect(probe.chars, `${route} rendered almost nothing in ${dir} — nothing to compare`)
    .toBeGreaterThan(120)
  return page.evaluate(detectLayout)
}

// `measure` for a signed-out page: opened by the driver the accessibility gate uses (it finds controls
// by test id, so it runs in Arabic too), then measured once the language and the fonts are in.
async function measureSignedOut(page: Page, which: Parameters<typeof openAuthPage>[1], dir: 'ltr' | 'rtl'): Promise<RtlFindings> {
  await openAuthPage(page, which)
  await page.waitForFunction((want) => document.documentElement.dir === want, dir, { timeout: 15_000 })
  await settleAuthCard(page)
  await page.waitForLoadState('networkidle').catch(() => { /* best effort */ })
  await settle(page)
  const chars = await page.evaluate(() => (document.querySelector('main') as HTMLElement).innerText.trim().length)
  expect(chars, `sign-in ${which} rendered almost nothing in ${dir} — nothing to compare`).toBeGreaterThan(60)
  return page.evaluate(detectLayout)
}

// Routes chosen for layout density rather than coverage: the shell is on
// every one of them, and these add a data table, a card grid, a filter
// bar and a settings form.
const ROUTES = ['/', '/search', `/workspaces/${WS}`, '/ask', '/clauses', '/reports', '/trash', '/tasks', '/admin', '/notifications',
  // My settings is one route with four sections (SP6): each is measured on its own URL.
  '/settings?section=profile', '/settings?section=preferences', '/settings?section=notifications', '/settings?section=security',
  '/admin/tenant/encryption', '/admin/tenant/sync', '/admin/records-retention', '/admin/legal',
  '/admin/audit', '/admin/integrations', '/admin/ai', '/admin/tagging',
  '/admin/ocr', '/admin/ingestion', '/admin/pii-scanning',
  '/admin/intelligence/routing-rules', '/admin/intelligence/anomalies']

for (const width of [1440, 768] as const) {
  test.describe(`RTL geometry @ ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('flipping to Arabic breaks no layout that English holds', async ({ page }) => {
      test.slow()
      await mockApi(page)

      const ltr: Record<string, RtlFindings> = {}
      await setDirection(page, 'en')
      for (const route of ROUTES) ltr[route] = await measure(page, route, 'ltr')

      await setDirection(page, 'ar')
      const broken: string[] = []
      for (const route of ROUTES) {
        const found = rtlOnly(ltr[route], await measure(page, route, 'rtl'))
        broken.push(...found.map((f) => `${route} — ${f}`))
      }

      expect(broken, `RTL-only layout breaks at ${width}px:\n  ${broken.join('\n  ')}`).toEqual([])
    })

    // The unsaved-changes bar is open only after an edit, so ROUTES never sees it: it is sticky, wraps
    // on a narrow screen and holds a live message, a ghost and a primary button. It floats over the last
    // rows of the page by design (and which row is under it differs when the columns mirror), so what
    // is compared is the bar against itself: a collision between two of its own parts, and the bar
    // overflowing the viewport. Overlap with the page behind it is not a finding.
    test('the unsaved-changes bar flips to Arabic without breaking', async ({ page }) => {
      await mockApi(page)
      let barPath = ''
      const openBar = async (p: Page) => {
        await p.getByTestId('prefs-cell-comment.mention-email').click()
        await expect(p.getByTestId('unsaved-save')).toBeVisible()
        // The bar's DOM path, in the detector's own form (tag:index chain from <body>).
        barPath = await p.evaluate(() => {
          const bar = document.querySelector('[data-testid="unsaved-save"]')!.closest('[role="region"]')!
          const path: string[] = []
          for (let n: Element | null = bar; n && n !== document.body; n = n.parentElement) {
            path.unshift(`${n.tagName.toLowerCase()}:${n.parentElement ? Array.from(n.parentElement.children).indexOf(n) : 0}`)
          }
          return path.join('>')
        })
      }
      const inBar = (path: string) => path === barPath || path.startsWith(`${barPath}>`)
      // Only pairs with both parts inside the bar (the page's own overlaps are the sweep's business).
      const ownOverlaps = (f: RtlFindings): RtlFindings => ({
        ...f,
        overlap: f.overlap.filter((pair) => pair.split(' X ').every(inBar)),
      })
      const route = '/settings?section=notifications'
      await setDirection(page, 'en')
      const ltr = ownOverlaps(await measure(page, route, 'ltr', openBar))
      await setDirection(page, 'ar')
      const rtl = ownOverlaps(await measure(page, route, 'rtl', openBar))
      const broken = rtlOnly(ltr, rtl)
      expect(broken, `RTL-only layout breaks with the bar open at ${width}px:\n  ${broken.join('\n  ')}`).toEqual([])
    })

    // Signed out: the sign-in pages have no header and no session, so `measure` (which insists on both)
    // cannot see them. The same differential, over every step a person reaches by typing.
    test('the sign-in pages flip to Arabic without breaking', async ({ page }) => {
      test.slow()
      const pages = ['start', 'password', 'sso', 'mfa-picker', 'mfa-verify', 'mfa-recovery', 'accept-invite', 'forgot'] as const
      const ltr: Record<string, RtlFindings> = {}
      await setDirection(page, 'en')
      for (const which of pages) ltr[which] = await measureSignedOut(page, which, 'ltr')
      await setDirection(page, 'ar')
      const broken: string[] = []
      for (const which of pages) {
        const found = rtlOnly(ltr[which], await measureSignedOut(page, which, 'rtl'))
        broken.push(...found.map((f) => `sign-in ${which} — ${f}`))
      }
      expect(broken, `RTL-only layout breaks on sign-in at ${width}px:\n  ${broken.join('\n  ')}`).toEqual([])
    })
  })
}

// How far `el`'s start edge is from the start edge of the box that holds it: its left edge in English,
// its right edge in Arabic. A value that sits where its sentence starts is at 0.
async function startGap(el: Locator, holder: Locator, dir: 'ltr' | 'rtl'): Promise<number> {
  const [a, b] = [await el.boundingBox(), await holder.boundingBox()]
  expect(a && b, 'both boxes are on screen').toBeTruthy()
  return dir === 'ltr' ? a!.x - b!.x : b!.x + b!.width - (a!.x + a!.width)
}

test.describe('RTL regressions pinned by name', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  // A <p> or <li> holding ONLY an isolated <bdi dir="ltr"> lands on the wrong edge under Arabic: the
  // page's `unicode-bidi: plaintext` (globals.css) resolves a paragraph's direction from its first
  // strong character, so the block turns left-to-right and the value sits at the left. jsdom has no
  // layout and cannot see it; the differential sweep above only flags overlap and overflow, and a
  // value on the wrong edge is neither. Each of these is a value in a block of its own, so it must sit
  // at the inline start in both directions: a masked address (Security's methods list, the sign-in
  // picker) and an id (Profile). The picker's rows inherit an explicit `text-start` from their button and
  // would hide the class, so the pin is mostly the Security list, where nothing does.
  for (const dir of ['ltr', 'rtl'] as const) {
    test(`a masked address sits at the inline start of its row (${dir})`, async ({ page }) => {
      await mockApi(page)
      await setDirection(page, dir === 'rtl' ? 'ar' : 'en')
      // Where the defect was found: the enrolled-methods list on Security, a row with an address under its name.
      await page.goto('/settings?section=security')
      await page.waitForFunction((want) => document.documentElement.dir === want, dir, { timeout: 15_000 })
      const enrolled = page.getByTestId('mfa-method-email').locator('bdi')
      await expect(enrolled).toBeVisible()
      await settle(page)
      const gap = await startGap(enrolled, enrolled.locator('xpath=..'), dir)
      expect(gap, `the enrolled email address is ${gap}px from the start of its line in ${dir}`).toBeLessThanOrEqual(2)

      // And the sign-in picker's rows, for the masked email and the masked phone number.
      await openAuthPage(page, 'mfa-picker')
      await settle(page)
      for (const method of ['email', 'sms']) {
        const address = page.getByTestId(`mfa-pick-${method}`).locator('bdi')
        await expect(address).toHaveAttribute('dir', 'ltr')
        const pickerGap = await startGap(address, address.locator('xpath=..'), dir)
        expect(pickerGap, `the ${method} address in the picker is ${pickerGap}px from the start of its line in ${dir}`).toBeLessThanOrEqual(2)
      }
    })

    test(`an id sits at the inline start of its fact (${dir})`, async ({ page }) => {
      await mockApi(page)
      await setDirection(page, dir === 'rtl' ? 'ar' : 'en')
      await page.goto('/settings?section=profile')
      await page.waitForFunction((want) => document.documentElement.dir === want, dir, { timeout: 15_000 })
      const id = page.getByTestId('settings-section-profile').locator('span[dir="ltr"][title]')
      await expect(id).toBeVisible()
      await settle(page)
      const gap = await startGap(id, id.locator('xpath=..'), dir)
      expect(gap, `the organization id is ${gap}px from the start of its line in ${dir}`).toBeLessThanOrEqual(2)
    })
  }

  test('the ⌘K chip stays inside the search box in Arabic', async ({ page }) => {
    // The original report: in Arabic the keyboard-shortcut chip sat on
    // top of the notification and task badges. The input was `flex-1`
    // with no `min-w-0`, so it refused to shrink below its intrinsic
    // width and pushed the chip out of the form.
    await mockApi(page)
    await setDirection(page, 'ar')
    await page.goto('/')
    await page.waitForFunction(() => document.documentElement.dir === 'rtl', null, { timeout: 15_000 })
    // dir flips on the <html> element before the shell mounts, so the
    // chip is not in the DOM yet at that point.
    await expect(page.locator('header[role="banner"] kbd')).toBeVisible()
    await settle(page)

    const box = await page.evaluate(() => {
      const header = document.querySelector('header[role="banner"]')
      const kbd = header?.querySelector('kbd')
      const form = kbd?.closest('[data-testid="header-search-trigger"]')
      if (!kbd || !form) return null
      const k = kbd.getBoundingClientRect()
      const f = form.getBoundingClientRect()
      return { escapesStart: k.left < f.left - 1, escapesEnd: k.right > f.right + 1, kw: k.width }
    })

    expect(box, 'topbar search form + kbd chip should both be present').not.toBeNull()
    expect(box!.kw).toBeGreaterThan(0)
    expect(box!.escapesStart, 'chip escaped the search box on the start edge').toBe(false)
    expect(box!.escapesEnd, 'chip escaped the search box on the end edge').toBe(false)
  })

  test('a collapsed rail is 64px at the inline start in Arabic on the workspace route', async ({ page }) => {
    // The rail is the user's one stored choice on every route (QA 2026-11-04 #19);
    // the workspace route no longer collapses it by itself. Seed the stored
    // choice (the persisted UI store), then check the 64px rail's geometry.
    // Under RTL the inline start is the right edge of the viewport.
    await page.addInitScript(() => {
      window.localStorage.setItem('vaultdms-ui', JSON.stringify({ state: { sidebarCollapsed: true }, version: 0 }))
    })
    await mockApi(page)
    await setDirection(page, 'ar')
    await page.goto(`/workspaces/${WS}`)
    await page.waitForFunction(() => document.documentElement.dir === 'rtl', null, { timeout: 15_000 })
    const rail = page.getByTestId('app-sidebar')
    await expect(rail).toBeVisible()
    await settle(page)

    const box = await rail.boundingBox()
    const vw = page.viewportSize()!.width
    expect(box, 'the sidebar should be on screen').not.toBeNull()
    expect(Math.abs(box!.width - 64), `rail is ${box!.width}px wide, want 64`).toBeLessThanOrEqual(1)
    expect(
      Math.abs(box!.x + box!.width - vw),
      `rail right edge is ${box!.x + box!.width}px of ${vw}, want flush with the right edge`,
    ).toBeLessThanOrEqual(1)
  })

  test('the explorer mirrors in Arabic: tree at the right, Details pane at the left, Back arrow flipped', async ({ page }) => {
    // /workspaces/<id> is a three-part card: folder tree | list | Details pane. Inline start is the
    // right edge under RTL, so the tree sits against the card's right edge and the pane against its
    // left one; Back and Forward point the way the text reads, and Up (vertical) never flips.
    await mockApi(page)
    await setDirection(page, 'ar')
    await page.goto(`/workspaces/${WS}`)
    await page.waitForFunction(() => document.documentElement.dir === 'rtl', null, { timeout: 15_000 })
    // The names are the shipped Arabic ones, so a rename in the catalogue is a visible change here.
    const ar = JSON.parse(readFileSync(new URL('../public/locales/ar/common.json', import.meta.url), 'utf8')) as {
      explorer: { region: string; nav: { back: string; up: string }; details: string }
    }
    const region = page.getByRole('region', { name: ar.explorer.region })
    await expect(region).toBeVisible()
    const tree = region.getByRole('tree').locator('xpath=ancestor::nav[1]')
    const pane = region.getByRole('complementary', { name: ar.explorer.details })
    await expect(tree).toBeVisible()
    await expect(pane).toBeVisible()
    await expect(region.getByRole('treeitem').first()).toBeVisible()
    await settle(page)

    const [card, treeBox, paneBox] = await Promise.all([region.boundingBox(), tree.boundingBox(), pane.boundingBox()])
    expect(card && treeBox && paneBox, 'the card, the tree and the pane are on screen').toBeTruthy()
    const treeGap = Math.abs(card!.x + card!.width - (treeBox!.x + treeBox!.width))
    const paneGap = Math.abs(paneBox!.x - card!.x)
    expect(treeGap, `the tree's right edge is ${treeGap}px from the card's right edge, want within 2`).toBeLessThanOrEqual(2)
    expect(paneGap, `the pane's left edge is ${paneGap}px from the card's left edge, want within 2`).toBeLessThanOrEqual(2)

    // Back mirrors, Up does not. Tailwind 4 writes -scale-x-100 as the `scale` property, an older
    // build as a transform: either is a horizontal flip.
    const flipped = (name: string) =>
      region.getByRole('button', { name, exact: true }).locator('svg').evaluate((svg) => {
        const cs = getComputedStyle(svg)
        return cs.transform.startsWith('matrix(-1') || cs.scale.startsWith('-1')
      })
    expect(await flipped(ar.explorer.nav.back), 'the Back arrow is mirrored').toBe(true)
    expect(await flipped(ar.explorer.nav.up), 'the Up arrow is not').toBe(false)
  })

  test('with long names in Arabic every row stays inside the list and the page does not scroll sideways', async ({ page }) => {
    await mockApi(page)
    await setDirection(page, 'ar')
    await page.goto(`/workspaces/${WS}`)
    await page.waitForFunction(() => document.documentElement.dir === 'rtl', null, { timeout: 15_000 })
    const row = page.locator(`[data-explorer-key="doc:${FILE.msa}"]`)
    await expect(row).toBeVisible()
    await settle(page)

    const fit = await page.evaluate(() => {
      const list = document.querySelector('[data-testid="explorer-list"]')!.getBoundingClientRect()
      const overflowing = Array.from(document.querySelectorAll('[data-explorer-key]'))
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.left < list.left - 1 || r.right > list.right + 1)
      return { overflowing: overflowing.length, page: document.documentElement.scrollWidth - document.documentElement.clientWidth }
    })
    expect(fit.overflowing, 'a row sticks out of the list').toBe(0)
    expect(fit.page, 'the page scrolls sideways').toBeLessThanOrEqual(0)
  })

  test('header badges sit in the top inline-end corner in Arabic', async ({ page }) => {
    // Both badges are CountPills 3px in from the top and inline-end edges of
    // their 36px button. Inline end is the LEFT edge under RTL, so each badge's
    // origin is 3px from the button's origin on both axes. A leftover physical
    // `right-*` would put it 15px away on x instead (the LTR position).
    await mockApi(page)
    // One open task and one unread notification: single-digit pills, the
    // narrowest the badge gets. Registered after mockApi's own task and
    // unread-count mocks, which Playwright matches last-registered first.
    // /tasks/mine is the endpoint the header badge reads.
    await page.route('**/api/v1/tasks/mine**', (r) => r.fulfill(json([
      { id: 'tk-1', title: 'Review the Northwind MSA', status: 'open', assignee_id: USER, created_at: new Date().toISOString() },
    ])))
    await page.route('**/api/v1/notifications/unread-count', (r) => r.fulfill(json({ count: 1 })))
    await setDirection(page, 'ar')
    await page.goto('/')
    await page.waitForFunction(() => document.documentElement.dir === 'rtl', null, { timeout: 15_000 })
    await expect(page.getByTestId('my-tasks-count')).toBeVisible()
    await expect(page.getByTestId('notifications-unread-dot')).toBeVisible()
    await settle(page)

    for (const [button, badge] of [
      ['my-tasks-badge', 'my-tasks-count'],
      ['notifications-button', 'notifications-unread-dot'],
    ] as const) {
      const b = await page.getByTestId(button).boundingBox()
      const p = await page.getByTestId(badge).boundingBox()
      expect(b, `${button} should be on screen`).not.toBeNull()
      expect(p, `${badge} should be on screen`).not.toBeNull()
      const dx = p!.x - b!.x
      const dy = p!.y - b!.y
      // QA 2026-11-04 #16: the badge sits ON the corner (overhanging it), not over the icon, so the
      // icon stays visible — in Arabic that is the top-left (inline-end) corner.
      const where = `${badge} is ${dx}px right and ${dy}px below the corner of ${button}, want it to overhang by 2-6 on each axis`
      expect(dx, where).toBeGreaterThanOrEqual(-6)
      expect(dx, where).toBeLessThanOrEqual(-2)
      expect(dy, where).toBeGreaterThanOrEqual(-6)
      expect(dy, where).toBeLessThanOrEqual(-2)
    }
  })

  // QA 2026-11-04 #16, review X Important 1: the badge overhangs its 36px button by 4px. While it
  // took no pointer events, a click on that overhang went to the header behind it, so a click on the
  // red count's outer corner did nothing ("the first click near the bell misses"). The point is on
  // the badge's round shape (hit testing follows border-radius) and outside the button's box.
  for (const lang of ['en', 'ar'] as const) {
    test(`a click on a header badge's outer corner reaches its button (${lang})`, async ({ page }) => {
      await mockApi(page)
      // Single-digit counts: the badge is its 18px circle, the smallest it gets.
      await page.route('**/api/v1/tasks/mine**', (r) => r.fulfill(json([
        { id: 'tk-1', title: 'Review the Northwind MSA', status: 'open', assignee_id: USER, created_at: new Date().toISOString() },
      ])))
      await page.route('**/api/v1/notifications/unread-count', (r) => r.fulfill(json({ count: 1 })))
      await setDirection(page, lang)
      await page.goto('/')
      const dir = lang === 'ar' ? 'rtl' : 'ltr'
      await page.waitForFunction((want) => document.documentElement.dir === want, dir, { timeout: 15_000 })
      await expect(page.getByTestId('notifications-unread-dot')).toBeVisible()
      await expect(page.getByTestId('my-tasks-count')).toBeVisible()
      await settle(page)

      const outerCorner = async (button: string, badge: string) => {
        const b = (await page.getByTestId(button).boundingBox())!
        const p = (await page.getByTestId(badge).boundingBox())!
        const r = p.height / 2
        // The end cap's centre, then 95% of the radius toward the outer (top inline-end) corner.
        const cx = dir === 'rtl' ? p.x + r : p.x + p.width - r
        const d = (r * 0.95) / Math.SQRT2
        const point = { x: cx + (dir === 'rtl' ? -d : d), y: p.y + r - d }
        const outside = point.y < b.y && (dir === 'rtl' ? point.x < b.x : point.x > b.x + b.width)
        expect(outside, `${JSON.stringify(point)} should lie outside ${button} ${JSON.stringify(b)}`).toBe(true)
        return point
      }

      const bell = await outerCorner('notifications-button', 'notifications-unread-dot')
      await page.mouse.click(bell.x, bell.y)
      await expect(page.getByTestId('notif-see-all')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('notif-see-all')).toBeHidden()

      const tasks = await outerCorner('my-tasks-badge', 'my-tasks-count')
      await page.mouse.click(tasks.x, tasks.y)
      await expect(page).toHaveURL(/\/tasks$/)
    })
  }

  test('the Trash sweep measures real rows: a folder cohort, a cleared document and the viewer’s own', async ({ page }) => {
    // The sweep above passes for the wrong reason if /trash silently renders an
    // error or an empty list (the folders mock was once shadowed by the broader
    // documents route and never reached the page). Prove the rows are there.
    await mockApi(page)
    await setDirection(page, 'ar')
    await page.goto('/trash')
    await page.waitForFunction(() => document.documentElement.dir === 'rtl', null, { timeout: 15_000 })
    await expect(page.getByTestId('trash-folder-row-tf-1')).toBeVisible()
    await expect(page.getByTestId('trash-row-tr-1')).toBeVisible()
    await expect(page.getByTestId('trash-row-tr-1').getByTestId('trash-cleared-badge')).toBeVisible()
    await expect(page.getByTestId('trash-row-tr-3').getByTestId('trash-menu-tr-3')).toBeVisible()
    await settle(page)
    // The table scrolls inside its card; the page itself never scrolls sideways.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow, 'the page should not scroll sideways').toBeLessThanOrEqual(0)
  })

  test('an English page title keeps its punctuation at the end under RTL', async ({ page }) => {
    // dir="auto" on PageHeader. Without it an untranslated English
    // description inside an RTL page renders as ".Manage tenant-wide
    // policy" — the bidi algorithm moves trailing punctuation to what it
    // believes is the end.
    await mockApi(page)
    await setDirection(page, 'ar')
    await page.goto('/trash')
    await page.waitForFunction(() => document.documentElement.dir === 'rtl', null, { timeout: 15_000 })
    await expect(page.locator('h1')).toBeVisible()
    await settle(page)

    const resolved = await page.evaluate(() => {
      const h = document.querySelector('h1')
      if (!h) return null
      // dir="auto" keys on the FIRST STRONG character, so ask the same
      // question: is the first letter that carries direction a Latin one?
      // If so the heading must resolve to ltr even though the page around
      // it is rtl.
      const strong = (h.textContent ?? '').match(/[A-Za-z\u0590-\u08FF]/)
      const latin = !!strong && /[A-Za-z]/.test(strong[0])
      return { latin, direction: getComputedStyle(h).direction, page: document.documentElement.dir }
    })

    expect(resolved, 'trash page should render an h1').not.toBeNull()
    expect(resolved!.page).toBe('rtl')
    if (resolved!.latin) {
      expect(resolved!.direction, 'Latin heading inside an RTL page must resolve to ltr').toBe('ltr')
    }
  })
  // The document viewer is a bare-shell route (no header[role=banner]), so it is pinned here by name
  // rather than in ROUTES (deviation 15). Under Arabic its panes mirror: the page thumbnails at the
  // inline start (the right), the inspector at the inline end (the left), the Back arrow flipped.
  // The page itself never mirrors (its wrapper is dir="ltr"). At 390 the panes stack under the page
  // and nothing scrolls sideways.
  for (const width of [390, 1440] as const) {
    test(`document viewer mirrors its panes, not its page (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 900 })
      await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
      // A ready watermarked copy, shown as the original: the toolbar then carries every control
      // (pager, zoom, the two copies, find, the panel toggle) and at 390 it overflows into its own
      // sideways scroll, which must not become the page's.
      await mockViewer(page, { wm: 'ready' })
      await page.goto(viewerPath('?copy=original'))
      await page.waitForFunction(() => document.documentElement.dir === 'rtl', null, { timeout: 15_000 })
      await expectViewerReady(page)
      const ar = JSON.parse(readFileSync(new URL('../public/locales/ar/documents.json', import.meta.url), 'utf8')) as {
        viewer: { pages: string; section: string; back: string; panel: { region: string } }
      }
      const section = page.getByRole('region', { name: ar.viewer.section, exact: true })
      const canvas = page.getByTestId('page-frame').locator('xpath=ancestor::*[@role="region"][1]')
      const inspector = page.getByRole('complementary', { name: ar.viewer.panel.region })
      await expect(inspector).toBeVisible()
      await settle(page)

      // The page and its scrolling region keep the document's own direction.
      await expect(canvas).toHaveAttribute('dir', 'ltr')
      // Back points the way the text reads: mirrored. Tailwind 4 writes -scale-x-100 as `scale`.
      const back = page.getByRole('link', { name: ar.viewer.back.replace('{{workspace}}', `\u2068${VIEWER.workspaceName}\u2069`) })
      const flipped = await back.locator('svg').evaluate((svg) => {
        const cs = getComputedStyle(svg)
        return cs.transform.startsWith('matrix(-1') || cs.scale.startsWith('-1')
      })
      expect(flipped, 'the Back arrow is mirrored').toBe(true)

      const vw = page.viewportSize()!.width
      const [sectionBox, inspectorBox] = await Promise.all([section.boundingBox(), inspector.boundingBox()])
      expect(sectionBox && inspectorBox, 'the viewer section and the inspector are on screen').toBeTruthy()
      if (width === 1440) {
        const rail = page.getByRole('navigation', { name: ar.viewer.pages })
        const railBox = await rail.boundingBox()
        expect(railBox, 'the page thumbnails are on screen').not.toBeNull()
        expect(railBox!.x, 'the thumbnails sit right of the viewer section').toBeGreaterThanOrEqual(sectionBox!.x + sectionBox!.width - 1)
        expect(Math.abs(railBox!.x + railBox!.width - vw), 'the thumbnails are flush with the right edge').toBeLessThanOrEqual(1)
        expect(inspectorBox!.x + inspectorBox!.width, 'the inspector sits left of the viewer section').toBeLessThanOrEqual(sectionBox!.x + 1)
        expect(inspectorBox!.x, 'the inspector is flush with the left edge').toBeLessThanOrEqual(1)
      } else {
        await expect(page.getByRole('navigation', { name: ar.viewer.pages })).toHaveCount(0)
        expect(inspectorBox!.y, 'the inspector stacks under the viewer section').toBeGreaterThanOrEqual(sectionBox!.y + sectionBox!.height - 1)
        const frame = await page.getByTestId('page-frame').boundingBox()
        expect(frame!.x, 'the page starts inside the viewport').toBeGreaterThanOrEqual(0)
        expect(frame!.x + frame!.width, 'the page ends inside the viewport').toBeLessThanOrEqual(vw)
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow, 'the page should not scroll sideways').toBeLessThanOrEqual(0)
    })
  }
})
