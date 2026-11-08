// The browser side of the passkey journeys (43): a virtual platform authenticator over the Chrome
// DevTools Protocol, and the mocked password sign-in that gets a journey to a signed-in page.

import type { CDPSession, Page } from '@playwright/test'

export const TENANT_ID = '00000000-0000-0000-0000-000000000100'
export const USER_ID   = '00000000-0000-0000-0000-000000000001'

// addVirtualAuthenticator enables the WebAuthn CDP domain and adds
// a virtual platform authenticator. Returns the authenticator id so
// callers can inspect / clear credentials between tests.
export async function addVirtualAuthenticator(cdp: CDPSession): Promise<string> {
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  return authenticatorId
}

/** `/auth/login` and `/auth/me` answer as Alice, an admin with two-step off. */
export async function mockPasswordSignIn(page: Page) {
  await page.route('**/api/v1/auth/login', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          id: USER_ID, email: 'alice@example.com', display_name: 'Alice',
          role: 'admin', status: 'active', mfa_enabled: false,
          tenant_id: TENANT_ID,
        },
        tenant_id: TENANT_ID,
      }),
    }),
  )
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: USER_ID, email: 'alice@example.com', display_name: 'Alice',
        role: 'admin', tenant_id: TENANT_ID,
      }),
    }),
  )
}
