// /forgot-password and /reset-password on a real router, for `-forgot-reset*.test.tsx`. Not a test
// file (the `-` prefix keeps it out of the route tree, the name out of the test glob). Each test file
// keeps its own mocks of the router, `@/lib/capabilities` and `@/api/auth`: they are hoisted per file
// and run before this module loads the routes.
import { fireEvent, screen } from '@testing-library/react'

import type { AxeMode } from '@/test/axe'
import { Route as ForgotRoute } from '../forgot-password'
import { Route as ResetRoute } from '../reset-password'
import { renderAuthRoute } from './-authRoute'

// handler/password_reset.go:17, the same 200 whether or not the account exists.
export const GENERIC_SENT = { message: 'If an account is registered with this email, a reset link has been sent.' }
export const ASK_ADMIN = 'Ask your administrator for help getting back into your account.'
// "<tenant_id>.<random>" (service/password_reset.go:83): the dot keeps the router from parsing it as JSON.
export const TOKEN = '019a5c1e-0000-7000-8000-000000000002.8f3a'

export const openForgot = (mode?: AxeMode) =>
  renderAuthRoute(ForgotRoute, '/forgot-password', '/forgot-password', { mode })
export const openReset = (path = `/reset-password?token=${TOKEN}`, mode?: AxeMode, strict = false) =>
  renderAuthRoute(ResetRoute, '/reset-password', path, { mode, strict })

// Patterns: they also match under the pseudo-locale's ⟦ ⟧. `^` keeps "Change tenant …" out.
export const tenantInput = () => screen.getByLabelText(/^⟦?Tenant/)
export const emailInput = () => screen.getByLabelText(/Work email/)
export const sendLink = () => fireEvent.click(screen.getByRole('button', { name: /Send reset link/ }))
export const submitReset = () => fireEvent.click(screen.getByRole('button', { name: /Reset password/ }))
export function fillForgot(tenant: string, email: string) {
  fireEvent.change(tenantInput(), { target: { value: tenant } })
  fireEvent.change(emailInput(), { target: { value: email } })
}
