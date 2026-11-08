// Shared by the sign-in page tests. Not a test file (the `-` prefix keeps it out of the route tree and
// the name keeps it out of the test glob). Each test file carries the same `vi.mock`s (the router's
// `createFileRoute`, `@/api/auth`'s `login`, `@/api/webauthn`, `sonner`, `@/lib/capabilities`), so this
// module and the route read the mocks.
import type { ReactElement } from 'react'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, vi } from 'vitest'

import { login } from '@/api/auth'
import { mfaChallengeWith } from '@/test/authFixtures'
import { Route } from '../login'
import { renderAuthRoute } from './-authRoute'

/**
 * The real page on a memory router at `path`, through the auth pages' helper (ThemeProvider around it,
 * the deployment default stubbed empty). `wrap` adds an axe mode around it. A test that needs a
 * default tenant stubs it after this call; each file unstubs in `afterEach`.
 */
export function renderLogin(path = '/login', wrap?: (ui: ReactElement) => ReactElement) {
  return renderAuthRoute(Route, '/login', path, { wrap })
}

export const passkeyButton = () => screen.getByTestId('login-passkey')
export const withPassword = () => screen.getByTestId('login-with-password')
export const emailField = () => screen.getByLabelText('Work email')
export const passwordField = () => screen.getByLabelText('Password', { selector: 'input' })
export const tenantField = () => screen.getByRole('textbox', { name: 'Tenant' })
export const signInButton = () => screen.getByRole('button', { name: 'Sign in' })
export const card = () => screen.getByTestId('auth-card')

/**
 * The page on its second step: a password sign-in (on a browser without passkeys, so the password
 * step is the first) that the server answers with a challenge listing `methods`. Reads the fields by
 * type, not by label, so it also works under the pseudo-locale. `wrap` as for `renderLogin`.
 */
export async function reachChallenge(
  methods: Parameters<typeof mfaChallengeWith>[0],
  wrap?: (ui: ReactElement) => ReactElement,
) {
  vi.mocked(login).mockResolvedValueOnce(mfaChallengeWith(methods) as never)
  await renderLogin('/login?tenant=globex', wrap)
  const field = (type: string) => document.querySelector(`input[type=${type}]`) as HTMLInputElement
  fireEvent.change(field('email'), { target: { value: 'alice@example.com' } })
  fireEvent.change(field('password'), { target: { value: 'correct-horse' } })
  fireEvent.submit(field('password').form as HTMLFormElement)
  await waitFor(() => expect(card()).toHaveAttribute('data-step', methods.length > 0 ? 'mfa-picker' : 'mfa-verify'))
}
