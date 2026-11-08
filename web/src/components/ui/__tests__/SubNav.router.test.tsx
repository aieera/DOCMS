import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'

import { SubNav, type SubNavItem } from '@/components/ui/SubNav'

// The real TanStack Link, not the mock SubNav.test.tsx uses: the router marks a
// link current itself (and, by default, matches a parent path too), so what
// SubNav must guarantee can only be seen through it. A memory router with a
// route per target keeps every location resolvable.
async function renderAt(path: string, ui: React.ReactNode) {
  const rootRoute = createRootRoute({ component: () => <>{ui}</> })
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: '/' }),
    createRoute({ getParentRoute: () => rootRoute, path: '/settings' }),
    createRoute({ getParentRoute: () => rootRoute, path: '/settings/profile' }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await act(async () => {
    render(<RouterProvider router={router} />)
  })
}

beforeEach(() => {
  // The router's scroll restoration calls window.scrollTo, which jsdom
  // reports as "not implemented" on every render.
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})

describe('<SubNav> links mode with the real router', () => {
  it('on /settings/profile only the profile link is current; its parent /settings link is not', async () => {
    const items: SubNavItem[] = [
      { id: 'overview', label: 'Overview', to: '/settings' },
      { id: 'profile', label: 'Profile', to: '/settings/profile' },
    ]
    await renderAt(
      '/settings/profile',
      <SubNav aria-label="Settings sections" mode="links" items={items} value="profile" />,
    )
    const current = document.querySelectorAll('[aria-current="page"]')
    expect(current).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'Profile' })).toBe(current[0])
    expect(screen.getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current')
  })
})
