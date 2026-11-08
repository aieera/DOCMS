// The explorer's test harness (Task 9): the fixtures, a fake `ExplorerContext` value, and the two
// renderers every explorer component test goes through.
//
//   renderWithExplorer  a component under a FAKE context (every function a vi.fn(), empty data):
//                       for the bands, lists and panes, which only read `useExplorer()`. It also
//                       renders what the provider renders beside its children (the new-note hint).
//   renderExplorerPage  the REAL `ExplorerProvider` on the route's params and search: for the tests
//                       of the provider and the page, with the API modules mocked by the test.
//   axeInModes          one axe run per SP1 mode (`AXE_MODES`).
//
// Both renderers mount a memory router (`/workspaces/$workspaceId`, plus a catch-all so a
// navigation away has somewhere to land), a fresh QueryClient and SP1's `inMode`. `mode: 'rtl'` is
// for axe only: the app's mirroring reads the i18n language (`useDirection`), so a behavioural RTL
// test passes `lang: 'ar'`, which switches the language before the render and restores `en` after
// the test.

import { act, cleanup, render, type RenderResult } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type AnyRouter,
} from '@tanstack/react-router'
import i18n from 'i18next'
import { createRef, type ComponentType, type ReactElement, type ReactNode } from 'react'
import { afterEach, vi } from 'vitest'

import { DndRulesContext } from '@/components/explorer/dnd'
import { parseExplorerSearch, type ExplorerItem } from '@/components/explorer/explorerItem'
import { AXE_MODES, expectNoAxeViolations, inMode, type AxeMode } from '@/test/axe'
import type { Document as DocumentRow, Folder, Workspace } from '@/types/api'
import arCommon from '../../../../public/locales/ar/common.json'

import { ExplorerContext, ExplorerProvider, NewNoteHint, type ExplorerContextValue } from '../ExplorerProvider'

// ── fixtures ──

/** A document as the API sends it: an active PDF in the root folder, 1 KiB. Pass what the test cares about. */
export function makeDoc(over: Partial<DocumentRow> = {}): DocumentRow {
  const id = over.id ?? 'd1'
  return {
    id,
    tenant_id: 't-1',
    workspace_id: 'ws-1',
    folder_id: 'root',
    title: `${id}.pdf`,
    lifecycle_state: 'active',
    mime_type: 'application/pdf',
    total_size_bytes: 1024,
    version_count: 1,
    tags: [],
    created_by: 'u-1',
    created_by_name: 'Sam Rivera',
    created_at: '2026-01-01T09:00:00Z',
    updated_at: '2026-01-02T09:00:00Z',
    has_thumbnail: false,
    ...over,
  }
}

/** A folder as the API sends it: empty, directly under the root folder, named after its id. */
export function makeFolder(over: Partial<Folder> = {}): Folder {
  const id = over.id ?? 'f1'
  return {
    id,
    workspace_id: 'ws-1',
    parent_folder_id: 'root',
    name: id,
    path: `/${id}`,
    document_count: 0,
    created_at: '2026-01-01T09:00:00Z',
    updated_at: '2026-01-02T09:00:00Z',
    ...over,
  }
}

// ── the fake context ──

/** `T` with every property optional, all the way down; arrays, sets, functions and DOM nodes are values, not trees. */
export type DeepPartial<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends ReadonlySet<unknown> | ReadonlyMap<unknown, unknown> | readonly unknown[] | Node | Window | File
    ? T
    : T extends object
      ? { [K in keyof T]?: DeepPartial<T[K]> }
      : T

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype && !('$$typeof' in v)

/** `over` laid over `base`: plain objects merge key by key, everything else (arrays, sets, functions, `undefined`) replaces. */
function merge(base: unknown, over: unknown): unknown {
  if (!isPlain(base) || !isPlain(over)) return over
  const out: Record<string, unknown> = { ...base }
  for (const key of Object.keys(over)) out[key] = merge(base[key], over[key])
  return out
}

const WORKSPACE: Workspace = {
  id: 'ws-1',
  name: 'Workspace',
  document_count: 0,
  member_count: 1,
  created_at: '2026-01-01T09:00:00Z',
}

