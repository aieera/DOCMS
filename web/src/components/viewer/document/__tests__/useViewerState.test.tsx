// The viewer's view state (spec §10): page, mode, copy and tab live in the URL (replaced, never
// pushed, so Back leaves the viewer); zoom, the thumbnail rail and the inspector are per-user
// preferences in the UI store; an embedded viewer (Quick look) keeps the first four in memory and
// never touches the address bar.

import { act, renderHook, waitFor } from '@testing-library/react'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type AnyRouter,
  type RouterHistory,
} from '@tanstack/react-router'
import { createContext, useContext, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useUIStore } from '@/store/uiStore'

import { parseViewerSearch } from '../viewerSearch'
import { ZOOM_STEPS, linkSearchOf, makeRequestMode, modePatch, showTabPatch, stepZoom, useViewerState } from '../useViewerState'

// The hook under test renders as the document route's component (so `useSearch` has a match to
// read); `renderHook`'s element goes in through context, one slot per React root.
const Slot = createContext<ReactNode>(null)
function Content() {
  return <>{useContext(Slot)}</>
}

function buildRouter(url: string): { router: AnyRouter; history: RouterHistory } {
  const root = createRootRoute()
  const documentRoute = createRoute({
    getParentRoute: () => root,
    path: '/workspaces/$workspaceId/documents/$documentId',
    validateSearch: parseViewerSearch,
    component: Content,
  })
  const history = createMemoryHistory({ initialEntries: [url] })
  return { router: createRouter({ routeTree: root.addChildren([documentRoute]), history }), history }
}

async function mount(router: AnyRouter, embedded: boolean) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Slot.Provider value={children}>
      <RouterProvider router={router} />
    </Slot.Provider>
  )
  const hook = renderHook(() => useViewerState(embedded), { wrapper })
  // The router loads its first match asynchronously: the hook has not run until then.
  await waitFor(() => expect(hook.result.current).not.toBeNull())
  return hook
}

const URL_OF_DOC = '/workspaces/ws-1/documents/d1'

beforeEach(() => {
  // The router's scroll restoration calls window.scrollTo, which jsdom reports as "not implemented".
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  useUIStore.setState({ viewer: { zoom: 100, thumbs: true, inspector: true } })
})

describe('useViewerState in the route', () => {
  it('starts on page 1 in preview on the Overview tab, with the saved panel preferences', async () => {
    useUIStore.setState({ viewer: { zoom: 125, thumbs: false, inspector: true } })
    const { router } = buildRouter(URL_OF_DOC)
    const { result } = await mount(router, false)
    expect(result.current).toMatchObject({
      page: 1,
      mode: 'preview',
      copy: undefined,
      tab: 'overview',
      zoom: 125,
      thumbs: false,
      inspector: true,
    })
  })

  it('reads page, mode, copy and tab from the link', async () => {
    const { router } = buildRouter(`${URL_OF_DOC}?page=4&mode=text&copy=watermarked&tab=compliance`)
    const { result } = await mount(router, false)
    expect(result.current).toMatchObject({ page: 4, mode: 'text', copy: 'watermarked', tab: 'compliance' })
  })

  it('writes a patch into the URL with replace, keeps doctype, and leaves the path alone', async () => {
    const { router, history } = buildRouter(`${URL_OF_DOC}?doctype=note`)
    const { result } = await mount(router, false)
    act(() => result.current.set({ tab: 'analysis', page: 3 }))
    await waitFor(() => expect(router.state.location.search).toEqual({ doctype: 'note', tab: 'analysis', page: 3 }))
    expect(router.state.location.pathname).toBe(URL_OF_DOC)
    expect(history.length).toBe(1) // replace, not push: Back leaves the viewer
    await waitFor(() => expect(result.current).toMatchObject({ page: 3, tab: 'analysis' }))
  })

  it('applies two patches made in the same tick', async () => {
    const { router } = buildRouter(URL_OF_DOC)
    const { result } = await mount(router, false)
    act(() => {
      result.current.set({ page: 2 })
      result.current.set({ tab: 'activity' })
    })
    await waitFor(() => expect(router.state.location.search).toEqual({ page: 2, tab: 'activity' }))
  })

  it('removes a key set back to undefined from the URL', async () => {
    const { router } = buildRouter(`${URL_OF_DOC}?copy=original&page=2`)
    const { result } = await mount(router, false)
    act(() => result.current.set({ copy: undefined }))
    await waitFor(() => expect(router.state.location.search).toEqual({ page: 2 }))
    expect(result.current.copy).toBeUndefined()
  })

  it('keeps zoom, thumbs and inspector in the UI store and out of the URL', async () => {
    const { router } = buildRouter(`${URL_OF_DOC}?page=2`)
    const { result } = await mount(router, false)
    act(() => result.current.set({ zoom: 150, thumbs: false }))
    expect(useUIStore.getState().viewer).toMatchObject({ zoom: 150, thumbs: false, inspector: true })
    expect(result.current).toMatchObject({ zoom: 150, thumbs: false })
    expect(router.state.location.search).toEqual({ page: 2 })
  })

  it('splits one patch between the URL and the preferences', async () => {
    const { router } = buildRouter(URL_OF_DOC)
    const { result } = await mount(router, false)
    act(() => result.current.set({ page: 5, inspector: false }))
    expect(useUIStore.getState().viewer.inspector).toBe(false)
    await waitFor(() => expect(router.state.location.search).toEqual({ page: 5 }))
  })

  it('does not write an undefined preference into the store', async () => {
    useUIStore.setState({ viewer: { zoom: 125, thumbs: false, inspector: true } })
    const { router } = buildRouter(URL_OF_DOC)
    const { result } = await mount(router, false)
    act(() => result.current.set({ zoom: undefined, thumbs: undefined, inspector: undefined }))
    expect(useUIStore.getState().viewer).toEqual({ zoom: 125, thumbs: false, inspector: true })
    expect(result.current).toMatchObject({ zoom: 125, thumbs: false, inspector: true })
    // ...and one defined preference beside undefined ones is the only change.
    act(() => result.current.set({ zoom: 150, thumbs: undefined }))
    expect(useUIStore.getState().viewer).toEqual({ zoom: 150, thumbs: false, inspector: true })
  })

  it('keeps one `set` for the life of the hook', async () => {
    const { router } = buildRouter(URL_OF_DOC)
    const { result } = await mount(router, false)
    const first = result.current.set
    act(() => result.current.set({ zoom: 75 }))
    await waitFor(() => expect(result.current.zoom).toBe(75))
    act(() => result.current.set({ page: 2 }))
    await waitFor(() => expect(result.current.page).toBe(2))
    expect(result.current.set).toBe(first)
  })
})

