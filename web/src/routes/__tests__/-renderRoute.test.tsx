// The page-test helper itself (SP5 Task 1): what the Ask, Clauses and Reports page tests lean on.
import { useEffect } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import { createMemoryHistory, useSearch } from '@tanstack/react-router'

import { renderRouteAt } from './-renderRoute'

function SearchProbe() {
  const search = useSearch({ strict: false }) as Record<string, unknown>
  return <p data-testid="search">{JSON.stringify(search)}</p>
}

const validateSearch = (s: Record<string, unknown>) => ({ q: typeof s.q === 'string' ? s.q : undefined })

describe('renderRouteAt', () => {
  it('mounts the route component at its path with the search its validateSearch returns', async () => {
    const router = await renderRouteAt({
      routePath: '/clauses', routeOptions: { component: SearchProbe, validateSearch }, path: '/clauses?q=hello&other=1',
    })
    expect(JSON.parse(screen.getByTestId('search').textContent ?? '')).toMatchObject({ q: 'hello' })
    expect(router.state.location.pathname).toBe('/clauses')
  })

  it('serves a dashboard at / and lets the page navigate to it and back', async () => {
    const router = await renderRouteAt({ routePath: '/clauses', routeOptions: { component: SearchProbe }, path: '/clauses' })
    await act(async () => { void router.navigate({ to: '/' }) })
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
    expect(screen.queryByTestId('search')).toBeNull()
    await act(async () => { void router.navigate({ to: '/clauses' }) })
    expect(await screen.findByTestId('search')).toBeInTheDocument()
  })

  it('can start on the dashboard and navigate in with history state', async () => {
    const router = await renderRouteAt({ routePath: '/clauses', routeOptions: { component: SearchProbe }, path: '/' })
    expect(screen.getByText('dashboard')).toBeInTheDocument()
    await act(async () => { void router.navigate({ to: '/clauses', state: { askQuestion: 'hi' } }) })
    await screen.findByTestId('search')
    expect(router.state.location.state.askQuestion).toBe('hi')
  })

  it('mounts a new router on a given history, as a reload of the current entry does', async () => {
    const history = createMemoryHistory({ initialEntries: ['/clauses?q=a'] })
    const first = await renderRouteAt({ routePath: '/clauses', routeOptions: { component: SearchProbe, validateSearch }, path: '/clauses', history })
    first.unmountTree()
    expect(screen.queryByTestId('search')).toBeNull()
    const second = await renderRouteAt({ routePath: '/clauses', routeOptions: { component: SearchProbe, validateSearch }, path: '/clauses', history })
    expect(second).not.toBe(first)
    expect(second.history).toBe(history)
    expect(JSON.parse(screen.getByTestId('search').textContent ?? '')).toMatchObject({ q: 'a' })
  })

  it('rerenders the whole tree without remounting the page', async () => {
    const mounted = vi.fn()
    function Page() {
      useEffect(() => { mounted() }, [])
      return <p>page</p>
    }
    const router = await renderRouteAt({ routePath: '/clauses', routeOptions: { component: Page }, path: '/clauses' })
    await act(async () => { router.rerenderTree() })
    expect(mounted).toHaveBeenCalledTimes(1)
  })

  it('runs mount effects twice under strict, once without', async () => {
    const mounted = vi.fn()
    function Page() {
      useEffect(() => { mounted() }, [])
      return <p>page</p>
    }
    await renderRouteAt({ routePath: '/clauses', routeOptions: { component: Page }, path: '/clauses' })
    await waitFor(() => expect(mounted).toHaveBeenCalledTimes(1))
    mounted.mockClear()
    await renderRouteAt({ routePath: '/clauses', routeOptions: { component: Page }, path: '/clauses', strict: true })
    await waitFor(() => expect(mounted).toHaveBeenCalledTimes(2))
  })

  it('unmounts the tree', async () => {
    const router = await renderRouteAt({ routePath: '/clauses', routeOptions: { component: SearchProbe }, path: '/clauses' })
    expect(screen.getByTestId('search')).toBeInTheDocument()
    router.unmountTree()
    expect(screen.queryByTestId('search')).toBeNull()
  })
})
