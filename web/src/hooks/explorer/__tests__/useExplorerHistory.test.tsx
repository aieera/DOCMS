// Back, Forward and Up for the files explorer, on the URL's `?folder=`. The stacks are memory
// (per workspace), the browser's own history does the moving, and every folder change is
// reconciled against the stacks, so the browser's buttons and the explorer's agree. Up needs the
// open folder to have settled (PF-46): before that its parent is not known.

import { act, cleanup, render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useParams,
  useSearch,
} from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { parseExplorerSearch, type ExplorerSearch } from '@/components/explorer/explorerItem'
import type { Folder } from '@/types/api'

const getDocuments = vi.hoisted(() => vi.fn())
const getWorkspace = vi.hoisted(() => vi.fn())
const getFolders = vi.hoisted(() => vi.fn())
const getFolder = vi.hoisted(() => vi.fn())

vi.mock('@/api/documents', () => ({
  getDocuments,
  getDocument: vi.fn(),
  updateDocument: vi.fn(),
  deleteDocument: vi.fn(),
  moveDocument: vi.fn(),
  copyDocument: vi.fn(),
}))
vi.mock('@/api/workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workspaces')>()),
  getWorkspace,
  getFolders,
  getFolder,
}))

import { reconcile, useExplorerHistory, useExplorerHistoryStore, type ExplorerHistory, type Stacks } from '../useExplorerHistory'
import { useExplorerData } from '../useExplorerData'

const stacks = (back: (string | null)[], forward: (string | null)[] = []): Stacks => ({ back, forward })

describe('reconcile', () => {
  describe('with an intent', () => {
    it('go: pushes where we were onto back and clears forward', () => {
      expect(reconcile(stacks(['x'], ['y']), 'a', 'b', 'go')).toEqual(stacks(['x', 'a']))
    })

    it('back: pops back and puts where we were at the head of forward', () => {
      expect(reconcile(stacks(['x', 'a'], ['y']), 'b', 'a', 'back')).toEqual(stacks(['x'], ['b', 'y']))
    })

    it('forward: pushes where we were onto back and takes the head off forward', () => {
      expect(reconcile(stacks(['x'], ['b', 'y']), 'a', 'b', 'forward')).toEqual(stacks(['x', 'a'], ['y']))
    })

    it('a go wins over what the target looks like', () => {
      // `go` to the folder that is also on top of back is still a `go`.
      expect(reconcile(stacks(['a']), 'b', 'a', 'go')).toEqual(stacks(['a', 'b']))
      expect(reconcile(stacks(['a'], ['c']), 'b', 'c', 'go')).toEqual(stacks(['a', 'b']))
    })

    it('a back that did not land on top of back is read from where it landed', () => {
      // A stale intent, or two steps taken at once: a jump is a go.
      expect(reconcile(stacks(['x', 'a'], ['y']), 'c', 'z', 'back')).toEqual(stacks(['x', 'a', 'c']))
      expect(reconcile(stacks(['x', 'a', 'b']), 'c', 'a', 'back')).toEqual(stacks(['x', 'a', 'b', 'c']))
      // ...and a landing at the head of forward is a forward.
      expect(reconcile(stacks(['x', 'a'], ['z']), 'c', 'z', 'back')).toEqual(stacks(['x', 'a', 'c']))
    })

    it('a forward that did not land on the head of forward is read from where it landed', () => {
      expect(reconcile(stacks(['x'], ['b', 'y']), 'a', 'z', 'forward')).toEqual(stacks(['x', 'a']))
      expect(reconcile(stacks(['x', 'a'], ['b']), 'c', 'a', 'forward')).toEqual(stacks(['x'], ['c', 'b']))
    })

    it('a folder that heads both stacks (A, B, A) moves the way it was asked to', () => {
      expect(reconcile(stacks(['a'], ['a']), 'b', 'a', 'forward')).toEqual(stacks(['a', 'b']))
      expect(reconcile(stacks(['a'], ['a']), 'b', 'a', 'back')).toEqual(stacks([], ['b', 'a']))
    })
  })

  describe('without an intent (the browser moved)', () => {
    it('the target on top of back is a back', () => {
      expect(reconcile(stacks(['x', 'a']), 'b', 'a', null)).toEqual(stacks(['x'], ['b']))
    })

    it('the target at the head of forward is a forward', () => {
      expect(reconcile(stacks(['x'], ['b', 'y']), 'a', 'b', null)).toEqual(stacks(['x', 'a'], ['y']))
    })

    it('any other target is a go: it clears forward, a jump to a third folder included', () => {
      expect(reconcile(stacks(['x', 'a'], ['b']), 'c', 'z', null)).toEqual(stacks(['x', 'a', 'c']))
      expect(reconcile(stacks([]), 'a', 'b', null)).toEqual(stacks(['a']))
    })

    it('back wins when the target is both on top of back and at the head of forward', () => {
      expect(reconcile(stacks(['a']), 'b', 'a', null).back).toEqual([])
    })
  })

  it('treats the workspace root (null) as a folder like any other', () => {
    expect(reconcile(stacks([]), null, 'a', 'go')).toEqual(stacks([null]))
    expect(reconcile(stacks([null]), 'a', null, null)).toEqual(stacks([], ['a']))
    expect(reconcile(stacks([], ['a']), null, 'a', null)).toEqual(stacks([null]))
  })

  it('does not change the stacks it was given', () => {
    const s = stacks(['x', 'a'], ['y'])
    reconcile(s, 'b', 'a', 'back')
    reconcile(s, 'b', 'q', 'go')
    expect(s).toEqual(stacks(['x', 'a'], ['y']))
  })
})

