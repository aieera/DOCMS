// ADR 0061 — passkey login journeys (registration is in 43-passkeys-settings).
//
// Uses Chrome DevTools Protocol's WebAuthn domain to add a virtual
// authenticator to the page's CDP session. The virtual authenticator
// behaves like a real platform authenticator (UV=true, RK=true,
// CTAP2.0+) for the duration of the test.
//
// Coverage here (the Security section's side is 43-passkeys-settings):
//   - login.tsx: "Sign in with passkey" button completes the
//     assertion flow and lands on the dashboard
//   - A 501 (passkeys not turned on) and a browser without WebAuthn
//
// (This header used to promise a StepUpDialog journey, for a sensitive call that answers
// X-Step-Up-Required. None was ever written, and no unit test names the dialog either.)
//
// When the backend isn't WebAuthn-configured (501) the sign-in page says
// so inline and moves to the password step for the rest of the visit.

import { generateKeyPairSync } from 'node:crypto'
import { test, expect } from '@playwright/test'

import { fillTenant } from './support/auth'
import { addVirtualAuthenticator, mockPasswordSignIn, USER_ID, TENANT_ID } from './support/webauthn'

test.describe('Journey 43 — Passkeys', () => {
  test.beforeEach(async ({ page }) => {
    await mockPasswordSignIn(page)
  })

  test('login: "Sign in with passkey" button signs in via assertion', async ({ page, context }) => {
    await page.route('**/api/v1/auth/webauthn/login/begin', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          options: {
            publicKey: {
              challenge: 'BBBB',
              rpId: 'localhost',
              timeout: 60000,
              userVerification: 'preferred',
            },
          },
          session_token: 'login-session',
        }),
      }),
    )
    let finishCalled = false
    await page.route('**/api/v1/auth/webauthn/login/finish', async (route) => {
      finishCalled = true
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session_token: 'sess-token',
          expires_at: '2026-05-08T00:00:00Z',
          user: {
            id: USER_ID, email: 'alice@example.com', display_name: 'Alice',
            role: 'admin', status: 'active', mfa_enabled: false,
            tenant_id: TENANT_ID,
          },
        }),
      })
    })

    await page.goto('/login')
    const cdp = await context.newCDPSession(page)
    const authID = await addVirtualAuthenticator(cdp)
    // Inject a credential so the passkey assertion has something to sign.
    // It must be discoverable (isResidentCredential): login/begin sends no
    // allowCredentials, so the authenticator has to find it by rpId. The
    // key is a fresh P-256 PKCS#8 DER, base64 without line breaks (CDP
    // rejects the PEM-style wrapped string this used to inline, and the
    // swallowed error left navigator.credentials.get() waiting forever).
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    await cdp.send('WebAuthn.addCredential', {
      authenticatorId: authID,
      credential: {
        credentialId: 'AAECAwQF',
        isResidentCredential: true,
        rpId: 'localhost',
        privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
        userHandle: 'AAAA',
        signCount: 0,
        userName: 'alice@example.com',
        userDisplayName: 'Alice',
      },
    })

    // Passkey first: the start step has the tenant and the email, and the passkey is its primary action.
    await expect(page.getByTestId('auth-card')).toHaveAttribute('data-step', 'start')
    await fillTenant(page)
    await page.getByLabel(/email/i).fill('alice@example.com')
    await page.getByTestId('login-passkey').click()

    await expect.poll(() => finishCalled).toBe(true)
    await expect(page).toHaveURL('/')
  })

  test('login: passkey button hidden when WebAuthn unsupported', async ({ page }) => {
    // Stub navigator.credentials away before any script runs.
    await page.addInitScript(() => {
      // @ts-expect-error force-undefined to mimic an old browser
      delete window.PublicKeyCredential
    })
    await page.goto('/login')
    // No start step: the page opens on the password step.
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in with password' })).toBeVisible()
    await expect(page.getByTestId('login-passkey')).toHaveCount(0)
  })

  test('login: a 501 says passkeys are off and moves to the password step', async ({ page, context }) => {
    await page.route('**/api/v1/auth/webauthn/login/begin', (route) =>
      route.fulfill({
        status: 501,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'passkey support not configured on this deploy (set SEDOC_WEBAUTHN_RPID)',
        }),
      }),
    )

    await page.goto('/login')
    const cdp = await context.newCDPSession(page)
    await addVirtualAuthenticator(cdp)

    await fillTenant(page)
    await page.getByLabel(/email/i).fill('alice@example.com')
    await page.getByTestId('login-passkey').click()

    await expect(page.getByRole('alert')).toHaveText("Passkeys aren't turned on for this SeDoc. Sign in with your password.")
    await expect(page.getByTestId('auth-card')).toHaveAttribute('data-step', 'password')
    await expect(page.getByTestId('login-passkey')).toHaveCount(0)
  })
})
