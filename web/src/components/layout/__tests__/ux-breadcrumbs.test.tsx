import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'

import { ROUTE_META, type RouteMeta } from '@/lib/routeMeta'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

type Match = { routeId: string; params?: Record<string, string>; staticData?: Record<string, unknown> }
const route = vi.hoisted(() => ({ matches: [] as Match[] }))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ to, children, ...r }: { to: string; children: React.ReactNode } & Record<string, unknown>) => <a href={to} {...r}>{children}</a>,
  // Honours `select` like the real hook (useRouteShell and the crumb trail rely on it).
  useMatches: (opts?: { select?: (matches: unknown[]) => unknown }) =>
    opts?.select ? opts.select(route.matches) : route.matches,
}))

import { Breadcrumbs } from '../breadcrumbs'

// The trail comes from the route map (lib/routeMeta.ts), not from the URL's segments: no
// "Document" crumb for the routeless /documents segment, no id, no title-cased slug
// (QA 2026-11-04 #8, #9). Record names come from the query cache the pages fill.
function at(routeId: string, params: Record<string, string> = {}, staticData?: Record<string, unknown>) {
  route.matches = [{ routeId: '__root__' }, { routeId: '/_authenticated' }, { routeId, params, staticData }]
}

function renderCrumbs(seed?: (client: QueryClient) => void, ui = <Breadcrumbs />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  seed?.(client)
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

const nav = () => screen.getByRole('navigation', { name: 'Breadcrumb' })
const items = () => within(nav()).getAllByRole('listitem')
const current = () => within(nav()).getByText((_, el) => el?.getAttribute('aria-current') === 'page')

beforeEach(() => at('/_authenticated/tasks'))

describe('Breadcrumbs — the trail', () => {
  it('is a list: Home, then the page as the current crumb', () => {
    renderCrumbs()
    expect(items().map((li) => li.textContent)).toEqual(['Home', 'Tasks'])
    expect(current()).toHaveTextContent('Tasks')
  })

  it('shows Home › Dashboard on the dashboard, as the sidebar and the tab name it', () => {
    at('/_authenticated/')
    renderCrumbs()
    expect(items().map((li) => li.textContent)).toEqual(['Home', 'Dashboard'])
    expect(current()).toHaveTextContent('Dashboard')
    expect(within(nav()).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
  })

  it('names admin pages from the map and skips the redirect-only /admin/intelligence', () => {
    at('/_authenticated/admin/intelligence/anomalies')
    renderCrumbs()
    expect(items().map((li) => li.textContent)).toEqual(['Home', 'Admin', 'Anomaly detection'])
    expect(within(nav()).getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin')
  })

  it('uses sentence case where the slug was title-cased', () => {
    at('/_authenticated/admin/records-retention')
    renderCrumbs()
    expect(current()).toHaveTextContent('Records & retention')
  })

  it('names a workspace from the cache, links it by id and isolates its direction', () => {
    at('/_authenticated/workspaces/$workspaceId/settings', { workspaceId: 'ws-1' })
    renderCrumbs((c) => c.setQueryData(['workspaces'], [{ id: 'ws-1', name: 'مساحة Acme' }]))
    expect(items().map((li) => li.textContent)).toEqual(['Home', 'Workspaces', 'مساحة Acme', 'Settings'])
    const ws = within(nav()).getByRole('link', { name: 'مساحة Acme' })
    expect(ws).toHaveAttribute('href', '/workspaces/ws-1')
    expect(ws).toHaveAttribute('dir', 'auto')
    expect(ws).toHaveAttribute('title', 'مساحة Acme')
    // A label from the catalogue is in the UI's language: no dir of its own.
    expect(within(nav()).getByRole('link', { name: 'Workspaces' })).not.toHaveAttribute('dir')
  })

  it('falls back to the kind of record, never an id, while the name is unknown', () => {
    at('/_authenticated/workspaces/$workspaceId/', { workspaceId: '6e11d682-ec67-43a1-9cce-729f5062aa84' })
    renderCrumbs()
    expect(items().map((li) => li.textContent)).toEqual(['Home', 'Workspaces', 'Workspace'])
    expect(nav().textContent).not.toMatch(/6e11d682/)
  })

  it('has no crumb for the routeless /documents segment', () => {
    at('/_authenticated/workspaces/$workspaceId/documents/$documentId', { workspaceId: 'w', documentId: 'd' })
    renderCrumbs((c) => c.setQueryData(['document', 'd'], { title: 'MSA 2026.pdf' }))
    expect(items().map((li) => li.textContent)).toEqual(['Home', 'Workspaces', 'Workspace', 'MSA 2026.pdf'])
    expect(within(nav()).queryAllByRole('link').filter((a) => a.getAttribute('href')?.endsWith('/documents'))).toHaveLength(0)
  })

  it('is just Home while the router has no match yet', () => {
    route.matches = []
    renderCrumbs()
    expect(items().map((li) => li.textContent)).toEqual(['Home'])
  })
})

// No route of the app is four crumbs deep since the old settings pages became redirects (PF-40), so
// the collapse is checked on a trail made for it, from labels the catalogue has. Added to the map for
// this file only.
const LONG_TRAIL: Record<string, RouteMeta> = {
  '/deep': { label: 'sidebar.my_settings' },
  '/deep/a': { label: 'settings.sec.title' },
  '/deep/a/b': { label: 'settings.mfa.title' },
  '/deep/a/b/c': { label: 'route.recovery_codes' },
}
const LONG_ROUTE = '/_authenticated/deep/a/b/c'
const routeMap = ROUTE_META as Record<string, RouteMeta>
beforeAll(() => Object.assign(routeMap, LONG_TRAIL))
afterAll(() => {
  for (const path of Object.keys(LONG_TRAIL)) delete routeMap[path]
})

describe('Breadcrumbs — long trails', () => {
  beforeEach(() => at(LONG_ROUTE))

  it('collapses the middle crumbs into "…", keeping the first and the last two', () => {
    renderCrumbs()
    expect(items().map((li) => li.textContent)).toEqual([
      'Home', 'My settings', '', 'Multi-factor authentication', 'Recovery codes',
    ])
    expect(within(nav()).queryByText('Account & security')).toBeNull()
    expect(within(nav()).getByRole('button', { name: 'Show the rest of the path' })).toBeInTheDocument()
  })

  it('opens the hidden crumbs as links from "…"', async () => {
    renderCrumbs()
    await userEvent.click(within(nav()).getByRole('button', { name: 'Show the rest of the path' }))
    const menu = await screen.findByRole('menu')
    const link = within(menu).getByRole('menuitem', { name: 'Account & security' })
    expect(link).toHaveAttribute('href', '/deep/a')
  })

  it('bounds the first and the last crumb and gives every crumb its full name as a tooltip', () => {
    renderCrumbs()
    const list = items()
    expect(list[1]).toHaveClass('min-w-[6ch]', 'max-w-[24ch]')
    expect(list[list.length - 1]).toHaveClass('min-w-[8ch]', 'max-w-[40ch]')
    for (const li of list.slice(1)) {
      const text = li.querySelector('a, span[aria-current]')
      if (!text) continue
      expect(text).toHaveClass('truncate')
      expect(text).toHaveAttribute('title', text.textContent)
    }
  })
})

describe('Breadcrumbs — home crumb', () => {
  it('labels the first crumb "Home" with a visible house icon, linking to the dashboard', () => {
    renderCrumbs()
    const home = screen.getByRole('link', { name: 'Home' })
    expect(home).toHaveAttribute('href', '/')
    const label = screen.getByText('Home')
    expect(label).not.toHaveClass('sr-only')
    expect(home.querySelector('svg')).toHaveClass('lucide-home')
    expect(home).toHaveClass('text-muted-foreground')
    expect(home).not.toHaveAttribute('aria-current')
  })

  // WCAG 2.5.8: at least 24 by 24 CSS pixels (QA 2026-11-04 #18).
  it('is a target of at least 24px', () => {
    renderCrumbs()
    expect(screen.getByRole('link', { name: 'Home' })).toHaveClass('min-h-6', 'min-w-6')
  })
})

describe('Breadcrumbs — icon home crumb', () => {
  beforeEach(() => at('/_authenticated/workspaces/$workspaceId/', { workspaceId: 'ws-1' }, { homeCrumb: 'icon' }))

  it('renders Home as the icon only, named "Home" by its aria-label, still 24px', () => {
    renderCrumbs()
    const home = screen.getByRole('link', { name: 'Home' })
    expect(home).toHaveAttribute('href', '/')
    expect(home).toHaveAttribute('aria-label', 'Home')
    expect(home.querySelector('svg')).toHaveClass('lucide-home')
    expect(screen.queryByText('Home')).toBeNull()
    expect(home).toHaveTextContent('')
    expect(home).toHaveClass('min-h-6', 'min-w-6')
  })

  it('shows the text crumb on a route without homeCrumb', () => {
    at('/_authenticated/workspaces/$workspaceId/', { workspaceId: 'ws-1' })
    renderCrumbs()
    expect(screen.getByText('Home')).toBeInTheDocument()
  })
})

describe('Breadcrumbs — Arabic', () => {
  it('names the crumbs from the Arabic catalogue', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      at('/_authenticated/admin/identity')
      renderCrumbs()
      const arNav = screen.getByRole('navigation', { name: arCommon.a11y.breadcrumb })
      expect(within(arNav).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        arCommon.header.home, arCommon.sidebar.admin, arCommon.route.admin_identity,
      ])
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })
})

describe.each(AXE_MODES)('Breadcrumbs — axe, %s', (mode) => {
  it('has no violations on a collapsed trail', async () => {
    at(LONG_ROUTE)
    renderCrumbs(undefined, inMode(<Breadcrumbs />, mode))
    await expectNoAxeViolations(document.body)
    cleanup()
  })
})
