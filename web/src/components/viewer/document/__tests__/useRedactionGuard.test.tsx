// The redaction guard (PF-10, final review C-I-2 / B-I3): pending regions are not dropped without a
// word, whichever way the reader leaves. A mode change asks (Task 13); so does leaving the viewer:
// Quick look's own ways out (`confirmLeave`), a route change (the router's blocker: on the full page
// a move to another path, in Quick look any move, since Quick look writes nothing to the address
// bar) and closing the browser tab (`beforeunload`).
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  Outlet,
  RouterProvider,
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from '@tanstack/react-router'
import { useEffect, useMemo } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DraftRegion, RedactionDraft } from '../useRedactionDraft'
import { useRedactionGuard, type RedactionGuard } from '../useRedactionGuard'
import type { ViewerMode } from '../viewerSearch'

const region = (id: string): DraftRegion => ({ id, page: 1, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 }, source: 'draw' })

function fakeDraft(n: number): RedactionDraft {
  return {
    regions: Array.from({ length: n }, (_, i) => region(`r${i}`)),
    add: vi.fn(),
    addMany: vi.fn(),
    remove: vi.fn(),
    removeMany: vi.fn(),
    restore: vi.fn(),
    clear: vi.fn(),
  }
}

let guard: RedactionGuard | undefined
const cleanups: (() => void)[] = []
const base = vi.fn<(next: ViewerMode) => void>()

function Probe({ mode, draft, embedded }: { mode: ViewerMode; draft: RedactionDraft; embedded: boolean }) {
  const g = useRedactionGuard(base, mode, draft, { embedded })
  useEffect(() => {
    guard = g
  })
  return useMemo(() => <>{g.dialog}</>, [g.dialog])
}

type MountOpts = { mode?: ViewerMode; regions?: number; embedded?: boolean; browser?: boolean }

/** The probe as the document route; `browser` uses the window's history (beforeunload is its). */
function mount({ mode = 'redact', regions = 2, embedded = false, browser = false }: MountOpts = {}) {
  const draft = fakeDraft(regions)
  const root = createRootRoute({ component: () => <Outlet /> })
  const doc = createRoute({
    getParentRoute: () => root,
    path: '/workspaces/$workspaceId/documents/$documentId',
    component: () => <Probe mode={mode} draft={draft} embedded={embedded} />,
  })
  const workspace = createRoute({
    getParentRoute: () => root,
    path: '/workspaces/$workspaceId',
    component: () => <p>Workspace</p>,
  })
  let history: RouterHistory
  if (browser) {
    window.history.replaceState(null, '', '/workspaces/ws-1/documents/d1')
    history = createBrowserHistory()
    cleanups.push(() => history.destroy())
  } else {
    history = createMemoryHistory({ initialEntries: ['/workspaces/ws-1/documents/d1'] })
  }
  const router = createRouter({ routeTree: root.addChildren([workspace, doc]), history })
  render(<RouterProvider router={router} />)
  return { draft, router, history }
}

const DISCARD_2 = 'Discard 2 pending redactions?'
const DOC = '/workspaces/$workspaceId/documents/$documentId'
const DOC_PARAMS = { workspaceId: 'ws-1', documentId: 'd1' }

/** The guard, once the probe has rendered. */
async function ready(): Promise<RedactionGuard> {
  await waitFor(() => expect(guard).toBeDefined())
  return guard!
}

beforeEach(() => {
  guard = undefined
  base.mockClear()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn()
  vi.restoreAllMocks()
})

describe('useRedactionGuard: leaving the viewer', () => {
  it('confirmLeave with nothing pending leaves it to the caller', async () => {
    mount({ regions: 0 })
    const g = await ready()
    const go = vi.fn()
    let asked = true
    act(() => {
      asked = g.confirmLeave(go)
    })
    expect(asked).toBe(false)
    expect(go).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('confirmLeave outside Redaction mode leaves it to the caller', async () => {
    mount({ mode: 'preview' })
    const g = await ready()
    let asked = true
    act(() => {
      asked = g.confirmLeave(vi.fn())
    })
    expect(asked).toBe(false)
  })

  it('confirmLeave with pending regions asks; Cancel stays, Discard empties the draft and leaves', async () => {
    const user = userEvent.setup()
    const { draft } = mount()
    const g = await ready()
    const go = vi.fn()
    let asked = false
    act(() => {
      asked = g.confirmLeave(go)
    })
    expect(asked).toBe(true)
    expect(await screen.findByRole('alertdialog', { name: DISCARD_2 })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(go).not.toHaveBeenCalled()
    expect(draft.clear).not.toHaveBeenCalled()

    act(() => {
      g.confirmLeave(go)
    })
    await user.click(await screen.findByRole('button', { name: 'Discard' }))
    expect(draft.clear).toHaveBeenCalledTimes(1)
    expect(go).toHaveBeenCalledTimes(1)
  })

  it('full page: a route to another page with pending regions asks first; Cancel stays put', async () => {
    const user = userEvent.setup()
    const { router, draft } = mount()
    await ready()
    act(() => {
      void router.navigate({ to: '/workspaces/$workspaceId', params: { workspaceId: 'ws-1' } })
    })
    expect(await screen.findByRole('alertdialog', { name: DISCARD_2 })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(router.state.location.pathname).toBe('/workspaces/ws-1/documents/d1')
    expect(draft.clear).not.toHaveBeenCalled()
  })

  it('full page: Discard empties the draft and lets the route go on', async () => {
    const user = userEvent.setup()
    const { router, draft } = mount()
    await ready()
    act(() => {
      void router.navigate({ to: '/workspaces/$workspaceId', params: { workspaceId: 'ws-1' } })
    })
    await user.click(await screen.findByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/workspaces/ws-1'))
    expect(draft.clear).toHaveBeenCalledTimes(1)
  })

  it("full page: the viewer's own link writes (page, tab) are not leaving", async () => {
    const { router } = mount()
    await ready()
    act(() => {
      void router.navigate({ to: DOC, params: DOC_PARAMS, search: { page: 2 } as never, replace: true })
    })
    await waitFor(() => expect(router.state.location.search).toEqual({ page: 2 }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('Quick look: any route change leaves it, so any asks first', async () => {
    const { router } = mount({ embedded: true })
    await ready()
    act(() => {
      void router.navigate({ to: DOC, params: DOC_PARAMS, search: { tab: 'activity' } as never, replace: true })
    })
    expect(await screen.findByRole('alertdialog', { name: DISCARD_2 })).toBeInTheDocument()
  })

  it('Quick look: after Discard, the close it asked for goes through without a second question', async () => {
    const user = userEvent.setup()
    const { router } = mount({ embedded: true })
    const g = await ready()
    // The way Quick look closes: its own Close, then the explorer's navigation.
    const close = () => void router.navigate({ to: '/workspaces/$workspaceId', params: { workspaceId: 'ws-1' } })
    act(() => {
      g.confirmLeave(close)
    })
    await user.click(await screen.findByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/workspaces/ws-1'))
  })

  it('asks the browser to confirm closing the tab only while regions are pending', async () => {
    mount({ browser: true })
    await ready()
    const pending = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(pending)
    expect(pending.defaultPrevented).toBe(true)
  })

  it('lets the tab close with nothing pending', async () => {
    mount({ regions: 0, browser: true })
    await ready()
    const idle = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(idle)
    expect(idle.defaultPrevented).toBe(false)
  })
})
