// Journey 65 (sign-in) — the redesigned /login, step by step, on mocks (SP6 spec 4.3).
//
// The card is keyed by step (`data-step`), so each assertion names the step it expects; a step's
// first control is where focus lands, so a journey that types on arrival also proves focus is
// somewhere sane. Backend traffic is all mocked (e2e/support/sign-in-mocks.ts); ids and strings are
// the page's own.
//
// Not here: the passkey ceremony (43), the MFA picker's strongest-first order (45), the a11y and RTL
// gates (70, 72), the step machine's edge cases (vitest, components/auth).

import { test, expect, type Page } from '@playwright/test'

import { signInWithPassword } from './support/auth'
import {
  ALICE,
  json,
  MFA_TOKEN,
  mockLoginOk,
  mockMfaRequired,
  mockShell,
  recordCalls,
  TENANT_ID,
} from './support/sign-in-mocks'

const step = (page: Page) => page.getByTestId('auth-card')

test.describe('Journey 65 — sign-in steps', () => {
  test.beforeEach(async ({ page }) => {
    await mockShell(page)
  })

  test('start step offers passkey first, then password', async ({ page }) => {
    await page.goto('/login')
    await expect(step(page)).toHaveAttribute('data-step', 'start')
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to SeDoc' })).toBeVisible()

    // The passkey is the primary action and sits above the password button.
    const passkey = page.getByTestId('login-passkey')
    const password = page.getByTestId('login-with-password')
    await expect(passkey).toBeVisible()
    const [a, b] = [await passkey.boundingBox(), await password.boundingBox()]
    expect(a!.y, 'the passkey button is above the password button').toBeLessThan(b!.y)

    await password.click()
    await expect(step(page)).toHaveAttribute('data-step', 'password')
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in with password' })).toBeVisible()
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible()
    // Focus is inside the new step, never on <body>.
    await expect(step(page).locator(':focus')).toHaveCount(1)

    // Back to the start step: with no tenant typed, focus goes to the tenant field
    // (with a valid tenant and work email it would go to the passkey button).
    await page.getByTestId('login-use-passkey').click()
    await expect(step(page)).toHaveAttribute('data-step', 'start')
    await expect(page.getByLabel('Tenant', { exact: true })).toBeFocused()
  })

  test('password sign-in with an editable tenant lands on the dashboard', async ({ page }) => {
    let sent: Record<string, unknown> | null = null
    await mockLoginOk(page, (body) => (sent = body))

    await page.goto('/login')
    // No tenant on this device or in the link: the field is an input, and the journey types the slug.
    await expect(page.getByRole('textbox', { name: 'Tenant' })).toBeVisible()
    await expect(page.getByTestId('tenant-chip')).toHaveCount(0)
    await signInWithPassword(page, { email: 'alice@example.com', password: 'correct-horse-battery-staple', tenant: 'acme' })

    await expect(page).toHaveURL('/')
    expect(sent).toEqual({ email: 'alice@example.com', password: 'correct-horse-battery-staple', tenant_slug: 'acme' })
    // The slug is the one thing sign-in keeps on the device, and only after a success.
    expect(await page.evaluate(() => localStorage.getItem('sedoc.lastTenant'))).toBe('acme')
  })

  test('the last tenant comes back locked on the next visit', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('sedoc.lastTenant', 'acme'))
    await page.goto('/login')

    await expect(page.getByTestId('tenant-chip')).toContainText('acme')
    await expect(page.getByRole('textbox', { name: 'Tenant' })).toHaveCount(0)

    // "Change" turns the chip back into a field that holds the slug.
    await page.getByTestId('tenant-change').click()
    const field = page.getByRole('textbox', { name: 'Tenant' })
    await expect(field).toHaveValue('acme')
    await expect(field).toBeFocused()
  })

  test('an SSO link continues to the identity provider', async ({ page }) => {
    // The provider's own page stands in for the redirect the gateway would send.
    await page.route('**/api/v1/auth/oidc/globex/login', (r) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Identity provider</h1>' }),
    )
    await page.goto('/login?tenant=globex&sso=oidc')
    await expect(step(page)).toHaveAttribute('data-step', 'start')

    await page.getByTestId('login-sso').click()
    await expect(step(page)).toHaveAttribute('data-step', 'sso')
    await expect(page.getByRole('heading', { level: 1, name: 'Single sign-on' })).toBeVisible()
    await expect(page.getByText(/continue to globex.s identity provider/i)).toBeVisible()

    const request = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/v1/auth/oidc/globex/login')
    await page.getByTestId('login-sso-continue').click()
    expect((await request).isNavigationRequest()).toBe(true)
    await expect(page.getByRole('heading', { name: 'Identity provider' })).toBeVisible()
  })

  test('MFA email code signs in', async ({ page }) => {
    await mockMfaRequired(page)
    let started = 0
    await page.route('**/api/v1/auth/mfa/email/start', (r) => {
      started += 1
      return r.fulfill({ status: 204 })
    })
    const verified = await recordCalls(page, '**/api/v1/auth/mfa/email/verify', (r) =>
      r.fulfill(json({ user: ALICE })),
    )

    await page.goto('/login')
    await signInWithPassword(page, { email: 'alice@example.com', password: 'whatever', tenant: 'acme' })
    await expect(page.getByTestId('mfa-picker')).toBeVisible()
    await expect(step(page)).toHaveAttribute('data-step', 'mfa-picker')

    await page.getByTestId('mfa-pick-email').click()
    await expect(step(page)).toHaveAttribute('data-step', 'mfa-verify')
    expect(started).toBe(1)
    // The step names where the code went, in the server's masked form.
    await expect(page.getByTestId('mfa-verify')).toContainText('a***@example.com')
    await expect(page.getByTestId('mfa-code')).toBeFocused()

    await page.getByTestId('mfa-code').fill('123 456')
    await page.getByRole('button', { name: 'Verify and continue' }).click()

    await expect(page).toHaveURL('/')
    // Spaces from a pasted code are dropped before it is sent.
    expect(verified).toEqual([{ mfa_session_token: MFA_TOKEN, code: '123456' }])
    expect(await page.evaluate(() => localStorage.getItem('sedoc.lastTenant'))).toBe('acme')
  })

  test('a recovery code signs in', async ({ page }) => {
    await mockMfaRequired(page)
    const recovery = await recordCalls(page, '**/api/v1/auth/mfa/recovery', (r) =>
      r.fulfill(json({ user: { ...ALICE, tenant_id: TENANT_ID } })),
    )

    await page.goto('/login')
    await signInWithPassword(page, { email: 'alice@example.com', password: 'whatever', tenant: 'acme' })
    await page.getByTestId('mfa-pick-totp').click()
    await expect(step(page)).toHaveAttribute('data-step', 'mfa-verify')

    await page.getByTestId('mfa-use-recovery').click()
    await expect(step(page)).toHaveAttribute('data-step', 'mfa-recovery')
    await expect(page.getByTestId('mfa-recovery-code')).toBeFocused()

    // As typed, with a hyphen and lower case: the page sends the server's form.
    await page.getByTestId('mfa-recovery-code').fill('abcd-efgh')
    await page.getByRole('button', { name: 'Verify and continue' }).click()

    await expect(page).toHaveURL('/')
    expect(recovery).toEqual([{ mfa_session_token: MFA_TOKEN, recovery_code: 'ABCDEFGH' }])
  })

  test('rate limit disables Sign in and says how long', async ({ page }) => {
    await page.route('**/api/v1/auth/login', (r) =>
      r.fulfill({
        status: 429,
        contentType: 'text/plain; charset=utf-8',
        headers: { 'Retry-After': '30' },
        // The IP limiter's own body (pkg/middleware/ratelimit_ip.go): text, not JSON.
        body: 'rate limit exceeded',
      }),
    )
    await page.goto('/login')
    await signInWithPassword(page, { email: 'alice@example.com', password: 'whatever', tenant: 'acme' })

    await expect(page.getByRole('alert')).toHaveText('Too many sign-in attempts from this network. Try again in 30 seconds.')
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled()
    // The disabled button gave up focus: it went to the password field, not <body>.
    await expect(page.getByLabel('Password', { exact: true })).toBeFocused()
    await expect(page).toHaveURL('/login')
  })
})
