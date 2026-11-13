// Every sign-in page and every My settings state, each opened and left ready to be measured: the
// accessibility gate (70) scans them and the RTL gate (72) measures them. A driver finds controls by
// test id or field name, never by words, so it runs in Arabic as it does in English (the caller sets
// the `dms_locale` cookie before the driver runs).

import { expect, type Page } from '@playwright/test'

import { ALICE, json, mockMfaRequired, mockSettings, mockSignedOut, TENANT_ID } from './sign-in-mocks'

/** The tenant a driver signs in to. */
const TENANT = 'acme'

export const AUTH_PAGES = [
  'start', 'password', 'sso', 'mfa-picker', 'mfa-verify', 'mfa-recovery', 'change-password', 'accept-invite', 'forgot', 'reset',
] as const
export type AuthPage = (typeof AUTH_PAGES)[number]

export const SETTINGS_PAGES = ['profile', 'preferences', 'notifications', 'notifications-bar', 'security'] as const
export type SettingsPage = (typeof SETTINGS_PAGES)[number]

/**
 * The auth card is painted and fully opaque before axe samples it. axe reads COMPUTED colours, so a
 * scan taken while the card is still fading would measure every element against a half-transparent
 * card and report contrast failures that do not exist. The card no longer animates in (sign-in
 * restyle, 2026-10-27), so today this resolves at once; it stays as a guard should an entrance
 * transition ever come back.
 */
export async function settleAuthCard(page: Page) {
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-testid="auth-card"]')
    return !!el && getComputedStyle(el).opacity === '1'
  })
}

/** What every page waits for before it is measured: the language is applied, fonts are in. */
export async function settlePage(page: Page, rtl: boolean) {
  await expect(page.locator('html')).toHaveAttribute('dir', rtl ? 'rtl' : 'ltr')
  await page.evaluate(() => document.fonts.ready)
}

const card = (page: Page) => page.getByTestId('auth-card')
const atStep = (page: Page, step: string) => expect(card(page)).toHaveAttribute('data-step', step)
// An h1 in the card: the step's name, in whichever language the page is in.
const headed = (page: Page) => expect(card(page).locator('h1')).toBeVisible()

/** Types the sign-in form's three fields on the password step, by name, and submits it. */
async function submitPassword(page: Page) {
  await page.locator('input[name="login-email"]').fill('alice@example.com')
  await page.locator('input[name="password"]').fill('correct-horse-battery-staple')
  await card(page).locator('button[type="submit"]').click()
}

/** The password step with no tenant on the device: its tenant field is an input, with its help line. */
async function openPasswordStep(page: Page, search = '') {
  await page.goto(`/login${search}`)
  await atStep(page, 'start')
  await page.getByTestId('login-with-password').click()
  await atStep(page, 'password')
}

/** The rules the mocked tenant answers with: a longer minimum than the default, and all four classes. */
const POLICY = {
  min_length: 14,
  require_upper: true,
  require_lower: true,
  require_digit: true,
  require_special: true,
}

/**
 * The tenant's password rules (`GET /auth/password-policy`, public): the accept-invite, reset and
 * change-password forms read them before anyone is signed in. Answered here, so those pages draw the
 * rules they would draw live (the longest list there is) and not the defaults a refused call would
 * leave them with.
 */
async function mockPasswordPolicy(page: Page) {
  await page.route('**/api/v1/auth/password-policy**', (r) => r.fulfill(json(POLICY)))
}

/**
 * A sign-in whose password an administrator set: `POST /auth/login` answers the flag and the change
 * token, never a session (spec §6). The token has the server's shape, "<tenant id>.<64 hex>".
 */
export async function mockChangeRequired(page: Page) {
  await page.route('**/api/v1/auth/login', (r) =>
    r.fulfill(json({ password_change_required: true, password_change_token: `${TENANT_ID}.${'ab'.repeat(32)}` })),
  )
}

/** The reset link an administrator hands over: "<tenant id>.<64 hex>", the tenant's id first. */
export const RESET_TOKEN = `${TENANT_ID}.${'cd'.repeat(32)}`

