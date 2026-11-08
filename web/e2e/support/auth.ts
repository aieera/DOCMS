// Signing in through the page, for the journeys that start from `/login` and type a password.
// The sign-in page has no built-in tenant (the field starts empty unless the link, the device or the
// deployment names one), so every journey says which tenant it signs in to. Helpers here read the page
// the way a person does: the card's step, the field's label, the button's name.

import { expect, type Page } from '@playwright/test'

/** The tenant a journey signs in to when it does not say; the mocked gateway accepts any slug. */
export const DEFAULT_E2E_TENANT = 'acme'

export interface PasswordSignIn {
  email: string
  password: string
  /** The slug typed into an empty or editable tenant field. */
  tenant?: string
}

/**
 * Types the tenant into the tenant field when there is one to type in. A locked chip (the tenant
 * came from the link or this device) is left alone: it already names the tenant, and "Change" is
 * a different decision.
 */
export async function fillTenant(page: Page, tenant: string = DEFAULT_E2E_TENANT): Promise<void> {
  // `isVisible` does not wait: before the card has drawn, an editable field would read as absent.
  await expect(page.getByTestId('auth-card')).toBeVisible()
  const field = page.getByRole('textbox', { name: 'Tenant' })
  if (await field.isVisible()) await field.fill(tenant)
}

/**
 * Gets the page to the step that has the password field, with the tenant filled in, and stops
 * there. A page that starts on its `start` step (passkey first) gets one click on "Sign in with
 * password", then waits for the `password` step to replace it: the card is keyed by step, so the
 * old fields are gone and the new ones are fresh. A page with no start step is already there.
 * 71-keyboard uses this alone and types the rest itself.
 */
export async function reachPasswordStep(page: Page, tenant?: string): Promise<void> {
  const card = page.getByTestId('auth-card')
  await expect(card).toBeVisible()
  if ((await card.getAttribute('data-step')) === 'start') {
    await card.getByRole('button', { name: 'Sign in with password', exact: true }).click()
    await expect(page.getByTestId('auth-card')).toHaveAttribute('data-step', 'password')
  }
  await fillTenant(page, tenant)
}

/**
 * Signs in with an email and a password from the open `/login` page: the three actions of
 * `reachPasswordStep`, then email, password and the "Sign in" button. It does not wait for what
 * comes next (the dashboard, a picker, an error); the journey asserts that.
 */
export async function signInWithPassword(page: Page, o: PasswordSignIn): Promise<void> {
  await reachPasswordStep(page, o.tenant)
  await page.getByLabel(/email/i).fill(o.email)
  await page.getByLabel('Password', { exact: true }).fill(o.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}
