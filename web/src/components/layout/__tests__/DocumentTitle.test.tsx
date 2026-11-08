import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'

import { DocumentTitle } from '../DocumentTitle'

// The real router: the title is read from its matches (route id, params, not-found state), and
// record names from whatever the pages already put in the query cache (QA 2026-11-04 #9).
async function go(router: { history: { push: (href: string) => void } }, href: string) {
  await act(async () => {
    router.history.push(href)
    await new Promise((r) => setTimeout(r, 20))
  })
}

// React Query notifies its observers on a timer tick, so the write and that tick share one act().
async function setCache(client: QueryClient, key: unknown[], data: unknown) {
  await act(async () => {
    client.setQueryData(key, data)
    await new Promise((r) => setTimeout(r, 5))
  })
}

async function mount(path: string, client = new QueryClient()) {
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <DocumentTitle />
        <Outlet />
      </>
    ),
    notFoundComponent: () => null,
  })
  // Route ids as the generated tree has them: the pathless `_authenticated` layout first.
  const app = createRoute({ getParentRoute: () => rootRoute, id: '_authenticated' })
  const routeTree = rootRoute.addChildren([
    app.addChildren([
      createRoute({ getParentRoute: () => app, path: '/' }),
      createRoute({ getParentRoute: () => app, path: '/admin/ocr' }),
      createRoute({ getParentRoute: () => app, path: '/workspaces/$workspaceId/' }),
      createRoute({ getParentRoute: () => app, path: '/workspaces/$workspaceId/documents/$documentId' }),
    ]),
  ])
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) })
  await act(async () => {
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )
  })
  return router
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  document.title = ''
})

describe('DocumentTitle', () => {
  it('names the page from the route map and follows navigation', async () => {
    const router = await mount('/')
    expect(document.title).toBe('Dashboard · SeDoc')
    await go(router, '/admin/ocr')
    expect(document.title).toBe('OCR · SeDoc')
  })

  it('names a workspace page after the workspace, from the cache the pages fill', async () => {
    const client = new QueryClient()
    const router = await mount('/workspaces/ws-1', client)
    expect(document.title).toBe('Workspace · SeDoc')
    await setCache(client, ['workspaces'], [{ id: 'ws-1', name: 'Acme legal' }])
    expect(document.title).toBe('Acme legal · SeDoc')
    await setCache(client, ['workspace', 'ws-1'], { id: 'ws-1', name: 'Acme legal (renamed)' })
    expect(document.title).toBe('Acme legal (renamed) · SeDoc')
    await go(router, '/workspaces/ws-1/documents/doc-1')
    expect(document.title).toBe('Document · SeDoc')
    await setCache(client, ['document', 'doc-1'], { id: 'doc-1', title: 'MSA 2026.pdf' })
    expect(document.title).toBe('MSA 2026.pdf · SeDoc')
  })

  it('names the not-found page', async () => {
    await mount('/no/such/page')
    expect(document.title).toBe('Page not found · SeDoc')
  })
})
