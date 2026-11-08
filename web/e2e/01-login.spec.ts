// Wave 13.4 — login happy-path journey + template for the other
// nine spec.
//
// Pattern this file establishes and other specs should follow:
//
//   1. Mock every backend call the journey triggers via
//      page.route(). Never hit a real backend in e2e.
//   2. Assertions target user-visible behaviour: "I see the
//      Workspaces page" — not "the axios call went out."
//   3. One journey per spec file. If you need a helper fixture
//      shared across specs, add it to e2e/fixtures/ (not yet
//      created — build it when the second journey needs it).

import { test, expect } from '@playwright/test'

import { signInWithPassword } from './support/auth'

test.describe('Journey 01 — Login', () => {
  test.beforeEach(async ({ page }) => {
    // /api/v1/auth/login → success with the test user.
    await page.route('**/api/v1/auth/login', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: '00000000-0000-0000-0000-000000000001',
            email: 'alice@example.com',
            display_name: 'Alice',
            role: 'admin',
            status: 'active',
            mfa_enabled: false,
            tenant_id: '00000000-0000-0000-0000-000000000100',
          },
          tenant_id: '00000000-0000-0000-0000-000000000100',
        }),
      })
    })

    // /api/v1/auth/me → same user, so the authenticated layout
    // rehydrates without a second call back to the mocked login.
    await page.route('**/api/v1/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: '00000000-0000-0000-0000-000000000001',
          email: 'alice@example.com',
          display_name: 'Alice',
          role: 'admin',
          tenant_id: '00000000-0000-0000-0000-000000000100',
        }),
      })
    })
  })

  test('successful login lands on dashboard', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to SeDoc' })).toBeVisible()

    await signInWithPassword(page, { email: 'alice@example.com', password: 'correct-horse-battery-staple' })

    // Routed to dashboard: its h1 greets the signed-in user by first name.
    await expect(page).toHaveURL('/')
    await expect(page.getByRole('heading', { level: 1, name: /, Alice$/ })).toBeVisible()
    // The header's account menu is named for the signed-in user. The name
    // sits between Unicode bidi isolates (FSI ... PDI), hence the `.*`.
    await expect(page.getByRole('button', { name: /^Account: .*Alice/ })).toBeVisible()
  })

  test('invalid credentials show one inline alert, not a toast', async ({ page }) => {
    await page.unroute('**/api/v1/auth/login')
    await page.route('**/api/v1/auth/login', async (route) => {
      // The service's 401 for every credential failure (handler.go:97-100).
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'UNAUTHORIZED',
          message: 'invalid credentials',
          correlation_id: '019a5c1e-7b3d-7f2a-9c41-6e0d2f8b1a57',
        }),
      })
    })

    await page.goto('/login')
    await signInWithPassword(page, { email: 'alice@example.com', password: 'wrong' })

    // Stays on /login with the sign-in page's own message, the password emptied and focused for the
    // next try, and no toast beside it (one failure, one report).
    await expect(page.getByRole('alert')).toHaveText('Check your tenant, email and password, and try again.')
    await expect(page).toHaveURL('/login')
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue('')
    await expect(page.getByLabel('Password', { exact: true })).toBeFocused()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
  })
})
