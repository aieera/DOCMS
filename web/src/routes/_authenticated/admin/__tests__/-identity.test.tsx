// QA 2026-11-04 #5, #15, #18 -- /admin/identity.
//   - a standard admin page header (the one h1, "Identity & access" + a
//     subtitle) sits above the tabs;
//   - the embedded Users / Groups / Permissions / SSO / LDAP / SCIM panels
//     carry section headings (h2), so no tab state shows a second h1;
//   - an inactive tab panel holds no content (Radix mounts only the active one);
//   - the Users info box and table say "Last sign-in" and point role
//     management at each workspace's Settings > Members.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { screen, within, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { renderWithProviders } from '@/test/renderWithProviders'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import enCommon from '../../../../../public/locales/en/common.json'
import arCommon from '../../../../../public/locales/ar/common.json'

// The route's ?group= / ?sub= search params live in a tiny store so a tab click
// (navigate) re-renders the page the way the real router would.
const nav = vi.hoisted(() => {
  let search: Record<string, unknown> = {}
  const listeners = new Set<() => void>()
  return {
    get: () => search,
    set: (s: Record<string, unknown>) => {
      search = s
      listeners.forEach((l) => l())
    },
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
  }
})

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const React = await import('react')
  return {
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    Link: ({ children, to, ...r }: { children: React.ReactNode; to?: string } & Record<string, unknown>) => (
      <a href={to} {...r}>
        {children}
      </a>
    ),
    useNavigate: () => (opts: { search?: Record<string, unknown> }) => {
      if (opts.search) nav.set(opts.search)
      return Promise.resolve()
    },
    createFileRoute: () => (opts: Record<string, unknown>) => ({
      ...opts,
      useSearch: () => React.useSyncExternalStore(nav.subscribe, nav.get),
    }),
  }
})

// Every request stays pending: each embedded panel renders its loading state,
// which is where a page header already is (or is not) present.
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>()
  const pending = () => new Promise(() => {})
  return { ...actual, api: { get: pending, post: pending, put: pending, patch: pending, delete: pending } }
})

import { Route } from '../identity'

const IdentityPage = (Route as unknown as { component: () => React.ReactNode }).component

const headings = (level: number) => screen.queryAllByRole('heading', { level })
// Radix keeps an empty shell for an inactive panel but renders its children only
// while it is active; "not mounted" therefore means the shell holds nothing.
const inactivePanelsWithContent = (root: ParentNode) =>
  Array.from(root.querySelectorAll('[role="tabpanel"]')).filter(
    (p) => p.getAttribute('data-state') !== 'active' && p.childElementCount > 0,
  )
const innermostPanel = () => {
  const panels = screen.getAllByRole('tabpanel')
  return panels[panels.length - 1]
}
const activePanels = (root: ParentNode) =>
  Array.from(root.querySelectorAll('[role="tabpanel"][data-state="active"]'))

