// Mocks shared by the sign-in and My settings journeys (65, 66, 70, 72, 43, 45). Every API call is
// answered here, so a journey runs without a gateway.
//
// ORDER MATTERS: Playwright tries the last-registered route first. `mockShell` and `mockSignedOut`
// register the abort-everything catch-all FIRST, so each narrower route a journey adds afterwards
// outranks it, and a call nobody mocked is refused instead of reaching a gateway a dev machine may
// have running (a live 401 there would log the page out at whatever moment it fired).

import type { Page, Route } from '@playwright/test'

export const TENANT_ID = '00000000-0000-0000-0000-000000000100'
export const USER_ID = '00000000-0000-0000-0000-000000000001'

export const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

/** The user the server answers with after a sign-in (`/auth/login`, a second factor, `/auth/me`). */
export const ALICE = {
  id: USER_ID,
  email: 'alice@example.com',
  display_name: 'Alice',
  role: 'admin',
  status: 'active',
  mfa_enabled: false,
  tenant_id: TENANT_ID,
  tenant_slug: 'acme',
  created_at: '2026-01-12T09:00:00Z',
}

/** The second factors of a sign-in, strongest first, as `POST /auth/login` lists them. */
export const THREE_METHODS = [
  { method: 'totp', strength: 4 },
  { method: 'email', strength: 2, destination: 'a***@example.com' },
  { method: 'sms', strength: 1, destination: '***2671' },
]

export const MFA_TOKEN = 'mfa-tok-abc'

/** The calls the signed-in shell makes on its own, answered empty. */
async function quietShell(page: Page) {
  await page.route('**/api/v1/notifications', (r) => r.fulfill(json({ items: [], total_count: 0 })))
  await page.route('**/api/v1/notifications?**', (r) => r.fulfill(json({ items: [], total_count: 0 })))
  await page.route('**/api/v1/notifications/unread-count', (r) => r.fulfill(json({ count: 0 })))
  await page.route('**/api/v1/tasks/mine**', (r) => r.fulfill(json([])))
  await page.route('**/api/v1/workflows/tasks**', (r) => r.fulfill(json([])))
  await page.route('**/api/v1/saved-searches**', (r) => r.fulfill(json([])))
}

/** A page with nobody signed in: only the catch-all, so `/auth/me` and the rest are refused. */
export async function mockSignedOut(page: Page) {
  await page.route('**/api/v1/**', (r) => r.abort())
}

/** A signed-in shell: the catch-all, the quiet reads, and `/auth/me` answering `user`. */
export async function mockShell(page: Page, user: Record<string, unknown> = ALICE) {
  await mockSignedOut(page)
  await quietShell(page)
  await page.route('**/api/v1/auth/me', (r) => r.fulfill(json(user)))
}

/** `/auth/login` answers with the signed-in user. The body the page sent is handed to `onBody`. */
export async function mockLoginOk(page: Page, onBody?: (body: Record<string, unknown>) => void) {
  await page.route('**/api/v1/auth/login', (r) => {
    onBody?.(JSON.parse(r.request().postData() ?? '{}'))
    return r.fulfill(json({ user: ALICE, tenant_id: TENANT_ID }))
  })
}

/** `/auth/login` answers `mfa_required` with these methods (an empty list is the server's `omitempty`). */
export async function mockMfaRequired(page: Page, methods: readonly object[] = THREE_METHODS) {
  await page.route('**/api/v1/auth/login', (r) =>
    r.fulfill(
      json({ mfa_required: true, mfa_session_token: MFA_TOKEN, ...(methods.length ? { mfa_methods: methods } : {}) }),
    ),
  )
}

/** Records the JSON body of every call a route receives, and answers with `reply`. */
export async function recordCalls(page: Page, glob: string, reply: (call: Route) => Promise<void> | void) {
  const bodies: Record<string, unknown>[] = []
  await page.route(glob, async (r) => {
    try {
      bodies.push(JSON.parse(r.request().postData() ?? '{}'))
    } catch {
      bodies.push({})
    }
    await reply(r)
  })
  return bodies
}

/** The state of the signed-in user's settings reads: every call My settings makes on load. */
export interface SettingsMocks {
  /** `GET /auth/mfa/methods`; defaults to an authenticator app. */
  methods?: readonly object[]
  user?: Record<string, unknown>
  /** `GET /auth/webauthn/credentials`; defaults to none (the empty state). */
  passkeys?: readonly object[]
  /** `GET /notifications/snoozes`, and the Do not disturb window; default to none. */
  snoozes?: readonly object[]
  dnd?: object | null
}

/**
 * A signed-in shell plus the reads of the four sections: the matrix, snoozes and Do not disturb are
 * empty, there are two sessions (one current), no passkeys, and one enrolled method.
 */
export async function mockSettings(page: Page, o: SettingsMocks = {}) {
  await mockShell(page, o.user ?? { ...ALICE, mfa_enabled: true })
  await mockSettingsReads(page, o)
}

/** Only the reads of the four sections, for a page that mocks its own shell and `/auth/me`. */
export async function mockSettingsReads(page: Page, o: SettingsMocks = {}) {
  const empty = (glob: string, body: unknown) => page.route(glob, (r) => r.fulfill(json(body)))
  await empty('**/api/v1/notifications/preferences/matrix', { cells: [] })
  await empty('**/api/v1/notifications/snoozes', { snoozes: o.snoozes ?? [] })
  await empty('**/api/v1/notifications/dnd', { dnd: o.dnd ?? null })
  await empty('**/api/v1/auth/webauthn/credentials', o.passkeys ?? [])
  await empty('**/api/v1/auth/mfa/methods', { methods: o.methods ?? [{ method: 'totp', strength: 4 }] })
  // The server's SessionSummary (model/session.go): `is_current`, `ip_address`, and three timestamps.
  const session = (id: string, ip: string, ua: string, hoursAgo: number, current: boolean) => ({
    id,
    ip_address: ip,
    user_agent: ua,
    created_at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
    last_activity_at: new Date(Date.now() - 60_000).toISOString(),
    expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    is_current: current,
  })
  await empty('**/api/v1/auth/sessions', [
    session('s-1', '203.0.113.7', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36', 1, true),
    session('s-2', '198.51.100.20', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile Safari/604.1', 24, false),
  ])
}

/** What `POST /auth/mfa/setup` answers (MFASetupResult): the key, its otpauth URI and eight codes. */
export const TOTP_SETUP = {
  secret: 'JBSWY3DPEHPK3PXP',
  qr_code_uri: 'otpauth://totp/SeDoc:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=SeDoc',
  recovery_codes: ['ABCD2345', 'EFGH6789', 'JKLM2345', 'NPQR6789', 'STUV2345', 'WXYZ6789', 'ABEF2367', 'CDGH4589'],
}