describe('useViewerState embedded', () => {
  it('keeps page, mode, copy and tab in memory and never touches the router', async () => {
    const { router, history } = buildRouter(URL_OF_DOC)
    const { result } = await mount(router, true)
    act(() => result.current.set({ page: 2, mode: 'text' }))
    expect(result.current).toMatchObject({ page: 2, mode: 'text' })
    act(() => result.current.set({ copy: 'watermarked', tab: 'activity' }))
    expect(result.current).toMatchObject({ page: 2, mode: 'text', copy: 'watermarked', tab: 'activity' })
    expect(router.state.location.search).not.toHaveProperty('page')
    expect(router.state.location.search).toEqual({})
    expect(history.length).toBe(1)
  })

  it('ignores what the address bar says', async () => {
    const { router } = buildRouter(`${URL_OF_DOC}?page=5&tab=workflow&mode=redact`)
    const { result } = await mount(router, true)
    expect(result.current).toMatchObject({ page: 1, mode: 'preview', tab: 'overview' })
  })

  it('still keeps zoom, thumbs and inspector in the UI store', async () => {
    const { router } = buildRouter(URL_OF_DOC)
    const { result } = await mount(router, true)
    act(() => result.current.set({ zoom: 200, inspector: false }))
    expect(useUIStore.getState().viewer).toMatchObject({ zoom: 200, inspector: false })
    expect(result.current).toMatchObject({ zoom: 200, inspector: false })
  })

  it('keeps one `set` for the life of the hook', async () => {
    const { router } = buildRouter(URL_OF_DOC)
    const { result } = await mount(router, true)
    const first = result.current.set
    act(() => result.current.set({ page: 3 }))
    expect(result.current.set).toBe(first)
  })
})

describe('re-rendering on the address bar', () => {
  // `renders` counts the hook host's own renders (the router re-renders around it, but the hook's
  // element is the same one, so React skips it unless the hook itself asks for another render).
  async function mountCounting(router: AnyRouter, embedded: boolean) {
    const counter = { renders: 0 }
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Slot.Provider value={children}>
        <RouterProvider router={router} />
      </Slot.Provider>
    )
    const hook = renderHook(
      () => {
        counter.renders += 1
        return useViewerState(embedded)
      },
      { wrapper },
    )
    await waitFor(() => expect(hook.result.current).not.toBeNull())
    return { counter, ...hook }
  }

  it('an embedded viewer does not render again when the page behind it changes its search', async () => {
    const { router, history } = buildRouter(URL_OF_DOC)
    const { counter } = await mountCounting(router, true)
    const before = counter.renders
    act(() => history.replace(`${URL_OF_DOC}?page=4`))
    await waitFor(() => expect(router.state.location.search).toEqual({ page: 4 }))
    expect(counter.renders).toBe(before)
  })

  it('a routed viewer does, because the search is its state', async () => {
    const { router, history } = buildRouter(URL_OF_DOC)
    const { counter, result } = await mountCounting(router, false)
    const before = counter.renders
    act(() => history.replace(`${URL_OF_DOC}?page=4`))
    await waitFor(() => expect(result.current.page).toBe(4))
    expect(counter.renders).toBeGreaterThan(before)
  })
})