beforeEach(() => nav.set({}))
afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('/admin/identity page header', () => {
  it('has one h1, "Identity & access", with a subtitle, above the tabs', () => {
    renderWithProviders(<IdentityPage />)
    const h1s = headings(1)
    expect(h1s).toHaveLength(1)
    expect(h1s[0]).toHaveTextContent('Identity & access')
    const subtitle = enCommon.identity.page.description
    expect(subtitle.length).toBeGreaterThan(20)
    expect(screen.getByText(subtitle)).toBeInTheDocument()
    // The header comes before the first tab list in document order.
    const firstTab = screen.getAllByRole('tab')[0]
    expect(h1s[0].compareDocumentPosition(firstTab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  // The route map's name is the one the hub card, the crumb and the tab title read
  // (QA review X Minor 4: it lived in two keys, route.admin_identity and the card's).
  it('names the page exactly as the route map does (card, breadcrumb and tab source)', () => {
    expect(enCommon.route.admin_identity).toBe('Identity & access')
    expect(arCommon.route.admin_identity).toBeTruthy()
    renderWithProviders(<IdentityPage />)
    expect(headings(1)[0]).toHaveTextContent(enCommon.route.admin_identity)
  })

  it('names the page in Arabic exactly as the route map does', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    renderWithProviders(<IdentityPage />)
    expect(headings(1)).toHaveLength(1)
    expect(headings(1)[0]).toHaveTextContent(arCommon.route.admin_identity)
    expect(screen.getByText(arCommon.identity.page.description)).toBeInTheDocument()
  })

  it('has no axe violations in light, dark and RTL', async () => {
    for (const mode of AXE_MODES) {
      const { container, unmount } = renderWithProviders(inMode(<IdentityPage />, mode))
      await expectNoAxeViolations(container)
      unmount()
    }
  })
})

describe('/admin/identity: one h1 in every tab state, no inactive panel content', () => {
  const states: { name: string; search: Record<string, unknown>; section: RegExp }[] = [
    { name: 'people / users', search: {}, section: /^users$/i },
    { name: 'people / groups', search: { group: 'people', sub: 'groups' }, section: /^groups$/i },
    { name: 'people / permissions', search: { group: 'people', sub: 'permissions' }, section: /permission matrix/i },
    { name: 'auth / sso', search: { group: 'auth', sub: 'sso' }, section: /single sign-on/i },
    { name: 'auth / ldap', search: { group: 'auth', sub: 'ldap' }, section: /ldap \/ active directory/i },
    { name: 'auth / scim', search: { group: 'auth', sub: 'scim' }, section: /scim/i },
  ]

  it.each(states)('$name', ({ search, section }) => {
    nav.set(search)
    const { container } = renderWithProviders(<IdentityPage />)
    const h1s = headings(1)
    expect(h1s).toHaveLength(1)
    expect(h1s[0]).toHaveTextContent('Identity & access')
    // The panel's own title is a section heading under the page's h1.
    expect(headings(2).some((h) => section.test(h.textContent ?? ''))).toBe(true)
    expect(inactivePanelsWithContent(container)).toHaveLength(0)
  })

  it('clicking through every tab keeps exactly one h1 and mounts only the active panels', async () => {
    const user = userEvent.setup()
    const { container } = renderWithProviders(<IdentityPage />)
    await user.click(screen.getByRole('tab', { name: 'Authentication' }))
    for (const name of [/SSO/, /LDAP/, /SCIM/]) {
      await user.click(screen.getByRole('tab', { name }))
      await waitFor(() => expect(screen.getByRole('tab', { name, selected: true })).toBeInTheDocument())
      expect(headings(1)).toHaveLength(1)
      expect(inactivePanelsWithContent(container)).toHaveLength(0)
    }
    await user.click(screen.getByRole('tab', { name: 'People & Roles' }))
    for (const name of ['Users', 'Groups', 'Permission matrix']) {
      await user.click(screen.getByRole('tab', { name }))
      await waitFor(() => expect(screen.getByRole('tab', { name, selected: true })).toBeInTheDocument())
      expect(headings(1)).toHaveLength(1)
      expect(inactivePanelsWithContent(container)).toHaveLength(0)
    }
    // Only the active outer panel and its one inner panel hold content.
    expect(activePanels(container)).toHaveLength(2)
  })
})

describe('Users panel copy (QA #15)', () => {
  it('points workspace roles at each workspace\'s Settings > Members', () => {
    renderWithProviders(<IdentityPage />)
    const panel = innermostPanel()
    expect(
      within(panel).getByText((_, el) => el?.tagName === 'P' && /Workspace roles are managed in each workspace.s/.test(el.textContent ?? '')),
    ).toHaveTextContent("Workspace roles are managed in each workspace's Settings › Members.")
    expect(within(panel).getByRole('link', { name: 'Settings › Members' })).toHaveAttribute('href', '/workspaces')
    expect(panel.textContent).not.toMatch(/Transfer ownership/i)
  })

  it('says "Last sign-in", not "Last Login", in the explainer', () => {
    renderWithProviders(<IdentityPage />)
    const panel = innermostPanel()
    expect(panel.textContent).toContain('“Last sign-in” is the most recent sign-in time, not last activity.')
    expect(panel.textContent).not.toMatch(/last login/i)
  })
})