function defaults(): ExplorerContextValue {
  return {
    workspaceId: 'ws-1',
    search: {},
    manage: true,
    data: {
      workspace: WORKSPACE,
      workspaceFailure: null,
      folder: undefined,
      folderFailure: null,
      ancestors: [],
      isAncestorsLoading: false,
      parentId: null,
      parentKnown: true,
      rootFolder: makeFolder({ id: 'root', name: 'Root', parent_folder_id: undefined, path: '/' }),
      cwdId: 'root',
      cwdName: '',
      folders: [],
      items: [],
      totalCount: 0,
      sort: 'name',
      dir: 'asc',
      isLoading: false,
      isReloading: false,
      isFoldersLoading: false,
      folderSettled: true,
      error: null,
      hasNextPage: false,
      fetchNextPage: vi.fn(),
      isFetchingNextPage: false,
      refetch: vi.fn(),
    },
    visibleItems: [],
    history: { canBack: false, canForward: false, canUp: false, back: vi.fn(), forward: vi.fn(), up: vi.fn(), go: vi.fn() },
    selection: {
      selected: new Set<string>(),
      anchor: null,
      activeKey: null,
      selectedItems: [],
      click: vi.fn(),
      toggle: vi.fn(),
      selectOnly: vi.fn(),
      extendTo: vi.fn(),
      setActive: vi.fn(),
      selectAll: vi.fn(),
      clear: vi.fn(),
    },
    actions: {
      run: vi.fn(),
      download: vi.fn().mockResolvedValue(undefined),
      move: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
      exportMetadata: vi.fn(),
      newNote: vi.fn().mockResolvedValue(undefined),
      movingKeys: new Set<string>(),
      dialogs: null,
    },
    dnd: { sensors: [], activeDrag: null, onDragStart: vi.fn(), onDragEnd: vi.fn(), onDragCancel: vi.fn() },
    view: {
      mode: 'list',
      setMode: vi.fn(),
      paneOpen: true,
      setPaneOpen: vi.fn(),
      sort: 'name',
      dir: 'asc',
      setSort: vi.fn(),
      setQuery: vi.fn(),
      columns: 1,
      setColumns: vi.fn(),
    },
    writable: true,
    openPicker: vi.fn(),
    uploadFiles: vi.fn(),
    openItem: vi.fn(),
    goUp: vi.fn(),
    quickLook: vi.fn(),
    closeQuickLook: vi.fn(),
    focusItem: vi.fn(),
    focusAfterRemoval: vi.fn(),
    registerScroller: vi.fn(),
    listRef: createRef<HTMLDivElement>() as ExplorerContextValue['listRef'],
    paneRef: createRef<HTMLDivElement>() as ExplorerContextValue['paneRef'],
  }
}

/**
 * A complete context value: an empty root folder of the workspace "Workspace", the owner role, every
 * function a `vi.fn()`. `over` is laid over it key by key. What the real hooks would derive is
 * derived here too unless `over` sets it: `data.cwdName` (the open folder's name, else the
 * workspace's), `data.totalCount` and `visibleItems` (from `data.items`), `selection.selectedItems`
 * (the items of `selection.selected`).
 */
export function fakeExplorer(over: DeepPartial<ExplorerContextValue> = {}): ExplorerContextValue {
  const value = merge(defaults(), over) as ExplorerContextValue
  const given = over as { data?: { cwdName?: unknown; totalCount?: unknown }; visibleItems?: unknown; selection?: { selectedItems?: unknown } }
  const { data, selection } = value
  if (given.data?.cwdName === undefined) data.cwdName = data.folder?.name ?? data.workspace?.name ?? ''
  if (given.data?.totalCount === undefined) data.totalCount = data.items.length
  if (given.visibleItems === undefined) value.visibleItems = data.items
  if (given.selection?.selectedItems === undefined) {
    selection.selectedItems = data.items.filter((item: ExplorerItem) => selection.selected.has(item.key))
  }
  return value
}

// ── rendering ──

type Options = {
  /** The page URL; the route is `/workspaces/$workspaceId`. */
  url?: string
  /** Wraps the UI in SP1's `inMode`. For axe: `rtl` does not switch the app's language (see `lang`). */
  mode?: AxeMode
  /** Switches the app's language for the render (restored to `en` after the test): the way a behavioural RTL test mirrors. */
  lang?: 'en' | 'ar'
}

let switchedLanguage = false

/** The language the test asked for, loaded and active before anything renders. */
async function switchLanguage(lang: 'en' | 'ar' | undefined) {
  if (!lang || lang === i18n.language) return
  if (!i18n.hasResourceBundle(lang, 'common')) i18n.addResourceBundle(lang, 'common', arCommon, true, true)
  await act(async () => {
    await i18n.changeLanguage(lang)
  })
  switchedLanguage = true
}

