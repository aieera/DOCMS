// A page test on a real router. Not a test file (the `-` prefix keeps it out of the route tree and
// the name keeps it out of the test glob); the page test files import it.
//
// The behaviour under test in a page like /ask, /clauses or /reports is the interaction between the
// location (search and history state), the page's effects and the navigations that clear them,
// which a mocked useSearch/useNavigate cannot exercise. So the route's own options (component,
// validateSearch) are re-mounted on a memory-history router, with a fresh route tree and query
// client per call.
//
// The test file keeps its own `vi.mock('@tanstack/react-router')` that maps `createFileRoute(p)`
// to a throwaway-parent `createRoute` at `p` minus `/_authenticated` (the generated layout, with
// its auth guard and shell, is not what is under test); the options of that route are what
// `routeOptions` carries in here.
import { StrictMode, type ReactNode } from 'react'
import { act, render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter,
  type AnyRouter, type RouterHistory,
} from '@tanstack/react-router'

export interface RenderRouteAtOptions {
  /** Where the route under test lives, e.g. `/ask`. It is the route's id, so `Route.useSearch()` resolves against it. */
  routePath: string
  /** The real route's `Route.options`. */
  routeOptions: {
    component: () => ReactNode
    validateSearch?: (s: Record<string, unknown>) => unknown
  }
  /** The entry to start on: `/clauses?q=x`, or `/` to start on the dashboard and navigate in. */
  path: string
  /** An existing history, to mount a new router on it: that is what a reload of the current entry looks like. */
  history?: RouterHistory
  /** Wrap the tree in StrictMode, which runs mount effects twice in development. */
  strict?: boolean
  /** Other paths the page can navigate to, each rendering `<p>{path}</p>`, for a test of where it lands. */
  siblings?: string[]
}

export type RoutedTest = AnyRouter & { rerenderTree(): void; unmountTree(): void }

/**
 * Mounts the route under test at `routePath`, plus a `/` route that renders `<p>dashboard</p>` for
 * the leave and redirect tests to navigate to, and a stub for each of `siblings`. Resolves once the
 * first render has settled.
 */
export async function renderRouteAt({
  routePath, routeOptions, path, strict = false, siblings = [], history = createMemoryHistory({ initialEntries: [path] }),
}: RenderRouteAtOptions): Promise<RoutedTest> {
  const root = createRootRoute()
  const home = createRoute({ getParentRoute: () => root, path: '/', component: () => <p>dashboard</p> })
  const page = createRoute({
    getParentRoute: () => root,
    path: routePath,
    validateSearch: routeOptions.validateSearch,
    component: routeOptions.component,
  } as never)
  const others = siblings.map((p) => createRoute({ getParentRoute: () => root, path: p, component: () => <p>{p}</p> }))
  const router: AnyRouter = createRouter({ routeTree: root.addChildren([home, page, ...others]), history })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const tree = (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  const wrapped = strict ? <StrictMode>{tree}</StrictMode> : tree
  let utils!: ReturnType<typeof render>
  await act(async () => { utils = render(wrapped) })
  return Object.assign(router, {
    rerenderTree: () => utils.rerender(wrapped),
    unmountTree: () => utils.unmount(),
  })
}