// ---------------------------------------------------------------------------------------------
// The hook, under a memory router (the explorer harness of Task 9 replaces this helper).

const READY = { folderSettled: true, isFoldersLoading: false, parentKnown: true }
type Inputs = { workspaceId: string; parentId: string | null; ready: { folderSettled: boolean; isFoldersLoading: boolean; parentKnown: boolean } }

/** What the probes last saw, and a way to change what a probe is given. */
const probe: { history: ExplorerHistory | null; setInputs: ((i: Inputs) => void) | null; setShown: ((shown: boolean) => void) | null } = {
  history: null,
  setInputs: null,
  setShown: null,
}
const h = () => probe.history!

function Probe({ initial }: { initial: Inputs }) {
  const [inputs, setInputs] = useState(initial)
  const search = useSearch({ strict: false }) as ExplorerSearch
  const history = useExplorerHistory(inputs.workspaceId, search.folder ?? null, inputs.parentId, inputs.ready)
  useEffect(() => {
    probe.history = history
  }, [history])
  useEffect(() => {
    probe.setInputs = setInputs
  }, [])
  return null
}

async function mountPage(
  page: React.ReactNode,
  path: string,
  opts: {
    wrap?: (ui: React.ReactNode) => React.ReactNode
    validateSearch?: (raw: Record<string, unknown>) => Record<string, unknown>
    /** Earlier entries, oldest first, the page's `path` being the last (the current one). */
    before?: string[]
  } = {},
) {
  const rootRoute = createRootRoute({ component: Outlet })
  const wsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/workspaces/$workspaceId',
    validateSearch: opts.validateSearch ?? parseExplorerSearch,
    component: () => <>{page}</>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([wsRoute]),
    history: createMemoryHistory({ initialEntries: [...(opts.before ?? []), path] }),
  })
  const ui = <RouterProvider router={router} />
  await act(async () => {
    render(opts.wrap ? opts.wrap(ui) : ui)
  })
  return router
}

async function mount(path = '/workspaces/ws-1', inputs: Partial<Inputs> = {}) {
  return mountPage(<Probe initial={{ workspaceId: 'ws-1', parentId: null, ready: READY, ...inputs }} />, path)
}

type TestRouter = Awaited<ReturnType<typeof mount>>
const folderOf = (router: TestRouter) => router.state.location.search.folder
const docOf = (router: TestRouter) => router.state.location.search.doc
const run = (fn: () => void) => act(async () => fn())
/** A new history entry for the same folder with a document open (Quick look). */
const pushDoc = (router: TestRouter) =>
  run(() => void router.navigate({ to: '.', search: (s: Record<string, unknown>) => ({ ...s, doc: 'd1' }) }))
const intent = () => useExplorerHistoryStore.getState().intent

