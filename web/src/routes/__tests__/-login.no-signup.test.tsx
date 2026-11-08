// DEF-09: the product has no "Create an account" option — accounts come from
// invitations, SSO/SCIM or admins. The sign-in card must not offer a sign-up
// link, and a ?tenant= hint (e.g. forwarded from the retired /register)
// names the tenant, which the form shows as a locked chip.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'

import { ThemeProvider } from '@/components/layout/theme-provider'

let search: { redirect?: string; tenant?: string } = {}

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
  createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, options: opts, useSearch: () => search }),
}))

import { Route } from '../login'

const Page = (Route as unknown as { component: () => ReactNode }).component
// The shell's top bar holds the theme control, which reads the ThemeProvider main.tsx mounts above
// the router, so the page is rendered inside one here.
const renderPage = () => render(<ThemeProvider><Page /></ThemeProvider>)
const validate = (Route as unknown as {
  options: { validateSearch: (s: Record<string, unknown>) => { redirect?: string; tenant?: string } }
}).options.validateSearch

describe('login — no self-service sign-up (DEF-09)', () => {
  beforeEach(() => {
    search = {}
  })

  it('offers no "Create an account" link and no link to /register', () => {
    const { container } = renderPage()
    expect(screen.queryByText(/create an account/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/new to sedoc/i)).not.toBeInTheDocument()
    expect(container.querySelector('a[href="/register"]')).toBeNull()
  })

  it('shows the tenant from ?tenant= in the locked chip, with a way to change it', () => {
    search = { tenant: 'globex' }
    renderPage()
    expect(screen.getByTestId('tenant-chip')).toHaveTextContent('globex')
    expect(screen.getByRole('button', { name: 'Change tenant globex' })).toBeInTheDocument()
  })

  it('validateSearch keeps a slug-shaped tenant and drops anything else', () => {
    expect(validate({ tenant: 'globex-2' }).tenant).toBe('globex-2')
    expect(validate({ tenant: 'a b' }).tenant).toBeUndefined()
    // The router JSON-parses each search value, so `?tenant=2024` arrives as a number: read it as
    // the digits it was. Anything else that is not a string is dropped.
    expect(validate({ tenant: 2024 }).tenant).toBe('2024')
    expect(validate({ tenant: 1.5 }).tenant).toBeUndefined()
    expect(validate({ tenant: true }).tenant).toBeUndefined()
    expect(validate({ tenant: null }).tenant).toBeUndefined()
  })
})
