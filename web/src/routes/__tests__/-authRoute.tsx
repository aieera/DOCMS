// The signed-out pages (/login, /accept-invite, /forgot-password, /reset-password) on a real router,
// for their test files (sign-in's through ./-loginPage). Not a test file (the `-` prefix keeps it out of the route tree and the name out
// of the test glob). Each test file keeps its own `vi.mock` of the router and of `@/api/auth`: they
// are hoisted per file and run before this module sees the route.
//
// AuthShell's top bar reads the ThemeProvider that main.tsx mounts above the router, so the page is
// wrapped in one here. `/login` and `/forgot-password` are stub routes: a test reads where the page
// landed from the router.
//
// The deployment default is stubbed empty: `web/.env.local` may set `VITE_DEFAULT_TENANT` (spec SP6
// 3 invites local dev to), and the forgot form starts on it. A test that needs one stubs it after
// this call; Vitest restores the environment with `vi.unstubAllEnvs()` in the file's `afterEach`.
import type { ComponentType, ReactElement, ReactNode } from 'react'
import { act, fireEvent, screen } from '@testing-library/react'
import { vi } from 'vitest'

import { ThemeProvider } from '@/components/layout/theme-provider'
import { inMode, type AxeMode } from '@/test/axe'
import { renderRouteAt } from './-renderRoute'

interface PageRoute {
  options: { component: () => ReactNode; validateSearch?: (s: Record<string, unknown>) => unknown }
}

interface AuthRouteOptions {
  /** An axe mode (`inMode`) around the page. */
  mode?: AxeMode
  /** Any other wrapper around the themed page; `mode` is one. */
  wrap?: (ui: ReactElement) => ReactElement
  strict?: boolean
}

/** Mounts the file route `route` at `routePath` and opens `path`: in axe `mode`, or in StrictMode, when asked. */
export function renderAuthRoute(route: unknown, routePath: string, path: string, { mode, wrap, strict = false }: AuthRouteOptions = {}) {
  vi.stubEnv('VITE_DEFAULT_TENANT', '')
  const { options } = route as PageRoute
  const Page = options.component as ComponentType
  const themed = <ThemeProvider><Page /></ThemeProvider>
  const around = wrap ?? ((ui: ReactElement) => (mode ? inMode(ui, mode) : ui))
  return renderRouteAt({
    routePath,
    path,
    strict,
    siblings: ['/login', '/forgot-password'].filter((p) => p !== routePath),
    routeOptions: { ...options, component: () => around(themed) },
  })
}

// Patterns, not strings: they also find a label under the pseudo-locale's ⟦ ⟧.
export const newPassword = () => screen.getByLabelText(/New password/)
export const confirmPassword = () => screen.getByLabelText(/Confirm password/)

/** Fills both password fields, in one event each: `userEvent` waits on timers these tests may fake. */
export function typePasswords(password: string, confirm = password) {
  fireEvent.change(newPassword(), { target: { value: password } })
  fireEvent.change(confirmPassword(), { target: { value: confirm } })
}

/** What `aria-invalid` on `field` read as it took focus: a field focused before its error is drawn is announced without it. */
export function markedOnFocus(field: HTMLElement) {
  let seen: string | null = null
  field.addEventListener('focus', () => {
    seen = field.getAttribute('aria-invalid')
  })
  return () => seen
}

/** A password that passes every rule the server checks. */
export const GOOD_PASSWORD = 'Abcdefghij1!'
/** Long enough, mixed, but `?` is not one of the server's specials. */
export const WRONG_SPECIAL = 'Abcdefghij1?'

export const heading = () => screen.getByRole('heading', { level: 1 })
/** A few microtask turns: the request, its finally, and the page's step after it. */
export const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve() })
