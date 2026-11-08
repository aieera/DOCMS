import { memo } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render } from '@testing-library/react'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'

import { useRouteShell, useToggleRail, type RouteShell } from '../route-shell'
import { useUIStore } from '@/store/uiStore'

// The real router, not the useMatches stub route-shell.test.ts uses: what is
// pinned here is WHEN the hooks re-render, and that is decided by the router's
// matches store and the select/structuralSharing options passed to it.
// SP3's document list changes ?doc= and ?folder= on every selection; the shell
// (AppLayout, rail, header, breadcrumbs) must not re-render for those.
let shellRenders = 0
let toggleRenders = 0
let lastShell: RouteShell | undefined

// memo: the root component re-renders on every navigation, and a probe that
// re-rendered with it would hide a missing subscription filter.
const ShellProbe = memo(function ShellProbe() {
  shellRenders++
  lastShell = useRouteShell()
  return null
})

const ToggleProbe = memo(function ToggleProbe() {
  toggleRenders++
  useToggleRail()
  return null
})

// `await router.navigate()` inside act() never settles here (the router waits on
// a React commit the act scope is holding back), so push the location through the
// history, which the router subscribes to, and let act drain the transition.
async function go(router: { history: { push: (href: string) => void } }, href: string) {
  await act(async () => {
    router.history.push(href)
    await new Promise((r) => setTimeout(r, 20))
  })
}

async function mount(path: string) {
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <ShellProbe />
        <ToggleProbe />
        <Outlet />
      </>
    ),
  })
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: '/' }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/documents',
      validateSearch: (search: Record<string, unknown>) => ({
        doc: typeof search.doc === 'string' ? search.doc : undefined,
        folder: typeof search.folder === 'string' ? search.folder : undefined,
      }),
    }),
    createRoute({ getParentRoute: () => rootRoute, path: '/ask', staticData: { flush: true } }),
    createRoute({ getParentRoute: () => rootRoute, path: '/workspace', staticData: { homeCrumb: 'icon' } }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await act(async () => {
    render(<RouterProvider router={router} />)
  })
  return router
}

beforeEach(() => {
  // The router's scroll restoration calls window.scrollTo, which jsdom
  // reports as "not implemented" on every render.
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.localStorage.clear()
  useUIStore.setState({ sidebarCollapsed: false })
  shellRenders = 0
  toggleRenders = 0
  lastShell = undefined
})

describe('useRouteShell / useToggleRail re-render behaviour on a real router', () => {
  it('resolves the shell of the current route', async () => {
    await mount('/ask')
    expect(lastShell).toEqual({ shell: 'app', flush: true })
  })

  it('does not re-render when only the search params change on the same route', async () => {
    const router = await mount('/documents')
    const shellBefore = shellRenders
    const toggleBefore = toggleRenders
    expect(shellBefore).toBeGreaterThan(0)

    await go(router, '/documents?doc=a')
    await go(router, '/documents?doc=b&folder=f1')
    expect(router.state.location.search).toEqual({ doc: 'b', folder: 'f1' })

    expect(shellRenders).toBe(shellBefore)
    expect(toggleRenders).toBe(toggleBefore)
  })

  it('does not re-render when navigating between two routes that set no shell metadata', async () => {
    const router = await mount('/documents')
    const before = shellRenders
    await go(router, '/')
    expect(router.state.location.pathname).toBe('/')
    expect(shellRenders).toBe(before)
  })

  it('re-renders, with the new shell, when the route\'s staticData differs', async () => {
    const router = await mount('/documents')
    const before = shellRenders
    await go(router, '/ask')
    expect(shellRenders).toBeGreaterThan(before)
    expect(lastShell).toEqual({ shell: 'app', flush: true })

    const afterAsk = shellRenders
    await go(router, '/workspace')
    expect(shellRenders).toBeGreaterThan(afterAsk)
    expect(lastShell).toEqual({ shell: 'app', homeCrumb: 'icon', flush: false })
  })

  // QA 2026-11-04 #19: the rail is one stored preference, so the toggle does not depend on the
  // route at all: navigating, even onto the workspace page, leaves it alone.
  it('useToggleRail does not re-render on navigation, the workspace page included', async () => {
    const router = await mount('/documents')
    const before = toggleRenders
    await go(router, '/workspace')
    await go(router, '/ask')
    expect(toggleRenders).toBe(before)
    expect(useUIStore.getState().sidebarCollapsed).toBe(false)
  })
})
