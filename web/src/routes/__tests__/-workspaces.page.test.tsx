// The Workspaces page, composed: header, toolbar (segments, search, sort, view),
// result line, then the card grid or the table. The route renders through its
// own `component` with the data layer mocked at the module boundary; the router
// `Link` is a plain anchor.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { toast } from 'sonner'

import arCommon from '../../../public/locales/ar/common.json'
import { deleteWorkspace, getWorkspaces, updateWorkspace } from '@/api/workspaces'
import { isolate } from '@/lib/bidi'
import { notify } from '@/lib/notify'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { renderWithProviders } from '@/test/renderWithProviders'
import type { User, Workspace } from '@/types/api'

// The page's filters live in the URL (QA #19). The router is stood in for by one search object
// that `navigate` replaces (applying a function, as the router does) and `useSearch` subscribes to,
// so a click re-renders the page from the URL the way the real router would.
const url = vi.hoisted(() => {
  let search: Record<string, unknown> = {}
  const listeners = new Set<() => void>()
  return {
    get: () => search,
    set(next: Record<string, unknown>) {
      search = next
      listeners.forEach((l) => l())
    },
    subscribe(l: () => void) {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    navigate: vi.fn(),
  }
})

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const { useSyncExternalStore } = await import('react')
  return {
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    Link: ({
      children,
      to,
      params,
      ...rest
    }: { children?: React.ReactNode; to?: string; params?: Record<string, string> } & Record<string, unknown>) => (
      <a href={(to ?? '').replace('$workspaceId', params?.workspaceId ?? '')} {...rest}>
        {children}
      </a>
    ),
    useNavigate: () => url.navigate,
    // The route file registers itself on import; hand back its options so the
    // test can render `component` without the generated route tree.
    createFileRoute: () => (opts: Record<string, unknown>) => ({
      ...opts,
      useSearch: () => useSyncExternalStore(url.subscribe, url.get),
    }),
  }
})

