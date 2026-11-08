// ADR 0063 — MFA picker on the login page + settings page round-trip.
//
// Coverage:
//   1. Login picker renders the strongest-first list and the selected
//      method advances to the verify step.
//   2. Picking email fires POST /auth/mfa/email/start and the code step
//      names the masked address (refusals are inline, not toasts).
//   3. The old /settings/security/mfa URL lands on the two-step row of My
//      settings, Security, whose Other verification methods card lists
//      the enrolled methods and keeps the SMS warning banner.
//   4. Send on that card: an email address over an active one replaces it
//      (and says the old one is off until the new code is entered), a phone
//      typed with spaces goes out as E.164, and a 409 says the method is not
//      available for this organization. Each needs the code before it counts.
//
// Backend traffic is mocked via page.route. End-to-end verification
// against a live Twilio account is the integration suite's job.

import { test, expect } from '@playwright/test'

import { signInWithPassword } from './support/auth'
import { json, mockSettings, recordCalls } from './support/sign-in-mocks'

test.describe('Journey 45 — MFA methods', () => {
  test('login picker shows strongest-first methods and advances', async ({ page }) => {
    await page.route('**/api/v1/auth/login', (route) =>
      route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          mfa_required: true,
          mfa_session_token: 'mfa-tok-abc',
          mfa_methods: [
            { method: 'totp', strength: 4 },
            { method: 'email', strength: 2, destination: 'a***@example.com' },
            { method: 'sms', strength: 1, destination: '***2671' },
          ],
        }),
      }),
    )
    await page.route('**/api/v1/auth/mfa/email/start', (route) =>
      route.fulfill({ status: 204 }),
    )

    await page.goto('/login')
    await signInWithPassword(page, { email: 'admin@acme.local', password: 'whatever' })

    // Picker shows up.
    await expect(page.getByTestId('mfa-picker')).toBeVisible()
    // Strongest-first ordering: totp must appear before email, email before sms.
    const buttons = await page.locator('[data-testid^="mfa-pick-"]').all()
    const ids = await Promise.all(buttons.map((b) => b.getAttribute('data-testid')))
    expect(ids).toEqual(['mfa-pick-totp', 'mfa-pick-email', 'mfa-pick-sms'])

    // Pick email — should fire start and advance to verify.
    await page.getByTestId('mfa-pick-email').click()
    await expect(page.getByTestId('mfa-verify')).toBeVisible()
    await expect(page.getByText(/a\*\*\*@example\.com/)).toBeVisible()
  })

  test('the old settings/security/mfa URL lands on Security, with the methods and the sms warning', async ({ page }) => {
    await page.route('**/api/v1/auth/me', (route) =>
      route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          id: 'u-1', email: 'admin@example.com',
          display_name: 'Admin', role: 'owner',
          tenant_id: 't-1', tenant_slug: 'demo',
        }),
      }),
    )
    await page.route('**/api/v1/auth/mfa/methods', (route) =>
      route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          methods: [
            { method: 'passkey', strength: 5 },
            { method: 'totp', strength: 4 },
            { method: 'email', strength: 2, destination: 'a***@example.com' },
          ],
        }),
      }),
    )

    await page.goto('/settings/security/mfa')
    await expect(page).toHaveURL(/\/settings\?section=security#two-step$/)
    await expect(page.getByText(/enrolled methods/i)).toBeVisible()
    // Server order, strongest first, each with its strength in words.
    const rows = page.getByTestId('mfa-method-list').getByRole('listitem')
    await expect(rows).toHaveCount(3)
    await expect(rows.nth(0)).toContainText('Passkey')
    await expect(rows.nth(0)).toContainText('Strongest')
    await expect(rows.nth(1)).toContainText('Authenticator app')
    await expect(rows.nth(2)).toContainText('Email code')
    await expect(rows.nth(2)).toContainText('a***@example.com')
    // Only email and SMS can be removed: the server turns nothing else off (PF-15).
    await expect(page.getByRole('button', { name: 'Remove Email code' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Remove (Passkey|Authenticator app)$/ })).toHaveCount(0)
    // The SMS row shows both a "Discouraged — …" description and the
    // dedicated warning; the regex matched both (strict-mode violation).
    // Pin the warning itself (common.json settings sms_warning).
    await expect(page.getByText(/vulnerable to SIM-swap and SS7 attacks/i)).toBeVisible()
  })

  test('Send over an active email address replaces it, and the code activates the new one', async ({ page }) => {
    // The server demotes the active address the moment a code is sent (mfa_methods.go), so the
    // list it answers after Send no longer has the email row.
    const totp = { method: 'totp', strength: 4 }
    const email = { method: 'email', strength: 2, destination: 'a***@example.com' }
    let sent = false
    await mockSettings(page, { methods: [] })
    await page.route('**/api/v1/auth/mfa/methods', (r) => r.fulfill(json({ methods: sent ? [totp] : [totp, email] })))
    const enrolled = await recordCalls(page, '**/api/v1/auth/mfa/email/enroll', (r) => {
      sent = true
      return r.fulfill({ status: 204 })
    })
    const verified = await recordCalls(page, '**/api/v1/auth/mfa/email/enroll/verify', (r) => r.fulfill({ status: 204 }))

    await page.goto('/settings?section=security')
    await expect(page.getByTestId('mfa-method-email')).toBeVisible()
    // The address starts as the account's own, and the button says what it costs.
    await expect(page.getByLabel('Email address')).toHaveValue('alice@example.com')
    await expect(page.getByText(/switches off your current address at once/)).toBeVisible()
    await page.getByRole('button', { name: 'Replace email' }).click()

    expect(enrolled).toEqual([{ email: 'alice@example.com' }])
    await expect(page.getByText('Code sent — enter it below to activate the email factor.')).toBeVisible()
    await expect(page.getByTestId('mfa-method-email')).toHaveCount(0)
    await expect(page.getByText('Your previous address stays off until a code sent to the new one is entered.')).toBeVisible()
    await expect(page.getByTestId('mfa-verify-code-email')).toBeFocused()

    // Verify stays off until a code is typed; the code is sent as typed, digits only.
    const verify = page.getByTestId('mfa-verify-email')
    await expect(verify).toBeDisabled()
    await page.getByTestId('mfa-verify-code-email').fill('654 321')
    await verify.click()
    await expect(page.getByText('Email factor activated.')).toBeVisible()
    expect(verified).toEqual([{ code: '654321' }])
    // The step goes and focus returns to the button that started it, not <body>.
    await expect(page.getByTestId('mfa-verify-code-email')).toHaveCount(0)
    await expect(page.getByTestId('mfa-enroll-email')).toBeFocused()
  })

  test('Send for a phone number normalises it to E.164', async ({ page }) => {
    await mockSettings(page)
    const enrolled = await recordCalls(page, '**/api/v1/auth/mfa/sms/enroll', (r) => r.fulfill({ status: 204 }))

    await page.goto('/settings?section=security')
    const send = page.getByTestId('mfa-enroll-sms')
    // "+" alone is no number: Send waits.
    await expect(send).toBeDisabled()
    await page.getByTestId('mfa-sms-phone').fill('+1 (415) 555-2671')
    await expect(send).toBeEnabled()
    await send.click()

    expect(enrolled).toEqual([{ phone: '+14155552671' }])
    await expect(page.getByText('Code sent — enter it below to activate the SMS factor.')).toBeVisible()
    await expect(page.getByTestId('mfa-verify-code-sms')).toBeFocused()
  })

  test('a 409 on Send says the method is not available, and asks for no code', async ({ page }) => {
    await mockSettings(page)
    // No sender for this channel in this organization (handler.go): the refusal comes before any write.
    await page.route('**/api/v1/auth/mfa/email/enroll', (r) => r.fulfill(json({ type: 'CONFLICT', message: 'unavailable' }, 409)))

    await page.goto('/settings?section=security')
    await page.getByTestId('mfa-enroll-email').click()
    await expect(page.getByText('This method is not available for your organisation yet.')).toBeVisible()
    await expect(page.getByTestId('mfa-verify-code-email')).toHaveCount(0)
    await expect(page.getByTestId('mfa-enroll-email')).toBeEnabled()
  })
})