/** A probe whose workspace comes from the search, so a switch of workspace and folder is one render of one component. */
function SearchWorkspaceProbe() {
  const search = useSearch({ strict: false }) as { ws?: string; folder?: string }
  const history = useExplorerHistory(search.ws ?? 'ws-1', search.folder ?? null, null, READY)
  useEffect(() => {
    probe.history = history
  }, [history])
  return null
}

/** A probe whose workspace comes from the URL's path, as the page's does. */
function UrlProbe() {
  const { workspaceId } = useParams({ strict: false }) as { workspaceId: string }
  const search = useSearch({ strict: false }) as ExplorerSearch
  const history = useExplorerHistory(workspaceId, search.folder ?? null, null, READY)
  useEffect(() => {
    probe.history = history
  }, [history])
  return null
}

/** A probe that can be unmounted and mounted again from the test, the router staying. */
function ToggledProbe() {
  const [shown, setShown] = useState(true)
  useEffect(() => {
    probe.setShown = setShown
  }, [])
  return shown ? <Probe initial={{ workspaceId: 'ws-1', parentId: null, ready: READY }} /> : null
}

beforeEach(() => {
  // The router's scroll restoration calls window.scrollTo, which jsdom reports as "not implemented".
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  useExplorerHistoryStore.setState({ byWorkspace: {}, intent: null })
  probe.history = null
  probe.setInputs = null
  probe.setShown = null
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useExplorerHistory', () => {
  describe('go', () => {
    it('pushes the folder to the URL, and back becomes possible once it has opened', async () => {
      const router = await mount()
      expect(h().canBack).toBe(false)
      await run(() => h().go('a'))
      expect(folderOf(router)).toBe('a')
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(false)
    })

    it('drops q and doc, and keeps the sort', async () => {
      const router = await mount('/workspaces/ws-1?folder=a&q=nda&doc=d1&sort=size&dir=desc')
      await run(() => h().go('b'))
      expect(router.state.location.search).toEqual({ folder: 'b', sort: 'size', dir: 'desc' })
    })

    it('go(null) opens the workspace root', async () => {
      const router = await mount('/workspaces/ws-1?folder=a')
      await run(() => h().go(null))
      expect(folderOf(router)).toBeUndefined()
      expect(h().canBack).toBe(true)
    })

    it('does nothing for the folder that is already open', async () => {
      const router = await mount('/workspaces/ws-1?folder=a')
      const before = router.history.length
      await run(() => h().go('a'))
      expect(router.history.length).toBe(before)
      expect(h().canBack).toBe(false)
      await run(() => h().go(null))
      const afterRoot = router.history.length
      await run(() => h().go(null))
      expect(router.history.length).toBe(afterRoot)
    })

    it('ignoring the folder that is already open leaves no intent behind for the next move', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await run(() => h().go('a'))
      expect(useExplorerHistoryStore.getState().intent).toBeNull()
      // So the browser's back from `a` is read as a back, not as a go.
      await run(() => router.history.back())
      expect(h().canBack).toBe(false)
      expect(h().canForward).toBe(true)
    })

    it('a go to the folder we came from is a go (the browser pushes), not a back', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await run(() => h().go(null))
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(false)
      await run(() => router.history.back())
      expect(folderOf(router)).toBe('a')
    })

    it('a go after a back clears forward', async () => {
      await mount()
      await run(() => h().go('a'))
      await run(() => h().back())
      expect(h().canForward).toBe(true)
      await run(() => h().go('b'))
      expect(h().canForward).toBe(false)
      expect(h().canBack).toBe(true)
    })
  })

  describe('back and forward', () => {
    it('back calls the router history, and once the folder is back at the root: no more back, forward possible', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      const back = vi.spyOn(router.history, 'back')
      await run(() => h().back())
      expect(back).toHaveBeenCalledTimes(1)
      expect(folderOf(router)).toBeUndefined()
      expect(h().canBack).toBe(false)
      expect(h().canForward).toBe(true)
    })

    it('forward calls the router history and walks the stacks the other way', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await run(() => h().back())
      const forward = vi.spyOn(router.history, 'forward')
      await run(() => h().forward())
      expect(forward).toHaveBeenCalledTimes(1)
      expect(folderOf(router)).toBe('a')
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(false)
    })

    it('walks several folders back and forward in order', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await run(() => h().go('b'))
      await run(() => h().go('c'))
      await run(() => h().back())
      await run(() => h().back())
      expect(folderOf(router)).toBe('a')
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(true)
      await run(() => h().forward())
      expect(folderOf(router)).toBe('b')
      await run(() => h().back())
      await run(() => h().back())
      expect(folderOf(router)).toBeUndefined()
      expect(h().canBack).toBe(false)
      expect(h().canForward).toBe(true)
    })

    it('back on an empty stack does not touch the router history', async () => {
      const router = await mount()
      const back = vi.spyOn(router.history, 'back')
      await run(() => h().back())
      expect(back).not.toHaveBeenCalled()
      expect(h().canBack).toBe(false)
    })

    it('back with nothing before the first entry is a no-op: no router back, no intent left behind', async () => {
      // The page was opened on folder b with the browser's entry for a behind it; the browser's own
      // Back to a reads as a go (nothing on the stacks matches), which leaves the back stack full at
      // the very first entry. The in-app Back would land nowhere (`canGoBack` is false there), so it
      // is not offered: canBack follows the router's position as well as the stacks.
      const router = await mountPage(<Probe initial={{ workspaceId: 'ws-1', parentId: null, ready: READY }} />, '/workspaces/ws-1?folder=b', {
        before: ['/workspaces/ws-1?folder=a'],
      })
      expect(router.history.canGoBack()).toBe(true)
      await run(() => router.history.back())
      expect(folderOf(router)).toBe('a')
      expect(router.history.canGoBack()).toBe(false)
      expect(h().canBack).toBe(false)

      const back = vi.spyOn(router.history, 'back')
      await run(() => h().back())
      expect(back).not.toHaveBeenCalled()
      expect(intent()).toBeNull()
      expect(folderOf(router)).toBe('a')
    })

    it('forward on an empty stack does not touch the router history', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      const forward = vi.spyOn(router.history, 'forward')
      await run(() => h().forward())
      expect(forward).not.toHaveBeenCalled()
    })
  })

  describe('the browser moves without the explorer asking', () => {
    it('a browser back (a -> root) is inferred: back pops, forward is armed', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await run(() => router.history.back())
      expect(folderOf(router)).toBeUndefined()
      expect(h().canBack).toBe(false)
      expect(h().canForward).toBe(true)
    })

    it('a browser forward is inferred', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await run(() => router.history.back())
      await run(() => router.history.forward())
      expect(folderOf(router)).toBe('a')
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(false)
    })

    it('a folder reached without go (a link) is treated as a go', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await run(() => void router.navigate({ to: '/workspaces/$workspaceId', params: { workspaceId: 'ws-1' }, search: { folder: 'z' } }))
      expect(h().canBack).toBe(true)
      await run(() => h().back())
      expect(folderOf(router)).toBe('a')
      expect(h().canBack).toBe(true) // the root is still behind
      expect(h().canForward).toBe(true)
    })

    it('a change of q or doc alone leaves the stacks as they were', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await run(() => void router.navigate({ to: '.', search: (s: Record<string, unknown>) => ({ ...s, q: 'nda' }), replace: true }))
      await run(() => void router.navigate({ to: '.', search: (s: Record<string, unknown>) => ({ ...s, doc: 'd1' }) }))
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(false)
      // The browser's two steps back (the document, then the folder) end at the root, one move for the stacks.
      await run(() => router.history.back())
      expect(folderOf(router)).toBe('a')
      expect(h().canBack).toBe(true)
      await run(() => router.history.back())
      expect(folderOf(router)).toBeUndefined()
      expect(h().canBack).toBe(false)
      expect(h().canForward).toBe(true)
    })
  })

  describe('moves that keep the folder', () => {
    it('a document opened after a back cuts off forward, as it cuts off the browser\'s forward entries', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await run(() => h().go('b'))
      await run(() => h().back())
      expect(h().canForward).toBe(true)

      await pushDoc(router) // Quick look on a
      expect(h().canForward).toBe(false)
      await run(() => router.history.back()) // Quick look closed again
      expect(folderOf(router)).toBe('a')
      expect(h().canForward).toBe(false)
      expect(h().canBack).toBe(true)
      expect(intent()).toBeNull()

      const forward = vi.spyOn(router.history, 'forward')
      await run(() => h().forward())
      expect(forward).not.toHaveBeenCalled()
    })

    it('replacing the entry (a query, a sort) cuts off nothing', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await run(() => h().go('b'))
      await run(() => h().back())
      await run(() => void router.navigate({ to: '.', search: (s: Record<string, unknown>) => ({ ...s, q: 'nda' }), replace: true }))
      expect(h().canForward).toBe(true)
    })

    it('a back over an entry that differs only by the document leaves no intent behind', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await pushDoc(router)
      await run(() => h().back()) // closes Quick look: the folder does not change
      expect(folderOf(router)).toBe('a')
      expect(docOf(router)).toBeUndefined()
      expect(intent()).toBeNull()
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(false)

      // The next move is read for what it is: a link to z is a go, not the end of that back.
      await run(() => void router.navigate({ to: '/workspaces/$workspaceId', params: { workspaceId: 'ws-1' }, search: { folder: 'z' } }))
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(false)
      await run(() => router.history.back())
      expect(folderOf(router)).toBe('a')
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(true)
    })

    it('back and forward over entries that differ only by the document move one entry per click and keep the stacks', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await pushDoc(router) // root, a, a+doc
      await run(() => h().go('b')) // root, a, a+doc, b
      expect(docOf(router)).toBeUndefined()

      await run(() => h().back()) // to a+doc: the folder is a again
      expect(folderOf(router)).toBe('a')
      expect(docOf(router)).toBe('d1')
      expect(h().canForward).toBe(true)

      await run(() => h().back()) // to a: the document closes, the folder does not change
      expect(folderOf(router)).toBe('a')
      expect(docOf(router)).toBeUndefined()
      expect(h().canBack).toBe(true) // the root is still behind
      expect(h().canForward).toBe(true)

      await run(() => h().forward()) // to a+doc
      expect(folderOf(router)).toBe('a')
      expect(docOf(router)).toBe('d1')
      expect(h().canForward).toBe(true)

      await run(() => h().forward()) // to b
      expect(folderOf(router)).toBe('b')
      expect(docOf(router)).toBeUndefined()
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(false)
      expect(intent()).toBeNull()
    })
  })

  describe('a second click before the first move has landed', () => {
    it('Back moves one step, and the stacks agree with the browser', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await run(() => h().go('b'))
      await run(() => h().go('c'))
      const back = vi.spyOn(router.history, 'back')
      await run(() => {
        h().back()
        h().back()
      })
      expect(back).toHaveBeenCalledTimes(1)
      expect(folderOf(router)).toBe('b')
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(true)

      await run(() => h().back())
      expect(folderOf(router)).toBe('a')
      await run(() => h().back())
      expect(folderOf(router)).toBeUndefined()
      expect(h().canBack).toBe(false)
      expect(h().canForward).toBe(true)
    })

    it('Forward moves one step too', async () => {
      const router = await mount()
      await run(() => h().go('a'))
      await run(() => h().go('b'))
      await run(() => h().go('c'))
      await run(() => h().back())
      await run(() => h().back())
      await run(() => h().back())
      const forward = vi.spyOn(router.history, 'forward')
      await run(() => {
        h().forward()
        h().forward()
      })
      expect(forward).toHaveBeenCalledTimes(1)
      expect(folderOf(router)).toBe('a')
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(true)
    })
  })

  describe('up', () => {
    it('goes to the parent folder', async () => {
      const router = await mount('/workspaces/ws-1?folder=c', { parentId: 'p' })
      await run(() => h().up())
      expect(folderOf(router)).toBe('p')
      expect(h().canBack).toBe(true)
    })

    it('goes to the workspace root when the folder has no parent', async () => {
      const router = await mount('/workspaces/ws-1?folder=a', { parentId: null })
      await run(() => h().up())
      expect(folderOf(router)).toBeUndefined()
    })

    it('back after Up returns to the folder Up came from', async () => {
      const router = await mount('/workspaces/ws-1?folder=c', { parentId: 'p' })
      await run(() => h().up())
      await run(() => h().back())
      expect(folderOf(router)).toBe('c')
    })

    it('is disabled at the workspace root, and up does nothing there', async () => {
      const router = await mount('/workspaces/ws-1')
      expect(h().canUp).toBe(false)
      const before = router.history.length
      await run(() => h().up())
      expect(router.history.length).toBe(before)
      expect(folderOf(router)).toBeUndefined()
    })

    it('is enabled on a deep link, which has nothing to go back to', async () => {
      await mount('/workspaces/ws-1?folder=x', { parentId: 'p' })
      expect(h().canBack).toBe(false)
      expect(h().canForward).toBe(false)
      expect(h().canUp).toBe(true)
    })

    it('waits for the open folder to settle: disabled, and up does nothing, until then', async () => {
      const router = await mount('/workspaces/ws-1?folder=x', { ready: { folderSettled: false, isFoldersLoading: false, parentKnown: true } })
      expect(h().canUp).toBe(false)
      const before = router.history.length
      await run(() => h().up())
      expect(router.history.length).toBe(before)
      expect(folderOf(router)).toBe('x')

      await act(async () => probe.setInputs!({ workspaceId: 'ws-1', parentId: 'p', ready: READY }))
      expect(h().canUp).toBe(true)
      await run(() => h().up())
      expect(folderOf(router)).toBe('p')
    })

    it('waits until the parent can be told from the root folder (the top-level list failed): disabled, and up does nothing', async () => {
      const router = await mount('/workspaces/ws-1?folder=x', { parentId: null, ready: { folderSettled: true, isFoldersLoading: false, parentKnown: false } })
      expect(h().canUp).toBe(false)
      const before = router.history.length
      await run(() => h().up())
      expect(router.history.length).toBe(before)
      expect(folderOf(router)).toBe('x')

      await act(async () => probe.setInputs!({ workspaceId: 'ws-1', parentId: 'p', ready: READY }))
      expect(h().canUp).toBe(true)
    })

    it('waits for the folder lists to load too', async () => {
      await mount('/workspaces/ws-1?folder=x', { ready: { folderSettled: true, isFoldersLoading: true, parentKnown: true } })
      expect(h().canUp).toBe(false)
      await act(async () => probe.setInputs!({ workspaceId: 'ws-1', parentId: null, ready: READY }))
      expect(h().canUp).toBe(true)
    })
  })

  describe('per workspace', () => {
    it('another workspace starts with empty stacks', async () => {
      await mount()
      await run(() => h().go('a'))
      await run(() => h().go('b'))
      await run(() => h().back())
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(true)

      await act(async () => probe.setInputs!({ workspaceId: 'ws-2', parentId: null, ready: READY }))
      expect(h().canBack).toBe(false)
      expect(h().canForward).toBe(false)
    })

    it('coming back to the first workspace does not bring its stacks back', async () => {
      await mount()
      await run(() => h().go('a'))
      await act(async () => probe.setInputs!({ workspaceId: 'ws-2', parentId: null, ready: READY }))
      await act(async () => probe.setInputs!({ workspaceId: 'ws-1', parentId: null, ready: READY }))
      expect(h().canBack).toBe(false)
    })

    it('a switch that changes the workspace and the folder in one render is a fresh start, not a move', async () => {
      const router = await mountPage(<SearchWorkspaceProbe />, '/workspaces/x?ws=ws-1&folder=a', { validateSearch: (raw) => raw })
      await run(() => h().go('b'))
      expect(h().canBack).toBe(true)

      await run(() => void router.navigate({ to: '.', search: (s: Record<string, unknown>) => ({ ...s, ws: 'ws-2', folder: 'z' }) }))
      expect(router.state.location.search.folder).toBe('z')
      expect(h().canBack).toBe(false)
      expect(h().canForward).toBe(false)
      expect(useExplorerHistoryStore.getState().byWorkspace['ws-1']).toBeUndefined()
      expect(intent()).toBeNull()
    })

    it('a switch of workspace and folder by the URL is a fresh start too, and the new history starts at the new folder', async () => {
      const router = await mountPage(<UrlProbe />, '/workspaces/ws-1?folder=a')
      await run(() => h().go('b'))
      expect(h().canBack).toBe(true)

      await run(() => void router.navigate({ to: '/workspaces/$workspaceId', params: { workspaceId: 'ws-2' }, search: { folder: 'z' } }))
      expect(router.state.location.pathname).toBe('/workspaces/ws-2')
      expect(folderOf(router)).toBe('z')
      expect(h().canBack).toBe(false)
      expect(h().canForward).toBe(false)
      expect(useExplorerHistoryStore.getState().byWorkspace['ws-1']).toBeUndefined()

      // ws-2's history starts at z.
      await run(() => h().go('y'))
      expect(h().canBack).toBe(true)
      await run(() => h().back())
      expect(folderOf(router)).toBe('z')
      expect(h().canBack).toBe(false)
    })

    it('starts empty on mount, whatever an earlier visit left in the store', async () => {
      useExplorerHistoryStore.setState({ byWorkspace: { 'ws-1': stacks(['old'], ['older']) }, intent: 'back' })
      await mount()
      expect(h().canBack).toBe(false)
      expect(h().canForward).toBe(false)
      // The leftover intent did not turn the next move into a back.
      await run(() => h().go('a'))
      expect(h().canBack).toBe(true)
      expect(h().canForward).toBe(false)
    })

    it('listens to the router history once, and stops when the page goes away', async () => {
      const router = await mountPage(<ToggledProbe />, '/workspaces/ws-1')
      const withProbe = router.history.subscribers.size
      await act(async () => probe.setShown!(false))
      expect(router.history.subscribers.size).toBe(withProbe - 1)
      await act(async () => probe.setShown!(true))
      expect(router.history.subscribers.size).toBe(withProbe)
    })

    it('a change of workspace swaps the listener for a new one rather than adding another', async () => {
      const router = await mount()
      const once = router.history.subscribers.size
      await act(async () => probe.setInputs!({ workspaceId: 'ws-2', parentId: null, ready: READY }))
      expect(router.history.subscribers.size).toBe(once)
      await act(async () => probe.setInputs!({ workspaceId: 'ws-1', parentId: null, ready: READY }))
      expect(router.history.subscribers.size).toBe(once)
    })

    it('forgets the stacks when the page goes away', async () => {
      await mount()
      await run(() => h().go('a'))
      expect(useExplorerHistoryStore.getState().byWorkspace['ws-1']?.back).toEqual([null])
      cleanup()
      expect(useExplorerHistoryStore.getState().byWorkspace['ws-1']).toBeUndefined()
    })
  })
})