vi.mock('@/api/workspaces', () => ({
  getWorkspaces: vi.fn(),
  createWorkspace: vi.fn(),
  updateWorkspace: vi.fn(),
  deleteWorkspace: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
// An administrator's page also scans for empty folders (EmptyFolderCleanup, pinned in its own tests
// and in -workspaces.cleanup.test.tsx); here the scan finds nothing and never leaves the module.
vi.mock('@/api/trash', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/trash')>()),
  listEmptyFolders: vi.fn().mockResolvedValue({ items: [], count: 0, truncated: false }),
}))
// The upload dialog has its own tests (Task 3); here it only has to be opened
// with the right workspace.
vi.mock('@/components/documents/DashboardUploadDialog', () => ({
  DashboardUploadDialog: ({ open, initialWorkspaceId }: { open: boolean; initialWorkspaceId?: string }) =>
    open ? <div data-testid="upload-dialog" data-workspace={initialWorkspaceId} /> : null,
}))

// The settings dialog has its own tests (Task 3: the scroll and the focus). Here
// it only has to be opened for the right workspace, with or without the
// Members section asked for.
vi.mock('@/components/workspaces/WorkspaceSettingsDialog', () => ({
  WorkspaceSettingsDialog: ({
    open,
    workspaceId,
    focusSection,
  }: {
    open: boolean
    workspaceId: string
    focusSection?: 'members'
  }) =>
    open ? <div data-testid="settings-dialog" data-workspace={workspaceId} data-focus-section={focusSection} /> : null,
}))

import { Route } from '../_authenticated/workspaces/index'

const Page = (Route as unknown as { component: () => React.ReactNode }).component
const mockGet = vi.mocked(getWorkspaces)
const mockUpdate = vi.mocked(updateWorkspace)
const mockDelete = vi.mocked(deleteWorkspace)

const asUser = (id: string, role: User['role']) =>
  useAuthStore.setState({ user: { id, role, email: `${id}@x.test`, display_name: id, mfa_enabled: false } })

// The gateway sends proto int64 counts as JSON strings, so the fixtures do too.
const ws = (id: string, name: string, over: Record<string, unknown> = {}): Workspace =>
  ({
    id,
    name,
    description: `${name} documents`,
    document_count: '0',
    member_count: '1',
    shared_with_count: '0',
    created_at: '2026-01-01T00:00:00Z',
    ...over,
  }) as unknown as Workspace

// 4 workspaces: Contracts and Legal shared (2), Finance and Archive private (2);
// 3 + 2 + 1 + 0 = 6 documents.
const FOUR = [
  ws('w1', 'Contracts', { document_count: '3', member_count: '3', shared_with_count: '2', created_at: '2026-03-01T00:00:00Z' }),
  ws('w2', 'Finance', { document_count: '2', created_at: '2026-02-01T00:00:00Z' }),
  ws('w3', 'Legal', { document_count: '1', member_count: '2', shared_with_count: '1', created_at: '2026-04-01T00:00:00Z' }),
  ws('w4', 'Archive', { document_count: '0', description: undefined, created_at: '2026-01-01T00:00:00Z' }),
]

const cardIds = () =>
  screen.getAllByTestId(/^workspace-card-/).map((el) => el.getAttribute('data-testid')!.replace('workspace-card-', ''))
const rowIds = () =>
  screen.getAllByTestId(/^workspace-row-/).map((el) => el.getAttribute('data-testid')!.replace('workspace-row-', ''))

async function renderPage(list: Workspace[] = FOUR) {
  mockGet.mockResolvedValue(list)
  const utils = renderWithProviders(<Page />)
  await screen.findByRole('heading', { level: 1, name: 'Workspaces' })
  await screen.findByTestId(list.length > 0 ? 'workspaces-tabs' : 'workspaces-empty')
  return utils
}

const search = () => screen.getByRole('searchbox', { name: 'Filter by name or description…' })

describe('workspaces page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    url.set({})
    url.navigate.mockImplementation((opts: { search: Record<string, unknown> | ((s: Record<string, unknown>) => Record<string, unknown>) }) =>
      url.set(typeof opts.search === 'function' ? opts.search(url.get()) : opts.search),
    )
    window.localStorage.clear()
    useUIStore.setState({ workspacesViewMode: 'grid', workspacesSort: 'newest' })
    // The tenant owner sees every item; the role tests below switch user.
    asUser('owner-1', 'owner')
  })
  afterEach(() => {
    useAuthStore.setState({ user: null })
  })

  describe('states', () => {
    it('loading draws 6 skeleton cards and no toolbar', () => {
      mockGet.mockReturnValue(new Promise(() => {}))
      renderWithProviders(<Page />)
      expect(screen.getByRole('heading', { level: 1, name: 'Workspaces' })).toBeInTheDocument()
      expect(screen.getByTestId('new-workspace')).toBeInTheDocument()
      expect(screen.getAllByTestId('workspace-skeleton')).toHaveLength(6)
      expect(screen.queryByTestId('workspaces-tabs')).not.toBeInTheDocument()
      expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
      expect(screen.queryByTestId('result-summary')).not.toBeInTheDocument()
      expect(screen.queryByTestId('workspaces-create-tile')).not.toBeInTheDocument()
    })

    it('loading in list view draws the table with 5 skeleton rows instead', () => {
      useUIStore.setState({ workspacesViewMode: 'list' })
      mockGet.mockReturnValue(new Promise(() => {}))
      renderWithProviders(<Page />)
      expect(screen.queryByTestId('workspace-skeleton')).not.toBeInTheDocument()
      const table = within(screen.getByTestId('workspaces-table')).getByRole('table')
      expect(table).toHaveAttribute('aria-busy', 'true')
      expect(within(table).getAllByRole('row')).toHaveLength(1 + 5)
    })

    it('error shows Retry, and Retry loads the list again', async () => {
      mockGet.mockRejectedValueOnce(new Error('boom'))
      renderWithProviders(<Page />)
      expect(await screen.findByText("Couldn't load workspaces")).toBeInTheDocument()
      expect(screen.queryByTestId('workspaces-tabs')).not.toBeInTheDocument()
      expect(screen.queryByTestId('workspaces-empty')).not.toBeInTheDocument()

      mockGet.mockResolvedValue(FOUR)
      await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
      expect(await screen.findByTestId('workspace-card-w1')).toBeInTheDocument()
      expect(mockGet).toHaveBeenCalledTimes(2)
    })

    it('true empty offers "Create your first workspace" and draws no toolbar, summary or tile', async () => {
      await renderPage([])
      const empty = screen.getByTestId('workspaces-empty')
      expect(within(empty).getByRole('heading', { level: 2, name: 'No workspaces yet' })).toBeInTheDocument()
      expect(screen.queryByTestId('workspaces-tabs')).not.toBeInTheDocument()
      expect(screen.queryByTestId('result-summary')).not.toBeInTheDocument()
      expect(screen.queryByTestId('workspaces-create-tile')).not.toBeInTheDocument()

      await userEvent.click(within(empty).getByRole('button', { name: 'Create your first workspace' }))
      expect(await screen.findByRole('dialog', { name: 'New workspace' })).toBeInTheDocument()
    })

    it('the header button opens the create dialog', async () => {
      await renderPage()
      await userEvent.click(screen.getByTestId('new-workspace'))
      expect(await screen.findByRole('dialog', { name: 'New workspace' })).toBeInTheDocument()
    })
  })

  describe('toolbar', () => {
    it('segment counts stay the unfiltered totals while a query is typed (All 4, Shared 2, Private 2)', async () => {
      await renderPage()
      expect(screen.getByRole('button', { name: 'All, 4' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByRole('button', { name: 'Shared, 2' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Private, 2' })).toBeInTheDocument()

      await userEvent.type(search(), 'contr')
      expect(cardIds()).toEqual(['w1'])
      expect(screen.getByRole('button', { name: 'All, 4' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Shared, 2' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Private, 2' })).toBeInTheDocument()
    })

    it('the Shared and Private segments keep only those workspaces', async () => {
      await renderPage()
      await userEvent.click(screen.getByRole('button', { name: 'Shared, 2' }))
      expect(cardIds().sort()).toEqual(['w1', 'w3'])
      expect(screen.getByRole('button', { name: 'Shared, 2' })).toHaveAttribute('aria-pressed', 'true')
      await userEvent.click(screen.getByRole('button', { name: 'Private, 2' }))
      expect(cardIds().sort()).toEqual(['w2', 'w4'])
    })

    it('filters on name and on description, case-insensitively and trimmed', async () => {
      await renderPage([
        ws('a', 'Alpha', { description: 'Quarterly Budget' }),
        ws('b', 'Bravo', { description: undefined }),
      ])
      await userEvent.type(search(), '  BUDGET ')
      expect(cardIds()).toEqual(['a'])
      await userEvent.clear(search())
      await userEvent.type(search(), 'brav')
      expect(cardIds()).toEqual(['b'])
    })

    it('Esc clears the search', async () => {
      await renderPage()
      await userEvent.type(search(), 'zzz')
      expect(screen.getByTestId('workspaces-no-match')).toBeInTheDocument()
      await userEvent.keyboard('{Escape}')
      expect(search()).toHaveValue('')
      expect(cardIds()).toHaveLength(4)
    })

    it('the spacer that pushes sort and view to the end only exists from the shell breakpoint up', async () => {
      await renderPage()
      // Below it the toolbar wraps and the search takes the whole row.
      expect(screen.getByTestId('workspaces-toolbar-spacer')).toHaveClass('hidden', 'flex-1', 'shell:block')
    })

    it('the search field is named and placeholdered by the same text', async () => {
      await renderPage()
      expect(search()).toHaveAttribute('id', 'workspaces-search')
      expect(search()).toHaveAttribute('placeholder', 'Filter by name or description…')
    })
  })

  describe('sort', () => {
    // Counts "9", "10", "2", "100": compared as text they would sort 9, 2, 100, 10.
    const SORTABLE = [
      ws('s1', 'Alpha', { document_count: '9', created_at: '2026-02-01T00:00:00Z' }),
      ws('s2', 'Bravo', { document_count: '10', created_at: '2026-04-01T00:00:00Z' }),
      ws('s3', 'Charlie', { document_count: '2', created_at: '2026-01-01T00:00:00Z' }),
      ws('s4', 'Delta', { document_count: '100', created_at: '2026-03-01T00:00:00Z' }),
    ]
    const ORDER: Record<string, string[]> = {
      newest: ['s2', 's4', 's1', 's3'],
      oldest: ['s3', 's1', 's4', 's2'],
      name: ['s1', 's2', 's3', 's4'],
      docs: ['s4', 's2', 's1', 's3'],
    }

    it.each(['newest', 'oldest', 'name', 'docs'] as const)('sort %s orders the cards', async (key) => {
      useUIStore.setState({ workspacesSort: key })
      await renderPage(SORTABLE)
      expect(cardIds()).toEqual(ORDER[key])
    })

    it.each(['newest', 'oldest', 'name', 'docs'] as const)('sort %s orders the list rows', async (key) => {
      useUIStore.setState({ workspacesSort: key, workspacesViewMode: 'list' })
      await renderPage(SORTABLE)
      expect(rowIds()).toEqual(ORDER[key])
    })

    it('picking a sort in the Select reorders the cards and persists it in useUIStore', async () => {
      await renderPage(SORTABLE)
      expect(cardIds()).toEqual(ORDER.newest)

      await userEvent.click(screen.getByRole('combobox', { name: 'Sort by' }))
      await userEvent.click(await screen.findByRole('option', { name: 'Most documents' }))

      expect(cardIds()).toEqual(ORDER.docs)
      expect(useUIStore.getState().workspacesSort).toBe('docs')
      expect(JSON.parse(window.localStorage.getItem('vaultdms-ui') ?? '{}').state.workspacesSort).toBe('docs')
    })

    it('the Select offers the four orders and shows the stored one', async () => {
      useUIStore.setState({ workspacesSort: 'name' })
      await renderPage(SORTABLE)
      const trigger = screen.getByRole('combobox', { name: 'Sort by' })
      expect(trigger).toHaveTextContent('Name A–Z')
      await userEvent.click(trigger)
      const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
      expect(options).toEqual(['Newest first', 'Oldest first', 'Name A–Z', 'Most documents'])
    })

    it('a stored sort this build does not know falls back to newest instead of crashing', async () => {
      useUIStore.setState({ workspacesSort: 'bogus' as never })
      await renderPage(SORTABLE)
      expect(cardIds()).toEqual(ORDER.newest)
    })

    it('sorting never changes the filter, and the filter never changes the sort', async () => {
      await renderPage(SORTABLE)
      await userEvent.type(search(), 'a')
      // Alpha, Charlie, Delta, Bravo all contain an "a"; Bravo too.
      expect(cardIds()).toEqual(['s2', 's4', 's1', 's3'])
      await userEvent.click(screen.getByRole('combobox', { name: 'Sort by' }))
      await userEvent.click(await screen.findByRole('option', { name: 'Name A–Z' }))
      expect(search()).toHaveValue('a')
      expect(cardIds()).toEqual(['s1', 's2', 's3', 's4'])
    })
  })

  describe('view', () => {
    it('the view toggle switches to the table and persists in useUIStore', async () => {
      await renderPage()
      expect(screen.getByTestId('card-grid')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'List view' }))

      expect(screen.queryByTestId('card-grid')).not.toBeInTheDocument()
      expect(screen.getByTestId('workspaces-table')).toBeInTheDocument()
      expect(useUIStore.getState().workspacesViewMode).toBe('list')
      expect(JSON.parse(window.localStorage.getItem('vaultdms-ui') ?? '{}').state.workspacesViewMode).toBe('list')

      await userEvent.click(screen.getByRole('button', { name: 'Grid view' }))
      expect(screen.getByTestId('card-grid')).toBeInTheDocument()
      expect(useUIStore.getState().workspacesViewMode).toBe('grid')
    })

    it('the stored view is applied on arrival', async () => {
      useUIStore.setState({ workspacesViewMode: 'list' })
      await renderPage()
      expect(screen.getByTestId('workspaces-table')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true')
    })

    it('list view renders workspace-row-<id> rows with Workspace/Access/Documents/Members/Created columns', async () => {
      useUIStore.setState({ workspacesViewMode: 'list' })
      await renderPage()
      const table = screen.getByRole('table', { name: 'Workspaces' })
      expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
        'Workspace', 'Access', 'Documents', 'Members', 'Created', 'Actions',
      ])
      expect(rowIds()).toEqual(['w3', 'w1', 'w2', 'w4'])

      // Contracts: 3 of 6 documents is 50%, three members, shared.
      const row = screen.getByTestId('workspace-row-w1')
      const [name, access, documents, members, created, actions] = within(row).getAllByRole('cell')
      expect(within(name).getByRole('link', { name: 'Contracts' })).toHaveAttribute('href', '/workspaces/w1')
      expect(within(name).getByText('Contracts documents')).toBeInTheDocument()
      expect(access).toHaveTextContent(/^Shared/)
      expect(within(documents).getByText('3', { selector: 'span' })).toBeInTheDocument()
      expect(within(documents).getByText('50%').tagName).toBe('BDI')
      expect(members).toHaveTextContent('3')
      expect(within(created).getByText(/2026/).tagName).toBe('BDI')
      expect(within(actions).getByRole('button', { name: /^More actions for/ })).toBeInTheDocument()

      // An empty private workspace with no description.
      const empty = screen.getByTestId('workspace-row-w4')
      expect(within(empty).getByText('Private')).toBeInTheDocument()
      expect(within(empty).getByText('No description')).toHaveClass('italic')
      expect(within(empty).getByText('0%')).toBeInTheDocument()
    })

    it('card bars show each workspace\'s share of the whole library, not of the filtered list', async () => {
      await renderPage()
      expect(within(screen.getByTestId('workspace-card-w1')).getByText('50%')).toBeInTheDocument()
      await userEvent.type(search(), 'contr')
      expect(within(screen.getByTestId('workspace-card-w1')).getByText('50%')).toBeInTheDocument()
    })
  })

  describe('result summary', () => {
    it('reads "4 workspaces · 6 documents" and, filtered, "Showing 2 of 4 workspaces"', async () => {
      await renderPage()
      const summary = screen.getByTestId('result-summary')
      // Proto counts are strings: "3" + "2" + "1" + "0" must add up, not concatenate.
      expect(summary).toHaveTextContent('4 workspaces · 6 documents')
      expect(within(summary).queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: 'Shared, 2' }))
      expect(summary).toHaveTextContent('Showing 2 of 4 workspaces')
      expect(within(summary).getByRole('button', { name: 'Clear filters' })).toBeInTheDocument()
    })

    it('uses the singular for one workspace and one document', async () => {
      await renderPage([ws('only', 'Only', { document_count: '1' })])
      expect(screen.getByTestId('result-summary')).toHaveTextContent('1 workspace · 1 document')
    })

    it('Clear filters in the summary resets the tab and the query, keeps the sort, and focuses the search', async () => {
      useUIStore.setState({ workspacesSort: 'name' })
      await renderPage()
      await userEvent.click(screen.getByRole('button', { name: 'Shared, 2' }))
      await userEvent.type(search(), 'leg')
      expect(cardIds()).toEqual(['w3'])

      await userEvent.click(within(screen.getByTestId('result-summary')).getByRole('button', { name: 'Clear filters' }))
      expect(screen.getByRole('button', { name: 'All, 4' })).toHaveAttribute('aria-pressed', 'true')
      expect(search()).toHaveValue('')
      expect(search()).toHaveFocus()
      expect(cardIds()).toEqual(['w4', 'w1', 'w2', 'w3'])
      expect(useUIStore.getState().workspacesSort).toBe('name')
    })
  })

  // QA #19: the filters are in the URL: a view can be bookmarked, shared and come back with Back.
  describe('filters in the URL', () => {
    const lastNavigation = () => url.navigate.mock.lastCall?.[0] as { to: string; replace: boolean }

    it('writes the segment, the query, the sort and the view to the URL, replacing the entry', async () => {
      await renderPage()
      await userEvent.click(screen.getByRole('button', { name: 'Shared, 2' }))
      expect(url.get()).toEqual({ scope: 'shared' })
      await userEvent.type(search(), 'al')
      expect(url.get()).toEqual({ scope: 'shared', q: 'al' })
      await userEvent.click(screen.getByRole('combobox', { name: 'Sort by' }))
      await userEvent.click(await screen.findByRole('option', { name: 'Name A–Z' }))
      expect(url.get()).toEqual({ scope: 'shared', q: 'al', sort: 'name' })
      await userEvent.click(screen.getByRole('button', { name: 'List view' }))
      expect(url.get()).toEqual({ scope: 'shared', q: 'al', sort: 'name', view: 'list' })
      expect(lastNavigation()).toMatchObject({ to: '/workspaces', replace: true })
    })

    it('opens on the view the URL names', async () => {
      url.set({ scope: 'private', q: 'fin', sort: 'name', view: 'list' })
      await renderPage()
      expect(screen.getByRole('button', { name: 'Private, 2' })).toHaveAttribute('aria-pressed', 'true')
      expect(search()).toHaveValue('fin')
      expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveTextContent('Name A–Z')
      expect(screen.getByTestId('workspaces-table')).toBeInTheDocument()
      expect(rowIds()).toEqual(['w2'])
    })

    it('the URL wins over the stored sort and view; a bare URL falls back to them', async () => {
      useUIStore.setState({ workspacesSort: 'docs', workspacesViewMode: 'list' })
      url.set({ sort: 'name', view: 'grid' })
      const { unmount } = await renderPage()
      expect(screen.getByTestId('card-grid')).toBeInTheDocument()
      expect(cardIds()).toEqual(['w4', 'w1', 'w2', 'w3'])
      unmount()
      url.set({})
      await renderPage()
      expect(screen.getByTestId('workspaces-table')).toBeInTheDocument()
      expect(rowIds()).toEqual(['w1', 'w2', 'w3', 'w4'])
    })

    it('Clear filters drops the segment and the query from the URL and keeps the sort and the view', async () => {
      url.set({ scope: 'shared', q: 'leg', sort: 'name', view: 'list' })
      await renderPage()
      await userEvent.click(within(screen.getByTestId('result-summary')).getByRole('button', { name: 'Clear filters' }))
      expect(url.get()).toEqual({ sort: 'name', view: 'list' })
    })
  })

  describe('no match', () => {
    it('a query with no match names it inside <bdi>; Clear filters resets tab and query and focuses #workspaces-search', async () => {
      await renderPage()
      await userEvent.click(screen.getByRole('button', { name: 'Private, 2' }))
      await userEvent.type(search(), 'Contracts')

      const empty = screen.getByTestId('workspaces-no-match')
      const title = within(empty).getByRole('heading', { level: 2 })
      expect(title).toHaveTextContent('No workspaces match “Contracts”')
      expect(title.querySelector('bdi')).toHaveTextContent('Contracts')
      expect(within(empty).getByText('Try another name, or clear the filters to see every workspace.')).toBeInTheDocument()
      // The create tile is gone while filtered.
      expect(screen.queryByTestId('workspaces-create-tile')).not.toBeInTheDocument()

      await userEvent.click(within(empty).getByRole('button', { name: 'Clear filters' }))
      expect(screen.queryByTestId('workspaces-no-match')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'All, 4' })).toHaveAttribute('aria-pressed', 'true')
      expect(search()).toHaveValue('')
      expect(document.activeElement).toBe(document.getElementById('workspaces-search'))
      expect(cardIds()).toHaveLength(4)
    })

    it('a markup-like query is shown as text', async () => {
      const { container } = await renderPage()
      await userEvent.type(search(), '<b>x</b>')
      const title = within(screen.getByTestId('workspaces-no-match')).getByRole('heading', { level: 2 })
      expect(title.querySelector('bdi')).toHaveTextContent('<b>x</b>')
      expect(container.querySelector('b')).toBeNull()
    })

    it('a tab that holds nothing says "No workspaces in this view"', async () => {
      await renderPage([ws('p1', 'Solo'), ws('p2', 'Duo')])
      await userEvent.click(screen.getByRole('button', { name: 'Shared, 0' }))
      const title = within(screen.getByTestId('workspaces-no-match')).getByRole('heading', { level: 2 })
      expect(title).toHaveTextContent('No workspaces in this view')
      expect(title.querySelector('bdi')).toBeNull()
    })
  })

  describe('create tile', () => {
    it('is the last grid cell when unfiltered and opens the create dialog', async () => {
      await renderPage()
      const tile = screen.getByTestId('workspaces-create-tile')
      expect(tile).toHaveAccessibleName('New workspace')
      expect(tile).toHaveAccessibleDescription('Group documents by team or project')
      expect(tile).toHaveStyle({ minHeight: '214px' })
      expect(screen.getByTestId('card-grid').lastElementChild).toBe(tile)

      await userEvent.click(tile)
      expect(await screen.findByRole('dialog', { name: 'New workspace' })).toBeInTheDocument()
    })

    it('create tile hidden when filtered and in list view', async () => {
      await renderPage()
      expect(screen.getByTestId('workspaces-create-tile')).toBeInTheDocument()

      await userEvent.type(search(), 'a')
      expect(screen.queryByTestId('workspaces-create-tile')).not.toBeInTheDocument()
      await userEvent.clear(search())
      expect(screen.getByTestId('workspaces-create-tile')).toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: 'Shared, 2' }))
      expect(screen.queryByTestId('workspaces-create-tile')).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'All, 4' }))
      expect(screen.getByTestId('workspaces-create-tile')).toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: 'List view' }))
      expect(screen.queryByTestId('workspaces-create-tile')).not.toBeInTheDocument()
    })
  })

  describe('upload from an empty workspace', () => {
    it('Upload on an empty workspace opens the upload dialog with that workspace chosen', async () => {
      await renderPage()
      expect(screen.queryByTestId('upload-dialog')).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: /^Upload to .*Archive/ }))
      const dialog = screen.getByTestId('upload-dialog')
      expect(dialog).toHaveAttribute('data-workspace', 'w4')
    })

    it('only empty workspaces offer Upload', async () => {
      await renderPage()
      expect(screen.getAllByRole('button', { name: /^Upload to/ })).toHaveLength(1)
    })
  })

  it('opens a workspace from the kebab menu of its card', async () => {
    await renderPage()
    const card = screen.getByTestId('workspace-card-w2')
    await userEvent.click(within(card).getByRole('button', { name: /^More actions for/ }))
    expect(await screen.findByRole('menuitem', { name: 'Open workspace' })).toHaveAttribute('href', '/workspaces/w2')
  })

  describe('workspace menu', () => {
    const cardKebab = (id: string) =>
      within(screen.getByTestId(`workspace-card-${id}`)).getByRole('button', { name: /^More actions for/ })
    const rowKebab = (id: string) =>
      within(screen.getByTestId(`workspace-row-${id}`)).getByRole('button', { name: /^More actions for/ })
    const menuItems = () => screen.getAllByRole('menuitem').map((el) => el.textContent)
    const pick = async (name: string) => userEvent.click(await screen.findByRole('menuitem', { name }))

    it('a plain member sees only Open workspace and Settings, on a card and in a row', async () => {
      asUser('member-1', 'member')
      await renderPage([ws('w1', 'Contracts', { created_by: 'someone-else' })])
      await userEvent.click(cardKebab('w1'))
      expect(menuItems()).toEqual(['Open workspace', 'Settings'])
      await userEvent.keyboard('{Escape}')

      await userEvent.click(screen.getByRole('button', { name: 'List view' }))
      await userEvent.click(rowKebab('w1'))
      expect(menuItems()).toEqual(['Open workspace', 'Settings'])
    })

    it('the creator sees all five items, Delete last', async () => {
      asUser('member-1', 'member')
      await renderPage([ws('w1', 'Contracts', { created_by: 'member-1' })])
      await userEvent.click(cardKebab('w1'))
      expect(menuItems()).toEqual(['Open workspace', 'Share…', 'Rename', 'Settings', 'Delete workspace'])
    })

    it('a tenant admin who did not create the workspace cannot delete it', async () => {
      asUser('admin-1', 'admin')
      await renderPage([ws('w1', 'Contracts', { created_by: 'someone-else' })])
      await userEvent.click(cardKebab('w1'))
      expect(menuItems()).toEqual(['Open workspace', 'Share…', 'Rename', 'Settings'])
    })

    it('a card and a row of the same workspace offer the same menu (one menuFor feeds both)', async () => {
      await renderPage([ws('w1', 'Contracts')])
      await userEvent.click(cardKebab('w1'))
      const gridItems = menuItems()
      await userEvent.keyboard('{Escape}')
      await userEvent.click(screen.getByRole('button', { name: 'List view' }))
      await userEvent.click(rowKebab('w1'))
      expect(menuItems()).toEqual(gridItems)
      expect(gridItems).toHaveLength(5)
    })

    describe('focus', () => {
      it('Rename: Cancel puts focus back on the kebab it was opened from', async () => {
        await renderPage()
        const trigger = cardKebab('w2')
        await userEvent.click(trigger)
        await pick('Rename')
        const dialog = await screen.findByRole('dialog', { name: 'Rename workspace' })
        // The field takes focus on open.
        expect(within(dialog).getByLabelText('Name')).toHaveFocus()
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expect(trigger).toHaveFocus()
      })

      it('Rename: Esc puts focus back on the kebab, and the page takes clicks again', async () => {
        await renderPage()
        const trigger = cardKebab('w2')
        await userEvent.click(trigger)
        await pick('Rename')
        await screen.findByRole('dialog', { name: 'Rename workspace' })
        await userEvent.keyboard('{Escape}')
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expect(trigger).toHaveFocus()
        expect(document.body.style.pointerEvents).not.toBe('none')
      })

      it('Delete: Cancel puts focus back on the kebab', async () => {
        await renderPage()
        const trigger = cardKebab('w4')
        await userEvent.click(trigger)
        await pick('Delete workspace')
        const dialog = await screen.findByRole('alertdialog')
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
        await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
        expect(trigger).toHaveFocus()
      })
    })

    describe('share and settings', () => {
      it('Share… opens the settings dialog for that workspace on Members', async () => {
        await renderPage()
        expect(screen.queryByTestId('settings-dialog')).not.toBeInTheDocument()
        await userEvent.click(cardKebab('w3'))
        await pick('Share…')
        const dialog = await screen.findByTestId('settings-dialog')
        expect(dialog).toHaveAttribute('data-workspace', 'w3')
        expect(dialog).toHaveAttribute('data-focus-section', 'members')
      })

      it('Settings opens the same dialog without a section to focus', async () => {
        await renderPage()
        await userEvent.click(cardKebab('w3'))
        await pick('Settings')
        const dialog = await screen.findByTestId('settings-dialog')
        expect(dialog).toHaveAttribute('data-workspace', 'w3')
        expect(dialog).not.toHaveAttribute('data-focus-section')
      })

      it('Settings after Share… does not keep the Members focus', async () => {
        await renderPage()
        await userEvent.click(cardKebab('w1'))
        await pick('Share…')
        expect(await screen.findByTestId('settings-dialog')).toHaveAttribute('data-focus-section', 'members')
        // The mocked dialog is a plain element, so the card's menu is still reachable.
        await userEvent.click(cardKebab('w1'))
        await pick('Settings')
        expect(await screen.findByTestId('settings-dialog')).not.toHaveAttribute('data-focus-section')
      })

      it('works from a list row too', async () => {
        useUIStore.setState({ workspacesViewMode: 'list' })
        await renderPage()
        await userEvent.click(rowKebab('w2'))
        await pick('Share…')
        const dialog = await screen.findByTestId('settings-dialog')
        expect(dialog).toHaveAttribute('data-workspace', 'w2')
        expect(dialog).toHaveAttribute('data-focus-section', 'members')
      })
    })

    describe('rename', () => {
      it('rename from the kebab updates the list through the hook invalidation', async () => {
        mockUpdate.mockResolvedValue({ id: 'w2', name: 'Treasury' } as never)
        await renderPage()
        expect(mockGet).toHaveBeenCalledTimes(1)

        await userEvent.click(cardKebab('w2'))
        await pick('Rename')
        const dialog = await screen.findByRole('dialog', { name: 'Rename workspace' })
        const input = within(dialog).getByLabelText('Name')
        expect(input).toHaveValue('Finance')

        // The refresh the save triggers reads the renamed workspace.
        mockGet.mockResolvedValue(FOUR.map((w) => (w.id === 'w2' ? ({ ...w, name: 'Treasury' } as Workspace) : w)))
        await userEvent.clear(input)
        await userEvent.type(input, 'Treasury')
        await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

        // The description goes back with the name (BB-211): a bare { name } would clear it.
        await waitFor(() =>
          expect(mockUpdate).toHaveBeenCalledWith('w2', { name: 'Treasury', description: 'Finance documents' }),
        )
        expect(notify.success).toHaveBeenCalledWith('Renamed to “' + isolate('Treasury') + '”')
        expect(await screen.findByRole('link', { name: 'Treasury' })).toHaveAttribute('href', '/workspaces/w2')
        expect(screen.queryByRole('link', { name: 'Finance' })).not.toBeInTheDocument()
        expect(mockGet).toHaveBeenCalledTimes(2)
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename workspace' })).not.toBeInTheDocument())
      })

      it('a workspace without a description is renamed with an empty one', async () => {
        mockUpdate.mockResolvedValue({ id: 'w4', name: 'Vault' } as never)
        await renderPage()
        await userEvent.click(cardKebab('w4'))
        await pick('Rename')
        const dialog = await screen.findByRole('dialog', { name: 'Rename workspace' })
        await userEvent.clear(within(dialog).getByLabelText('Name'))
        await userEvent.type(within(dialog).getByLabelText('Name'), 'Vault')
        await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
        await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('w4', { name: 'Vault', description: '' }))
      })

      it('a refused rename toasts the server’s reason through notify, once', async () => {
        mockUpdate.mockRejectedValue({ response: { status: 403, data: { message: 'only the owner can rename it' } } })
        const sonner = vi.spyOn(toast, 'error').mockImplementation(() => '')
        await renderPage()
        await userEvent.click(cardKebab('w2'))
        await pick('Rename')
        const dialog = await screen.findByRole('dialog', { name: 'Rename workspace' })
        await userEvent.clear(within(dialog).getByLabelText('Name'))
        await userEvent.type(within(dialog).getByLabelText('Name'), 'Treasury')
        await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
        expect(notify.error).toHaveBeenCalledWith('Only the owner can rename it')
        expect(sonner).not.toHaveBeenCalled()
        expect(notify.success).not.toHaveBeenCalled()
        sonner.mockRestore()
      })

      it('Cancel leaves the workspace and the list alone', async () => {
        await renderPage()
        await userEvent.click(cardKebab('w2'))
        await pick('Rename')
        const dialog = await screen.findByRole('dialog', { name: 'Rename workspace' })
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expect(mockUpdate).not.toHaveBeenCalled()
        expect(mockGet).toHaveBeenCalledTimes(1)
      })
    })

    describe('delete', () => {
      it('is blocked while documents remain: document_count "3" (string) → notify.error with "3 documents", no dialog, deleteWorkspace not called', async () => {
        await renderPage()
        await userEvent.click(cardKebab('w1'))
        await pick('Delete workspace')

        expect(notify.error).toHaveBeenCalledTimes(1)
        expect(notify.error).toHaveBeenCalledWith(
          '“' + isolate('Contracts') + '” still holds 3 documents. Move or delete them first.',
        )
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
        expect(mockDelete).not.toHaveBeenCalled()
      })

      it('prints the blocking count through formatNumber and uses the singular for one document', async () => {
        await renderPage([ws('big', 'Big', { document_count: '1200' }), ws('one', 'One', { document_count: '1' })])
        await userEvent.click(cardKebab('big'))
        await pick('Delete workspace')
        expect(notify.error).toHaveBeenLastCalledWith(
          '“' + isolate('Big') + '” still holds 1,200 documents. Move or delete them first.',
        )

        await userEvent.click(cardKebab('one'))
        await pick('Delete workspace')
        expect(notify.error).toHaveBeenLastCalledWith(
          '“' + isolate('One') + '” still holds 1 document. Move or delete them first.',
        )
        expect(mockDelete).not.toHaveBeenCalled()
      })

      // The server's rule (services/document workspaceIsUserEmpty): no documents AND at most one
      // folder, the auto-created Root. A workspace with more folders is refused there with a 409,
      // so say so up front instead of asking for the name first.
      it('is blocked while folders remain: folder_count "3" (string) → notify.error, no dialog, deleteWorkspace not called', async () => {
        await renderPage([ws('f', 'Plans', { document_count: '0', folder_count: '3' })])
        await userEvent.click(cardKebab('f'))
        await pick('Delete workspace')

        expect(notify.error).toHaveBeenCalledTimes(1)
        expect(notify.error).toHaveBeenCalledWith(
          '“' + isolate('Plans') + '” still has folders. Delete or move them first.',
        )
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
        expect(mockDelete).not.toHaveBeenCalled()
      })

      it('a workspace holding only its Root folder (folder_count "1") opens the confirm', async () => {
        await renderPage([ws('r', 'Fresh', { document_count: '0', folder_count: '1' })])
        await userEvent.click(cardKebab('r'))
        await pick('Delete workspace')

        expect(await screen.findByRole('alertdialog', { name: 'Delete this workspace?' })).toBeInTheDocument()
        expect(notify.error).not.toHaveBeenCalled()
      })

      it('a list that sends no folder_count does not block (the server still decides)', async () => {
        await renderPage([ws('n', 'Plain', { document_count: '0' })])
        await userEvent.click(cardKebab('n'))
        await pick('Delete workspace')
        expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
      })

      it('documents are named first when both documents and folders remain', async () => {
        await renderPage([ws('b', 'Both', { document_count: '2', folder_count: '4' })])
        await userEvent.click(cardKebab('b'))
        await pick('Delete workspace')
        expect(notify.error).toHaveBeenCalledTimes(1)
        expect(notify.error).toHaveBeenCalledWith(
          '“' + isolate('Both') + '” still holds 2 documents. Move or delete them first.',
        )
      })

      it('a refused delete toasts the server’s reason through notify, once, and keeps the confirm open', async () => {
        mockDelete.mockRejectedValue({ response: { status: 409, data: { message: 'workspace is not empty' } } })
        const sonner = vi.spyOn(toast, 'error').mockImplementation(() => '')
        await renderPage()
        await userEvent.click(cardKebab('w4'))
        await pick('Delete workspace')
        const dialog = await screen.findByRole('alertdialog')
        await userEvent.type(within(dialog).getByTestId('typed-confirm-input'), 'Archive')
        await userEvent.click(within(dialog).getByRole('button', { name: 'Delete workspace' }))

        await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
        expect(notify.error).toHaveBeenCalledWith('Workspace is not empty')
        expect(sonner).not.toHaveBeenCalled()
        expect(screen.getByRole('alertdialog')).toBeInTheDocument()
        sonner.mockRestore()
      })

      it('a delete that fails without a reason toasts the catalogue fallback', async () => {
        mockDelete.mockRejectedValue(new Error('network'))
        const sonner = vi.spyOn(toast, 'error').mockImplementation(() => '')
        await renderPage()
        await userEvent.click(cardKebab('w4'))
        await pick('Delete workspace')
        const dialog = await screen.findByRole('alertdialog')
        await userEvent.type(within(dialog).getByTestId('typed-confirm-input'), 'Archive')
        await userEvent.click(within(dialog).getByRole('button', { name: 'Delete workspace' }))

        await waitFor(() => expect(notify.error).toHaveBeenCalledWith("Couldn't delete the workspace"))
        expect(sonner).not.toHaveBeenCalled()
        sonner.mockRestore()
      })

      it('on an empty workspace, typing the name enables Delete workspace; success notify.success("Workspace deleted")', async () => {
        mockDelete.mockResolvedValue(undefined as never)
        await renderPage()
        await userEvent.click(cardKebab('w4'))
        await pick('Delete workspace')

        const dialog = await screen.findByRole('alertdialog', { name: 'Delete this workspace?' })
        expect(notify.error).not.toHaveBeenCalled()
        expect(dialog).toHaveTextContent('will be hidden from everyone')
        expect(dialog).toHaveTextContent('Archive')
        const confirm = within(dialog).getByRole('button', { name: 'Delete workspace' })
        expect(confirm).toBeDisabled()

        await userEvent.type(within(dialog).getByTestId('typed-confirm-input'), 'archive')
        expect(confirm).toBeDisabled()
        await userEvent.clear(within(dialog).getByTestId('typed-confirm-input'))
        await userEvent.type(within(dialog).getByTestId('typed-confirm-input'), 'Archive')
        expect(confirm).toBeEnabled()

        // The list reloads without it.
        mockGet.mockResolvedValue(FOUR.filter((w) => w.id !== 'w4'))
        await userEvent.click(confirm)

        await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('w4'))
        await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Workspace deleted'))
        await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
        await waitFor(() => expect(screen.queryByTestId('workspace-card-w4')).not.toBeInTheDocument())
        // The kebab that opened the confirm went with the card: focus lands on the
        // search field, not on <body>.
        await waitFor(() => expect(search()).toHaveFocus())
      })

      it('deleting the last workspace moves focus to the header button (the toolbar is gone with the list)', async () => {
        mockDelete.mockResolvedValue(undefined as never)
        await renderPage([ws('only', 'Only', { document_count: '0' })])
        await userEvent.click(cardKebab('only'))
        await pick('Delete workspace')
        const dialog = await screen.findByRole('alertdialog')
        await userEvent.type(within(dialog).getByTestId('typed-confirm-input'), 'Only')
        mockGet.mockResolvedValue([])
        await userEvent.click(within(dialog).getByRole('button', { name: 'Delete workspace' }))
        await screen.findByTestId('workspaces-empty')
        await waitFor(() => expect(screen.getByTestId('new-workspace')).toHaveFocus())
      })

      it('if the list still shows the workspace after a delete, focus stays with the kebab that opened the confirm', async () => {
        mockDelete.mockResolvedValue(undefined as never)
        await renderPage()
        const trigger = cardKebab('w4')
        await userEvent.click(trigger)
        await pick('Delete workspace')
        const dialog = await screen.findByRole('alertdialog')
        await userEvent.type(within(dialog).getByTestId('typed-confirm-input'), 'Archive')
        await userEvent.click(within(dialog).getByRole('button', { name: 'Delete workspace' }))
        await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Workspace deleted'))
        await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
        expect(trigger).toHaveFocus()
      })

      it('Cancel in the confirm deletes nothing', async () => {
        await renderPage()
        await userEvent.click(cardKebab('w4'))
        await pick('Delete workspace')
        const dialog = await screen.findByRole('alertdialog')
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
        await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
        expect(mockDelete).not.toHaveBeenCalled()
        expect(notify.success).not.toHaveBeenCalled()
      })

      it('a failed delete keeps the confirm open and toasts no success', async () => {
        mockDelete.mockRejectedValue(new Error('409'))
        await renderPage()
        await userEvent.click(cardKebab('w4'))
        await pick('Delete workspace')
        const dialog = await screen.findByRole('alertdialog')
        await userEvent.type(within(dialog).getByTestId('typed-confirm-input'), 'Archive')
        await userEvent.click(within(dialog).getByRole('button', { name: 'Delete workspace' }))
        await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('w4'))
        expect(notify.success).not.toHaveBeenCalled()
        expect(screen.getByRole('alertdialog')).toBeInTheDocument()
      })

      it('a markup-like name is shown and typed as text', async () => {
        await renderPage([ws('x', '<b>Raw</b>', { document_count: '0' })])
        await userEvent.click(cardKebab('x'))
        await pick('Delete workspace')
        const dialog = await screen.findByRole('alertdialog')
        expect(dialog.querySelector('b')).toBeNull()
        expect(dialog).toHaveTextContent('<b>Raw</b>')
      })
    })
  })

  describe('in Arabic', () => {
    beforeEach(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await act(async () => {
        await i18n.changeLanguage('ar')
      })
    })
    afterEach(async () => {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    })

    it('reads the dual plural «مساحتا عمل» in the summary, with counts printed through formatNumber', async () => {
      mockGet.mockResolvedValue([
        ws('a', 'مشروع', { document_count: '3' }),
        ws('b', 'Beta', { document_count: '1200' }),
      ])
      renderWithProviders(<Page />)
      const summary = await screen.findByTestId('result-summary')
      expect(summary).toHaveTextContent('مساحتا عمل · 1,203 مستندات')
      expect(screen.getByRole('group', { name: 'الوصول إلى مساحات العمل' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'الكل، 2' })).toBeInTheDocument()
    })

    it('the delete guard reads «لا تزال «…» تضم 3 مستندات. انقلها أو احذفها أولًا.»', async () => {
      mockGet.mockResolvedValue([ws('w1', 'عقود', { document_count: '3', created_by: 'owner-1' })])
      renderWithProviders(<Page />)
      await screen.findByTestId('workspace-card-w1')
      await userEvent.click(screen.getByRole('button', { name: /^المزيد من الإجراءات/ }))
      expect(await screen.findAllByRole('menuitem')).toHaveLength(5)
      await userEvent.click(screen.getByRole('menuitem', { name: arCommon.workspaces.menu_delete }))
      expect(notify.error).toHaveBeenCalledWith('لا تزال «' + isolate('عقود') + '» تضم 3 مستندات. انقلها أو احذفها أولًا.')
    })

    it('the folders guard reads «لا تزال في «…» مجلدات. احذفها أو انقلها أولًا.»', async () => {
      mockGet.mockResolvedValue([ws('w1', 'عقود', { document_count: '0', folder_count: '3', created_by: 'owner-1' })])
      renderWithProviders(<Page />)
      await screen.findByTestId('workspace-card-w1')
      await userEvent.click(screen.getByRole('button', { name: /^المزيد من الإجراءات/ }))
      await userEvent.click(await screen.findByRole('menuitem', { name: arCommon.workspaces.menu_delete }))
      expect(notify.error).toHaveBeenCalledWith('لا تزال في «' + isolate('عقود') + '» مجلدات. احذفها أو انقلها أولًا.')
    })

    it('the rename and delete failure fallbacks are worded in Arabic', () => {
      expect(arCommon.workspaces.update_error).toBe('تعذّر تحديث مساحة العمل')
      expect(arCommon.workspaces.delete_error).toBe('تعذّر حذف مساحة العمل')
    })

    it('the menu is worded in Arabic', async () => {
      mockGet.mockResolvedValue([ws('w1', 'عقود', { created_by: 'owner-1' })])
      renderWithProviders(<Page />)
      await screen.findByTestId('workspace-card-w1')
      await userEvent.click(screen.getByRole('button', { name: /^المزيد من الإجراءات/ }))
      const w = arCommon.workspaces
      expect((await screen.findAllByRole('menuitem')).map((el) => el.textContent)).toEqual([
        w.menu_open, w.menu_share, w.menu_rename, w.menu_settings, w.menu_delete,
      ])
    })

    it('says «مساحة عمل واحدة» for one workspace', async () => {
      mockGet.mockResolvedValue([ws('a', 'Solo', { document_count: '0' })])
      renderWithProviders(<Page />)
      expect(await screen.findByTestId('result-summary')).toHaveTextContent('مساحة عمل واحدة · 0 مستند')
    })
  })

  describe('axe', () => {
    // The page renders inside the mode wrapper; nothing here is portalled.
    it.each(AXE_MODES)('true empty state has no axe violations (%s)', async (mode) => {
      mockGet.mockResolvedValue([])
      const { container } = renderWithProviders(inMode(<Page />, mode))
      await screen.findByTestId('workspaces-empty')
      await expectNoAxeViolations(container)
    })

    it.each(AXE_MODES)('no-match state has no axe violations (%s)', async (mode) => {
      mockGet.mockResolvedValue(FOUR)
      const { container } = renderWithProviders(inMode(<Page />, mode))
      await screen.findByTestId('workspaces-tabs')
      await userEvent.type(search(), 'zzz')
      await screen.findByTestId('workspaces-no-match')
      await expectNoAxeViolations(container)
    })

    it.each(AXE_MODES)('grid view has no axe violations (%s)', async (mode) => {
      mockGet.mockResolvedValue(FOUR)
      const { container } = renderWithProviders(inMode(<Page />, mode))
      await screen.findByTestId('workspace-card-w1')
      await expectNoAxeViolations(container)
    })

    it.each(AXE_MODES)('list view has no axe violations (%s)', async (mode) => {
      useUIStore.setState({ workspacesViewMode: 'list' })
      mockGet.mockResolvedValue(FOUR)
      const { container } = renderWithProviders(inMode(<Page />, mode))
      await screen.findByTestId('workspace-row-w1')
      await expectNoAxeViolations(container)
    })

    // Radix menus and dialogs render in a portal on document.body, outside the
    // mode wrappers, so these scan the body (RTL's baseElement), not the container.
    describe.each(['grid', 'list'] as const)('with the menu open (%s)', (view) => {
      it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
        useUIStore.setState({ workspacesViewMode: view })
        mockGet.mockResolvedValue(FOUR)
        const { baseElement } = renderWithProviders(inMode(<Page />, mode))
        const host = await screen.findByTestId(view === 'grid' ? 'workspace-card-w1' : 'workspace-row-w1')
        await userEvent.click(within(host).getByRole('button', { name: /^More actions for/ }))
        expect(await screen.findAllByRole('menuitem')).toHaveLength(5)
        await expectNoAxeViolations(baseElement)
      })
    })

    it.each(AXE_MODES)('rename dialog open has no axe violations (%s)', async (mode) => {
      mockGet.mockResolvedValue(FOUR)
      const { baseElement } = renderWithProviders(inMode(<Page />, mode))
      const card = await screen.findByTestId('workspace-card-w2')
      await userEvent.click(within(card).getByRole('button', { name: /^More actions for/ }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }))
      await screen.findByRole('dialog', { name: 'Rename workspace' })
      await expectNoAxeViolations(baseElement)
    })

    it.each(AXE_MODES)('delete confirm open has no axe violations (%s)', async (mode) => {
      mockGet.mockResolvedValue(FOUR)
      const { baseElement } = renderWithProviders(inMode(<Page />, mode))
      const card = await screen.findByTestId('workspace-card-w4')
      await userEvent.click(within(card).getByRole('button', { name: /^More actions for/ }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete workspace' }))
      await screen.findByRole('alertdialog', { name: 'Delete this workspace?' })
      await expectNoAxeViolations(baseElement)
    })
  })
})