/** The sign-in pages, signed out. The abort-all catch-all goes first (sign-in-mocks). */
export async function openAuthPage(page: Page, which: AuthPage): Promise<void> {
  await mockSignedOut(page)
  await mockPasswordPolicy(page)
  switch (which) {
    case 'start':
      await page.goto('/login')
      await atStep(page, 'start')
      break
    case 'password':
      await openPasswordStep(page)
      break
    case 'sso':
      await page.goto(`/login?tenant=${TENANT}&sso=oidc`)
      await page.getByTestId('login-sso').click()
      await atStep(page, 'sso')
      break
    case 'mfa-picker':
    case 'mfa-verify':
    case 'mfa-recovery':
      await mockMfaRequired(page)
      await page.route('**/api/v1/auth/mfa/email/start', (r) => r.fulfill({ status: 204 }))
      await openPasswordStep(page, `?tenant=${TENANT}`)
      await submitPassword(page)
      await atStep(page, 'mfa-picker')
      if (which === 'mfa-picker') break
      // The email code: its step names the masked address, the one place a masked value is in a sentence.
      await page.getByTestId('mfa-pick-email').click()
      await atStep(page, 'mfa-verify')
      if (which === 'mfa-verify') break
      await page.getByTestId('mfa-use-recovery').click()
      await atStep(page, 'mfa-recovery')
      break
    // "Choose a new password": the sign-in answers that an administrator set this password, and the
    // step takes the place of the second factor. No session exists yet.
    case 'change-password':
      await mockChangeRequired(page)
      await openPasswordStep(page, `?tenant=${TENANT}`)
      await submitPassword(page)
      await atStep(page, 'change-password')
      await expect(page.locator('input[name="new-password"]')).toBeVisible()
      break
    case 'accept-invite':
      await page.goto(`/accept-invite?tenant=${TENANT}&token=inv-token`)
      await expect(card(page).locator('form button[type="submit"]')).toBeVisible()
      break
    // `auth.passwordReset` is off (BB-604: no mail goes out), so the forgot page is the "ask your
    // administrator" state, which has a heading and no form. The reset page is live (an administrator
    // hands the user its link): it shows its form, and drops its token from the URL.
    case 'forgot':
      await page.goto('/forgot-password')
      break
    case 'reset':
      await page.goto(`/reset-password?token=${RESET_TOKEN}`)
      await expect(page.locator('input[name="new-password"]')).toBeVisible()
      break
  }
  await headed(page)
  await settleAuthCard(page)
}

const FUTURE = new Date(Date.now() + 3 * 3_600_000).toISOString()

/** My settings, populated: passkeys, a snooze and a quiet-hours window, so every card has rows. */
export async function openSettingsPage(page: Page, which: SettingsPage): Promise<void> {
  await mockSettings(page, {
    passkeys: [
      { credential_id: 'cred-1', name: 'Work laptop', transports: ['internal'], backup_eligible: true, backup_state: true,
        created_at: '2026-05-01T00:00:00Z', last_used_at: '2026-11-01T12:00:00Z' },
      { credential_id: 'cred-2', name: 'Yubikey at desk', transports: ['usb', 'nfc'], backup_eligible: false,
        backup_state: false, created_at: '2026-04-15T00:00:00Z' },
    ],
    methods: [
      { method: 'passkey', strength: 5 },
      { method: 'totp', strength: 4 },
      { method: 'email', strength: 2, destination: 'a***@example.com' },
    ],
    snoozes: [{ id: 'sn-1', event_type: 'comment.mention', until_at: FUTURE, created_at: new Date().toISOString() }],
    dnd: { dnd_start: '22:00', dnd_end: '07:00', timezone: 'UTC' },
    user: { ...ALICE, mfa_enabled: true, last_login_at: '2026-11-06T08:00:00Z' },
  })
  const section = which === 'notifications-bar' ? 'notifications' : which
  await page.goto(`/settings?section=${section}`)
  const panel = page.getByTestId(`settings-section-${section}`)
  await expect(panel).toBeVisible()
  if (section === 'notifications') {
    await expect(page.getByTestId('prefs-cell-comment.mention-email')).toBeVisible()
    await expect(page.getByTestId('snooze-row-sn-1')).toBeVisible()
    await expect(page.getByTestId('dnd-start')).toHaveValue('22:00')
  }
  if (section === 'security') {
    await expect(page.getByTestId('session-list')).toBeVisible()
    await expect(page.getByTestId('passkey-list')).toBeVisible()
    await expect(page.getByTestId('mfa-method-list')).toBeVisible()
  }
  if (which === 'notifications-bar') {
    // One switch toggled, so the bar is open over the page.
    await page.getByTestId('prefs-cell-comment.mention-email').click()
    await expect(page.getByTestId('unsaved-save')).toBeVisible()
  }
  await expect(page.locator('main h1')).toBeVisible()
}