// ---------------------------------------------------------------------------------------------
// Composed with the real data hook: what Up waits for is what `useExplorerData` reports.

const WS = 'ws-1'

function folder(id: string, name: string, over: Partial<Folder> = {}): Folder {
  return { id, workspace_id: WS, name, path: `/${name}`, document_count: 0, created_at: '2026-01-01T00:00:00Z', ...over }
}

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function ComposedProbe() {
  const search = useSearch({ strict: false }) as ExplorerSearch
  const data = useExplorerData(WS, search)
  const history = useExplorerHistory(WS, search.folder ?? null, data.parentId, data)
  useEffect(() => {
    probe.history = history
  }, [history])
  return null
}

describe('useExplorerHistory with useExplorerData', () => {
  let client: QueryClient

  const mountComposed = (path: string) =>
    mountPage(<ComposedProbe />, path, { wrap: (ui) => <QueryClientProvider client={client}>{ui}</QueryClientProvider> })

  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0, staleTime: 60_000 } } })
    getDocuments.mockReset().mockResolvedValue({ documents: [], pagination: { next_page_token: '' } })
    getWorkspace.mockReset().mockResolvedValue({ id: WS, name: 'Acme' })
    getFolders.mockReset().mockImplementation(async (_ws: string, parentId?: string) => (parentId ? [] : [folder('root', 'Root')]))
    getFolder.mockReset().mockImplementation(async (id: string) => folder(id, id.toUpperCase(), { parent_folder_id: 'p' }))
  })

  it('Up is disabled while the open folder loads, and enabled once it resolves; it goes to the parent', async () => {
    const detail = deferred<Folder>()
    getFolder.mockReturnValue(detail.promise)
    const router = await mountComposed('/workspaces/ws-1?folder=x')
    expect(h().canUp).toBe(false)
    await run(() => h().up())
    expect(folderOf(router)).toBe('x')

    await act(async () => detail.resolve(folder('x', 'X', { parent_folder_id: 'p' })))
    await vi.waitFor(() => expect(h().canUp).toBe(true))
    await run(() => h().up())
    expect(folderOf(router)).toBe('p')
  })

  it('Up is disabled while the top-level folder list loads', async () => {
    const roots = deferred<Folder[]>()
    getFolders.mockImplementation((_ws: string, parentId?: string) => (parentId ? Promise.resolve([]) : roots.promise))
    await mountComposed('/workspaces/ws-1?folder=x')
    await vi.waitFor(() => expect(getFolder).toHaveBeenCalled())
    await act(async () => {})
    expect(h().canUp).toBe(false)

    await act(async () => roots.resolve([folder('root', 'Root')]))
    await vi.waitFor(() => expect(h().canUp).toBe(true))
  })

  // The Up target is the open folder's parent unless that parent is the root folder, which only the
  // top-level list can say. When that list failed, a null target would send Up to the workspace root
  // over a real parent, so there is no Up until the list is back.
  it('Up is disabled while the top-level folder list has failed and the open folder has a parent; it comes back with the list', async () => {
    let rootsFail = true
    getFolders.mockImplementation(async (_ws: string, parentId?: string) => {
      if (parentId) return []
      if (rootsFail) throw { response: { status: 500 } }
      return [folder('root', 'Root')]
    })
    const router = await mountComposed('/workspaces/ws-1?folder=x')
    // Every answer is in: the open folder (with its parent), its children, and the failure of the top-level list.
    await vi.waitFor(() => expect(client.getQueryState(['folder', 'x'])?.status).toBe('success'))
    await vi.waitFor(() => expect(client.getQueryState(['folders', WS, 'x'])?.status).toBe('success'))
    await vi.waitFor(() => expect(client.getQueryState(['folders', WS, 'root'])?.status).toBe('error'))
    await act(async () => {})
    expect(h().canUp).toBe(false)
    await run(() => h().up())
    expect(folderOf(router)).toBe('x')

    rootsFail = false
    await act(async () => { await client.refetchQueries({ queryKey: ['folders', WS, 'root'] }) })
    await vi.waitFor(() => expect(h().canUp).toBe(true))
    await run(() => h().up())
    expect(folderOf(router)).toBe('p')
  })

  it('Up stays on when the top-level list failed but the open folder has no parent: the workspace root is right', async () => {
    getFolders.mockImplementation(async (_ws: string, parentId?: string) => {
      if (parentId) return []
      throw { response: { status: 500 } }
    })
    getFolder.mockImplementation(async (id: string) => folder(id, 'X'))
    const router = await mountComposed('/workspaces/ws-1?folder=x')
    await vi.waitFor(() => expect(h().canUp).toBe(true))
    await run(() => h().up())
    expect(folderOf(router)).toBeUndefined()
  })

  it('Up from a folder directly under the root folder goes to the workspace root', async () => {
    getFolder.mockImplementation(async (id: string) => folder(id, 'X', { parent_folder_id: 'root' }))
    const router = await mountComposed('/workspaces/ws-1?folder=x')
    await vi.waitFor(() => expect(h().canUp).toBe(true))
    await run(() => h().up())
    expect(folderOf(router)).toBeUndefined()
  })

  it.each([
    ['403, no access', { response: { status: 403 } }],
    ['404, not found', { response: { status: 404 } }],
    ['400, not a folder id', { response: { status: 400 } }],
  ])('after a folder failure (%s) Up is enabled and goes to the workspace root', async (_label, failure) => {
    getFolder.mockRejectedValue(failure)
    const router = await mountComposed('/workspaces/ws-1?folder=x')
    await vi.waitFor(() => expect(h().canUp).toBe(true))
    await run(() => h().up())
    expect(folderOf(router)).toBeUndefined()
  })

  it('a folder of another workspace reads as not found: Up is enabled and goes to the workspace root', async () => {
    getFolder.mockResolvedValue(folder('x', 'X', { workspace_id: 'ws-other', parent_folder_id: 'p' }))
    const router = await mountComposed('/workspaces/ws-1?folder=x')
    await vi.waitFor(() => expect(h().canUp).toBe(true))
    await run(() => h().up())
    expect(folderOf(router)).toBeUndefined()
  })

  it('after an unclassified folder 5xx, once the retries are spent, Up is enabled and goes to the workspace root', async () => {
    getFolder.mockRejectedValue({ response: { status: 500 } })
    const router = await mountComposed('/workspaces/ws-1?folder=x')
    expect(h().canUp).toBe(false)
    await vi.waitFor(() => expect(h().canUp).toBe(true))
    expect(getFolder).toHaveBeenCalledTimes(3) // the first request and two retries
    await run(() => h().up())
    expect(folderOf(router)).toBeUndefined()
  })
})