// After every test: unmount first, so the language flips under nothing that is still mounted.
afterEach(async () => {
  if (!switchedLanguage) return
  cleanup()
  switchedLanguage = false
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

async function mount(
  content: (Provider: ComponentType<{ children: ReactNode }>) => ReactNode,
  opts: Options,
): Promise<RenderResult & { user: UserEvent; router: AnyRouter }> {
  // The router's scroll restoration calls window.scrollTo, which jsdom reports as "not implemented".
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  await switchLanguage(opts.lang)

  const mode = opts.mode ?? 'light'
  let page: ReactNode = null
  const rootRoute = createRootRoute({ component: Outlet })
  const workspaceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/workspaces/$workspaceId',
    validateSearch: parseExplorerSearch,
    component: () => inMode(<>{page}</>, mode),
  })
  // The real provider on the route's params and its VALIDATED search, as the page gives it.
  const Provider = ({ children }: { children: ReactNode }) => (
    <ExplorerProvider workspaceId={(workspaceRoute.useParams() as { workspaceId: string }).workspaceId} search={workspaceRoute.useSearch()}>
      {children}
    </ExplorerProvider>
  )
  page = content(Provider)
  // Anything else (the full viewer after `openItem`, say) lands here.
  const elsewhere = createRoute({ getParentRoute: () => rootRoute, path: '$', component: () => null })
  const router = createRouter({
    routeTree: rootRoute.addChildren([workspaceRoute, elsewhere]),
    history: createMemoryHistory({ initialEntries: [opts.url ?? '/workspaces/ws-1'] }),
  })
  // `retryDelay: 0`: a query that sets its own `retry` (the workspace and folder reads retry a server error twice) does not wait seconds between tries.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0, gcTime: 0 }, mutations: { retry: false } } })

  let rendered!: RenderResult
  await act(async () => {
    rendered = render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )
  })
  // (Under fake timers a test drives a debounced field with `fireEvent`, as SearchInput's tests do:
  // Testing Library's async wrapper waits on a real timer there, and `user` would never return.)
  return Object.assign(rendered, { user: userEvent.setup(), router: router as AnyRouter })
}

/**
 * `ui` under a fake context (`value` laid over `fakeExplorer()`), a memory router and a fresh QueryClient.
 * `rerender()` from the result replaces the WHOLE tree with what it is given (the router, the fake
 * context and the providers are gone): to change a prop, drive it through state inside `ui`.
 */
export async function renderWithExplorer(
  ui: ReactElement,
  opts: Options & { value?: DeepPartial<ExplorerContextValue> } = {},
): Promise<RenderResult & { value: ExplorerContextValue; user: UserEvent; router: AnyRouter }> {
  const value = fakeExplorer(opts.value)
  // The real provider supplies the drop targets' rules from its drag, open folder, root folder and role; so does the fake.
  const rules = { activeDrag: value.dnd.activeDrag, cwdId: value.data.cwdId, rootFolderId: value.data.rootFolder?.id ?? null, manage: value.manage }
  const rendered = await mount(
    () => (
      <ExplorerContext.Provider value={value}>
        <DndRulesContext.Provider value={rules}>
          {ui}
          {/* The real provider renders it once, always: the bands only name its id. */}
          <NewNoteHint />
        </DndRulesContext.Provider>
      </ExplorerContext.Provider>
    ),
    opts,
  )
  return Object.assign(rendered, { value })
}

/**
 * `ui` under the REAL `ExplorerProvider` (the route's params and search); the test mocks the API
 * modules. Change the URL by navigating the returned `router`. `rerender()` replaces the whole
 * tree, router included: drive prop changes through state inside `ui`.
 */
export async function renderExplorerPage(ui: ReactElement, opts: Options = {}): Promise<RenderResult & { user: UserEvent; router: AnyRouter }> {
  return mount((Provider) => <Provider>{ui}</Provider>, opts)
}

/**
 * Renders once per SP1 mode (`light`, `dark`, `rtl`), expects no axe violations in each, and unmounts.
 * The scan covers `container`. A dialog, menu or popover renders in a portal on `document.body`,
 * outside it: a test of one returns `container: document.body` from `renderOnce` (after opening it).
 */
export async function axeInModes(renderOnce: (mode: AxeMode) => Promise<{ container: HTMLElement; unmount(): void }>): Promise<void> {
  for (const mode of AXE_MODES) {
    const { container, unmount } = await renderOnce(mode)
    try {
      await expectNoAxeViolations(container)
    } finally {
      unmount()
    }
  }
}
