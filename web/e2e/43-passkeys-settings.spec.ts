// ADR 0061 — passkeys on the Security section of My settings (the old /settings/security URL lands
// there). The login side is 43-passkeys.
//
// Uses Chrome DevTools Protocol's WebAuthn domain (support/webauthn.ts) for the registration ceremony.
//
// Coverage:
//   - register a passkey end-to-end (begin → virtual authenticator signs → finish → row in the list)
//   - the list of existing passkeys, with friendly names
//   - Remove: the confirm dialog warns only when the passkey is the last way to confirm a sign-in,
//     which it can only know from /auth/mfa/methods (a failed or missing read counts as "last")

import { test, expect } from '@playwright/test'

import { signInWithPassword } from './support/auth'
import { json, mockSettingsReads, mockShell } from './support/sign-in-mocks'
import { addVirtualAuthenticator, mockPasswordSignIn } from './support/webauthn'

test.describe('Journey 43 — Passkeys, My settings', () => {
  // The abort-first catch-all and the settings reads, then the sign-in: a read nobody mocked is
  // refused instead of reaching a gateway, whose 401 would log the page out mid-test.
  test.beforeEach(async ({ page }) => {
    await mockShell(page)
    await mockSettingsReads(page)
    await mockPasswordSignIn(page)
  })

  test('settings: register a passkey end-to-end, through the old URL', async ({ page, context }) => {
    // Mock the WebAuthn handshake on the network side. The real
    // server-side validation isn't reachable from a frontend-only
    // test; we assert the BROWSER produces a well-formed
    // attestation and the frontend posts the right shape.
    await page.route('**/api/v1/auth/webauthn/registration/begin', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          options: {
            publicKey: {
              challenge: 'AAAA',  // 3 zero bytes; just needs to be base64url
              rp: { id: 'localhost', name: 'SeDoc' },
              user: { id: 'AAAA', name: 'alice@example.com', displayName: 'Alice' },
              pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
              timeout: 60000,
              attestation: 'none',
            },
          },
          session_token: 'wrapped-session-abc',
        }),
      }),
    )
    let finishBody: Record<string, unknown> | null = null
    // The server's list: empty until finish stores the new key (handler/webauthn.go:117, :189-203).
    const stored: unknown[] = []
    await page.route('**/api/v1/auth/webauthn/registration/finish', async (route) => {
      finishBody = JSON.parse(route.request().postData() ?? '{}')
      const view = {
        credential_id: 'cred-id-base64',
        name: (finishBody as { friendly_name: string }).friendly_name,
        transports: ['internal'],
        backup_eligible: true,
        backup_state: true,
        created_at: '2026-05-07T00:00:00Z',
      }
      stored.push(view)
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(view) })
    })
    await page.route('**/api/v1/auth/webauthn/credentials', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(stored),
      }),
    )

    // Login first via the password path so the session cookie sets.
    await page.goto('/login')
    await signInWithPassword(page, { email: 'alice@example.com', password: 'correct-horse-battery-staple' })
    await page.waitForURL((url) => !url.pathname.includes('/login'))

    // Add the virtual authenticator BEFORE navigating to /settings/security.
    const cdp = await context.newCDPSession(page)
    await addVirtualAuthenticator(cdp)

    // The old page is the Security section of My settings now.
    await page.goto('/settings/security')
    await expect(page).toHaveURL(/\/settings\?section=security$/)
    // With no passkeys yet the entry point is the empty state's button;
    // the list's "Add passkey" button only renders once one exists.
    await page.getByTestId('add-first-passkey').click()
    await page.getByTestId('passkey-name').fill('Test laptop')
    await page.getByTestId('passkey-confirm').click()

    // Verify the finish call carried the friendly_name + an
    // attestation_response with the right shape. The actual
    // base64url challenge / attestationObject bytes vary per run
    // because the virtual authenticator generates fresh ones.
    await expect.poll(() => finishBody).toMatchObject({
      friendly_name: 'Test laptop',
      session_token: 'wrapped-session-abc',
    })
    expect(finishBody?.attestation_response).toBeTruthy()
    // The new key is in the list, and focus is on the list's Add button, not lost with the empty state.
    await expect(page.getByTestId('passkey-row-cred-id-base64')).toContainText('Test laptop')
    await expect(page.getByTestId('add-passkey')).toBeFocused()
  })

  test('settings: the old URL lists existing passkeys with friendly names', async ({ page }) => {
    await page.route('**/api/v1/auth/webauthn/credentials', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            credential_id: 'cred-1',
            name: 'Work laptop',
            transports: ['internal'],
            backup_eligible: true,
            backup_state: true,
            created_at: '2026-05-01T00:00:00Z',
            last_used_at: '2026-05-06T12:00:00Z',
          },
          {
            credential_id: 'cred-2',
            name: 'Yubikey at desk',
            transports: ['usb', 'nfc'],
            backup_eligible: false,
            backup_state: false,
            created_at: '2026-04-15T00:00:00Z',
          },
        ]),
      }),
    )

    await page.goto('/login')
    await signInWithPassword(page, { email: 'alice@example.com', password: 'correct-horse-battery-staple' })
    await page.waitForURL((url) => !url.pathname.includes('/login'))

    await page.goto('/settings/security')
    await expect(page).toHaveURL(/\/settings\?section=security$/)
    await expect(page.getByTestId('passkey-list')).toBeVisible()
    await expect(page.getByTestId('passkey-row-cred-1')).toContainText('Work laptop')
    await expect(page.getByTestId('passkey-row-cred-1')).toContainText('Synced')
    await expect(page.getByTestId('passkey-row-cred-2')).toContainText('Yubikey at desk')
    await expect(page.getByTestId('passkey-row-cred-2')).not.toContainText('Synced')
  })

  // The server has no guard against removing the last way to confirm a sign-in (webauthn_flows.go),
  // so the dialog's sentence is all there is. It is shown when nothing else is known to remain:
  // a sole method, and a list that could not be read (one warning too many beats a lockout).
  // Another method is an email factor: the authenticator app would count only with two-step on in the
  // store too, and this user signs in with it off.
  const passkey = { method: 'passkey', strength: 5 }
  const email = { method: 'email', strength: 2, destination: 'a***@example.com' }
  const REMOVE_CASES = [
    { when: 'another method is enrolled', reply: json({ methods: [passkey, email] }), warns: false },
    { when: 'it is the only method', reply: json({ methods: [passkey] }), warns: true },
    { when: 'the methods list could not be read', reply: json({ error: 'down' }, 500), warns: true },
  ]
  for (const { when, reply, warns } of REMOVE_CASES) {
    test(`remove: the dialog ${warns ? 'warns' : 'does not warn'} when ${when}`, async ({ page }) => {
      let methodReads = 0
      await page.route('**/api/v1/auth/mfa/methods', (route) => {
        methodReads += 1
        return route.fulfill(reply)
      })
      const stored = [{
        credential_id: 'cred-1', name: 'Work laptop', transports: ['internal'], backup_eligible: false,
        backup_state: false, created_at: '2026-05-01T00:00:00Z',
      }]
      await page.route('**/api/v1/auth/webauthn/credentials', (route) => route.fulfill(json(stored)))
      let deleted = 0
      await page.route('**/api/v1/auth/webauthn/credentials/cred-1', (route) => {
        deleted += 1
        stored.length = 0
        return route.fulfill({ status: 204 })
      })

      await page.goto('/login')
      await signInWithPassword(page, { email: 'alice@example.com', password: 'correct-horse-battery-staple' })
      await page.waitForURL((url) => !url.pathname.includes('/login'))
      await page.goto('/settings/security')
      await expect(page.getByTestId('passkey-row-cred-1')).toBeVisible()
      // The read that decides the sentence has answered (an error is the second try: retry is 1).
      await expect.poll(() => methodReads).toBeGreaterThanOrEqual(reply.status === 200 ? 1 : 2)

      await page.getByTestId('remove-passkey-cred-1').click()
      // The name sits between Unicode bidi isolates, hence the `.*`.
      const confirm = page.getByRole('alertdialog', { name: /^Remove .*Work laptop.*\?$/ })
      await expect(confirm).toBeVisible()
      const lastWay = confirm.getByText(/removing your last method can stop you signing in/)
      if (warns) await expect(lastWay).toBeVisible()
      else await expect(lastWay).toHaveCount(0)

      if (!warns) {
        await confirm.getByRole('button', { name: 'Remove' }).click()
        await expect.poll(() => deleted).toBe(1)
        // The list gives way to the empty state, and focus is on the page, not lost with the row.
        await expect(page.getByTestId('add-first-passkey')).toBeVisible()
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false)
      } else {
        await confirm.getByRole('button', { name: 'Cancel' }).click()
        await expect(confirm).toHaveCount(0)
        expect(deleted).toBe(0)
        await expect(page.getByTestId('remove-passkey-cred-1')).toBeFocused()
      }
    })
  }
})