describe('linkSearchOf', () => {
  const place = { page: 1, mode: 'preview', copy: undefined, tab: 'overview', inspector: true } as const

  it('leaves out what a plain link opens on anyway', () => {
    expect(linkSearchOf(place)).toEqual({})
    expect(linkSearchOf({ ...place, page: 7, mode: 'text', copy: 'original', tab: 'activity' })).toEqual({
      page: 7,
      mode: 'text',
      copy: 'original',
      tab: 'activity',
    })
  })

  // A link that names a tab shows the inspector on arrival; written from a view whose inspector the
  // reader hid, it would show again what they hid (final re-review C-N-3).
  it('names no tab while the inspector is hidden, and keeps the rest of the place', () => {
    expect(linkSearchOf({ ...place, page: 3, tab: 'activity', inspector: false })).toEqual({ page: 3 })
    expect(linkSearchOf({ ...place, tab: 'activity', inspector: true })).toEqual({ tab: 'activity' })
  })
})

describe('showTabPatch', () => {
  // Hiding the inspector is a persisted preference: a request to show a tab must show it too, or a
  // badge, a link or a toast that names a tab would change a tab nobody can see (final review C-I-1).
  it('names the tab and shows the inspector', () => {
    expect(showTabPatch('workflow')).toEqual({ tab: 'workflow', inspector: true })
  })
})

describe('modePatch', () => {
  it('changes only the mode, except that entering redaction opens the Compliance tab, inspector shown', () => {
    expect(modePatch('preview')).toEqual({ mode: 'preview' })
    expect(modePatch('text')).toEqual({ mode: 'text' })
    expect(modePatch('redact')).toEqual({ mode: 'redact', tab: 'compliance', inspector: true })
  })

  it('makeRequestMode turns every request into a set(modePatch(...)): entering redaction opens Compliance', () => {
    const set = vi.fn()
    const requestMode = makeRequestMode(set)
    requestMode('redact')
    expect(set).toHaveBeenLastCalledWith({ mode: 'redact', tab: 'compliance', inspector: true })
    requestMode('text')
    expect(set).toHaveBeenLastCalledWith({ mode: 'text' })
    requestMode('preview')
    expect(set).toHaveBeenLastCalledWith({ mode: 'preview' })
    expect(set).toHaveBeenCalledTimes(3)
  })

  it('is what `set` takes (PF-10: one path for every mode change); a hidden inspector comes back', async () => {
    useUIStore.getState().setViewerPrefs({ inspector: false })
    const { router } = buildRouter(URL_OF_DOC)
    const { result } = await mount(router, false)
    act(() => result.current.set(modePatch('redact')))
    await waitFor(() => expect(router.state.location.search).toEqual({ mode: 'redact', tab: 'compliance' }))
    expect(result.current.inspector).toBe(true)
  })
})

describe('stepZoom', () => {
  it('moves one step and stops at the ends', () => {
    expect(ZOOM_STEPS).toEqual([50, 75, 100, 125, 150, 200])
    expect(stepZoom(100, 1)).toBe(125)
    expect(stepZoom(100, -1)).toBe(75)
    expect(stepZoom(150, 1)).toBe(200)
    expect(stepZoom(200, 1)).toBe(200)
    expect(stepZoom(50, -1)).toBe(50)
    expect(stepZoom(50, 1)).toBe(75)
  })

  it('takes an off-grid zoom to the nearest step in that direction', () => {
    expect(stepZoom(110, -1)).toBe(100)
    expect(stepZoom(110, 1)).toBe(125)
    expect(stepZoom(60, 1)).toBe(75)
    expect(stepZoom(60, -1)).toBe(50)
  })

  it('clamps a zoom beyond the ends', () => {
    expect(stepZoom(300, 1)).toBe(200)
    expect(stepZoom(300, -1)).toBe(200)
    expect(stepZoom(20, -1)).toBe(50)
    expect(stepZoom(20, 1)).toBe(50)
  })
})
