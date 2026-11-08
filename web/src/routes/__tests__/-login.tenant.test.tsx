// Which tenant the sign-in form starts on: the link, then this device's last sign-in, then the
// deployment's configured default, then nothing. The old hard-coded 'acme' is gone, and a link can
// pre-fill the field or name a single sign-on kind but never make the page act on its own (PF-16).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'

import { ThemeProvider } from '@/components/layout/theme-provider'
import { LAST_TENANT_KEY } from '@/lib/lastTenant'
import { restoreLocation, stubLocation } from '@/test/location'

let search: { redirect?: string; tenant?: string; sso?: string } = {}

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
  createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, options: opts, useSearch: () => search }),
}))

import { Route } from '../login'

const Page = (Route as unknown as { component: () => ReactNode }).component
// The tenant the form starts on: the locked chip's slug when one resolved, else the input's value.
function shownTenant(): string {
  const chip = screen.queryByTestId('tenant-chip')
  if (chip) return chip.querySelector('[dir="ltr"]')?.textContent ?? ''
  return (screen.getByRole('textbox', { name: 'Tenant' }) as HTMLInputElement).value
}
// The shell's top bar holds the theme control, which reads the ThemeProvider main.tsx mounts above
// the router, so the page is rendered inside one here.
const renderPage = () => render(<ThemeProvider><Page /></ThemeProvider>)

let assign: ReturnType<typeof stubLocation>

beforeEach(() => {
  search = {}
  localStorage.clear()
  // web/.env.local may set a deployment default (spec SP6 3); each case says whether there is one.
  vi.stubEnv('VITE_DEFAULT_TENANT', '')
  assign = stubLocation()
})
afterEach(() => {
  restoreLocation()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('login — the tenant the form starts on', () => {
  it('starts empty when nothing names a tenant (no hard-coded default)', () => {
    renderPage()
    expect(shownTenant()).toBe('')
  })

  it('takes the deployment default when the link and the device say nothing', () => {
    vi.stubEnv('VITE_DEFAULT_TENANT', 'configured-co')
    renderPage()
    expect(shownTenant()).toBe('configured-co')
  })

  it('ignores a configured default that is not a slug', () => {
    vi.stubEnv('VITE_DEFAULT_TENANT', 'not a slug')
    renderPage()
    expect(shownTenant()).toBe('')
  })

  it("prefers this device's last sign-in over the deployment default", () => {
    vi.stubEnv('VITE_DEFAULT_TENANT', 'configured-co')
    localStorage.setItem(LAST_TENANT_KEY, 'last-co')
    renderPage()
    expect(shownTenant()).toBe('last-co')
  })

  it('prefers the link over both', () => {
    vi.stubEnv('VITE_DEFAULT_TENANT', 'configured-co')
    localStorage.setItem(LAST_TENANT_KEY, 'last-co')
    search = { tenant: 'globex' }
    renderPage()
    expect(shownTenant()).toBe('globex')
  })

  it('re-checks the link value where it is used: a bad one never reaches the field', () => {
    search = { tenant: '<script>alert(1)</script>' }
    renderPage()
    expect(shownTenant()).toBe('')
  })

  it('does not read a tampered stored value', () => {
    localStorage.setItem(LAST_TENANT_KEY, '<x> y')
    renderPage()
    expect(shownTenant()).toBe('')
  })

  it('starts empty, without throwing, when the browser refuses all site data', () => {
    // Every key, the theme's included: ThemeProvider sits above the router, so its read and write
    // are guarded too, or the app would not start at all.
    const denied = () => {
      throw new DOMException('denied', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(denied)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(denied)
    renderPage()
    expect(shownTenant()).toBe('')
  })

  it('writes nothing to storage just by showing the form', () => {
    search = { tenant: 'globex', sso: 'oidc' }
    renderPage()
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBeNull()
  })
})

describe('login — a link never acts on its own (PF-16)', () => {
  it('does not navigate when the link names a tenant and a single sign-on kind', () => {
    search = { tenant: 'globex', sso: 'oidc' }
    renderPage()
    expect(assign).not.toHaveBeenCalled()
  })

  it('does not navigate for a ?redirect= either: that waits for a sign-in', () => {
    search = { redirect: '/protected/c-1' }
    renderPage()
    expect(assign).not.toHaveBeenCalled()
  })
})
